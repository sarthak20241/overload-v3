// The admin_activity migration (20261201100000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/admin_activity.check.ts
//
// What it pins: only an admin reads (a NULL is_admin() is a no), one person's
// rows only, only inside the time bound, the bound is capped, and the anon
// role cannot even call the functions.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261201100000_admin_activity.sql", import.meta.url));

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
    -- As live (0023): NULL, not false, when there is no role claim and no sub.
    create function is_admin() returns boolean language sql stable security definer set search_path = public as
      $$ select auth.role() = 'service_role' or exists (select 1 from admin_users where clerk_user_id = auth.jwt()->>'sub') $$;
    create table user_profiles (clerk_user_id text primary key, name text not null, email text not null,
      tier text not null default 'free', connect_plan text, tier_expires_at timestamptz,
      created_at timestamptz not null default now());
    create table meals (id uuid primary key default gen_random_uuid(), user_id text not null,
      logged_at timestamptz not null, meal_type text not null, created_at timestamptz not null);
    create table meal_entries (id uuid primary key default gen_random_uuid(), meal_id uuid not null,
      food_name text not null, quantity numeric not null, serving_unit text not null, kcal numeric not null,
      protein_g numeric not null, "position" integer not null, logged_via text, tier text, origin text,
      created_at timestamptz);
    create table workouts (id uuid primary key default gen_random_uuid(), user_id text not null, name text not null,
      source text, started_at timestamptz not null, finished_at timestamptz, duration_seconds int, total_volume_kg numeric);
    create table exercises (id uuid primary key default gen_random_uuid(), name text not null);
    create table workout_sets (id uuid primary key default gen_random_uuid(), workout_id uuid not null,
      exercise_id uuid not null, completed boolean not null, "order" int not null);
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated, service_role;
    grant execute on function auth.role() to anon, authenticated, service_role;
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (claims: Record<string, string> | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${claims ? JSON.stringify(claims) : ""}', false)`);

  await q(`insert into user_profiles (clerk_user_id, name, email, tier, created_at) values
    ('u1', 'Asha', 'a@x.com', 'pro', '2026-11-30T10:00:00Z'),
    ('u2', 'Ben', 'b@x.com', 'free', '2026-12-01T09:00:00Z')`);
  const meal = async (user: string, at: string, foods: [string, number][]) => {
    const id = (await q(`insert into meals (user_id, logged_at, meal_type, created_at) values ($1, $2, 'lunch', $2) returning id`, [user, at]))[0].id;
    for (const [i, [name, kcal]] of foods.entries()) {
      await q(`insert into meal_entries (meal_id, food_name, quantity, serving_unit, kcal, protein_g, "position", logged_via, created_at)
        values ($1, $2, 1, 'g', $3, 10, $4, 'ai', $5)`, [id, name, kcal, i, at]);
    }
  };
  await meal("u1", "2026-12-01T06:00:00Z", [["Dal", 240.4], ["Rice", 300]]);
  await meal("u1", "2026-11-30T06:00:00Z", [["Yesterday toast", 120]]);
  await meal("u2", "2026-12-01T06:00:00Z", [["Someone else's pizza", 800]]);
  const bench = (await q(`insert into exercises (name) values ('Bench Press') returning id`))[0].id;
  const row = (await q(`insert into exercises (name) values ('Row') returning id`))[0].id;
  const w = (await q(`insert into workouts (user_id, name, source, started_at, finished_at, duration_seconds, total_volume_kg)
    values ('u1', 'Push', 'app', '2026-12-01T12:00:00Z', '2026-12-01T12:52:00Z', 3120, 4200.4) returning id`))[0].id;
  for (const [ex, ord, done] of [[row, 3, true], [bench, 0, true], [bench, 1, true], [bench, 2, false]] as const) {
    await q(`insert into workout_sets (workout_id, exercise_id, completed, "order") values ($1, $2, $3, $4)`, [w, ex, done, ord]);
  }
  await q(`insert into workouts (user_id, name, started_at) values ('u2', 'Not mine', '2026-12-01T12:00:00Z')`);
  return { pg, q, as };
}

const DAY = ["u1", "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z"];
const activity = `select admin_user_activity($1, $2::timestamptz, $3::timestamptz) v`;

