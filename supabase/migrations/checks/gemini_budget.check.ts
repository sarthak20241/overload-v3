// The gemini_budget migration (20261129100000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/gemini_budget.check.ts
//
// What it pins: one shared counter for Gemini's limits across every ai-coach
// worker. A call is counted BEFORE it is made (a burst cannot all pass), the
// minute, token and day limits trip, the day is Google's (midnight Pacific),
// a 429's wait stops every call until it ends, and only the server can use it.

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261129100000_gemini_budget.sql", import.meta.url));
const M = "gemini-3.1-flash-lite";

async function db() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role;`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  // deno-lint-ignore no-explicit-any
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const reserve = async (limits = { rpm: 12, tpm: 200_000, rpd: 400 }, tokens = 3000, model = M) =>
    (await q<{ allowed: boolean; reason: string | null; call_id: number | null }>(
      `select * from reserve_gemini_call($1, $2, $3, $4, $5)`,
      [model, limits.rpm, limits.tpm, limits.rpd, tokens],
    ))[0];
  const past = async (n: number, ago: string, tokens = 3000, model = M) =>
    await q(
      `insert into gemini_calls (model, created_at, input_tokens) select $1, now() - $2::interval, $3 from generate_series(1, $4)`,
      [model, ago, tokens, n],
    );
  return { q, reserve, past };
}

Deno.test("room left: the call is counted at once and gets an id", async () => {
  const { q, reserve } = await db();
  const r = await reserve();
  assertEquals([r.allowed, r.reason], [true, null]);
  assertEquals(typeof r.call_id, "number");
  assertEquals((await q(`select count(*)::int n from gemini_calls`))[0].n, 1);
});

Deno.test("requests a minute: the 13th inside a minute is refused; an older call does not count", async () => {
  const { reserve, past } = await db();
  await past(11, "10 seconds");
  await past(30, "2 minutes");
  assertEquals((await reserve()).allowed, true); // 12th
  assertEquals(await reserve(), { allowed: false, reason: "rpm", call_id: null });
});

Deno.test("tokens a minute: a call that would pass the token limit is refused", async () => {
  const { q, reserve, past } = await db();
  await past(1, "5 seconds", 198_000);
  assertEquals(await reserve(undefined, 3000), { allowed: false, reason: "tpm", call_id: null });
  // A smaller one still fits.
  assertEquals((await reserve(undefined, 1000)).allowed, true);
  // finish sets the real count.
  const r = await reserve({ rpm: 100, tpm: 10_000_000, rpd: 1000 }, 3000);
  await q(`select finish_gemini_call($1, $2)`, [r.call_id, 2100]);
  assertEquals((await q(`select input_tokens from gemini_calls where id = $1`, [r.call_id]))[0].input_tokens, 2100);
});

Deno.test("requests a day: counted from midnight Pacific, not UTC", async () => {
  const { q, reserve } = await db();
  // 400 calls since the start of today in Los Angeles, spread out so the
  // minute limit is not what trips.
  await q(
    `insert into gemini_calls (model, created_at, input_tokens)
     select $1, greatest(
       (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles') + interval '1 second',
       now() - interval '2 minutes'
     ), 10 from generate_series(1, 400)`,
    [M],
  );
  assertEquals(await reserve({ rpm: 1000, tpm: 10_000_000, rpd: 400 }), { allowed: false, reason: "rpd", call_id: null });
  // Calls from before midnight Pacific do not count today.
  const { q: q2, reserve: reserve2 } = await db();
  await q2(
    `insert into gemini_calls (model, created_at, input_tokens)
     select $1, (date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles') - interval '1 minute', 10
     from generate_series(1, 400)`,
    [M],
  );
  assertEquals((await reserve2({ rpm: 1000, tpm: 10_000_000, rpd: 400 })).allowed, true);
});

Deno.test("a 429's wait stops every call until it ends; a shorter wait never cuts a longer one", async () => {
  const { q, reserve } = await db();
  await q(`select note_gemini_limit($1, 3600, 'rpd')`, [M]);
  assertEquals(await reserve(), { allowed: false, reason: "backoff", call_id: null });
  await q(`select note_gemini_limit($1, 30, 'rpm')`, [M]);
  const [b] = await q(`select reason, until > now() + interval '50 minutes' as long from gemini_backoff where model = $1`, [M]);
  assertEquals([b.reason, b.long], ["rpd", true]);
  // Once the wait is over, calls go again.
  await q(`update gemini_backoff set until = now() - interval '1 second'`);
  assertEquals((await reserve()).allowed, true);
  // A silly wait is held to 25 hours.
  await q(`select note_gemini_limit($1, 99999999, 'rpd')`, [M]);
  const [c] = await q(`select until < now() + interval '25 hours 1 minute' as capped from gemini_backoff where model = $1`, [M]);
  assertEquals(c.capped, true);
});

Deno.test("each model has its own count", async () => {
  const { reserve, past } = await db();
  await past(12, "5 seconds", 3000, "gemini-other");
  assertEquals((await reserve()).allowed, true);
});

Deno.test("old rows are cleared as calls come in", async () => {
  const { q, reserve, past } = await db();
  await past(5, "3 days");
  await reserve();
  assertEquals((await q(`select count(*)::int n from gemini_calls`))[0].n, 1);
});

Deno.test("service role only: no client can read the tables or call the functions", async () => {
  const { q } = await db();
  const fns = [
    "reserve_gemini_call(text, integer, integer, integer, integer)",
    "finish_gemini_call(bigint, integer)",
    "note_gemini_limit(text, integer, text)",
  ];
  for (const fn of fns) {
    const [r] = await q<Record<string, boolean>>(
      `select has_function_privilege('anon', $1, 'EXECUTE') a,
              has_function_privilege('authenticated', $1, 'EXECUTE') b,
              has_function_privilege('service_role', $1, 'EXECUTE') c`,
      [fn],
    );
    assertEquals(r, { a: false, b: false, c: true }, fn);
  }
  for (const t of ["gemini_calls", "gemini_backoff"]) {
    const [r] = await q<Record<string, boolean>>(
      `select has_table_privilege('anon', $1, 'SELECT') a, has_table_privilege('authenticated', $1, 'SELECT') b`,
      [t],
    );
    assertEquals(r, { a: false, b: false }, t);
  }
});
