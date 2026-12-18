// The admin_pro_people migration (20261204100000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/admin_pro_people.check.ts
//
// What it pins: only an admin reads (a NULL is_admin() is a no), only people
// who are Pro right now, admin accounts left out, newest Pro first, and the
// anon role cannot even call it.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261204100000_admin_pro_people.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function auth.role() returns text language sql stable as
      $$ select auth.jwt()->>'role' $$;
    create table admin_users (clerk_user_id text primary key);
    insert into admin_users values ('admin1');
    -- As live: NULL, not false, when there is no role claim and no sub.
    create function is_admin() returns boolean language sql stable security definer set search_path = public as
      $$ select auth.role() = 'service_role' or exists (select 1 from admin_users where clerk_user_id = auth.jwt()->>'sub') $$;
    create table user_profiles (clerk_user_id text primary key, name text not null, email text not null,
      tier text not null default 'free', tier_started_at timestamptz, tier_expires_at timestamptz,
      purchase_provider text, created_at timestamptz not null default now());
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated, service_role;
    grant execute on function auth.role() to anon, authenticated, service_role;
    insert into user_profiles (clerk_user_id, name, email, tier, tier_started_at, tier_expires_at, purchase_provider) values
      ('paid_old',  'Old',     'o@x.com', 'annual',  now() - interval '60 days', now() + interval '300 days', 'apple'),
      ('paid_new',  'New',     'n@x.com', 'monthly', now() - interval '2 days',  now() + interval '28 days',  'google'),
      ('given',     'Given',   'g@x.com', 'annual',  now() - interval '5 days',  null,                         null),
      ('ended',     'Ended',   'e@x.com', 'monthly', now() - interval '40 days', now() - interval '10 days',  'apple'),
      ('free1',     'Free',    'f@x.com', 'free',    null,                       null,                         null),
      ('admin1',    'Owner',   'a@x.com', 'annual',  now() - interval '1 day',   null,                         null);
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string) => (await pg.query<T>(s)).rows;
  const as = async (claims: Record<string, string> | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${claims ? JSON.stringify(claims) : ""}', false)`);
  return { pg, q, as };
}

Deno.test("admin_pro_people: Pro right now only, no admins, newest first", async () => {
  const { q, as } = await db();
  await as({ sub: "admin1", role: "authenticated" });
  const rows = await q<{ clerk_user_id: string; purchase_provider: string | null }>(`select * from admin_pro_people()`);
  assertEquals(rows.map((r) => r.clerk_user_id), ["paid_new", "given", "paid_old"]);
  assertEquals(rows.map((r) => r.purchase_provider), ["google", null, "apple"]);
});

Deno.test("admin_pro_people: refuses a non-admin and a caller with no claims", async () => {
  const { q, as } = await db();
  await as({ sub: "paid_new", role: "authenticated" });
  await assertRejects(() => q(`select * from admin_pro_people()`), Error, "admin only");
  await as(null);
  await assertRejects(() => q(`select * from admin_pro_people()`), Error, "admin only");
});

Deno.test("admin_pro_people: anon cannot call it, authenticated can", async () => {
  const { q } = await db();
  const [{ anon, auth }] = await q<{ anon: boolean; auth: boolean }>(`select
    has_function_privilege('anon', 'public.admin_pro_people()', 'execute') as anon,
    has_function_privilege('authenticated', 'public.admin_pro_people()', 'execute') as auth`);
  assert(!anon, "anon must not execute");
  assert(auth, "authenticated must execute");
});
