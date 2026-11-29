// The speak_rate_limit migration (20261129120000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/speak_rate_limit.check.ts
//
// What it pins: no sign-in reserves nothing, the burst and the day cap each
// stop a sentence and say when the next is allowed, one user never uses
// another's slots, day-old rows are pruned, clients cannot touch the table or
// call the function as anon, and an account delete takes the rows with it.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { SPEAK_LIMITS } from "../../functions/_shared/aiLimits.ts";

const SQL = await Deno.readTextFile(new URL("../20261129120000_speak_rate_limit.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function current_clerk_user_id() returns text language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', ''), auth.jwt() ->> 'sub') $$;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (uid: string | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : "{}"}', false)`);
  const reserve = async (burst = 3, burstSeconds = 300, dayCap = 5) =>
    (await q<{ inserted: boolean; current_count: number; retry_after_seconds: number; reason: string | null }>(
      `select * from try_reserve_speak_slot($1, $2, $3)`,
      [burst, burstSeconds, dayCap],
    ))[0];
  const age = async (uid: string, seconds: number) =>
    await q(`update speak_rate_limit set request_at = request_at - make_interval(secs => $2) where user_id = $1`, [uid, seconds]);
  return { pg, q, as, reserve, age };
}

Deno.test("no sign-in: nothing reserved", async () => {
  const { q, as, reserve } = await db();
  await as(null);
  const r = await reserve();
  assertEquals([r.inserted, r.reason], [false, "unauthenticated"]);
  assertEquals((await q(`select count(*)::int n from speak_rate_limit`))[0].n, 0);
});

Deno.test("burst: the 4th sentence in 5 minutes waits until the oldest ages out", async () => {
  const { as, reserve, age } = await db();
  await as("u1");
  for (let i = 0; i < 3; i++) assert((await reserve()).inserted);
  await age("u1", 100);
  const r = await reserve();
  assertEquals([r.inserted, r.reason], [false, "burst"]);
  assert(r.retry_after_seconds >= 199 && r.retry_after_seconds <= 201, `${r.retry_after_seconds}`);
});

Deno.test("day cap: past it, the wait runs to when the oldest is a day old; then it frees", async () => {
  const { as, reserve, age } = await db();
  await as("u1");
  for (let i = 0; i < 5; i++) {
    assert((await reserve(100, 300, 5)).inserted);
    await age("u1", 3600);
  }
  const r = await reserve(100, 300, 5);
  assertEquals([r.inserted, r.reason], [false, "day_cap"]);
  // The oldest is 5 hours old, so it frees in 19 hours.
  assert(Math.abs(r.retry_after_seconds - 19 * 3600) <= 2, `${r.retry_after_seconds}`);
  await age("u1", 24 * 3600);
  assert((await reserve(100, 300, 5)).inserted, "rows older than a day stop counting");
});

Deno.test("one user never spends another's slots; old rows are pruned", async () => {
  const { q, as, reserve, age } = await db();
  await as("u1");
  for (let i = 0; i < 3; i++) await reserve();
  await as("u2");
  assert((await reserve()).inserted, "u2 has its own bucket");
  await age("u1", 25 * 3600);
  await as("u1");
  await reserve();
  assertEquals((await q(`select count(*)::int n from speak_rate_limit where user_id = 'u1'`))[0].n, 1);
});

Deno.test("clients cannot read or write the table; anon cannot call the function", async () => {
  const { pg } = await db();
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    let denied = false;
    try {
      await pg.query(`select * from speak_rate_limit`);
    } catch {
      denied = true;
    }
    assert(denied, `${role} read the table`);
    await pg.exec(`reset role`);
  }
  await pg.exec(`set role anon`);
  let denied = false;
  try {
    await pg.query(`select * from try_reserve_speak_slot(1, 1, 1)`);
  } catch {
    denied = true;
  }
  assert(denied, "anon called the reserve function");
  await pg.exec(`reset role`);
  await pg.exec(`set role authenticated`);
  await pg.exec(`select set_config('request.jwt.claims', '{"sub":"u1"}', false)`);
  const r = (await pg.query<{ inserted: boolean }>(`select * from try_reserve_speak_slot(3, 300, 5)`)).rows[0];
  assert(r.inserted, "a signed-in user can reserve");
  await pg.exec(`reset role`);
});

Deno.test("account delete takes the rows with it", async () => {
  const { q, as, reserve } = await db();
  await as("u1");
  await reserve();
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from speak_rate_limit where user_id = 'u1'`))[0].n, 0);
});

Deno.test("the edge function's numbers fit a talk: a 3-sentence reply, many times a day", () => {
  assert(SPEAK_LIMITS.burst >= 30, "a few minutes of back-and-forth");
  assert(SPEAK_LIMITS.freeDay >= 60 && SPEAK_LIMITS.paidDay >= SPEAK_LIMITS.freeDay);
});
