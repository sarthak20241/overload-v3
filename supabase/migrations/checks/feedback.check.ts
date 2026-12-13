// The feedback migration (20261213180000) on PGlite. Not in CI:
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/feedback.check.ts
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261213180000_feedback.sql", import.meta.url));

Deno.test("new and old apps can write; the words are kept once", async () => {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated;
    create schema private;
    create table public.bug_reports (id serial primary key, user_id text, title text not null, description text,
      category text not null constraint bug_reports_category_check check (category in ('ui','data','crash','performance','other')),
      created_at timestamptz not null default now());
    create table public.user_inputs (user_id text, said_at timestamptz, place text, words text);`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  // The new app.
  await pg.exec(`insert into bug_reports (user_id, title, description, category, source)
    values ('u1', 'Add a timer', E'Add a timer\nfor planks', 'idea', 'prompt')`);
  // An old app: separate title, no source.
  await pg.exec(`insert into bug_reports (user_id, title, description, category) values ('u1', 'Crash', 'on save', 'crash')`);
  const rows = (await pg.query<{ words: string }>(`select words from user_inputs where place = 'feedback' order by words`)).rows;
  assertEquals(rows.map((r) => r.words), ["Add a timer\nfor planks", "Crash\non save"]);
  await assertRejects(() => pg.exec(`insert into bug_reports (title, category) values ('x', 'nope')`));
});
