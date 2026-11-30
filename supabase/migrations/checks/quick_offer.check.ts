// The quick_offer migration (20261130120000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/quick_offer.check.ts
//
// What it pins: the paywall's 30-minute offer clock starts once per account
// and never again (a second call, a reinstall, a new phone all get the first
// time back), no sign-in starts nothing, a client cannot read, write or reset
// the table, and an account delete takes the row with it.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261130120000_quick_offer.sql", import.meta.url));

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
  const start = async () => (await q<{ t: string | null }>(`select start_quick_offer() as t`))[0].t;
  return { pg, q, as, start };
}

Deno.test("no sign-in: no clock", async () => {
  const { q, as, start } = await db();
  await as(null);
  assertEquals(await start(), null);
  assertEquals((await q(`select count(*)::int n from quick_offer_starts`))[0].n, 0);
});

Deno.test("the clock starts once per account; later calls get the first time back", async () => {
  const { q, as, start } = await db();
  await as("u1");
  const first = await start();
  assert(first, "started");
  await q(`update quick_offer_starts set started_at = started_at - interval '2 hours'`);
  const later = await start();
  assertEquals(new Date(later!).getTime(), new Date(first!).getTime() - 2 * 3600 * 1000, "never restarts");
  await as("u2");
  const other = await start();
  assert(new Date(other!).getTime() > new Date(later!).getTime(), "each account has its own clock");
});

Deno.test("clients cannot touch the table or reset the clock; anon cannot start one", async () => {
  const { pg, as, start } = await db();
  await as("u1");
  await start();
  await pg.exec(`set role authenticated`);
  await assertRejects(() => pg.query(`select * from quick_offer_starts`));
  await assertRejects(() => pg.query(`delete from quick_offer_starts`));
  await assertRejects(() => pg.query(`update quick_offer_starts set started_at = now()`));
  await pg.exec(`reset role`);
  await pg.exec(`set role anon`);
  await assertRejects(() => pg.query(`select start_quick_offer()`));
  await pg.exec(`reset role`);
});

Deno.test("account delete takes the row", async () => {
  const { q, as, start } = await db();
  await as("u1");
  await start();
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from quick_offer_starts`))[0].n, 0);
});
