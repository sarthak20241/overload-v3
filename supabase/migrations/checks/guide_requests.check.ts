// The guide_requests migration (20261130140000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/guide_requests.check.ts
//
// What it pins: a guide we ask for reaches only its own account, ends once,
// stops after it expires, and the app can do nothing to the table but call
// the three functions.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261130140000_guide_requests.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table public.user_profiles (id serial primary key, clerk_user_id text unique not null);
    insert into user_profiles (clerk_user_id) values ('u1'), ('u2');
    -- As on Supabase: every new public table starts granted to the app roles.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated, service_role;
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (uid: string | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
  const add = async (user: string, tour: string | null, custom: unknown = null, extra = "") =>
    (await q(
      `insert into guide_requests (user_id, tour_id, custom${extra ? ", expires_at" : ""}) values ($1, $2, $3${extra ? `, ${extra}` : ""}) returning id`,
      [user, tour, custom == null ? null : JSON.stringify(custom)],
    ))[0].id as string;
  const pending = async () => await q(`select id, tour_id from pending_guide_requests()`);
  return { pg, q, as, add, pending };
}

const STEPS = { screen: "home", steps: [{ target: "today_card", title: "Hi", body: "There." }] };
const step0 = STEPS.steps[0];

Deno.test("pending: only my own, open, in date, oldest first", async () => {
  const { as, add, pending } = await db();
  const a = await add("u1", "intro");
  const b = await add("u1", null, STEPS);
  await add("u2", "intro");
  await add("u1", "food_log", null, "now() - interval '1 minute'");
  await as("u1");
  assertEquals((await pending()).map((r) => r.id), [a, b]);
  await as(null);
  assertEquals(await pending(), []);
});

Deno.test("finish: ends once, only my own row", async () => {
  const { q, as, add, pending } = await db();
  const a = await add("u1", "intro");
  await as("u2");
  assertEquals((await q(`select finish_guide_request($1, 'skipped') v`, [a]))[0].v, false, "not your row");
  await as("u1");
  assertEquals((await q(`select guide_request_shown($1) v`, [a]))[0].v, true);
  assertEquals((await q(`select guide_request_shown($1) v`, [a]))[0].v, false, "shown once");
  assertEquals((await q(`select finish_guide_request($1, 'skipped') v`, [a]))[0].v, true);
  assertEquals((await q(`select finish_guide_request($1, 'finished') v`, [a]))[0].v, false, "ends once");
  assertEquals(await pending(), []);
  const row = (await q(`select done_how, shown_at is not null s from guide_requests where id = $1`, [a]))[0];
  assertEquals(row, { done_how: "skipped", s: true });
  // Only the app's own answers are kept; anything else reads as 'other'.
  const b = await add("u1", "food_log");
  assertEquals((await q(`select finish_guide_request($1, 'whatever I like') v`, [b]))[0].v, true);
  assertEquals((await q(`select done_how from guide_requests where id = $1`, [b]))[0].done_how, "other");
});

Deno.test("a row is a built-in guide or our own, never both or neither; at most 5 steps", async () => {
  const { q, add } = await db();
  await assertRejects(() => add("u1", "intro", STEPS));
  await assertRejects(() => add("u1", null, null));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: Array(6).fill(STEPS.steps[0]) }));
  await assertRejects(() => add("nobody", "intro"), Error, "foreign key");
  // A JSON null or a non-object is not a guide, nor is an empty tour id.
  await assertRejects(() => add("u1", null, "null"));
  await assertRejects(() => add("u1", null, ["x"]));
  await assertRejects(() => add("u1", ""));
  // The guide check alone is safe on any JSON: false, never an error.
  for (const v of [`'{"a":1}'`, `'"x"'`, `'{"screen":"home"}'`, `'{"screen":"home","steps":"x"}'`]) {
    assertEquals((await q(`select guide_custom_ok(${v}::jsonb) v`))[0].v, false, v);
  }
  // No steps at all, an unknown screen, a control from another screen, a typo,
  // a bad shape, a long dash: refused at insert.
  await assertRejects(() => add("u1", null, { screen: "home" }));
  await assertRejects(() => add("u1", null, { ...STEPS, screen: "profile" }));
  await assertRejects(() => add("u1", null, { screen: "nutrition", steps: [step0] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step0, target: "log_foood" }] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step0, shape: "star" }] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step0, body: "Fast — and easy." }] }));
  await add("u1", null, { screen: "home", steps: [{ ...step0, shape: "pill" }] });
  // As in the app: "shape": null is the usual shape; a tab-only title is empty.
  await add("u1", null, { screen: "home", steps: [{ ...step0, shape: null }] });
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step0, title: "\t\n" }] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step0, title: "\u00a0" }] }));
  // A good step does not carry a bad one: a step with no title, target or body
  // after a good step is refused too (bool_and would skip a NULL).
  for (const bad of [{ target: "log_food", body: "B." }, { title: "T", body: "B." }, { target: "log_food", title: "T" }]) {
    await assertRejects(() => add("u1", null, { screen: "home", steps: [step0, bad] }), Error, undefined, JSON.stringify(bad));
  }
  // Each step: an object with a target, a title of 1-28 and a body of 1-64 characters.
  const step = STEPS.steps[0];
  await assertRejects(() => add("u1", null, { screen: "home", steps: ["today_card"] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step, target: undefined }] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step, title: "" }] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step, title: "x".repeat(29) }] }));
  await assertRejects(() => add("u1", null, { screen: "home", steps: [{ ...step, body: "x".repeat(65) }] }));
  await add("u1", null, { screen: "home", steps: [{ ...step, title: "x".repeat(28), body: "y".repeat(64) }] });
});

Deno.test("account delete takes the rows with it", async () => {
  const { q, add } = await db();
  await add("u1", "intro");
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from guide_requests`))[0].n, 0);
});

Deno.test("the app cannot read or write the table itself", async () => {
  const { pg, add } = await db();
  await add("u1", "intro");
  for (const role of ["authenticated", "anon"]) {
    for (const sql of [
      `select * from guide_requests`,
      `insert into guide_requests (user_id, tour_id) values ('u1', 'intro')`,
      `update guide_requests set done_at = now()`,
      `delete from guide_requests`,
    ]) {
      await pg.exec(`set role ${role}`);
      const e = await pg.exec(sql).then(() => null, (x) => x as Error);
      await pg.exec(`reset role`);
      assert(e && /permission denied/.test(e.message), `${role}: ${sql} -> ${e?.message}`);
    }
  }
  await pg.exec(`set role anon`);
  const e = await pg.exec(`select * from pending_guide_requests()`).then(() => null, (x) => x as Error);
  await pg.exec(`reset role`);
  assert(e && /permission denied/.test(e.message), "anon cannot call the functions");
});