Deno.test("only an admin reads; a NULL is_admin() is a no", async () => {
  const { q, as } = await db();
  await as(null); // no claims at all: is_admin() is NULL
  assertEquals((await q(`select is_admin() v`))[0].v, null);
  await assertRejects(() => q(activity, DAY), Error, "admin only");
  await assertRejects(() => q(`select * from admin_user_profiles(array['u1'])`), Error, "admin only");
  await assertRejects(() => q(`select admin_signup_count(now() - interval '1 day', now())`), Error, "admin only");
  await as({ sub: "u1", role: "authenticated" }); // a signed-in user, not an admin
  await assertRejects(() => q(activity, DAY), Error, "admin only");
  await as({ sub: "admin1", role: "authenticated" });
  assert((await q(activity, DAY))[0].v);
  await as({ role: "service_role" });
  assert((await q(activity, DAY))[0].v);
});

Deno.test("one person, one day: their foods and workouts, nobody else's", async () => {
  const { q, as } = await db();
  await as({ sub: "admin1", role: "authenticated" });
  const v = (await q(activity, DAY))[0].v;
  assertEquals(v.foods.map((f: any) => [f.food_name, f.kcal]), [["Dal", 240], ["Rice", 300]]);
  assertEquals(v.workouts.length, 1);
  const wk = v.workouts[0];
  assertEquals([wk.name, wk.duration_seconds, wk.total_volume_kg], ["Push", 3120, 4200]);
  // Exercises in the order they were done, with sets and done sets.
  assertEquals(wk.exercises, [{ name: "Bench Press", sets: 3, done: 2 }, { name: "Row", sets: 1, done: 1 }]);
  // The day before is outside the bound.
  const before = (await q(activity, ["u1", "2026-11-30T00:00:00Z", "2026-12-01T00:00:00Z"]))[0].v;
  assertEquals(before.foods.map((f: any) => f.food_name), ["Yesterday toast"]);
  assertEquals(before.workouts, []);
  // Nobody: empty lists, not an error.
  assertEquals((await q(activity, ["nobody", DAY[1], DAY[2]]))[0].v, { foods: [], workouts: [] });
});

Deno.test("the time bound is required and capped", async () => {
  const { q, as } = await db();
  await as({ sub: "admin1", role: "authenticated" });
  await assertRejects(() => q(activity, ["u1", null, DAY[2]]), Error, "bad range");
  await assertRejects(() => q(activity, ["u1", DAY[2], DAY[1]]), Error, "bad range");
  await assertRejects(() => q(activity, ["u1", "2026-10-01T00:00:00Z", "2026-12-01T00:00:00Z"]), Error, "bad range");
  await q(activity, ["u1", "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z"]); // a month is fine
  await assertRejects(() => q(`select admin_signup_count('2025-01-01', '2026-12-01')`), Error, "bad range");
  await assertRejects(() => q(`select * from admin_user_profiles(null)`), Error, "too many ids");
  const many = Array.from({ length: 1001 }, (_, i) => `u${i}`);
  await assertRejects(() => q(`select * from admin_user_profiles($1)`, [many]), Error, "too many ids");
});

Deno.test("profiles and sign-up count", async () => {
  const { q, as } = await db();
  await as({ sub: "admin1", role: "authenticated" });
  const rows = await q(`select clerk_user_id, name, tier from admin_user_profiles(array['u1', 'zz']) order by 1`);
  assertEquals(rows, [{ clerk_user_id: "u1", name: "Asha", tier: "pro" }]);
  assertEquals(Number((await q(`select admin_signup_count('2026-12-01', '2026-12-02') v`))[0].v), 1);
  assertEquals(Number((await q(`select admin_signup_count('2026-11-30', '2026-12-02') v`))[0].v), 2);
});

Deno.test("anon cannot call the functions; authenticated can", async () => {
  const { q } = await db();
  for (const fn of [
    "admin_user_activity(text, timestamptz, timestamptz)",
    "admin_user_profiles(text[])",
    "admin_signup_count(timestamptz, timestamptz)",
  ]) {
    assertEquals((await q(`select has_function_privilege('anon', 'public.${fn}', 'execute') v`))[0].v, false, fn);
    assertEquals((await q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') v`))[0].v, true, fn);
    const def = (await q(`select prosecdef from pg_proc where oid = 'public.${fn}'::regprocedure`))[0].prosecdef;
    assertEquals(def, true, `${fn} is security definer`);
  }
});
