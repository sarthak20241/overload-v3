// The form_pictures migration (20261212150000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/form_pictures.check.ts
//
// What it pins: no sign-in reserves nothing, the burst and the day cap each
// stop a picture, one user never spends another's slots, a day-old row stops
// counting, clients cannot touch the table or call the function as anon, an
// account delete takes the rows, and no policy opens the bucket to listing.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261212150000_form_pictures.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text);
    create function current_clerk_user_id() returns text language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub' $$;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
    create table public.server_tool_pricing (provider text, tool text, metadata_key text, unit_usd numeric, unit text,
      updated_at timestamptz default now(), primary key (provider, tool));
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (uid: string | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
  const reserve = async (burst = 3, burstSeconds = 600, dayCap = 8) =>
    (await q<{ inserted: boolean; reason: string | null }>(`select * from try_reserve_form_picture($1, $2, $3)`, [burst, burstSeconds, dayCap]))[0];
  const age = async (uid: string, seconds: number) =>
    await q(`update form_picture_usage set request_at = request_at - make_interval(secs => $2) where user_id = $1`, [uid, seconds]);
  return { pg, q, as, reserve, age };
}

Deno.test("no sign-in: nothing reserved", async () => {
  const { q, as, reserve } = await db();
  await as(null);
  assertEquals(await reserve(), { inserted: false, reason: "unauthenticated" });
  assertEquals((await q(`select count(*)::int n from form_picture_usage`))[0].n, 0);
});

Deno.test("burst, then day cap, then a day later it frees; another user has their own", async () => {
  const { as, reserve, age } = await db();
  await as("u1");
  assert((await reserve(1, 600, 2)).inserted);
  assertEquals(await reserve(1, 600, 2), { inserted: false, reason: "burst" });
  await age("u1", 601);
  assert((await reserve(1, 600, 2)).inserted);
  await age("u1", 601);
  assertEquals(await reserve(1, 600, 2), { inserted: false, reason: "day_cap" });
  await as("u2");
  assert((await reserve(1, 600, 2)).inserted);
  await as("u1");
  await age("u1", 24 * 3600);
  assert((await reserve(1, 600, 2)).inserted);
});

Deno.test("clients cannot touch the table; anon cannot call; a signed-in user can", async () => {
  const { pg, as, reserve } = await db();
  const denied = async (sql: string) => {
    try { await pg.query(sql); return false; } catch { return true; }
  };
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    assert(await denied(`select * from form_picture_usage`), role);
    await pg.exec(`reset role`);
  }
  await pg.exec(`set role anon`);
  assert(await denied(`select * from try_reserve_form_picture(1, 1, 1)`));
  await pg.exec(`reset role`);
  await as("u1");
  await pg.exec(`set role authenticated`);
  assert((await reserve()).inserted);
  await pg.exec(`reset role`);
});

Deno.test("account delete takes the rows; the bucket is public with no policy to list it", async () => {
  const { q, as, reserve } = await db();
  await as("u1");
  await reserve();
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from form_picture_usage`))[0].n, 0);
  assertEquals((await q(`select public from storage.buckets where id = 'form-pictures'`))[0].public, true);
  assertEquals((await q(`select count(*)::int n from pg_policies where schemaname = 'storage'`))[0].n, 0);
});
