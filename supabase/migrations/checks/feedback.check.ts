// The feedback migrations (20261213180000, 20261213190000) on PGlite. Not in CI:
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/feedback.check.ts
//
// The table below is the LIVE one on 2026-12-13, not the one migration 0030
// describes: no app_version/platform/os_version, and only an "anon all" policy,
// so every signed-in report was refused and anyone could read the table.
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const read = (f: string) => Deno.readTextFile(new URL(`../${f}`, import.meta.url));
const SQL = await read("20261213180000_feedback.sql") + await read("20261213190000_feedback_limits.sql");

Deno.test("signed-in people can send, nobody else can read, the words are kept once", async () => {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated;
    create schema private; create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select jsonb_build_object('sub', nullif(current_setting('test.uid', true), '')) $$;
    create function public.is_admin() returns boolean language sql stable as
      $$ select coalesce(current_setting('test.uid', true) = 'boss', false) $$;
    grant usage on schema auth, public to anon, authenticated;
    create table public.bug_reports (id serial primary key, user_id text, title text not null, description text,
      category text not null constraint bug_reports_category_check check (category in ('ui','data','crash','performance','other')),
      created_at timestamptz not null default now());
    alter table public.bug_reports enable row level security;
    create policy "anon all" on public.bug_reports for all to anon using (true) with check (true);
    grant all on public.bug_reports to anon, authenticated;
    grant all on sequence public.bug_reports_id_seq to anon, authenticated;
    create table public.user_inputs (user_id text, said_at timestamptz, place text, words text);`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable

  const as = async (role: string, uid: string) => {
    await pg.exec(`reset role; select set_config('test.uid', '${uid}', false); set role ${role};`);
  };
  const count = async () => (await pg.query<{ n: number }>(`select count(*)::int n from bug_reports`)).rows[0].n;

  await as("authenticated", "u1");
  // The new app, then an old one (separate title, no source).
  await pg.exec(`insert into bug_reports (user_id, title, description, category, source, app_version, platform, os_version)
    values ('u1', 'Add a timer', E'Add a timer\nfor planks', 'idea', 'prompt', '1.0.7', 'ios', '26')`);
  await pg.exec(`insert into bug_reports (user_id, title, description, category, app_version, platform, os_version)
    values ('u1', 'Crash', 'on save', 'crash', '1.0.6', 'android', '15')`);
  await assertRejects(() => pg.exec(`insert into bug_reports (user_id, title, category) values ('u2', 'x', 'other')`));
  await assertRejects(() => pg.exec(`insert into bug_reports (user_id, title, category) values ('u1', 'x', 'nope')`));
  await assertRejects(() => pg.exec(`delete from bug_reports`));
  await assertRejects(() => pg.query(`insert into bug_reports (user_id, title, category) values ('u1', $1, 'other')`, ['x'.repeat(201)]));
  await assertRejects(() => pg.query(`insert into bug_reports (user_id, title, description, category) values ('u1', 'x', $1, 'other')`, ['x'.repeat(2001)]));
  assertEquals(await count(), 2);

  await as("authenticated", "u2");
  assertEquals(await count(), 0);
  await as("authenticated", "boss");
  assertEquals(await count(), 2);
  await as("anon", "");
  await assertRejects(() => pg.query(`select * from bug_reports`));
  await pg.exec(`insert into bug_reports (title, category) values ('guest', 'other')`);

  await pg.exec(`reset role`);
  const rows = (await pg.query<{ words: string }>(`select words from user_inputs where place = 'feedback' order by words`)).rows;
  assertEquals(rows.map((r) => r.words), ["Add a timer\nfor planks", "Crash\non save"]);
});
