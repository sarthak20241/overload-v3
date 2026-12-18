// The open_connect migration (20261130090000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/open_connect.check.ts
//
// What it pins: a flag we set by hand opens the Connect screen once. The app's
// take_connect_open() answers true one time for the signed-in account only,
// then false, and never touches another account's flag.

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261130090000_open_connect.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (uid: string | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
  const take = async () => (await q(`select take_connect_open() v`))[0].v;
  return { q, as, take };
}

Deno.test("a new column is off for everyone", async () => {
  const { q } = await db();
  assertEquals(await q(`select clerk_user_id, open_connect_pending from user_profiles order by 1`), [
    { clerk_user_id: "u1", open_connect_pending: false },
    { clerk_user_id: "u2", open_connect_pending: false },
  ]);
});

Deno.test("take: true once for the flagged account, then false", async () => {
  const { q, as, take } = await db();
  await q(`update user_profiles set open_connect_pending = true where clerk_user_id = 'u1'`);
  await as("u1");
  assertEquals(await take(), true);
  assertEquals(await take(), false);
  assertEquals((await q(`select open_connect_pending v from user_profiles where clerk_user_id = 'u1'`))[0].v, false);
});

Deno.test("take: another account or no sign-in never reads or clears the flag", async () => {
  const { q, as, take } = await db();
  await q(`update user_profiles set open_connect_pending = true where clerk_user_id = 'u1'`);
  await as("u2");
  assertEquals(await take(), false);
  await as(null);
  assertEquals(await take(), false);
  assertEquals((await q(`select open_connect_pending v from user_profiles where clerk_user_id = 'u1'`))[0].v, true);
});
