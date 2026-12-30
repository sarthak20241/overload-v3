// Free corrections, run for real: the migrations' SQL executes in PGlite
// (Postgres compiled to WASM), so these exercise the functions production runs.
//
//   deno test --allow-all supabase/functions/ai-coach/freeCorrections.test.ts
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
// A URL import, not npm:, for the reason given in _shared/aiCooldown.test.ts.
const PGLITE = "https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.2.17/dist/index.js";
// @deno-types="https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.2.17/dist/index.d.ts"
import type { PGlite } from "https://cdn.jsdelivr.net/npm/@electric-sql/pglite@0.2.17/dist/index.js";
import { AI_LIMITS } from "../_shared/aiLimits.ts";
import type { Rpc } from "../_shared/aiCooldown.ts";
import { addsFood, freeFoodCapBody, NO_LOG_LEFT_REPLY, reserveFreeCorrection, settleFreeCorrection } from "./freeCorrections.ts";

const read = (name: string) => Deno.readTextFile(new URL(`../../migrations/${name}`, import.meta.url));

let shared: Promise<PGlite> | null = null;
const db = () => (shared ??= (async () => {
  // PGlite takes Deno for Node; hidden until it is ready (aiCooldown.test.ts).
  const g = globalThis as { process?: unknown };
  const saved = g.process;
  delete g.process;
  let pg: PGlite;
  try {
    const { PGlite: Pg } = await import(PGLITE) as { PGlite: typeof PGlite };
    pg = new Pg();
    await pg.waitReady;
  } finally {
    g.process = saved;
  }
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create table user_profiles (clerk_user_id text primary key);
    create table parse_meal_rate_limit (user_id text not null, request_at timestamptz not null default now());
  `);
  await pg.exec(await read("20261106120000_food_threads.sql"));
  const sql = await read("20261230120000_free_food_corrections.sql");
  await pg.exec(sql);
  await pg.exec(sql); // re-runnable
  return pg;
})());

const rpcOver = (pg: PGlite): Rpc => async (fn, args) => {
  const keys = Object.keys(args);
  try {
    const r = await pg.query(`select * from ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")})`, keys.map((k) => args[k]));
    return { data: r.rows, error: null };
  } catch (e) {
    const err = e as { code?: string; message?: string };
    return { data: null, error: { code: err.code, message: err.message } };
  }
};

/** A user with one open card, and the body the app sends beside it. */
async function openCard(user: string, lines = 2) {
  const pg = await db();
  const thread = crypto.randomUUID(), card = crypto.randomUUID();
  await pg.query(`insert into food_threads (id, user_id) values ($1, $2)`, [thread, user]);
  await pg.query(`select food_card_create($1, $2, 'meal', '[]'::jsonb)`, [card, thread]);
  const body = { previous_items: Array.from({ length: lines }, () => ({})), thread: { id: thread, card_id: card } };
  return { pg, rpc: rpcOver(pg), thread, card, body };
}
const useLogs = (pg: PGlite, user: string, n: number) =>
  pg.query(`insert into parse_meal_rate_limit (user_id) select $1 from generate_series(1, $2::int)`, [user, n]);
const count = async (pg: PGlite, table: string, user: string) =>
  (await pg.query<{ n: number }>(`select count(*)::int n from ${table} where user_id = $1`, [user])).rows[0].n;
const items = (n: number) => Array.from({ length: n }, () => ({}));

Deno.test("a correction goes through with all food logs used, and uses none", async () => {
  const { pg, rpc, body } = await openCard("fix");
  await useLogs(pg, "fix", AI_LIMITS.freeFood);
  const { slot } = await reserveFreeCorrection(rpc, "fix", body);
  assert(slot);
  assertEquals(await settleFreeCorrection(rpc, "fix", slot, "log", { items: items(2), corrects_previous: true }), null);
  assertEquals(await count(pg, "parse_meal_rate_limit", "fix"), AI_LIMITS.freeFood);
  assertEquals(await count(pg, "food_correction_slots", "fix"), 1);
});

Deno.test("new food beside a card uses a food log and gives the correction back", async () => {
  const { pg, rpc, body } = await openCard("add");
  const { slot } = await reserveFreeCorrection(rpc, "add", body);
  assertEquals(await settleFreeCorrection(rpc, "add", slot, "log", { items: items(1), corrects_previous: false }), null);
  assertEquals(await count(pg, "parse_meal_rate_limit", "add"), 1);
  assertEquals(await count(pg, "food_correction_slots", "add"), 0);
});

Deno.test("new food beside a card with no log left is refused, and the try still counts", async () => {
  const { pg, rpc, body } = await openCard("addfull");
  await useLogs(pg, "addfull", AI_LIMITS.freeFood);
  const { slot } = await reserveFreeCorrection(rpc, "addfull", body);
  // The one agent rebuilds the whole card: 2 lines became 3.
  const blocked = await settleFreeCorrection(rpc, "addfull", slot, "log", { items: items(3), corrects_previous: true });
  assertEquals(blocked, { used: AI_LIMITS.freeFood });
  assertEquals(await count(pg, "parse_meal_rate_limit", "addfull"), AI_LIMITS.freeFood);
  assertEquals(await count(pg, "food_correction_slots", "addfull"), 1);
  assertEquals(freeFoodCapBody(blocked!.used).error, "free_cap_hit");
  assertStringIncludes(NO_LOG_LEFT_REPLY, String(AI_LIMITS.freeFood));
});

Deno.test("past the correction cap: no slot, so the caller uses a normal log; free again a day later", async () => {
  const { pg, rpc, body } = await openCard("cap");
  for (let i = 0; i < AI_LIMITS.freeFoodCorrections; i++) assert((await reserveFreeCorrection(rpc, "cap", body)).slot);
  assertEquals(await reserveFreeCorrection(rpc, "cap", body), { slot: null, reason: "cap" });
  await pg.query(`update food_correction_slots set request_at = now() - interval '25 hours' where user_id = 'cap'`);
  assert((await reserveFreeCorrection(rpc, "cap", body)).slot);
  assertEquals(await count(pg, "food_correction_slots", "cap"), 1); // old rows pruned
});

Deno.test("a faked card gets nothing: unknown id, another user's card, no card at all", async () => {
  const mine = await openCard("owner");
  const lines = { previous_items: [{}] };
  const why = async (user: string, body: Record<string, unknown>) => (await reserveFreeCorrection(mine.rpc, user, body)).reason;
  assertEquals(await why("faker", mine.body), "no_open_card");
  assertEquals(await why("faker", lines), "no_open_card");
  assertEquals(await why("owner", { ...lines, thread: { card_id: crypto.randomUUID() } }), "no_open_card");
  assertEquals(await why("owner", { thread: { card_id: mine.card } }), "no_card");
  assertEquals(await why("owner", { ...mine.body, images: [{}] }), "photo");
});

Deno.test("a closed, idle or discarded card is not open", async () => {
  const c = await openCard("closed"), i = await openCard("idle"), d = await openCard("gone");
  await c.pg.query(`update food_threads set status = 'closed' where id = $1`, [c.thread]);
  await c.pg.query(`update food_threads set last_at = now() - interval '36 minutes' where id = $1`, [i.thread]);
  await c.pg.query(`update food_cards set status = 'discarded' where id = $1`, [d.card]);
  for (const [user, x] of [["closed", c], ["idle", i], ["gone", d]] as const) {
    assertEquals((await reserveFreeCorrection(x.rpc, user, x.body)).reason, "no_open_card", user);
  }
});

Deno.test("Double-check names no card: any open card of the user counts", async () => {
  const { rpc, body } = await openCard("check");
  assert((await reserveFreeCorrection(rpc, "check", { previous_items: body.previous_items })).slot);
});

Deno.test("many at once never pass either cap", async () => {
  // PGlite has one connection, so this pins the counts; the advisory lock is
  // what holds them under real parallel connections.
  const { pg, rpc, body } = await openCard("race");
  const got = await Promise.all(Array.from({ length: 25 }, () => reserveFreeCorrection(rpc, "race", body)));
  const slots = got.flatMap((g) => g.slot ? [g.slot] : []);
  assertEquals(slots.length, AI_LIMITS.freeFoodCorrections);
  await useLogs(pg, "race", AI_LIMITS.freeFood - 1);
  const settled = await Promise.all(slots.map((s) => settleFreeCorrection(rpc, "race", s, "log", { items: items(1) })));
  assertEquals(settled.filter((s) => s === null).length, 1);
  assertEquals(await count(pg, "parse_meal_rate_limit", "race"), AI_LIMITS.freeFood);
});

Deno.test("before the migration, or on a database failure: a normal log, never a free pass", async () => {
  const body = { previous_items: [{}] };
  const missing: Rpc = () => Promise.resolve({ data: null, error: { code: "PGRST202", message: "" } });
  assertEquals(await reserveFreeCorrection(missing, "u", body), { slot: null, reason: "not_migrated" });
  const broken: Rpc = () => Promise.reject(new Error("down"));
  assertEquals(await reserveFreeCorrection(broken, "u", body), { slot: null, reason: "error" });
});

Deno.test("addsFood: replies, fixes, swaps and removals add none", () => {
  assertEquals(addsFood("reply", null, 2), false);
  assertEquals(addsFood("create", { items: items(3) }, 2), false);
  assertEquals(addsFood("log", null, 2), false);
  assertEquals(addsFood("log", { items: items(2), corrects_previous: true }, 2), false);
  assertEquals(addsFood("log", { items: items(1), corrects_previous: true }, 2), false);
  assertEquals(addsFood("log", { items: items(3), corrects_previous: true }, 2), true);
  assertEquals(addsFood("log", { items: items(1) }, 2), true);
});

Deno.test("only the service role may call these, and an account delete clears the rows", async () => {
  const { pg, rpc, body } = await openCard("bye");
  for (const fn of ["try_reserve_food_correction_slot(text,uuid,int)", "settle_food_correction_as_log(text,bigint,int)"]) {
    for (const [role, want] of [["anon", false], ["authenticated", false], ["service_role", true]] as const) {
      const r = await pg.query<{ ok: boolean }>(`select has_function_privilege($1, $2, 'execute') ok`, [role, fn]);
      assertEquals(r.rows[0].ok, want, `${role} ${fn}`);
    }
  }
  await pg.query(`insert into user_profiles values ('bye')`);
  await reserveFreeCorrection(rpc, "bye", body);
  await pg.query(`delete from user_profiles where clerk_user_id = 'bye'`);
  assertEquals(await count(pg, "food_correction_slots", "bye"), 0);
});

// The handler is not importable (it starts the server), so its wiring is read.
Deno.test("the handler: corrections are for the free tier only, and both paths settle before serving", async () => {
  const src = await Deno.readTextFile(new URL("./index.ts", import.meta.url));
  const at = (s: string) => {
    const i = src.indexOf(s);
    assert(i > 0, `missing: ${s}`);
    return i;
  };
  assert(/if \(parseFreeTier\) \{\s*const c = await reserveFreeCorrection\(/.test(src));
  assertEquals(src.split("reserveFreeCorrection(").length - 1, 1);
  assert(/if \(correctionSlot\) \{[^}]*\} else if \(parseFreeTier\) \{/.test(src));
  assertEquals(src.split("await settleCorrection(outcome, result)").length - 1, 2);
  assert(at("if (await settleCorrection(outcome, result))") < at("let endBody: ServedBody = {}"));
  assert(at("const noLogLeft = await settleCorrection(outcome, result)") < at("const resBody: Record<string, unknown> = outcome.action"));
});
