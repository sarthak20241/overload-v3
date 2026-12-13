// The drona_day_plans migration (20261213180000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/drona_day_plans.check.ts

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261213180000_drona_day_plans.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create schema private; create table private.runtime_config (key text primary key, value text);
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
    create table public.planned_days (user_id text, day date, source text not null default 'coach' constraint planned_days_source_check check (source in ('coach')));
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  await pg.exec(`
    insert into drona_week_plans (user_id, made_on, ends_on, program, plan) values ('u1', '2026-06-08', '2026-06-14', 'p', '{}'), ('u2', '2026-06-08', '2026-06-14', 'p', '{}');
    insert into drona_today_people (user_id) values ('u1'), ('u2');
    insert into drona_day_plans (user_id, day, week_id, plan) values ('u1', '2026-06-08', 1, '{}'), ('u2', '2026-06-08', 2, '{}');`);
  return pg;
}

Deno.test("one decision a day, and only the server can read or write", async () => {
  const pg = await db();
  await assertRejects(() => pg.query(`insert into drona_day_plans (user_id, day, week_id, plan) values ('u1', '2026-06-08', 1, '{}')`));
  for (const role of ["anon", "authenticated"]) {
    for (const t of ["drona_week_plans", "drona_day_plans", "drona_today_people"]) {
      await pg.exec(`set role ${role}`);
      await assertRejects(() => pg.query(`select * from ${t}`), Error, "permission denied");
      await pg.exec("reset role");
    }
  }
  await pg.exec("set role service_role");
  assertEquals((await pg.query(`select * from drona_day_plans`)).rows.length, 2);
});

Deno.test("plans go with the account, and nobody else's do", async () => {
  const pg = await db();
  await pg.exec(`delete from user_profiles where clerk_user_id = 'u1'`);
  const left = async (t: string) => (await pg.query<{ user_id: string }>(`select user_id from ${t}`)).rows.map((r) => r.user_id);
  assertEquals([await left("drona_week_plans"), await left("drona_day_plans"), await left("drona_today_people")], [["u2"], ["u2"], ["u2"]]);
});

Deno.test("the run's secret: the stored one only, and the app cannot ask", async () => {
  const pg = await db();
  const ok = async (s: string | null) => (await pg.query<{ ok: boolean }>(`select drona_today_cron_ok($1) ok`, [s])).rows[0].ok;
  const secret = "s".repeat(40);
  assertEquals([await ok(secret), await ok(null)], [false, false]);
  await pg.query(`insert into private.runtime_config values ('drona_today_cron_secret', $1)`, [secret]);
  assertEquals([await ok(secret), await ok("s".repeat(39))], [true, false]);
  await pg.exec("set role authenticated");
  await assertRejects(() => pg.query(`select drona_today_cron_ok('x')`), Error, "permission denied");
});

Deno.test("a planned day may be Drona's own", async () => {
  const pg = await db();
  await pg.query(`insert into planned_days values ('u1', '2026-06-08', 'drona'), ('u1', '2026-06-09', 'coach')`);
  await assertRejects(() => pg.query(`insert into planned_days values ('u1', '2026-06-10', 'x')`));
});
