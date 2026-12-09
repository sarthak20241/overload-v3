// The planned_days migration (20261209120000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/planned_days.check.ts
//
// What it pins: the app can read its own planned days and write none (only the
// daily-suggestion function, as service_role, writes); a session needs its
// routine and a rest has none; a deleted routine or account takes its days.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261209120000_planned_days.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function public.current_clerk_user_id() returns text language sql stable as
      $$ select auth.jwt() ->> 'sub' $$;
    create table public.user_profiles (clerk_user_id text primary key);
    create table public.routines (id uuid primary key default gen_random_uuid(), user_id text, name text);
    insert into user_profiles values ('u1'), ('u2');
    insert into routines (id, user_id, name) values
      ('00000000-0000-0000-0000-0000000000a1', 'u1', 'Push'),
      ('00000000-0000-0000-0000-0000000000a2', 'u1', 'Pull');
    -- As on Supabase: every new public table starts granted to the app roles.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated, service_role;
    grant execute on function public.current_clerk_user_id() to anon, authenticated, service_role;
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (role: "authenticated" | "service_role" | "postgres", uid: string | null = null) => {
    await pg.exec(`reset role; select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
    if (role !== "postgres") await pg.exec(`set role ${role}`);
  };
  return { q, as };
}

const PUSH = "00000000-0000-0000-0000-0000000000a1";
const PULL = "00000000-0000-0000-0000-0000000000a2";

Deno.test("the function's role writes; a user reads only their own days and writes none", async () => {
  const { q, as } = await db();
  await as("service_role");
  await q(`insert into planned_days (user_id, day, kind, routine_id) values
    ('u1', '2026-12-09', 'rest', null), ('u1', '2026-12-10', 'session', $1), ('u2', '2026-12-09', 'rest', null)`, [PULL]);
  await as("authenticated", "u1");
  assertEquals((await q(`select day::text, kind from planned_days order by day`)).map((r) => `${r.day} ${r.kind}`), [
    "2026-12-09 rest",
    "2026-12-10 session",
  ]);
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind) values ('u1', '2026-12-11', 'rest')`));
  await assertRejects(() => q(`update planned_days set kind = 'rest'`));
  await assertRejects(() => q(`delete from planned_days`));
  await as("authenticated", null);
  assertEquals((await q(`select * from planned_days`)).length, 0);
});

Deno.test("a session names its routine, a rest names none, one row per day", async () => {
  const { q, as } = await db();
  await as("service_role");
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind) values ('u1', '2026-12-09', 'session')`));
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind, routine_id) values ('u1', '2026-12-09', 'rest', $1)`, [PUSH]));
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind) values ('u1', '2026-12-09', 'skip')`));
  await q(`insert into planned_days (user_id, day, kind) values ('u1', '2026-12-09', 'rest')`);
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind) values ('u1', '2026-12-09', 'rest')`));
  // The function's upsert replaces the day.
  await q(`insert into planned_days (user_id, day, kind, routine_id) values ('u1', '2026-12-09', 'session', $1)
           on conflict (user_id, day) do update set kind = excluded.kind, routine_id = excluded.routine_id`, [PUSH]);
  assertEquals((await q(`select kind from planned_days`))[0].kind, "session");
});

Deno.test("a deleted routine takes its planned days; a deleted account takes them all", async () => {
  const { q, as } = await db();
  await as("service_role");
  await q(`insert into planned_days (user_id, day, kind, routine_id) values ('u1', '2026-12-10', 'session', $1), ('u1', '2026-12-11', 'session', $2)`, [PUSH, PULL]);
  await q(`insert into planned_days (user_id, day, kind) values ('u1', '2026-12-12', 'rest')`);
  await as("postgres");
  await q(`delete from routines where id = $1`, [PUSH]);
  assertEquals((await q(`select day::text from planned_days order by day`)).map((r) => r.day), ["2026-12-11", "2026-12-12"]);
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select * from planned_days`)).length, 0);
});

Deno.test("a day's own workout: with or without a routine; a rest holds none; size capped", async () => {
  const { q, as } = await db();
  await as("service_role");
  const w = JSON.stringify({ name: "Hotel gym", exercises: [{ name: "Push-Up", sets: 3 }] });
  await q(`insert into planned_days (user_id, day, kind, workout) values ('u1', '2026-12-09', 'session', $1::jsonb)`, [w]);
  await q(`insert into planned_days (user_id, day, kind, routine_id, workout) values ('u1', '2026-12-10', 'session', $1, $2::jsonb)`, [PUSH, w]);
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind, workout) values ('u1', '2026-12-11', 'rest', $1::jsonb)`, [w]));
  const huge = JSON.stringify({ name: "x", notes: "y".repeat(25000) });
  await assertRejects(() => q(`insert into planned_days (user_id, day, kind, workout) values ('u1', '2026-12-12', 'session', $1::jsonb)`, [huge]));
  assertEquals((await q(`select workout->>'name' n from planned_days order by day`)).map((r) => r.n), ["Hotel gym", "Hotel gym"]);
});
