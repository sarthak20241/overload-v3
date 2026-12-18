// The user_inputs migration (20261213150000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/user_inputs.check.ts
//
// What it pins: one row per thing said, whoever writes first; a broken copy
// never stops the message or the profile save; profile answers keep their old
// text and date; a visitor's words move to their own account only; nothing is
// readable from the app; all of it goes with the account.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261213150000_user_inputs.sql", import.meta.url));
const T = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const PHONE = "abcdef12-3456-4789-8abc-def012345678";

async function db(before = "") {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema private;
    create function public.current_clerk_user_id() returns text language sql stable as
      $$ select nullif(current_setting('test.uid', true), '') $$;
    create table public.user_profiles (clerk_user_id text primary key, injury_notes text, training_preferences text,
      session_minutes int, diet_preference text, goals text[], experience_level text, xp int, created_at timestamptz default now());
    create table public.coach_traces (id uuid primary key, user_id text, request_at timestamptz not null default now(),
      mode text, status text, retrieval_status text, user_message text, last_user_message_preview text);
    create table public.drona_word_facts (user_id text, kind text, source_id text, day date, context text, text text);
    insert into user_profiles (clerk_user_id) values ('u1'), ('u2');
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    ${before}`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <R = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<R>(s, p)).rows;
  const rows = () => q(`select user_id, place, words from user_inputs order by id`);
  return { pg, q, rows };
}

Deno.test("one row per message, whichever write lands first", async () => {
  const { q, rows } = await db();
  // ai-coach first, then its trace.
  await q(`insert into user_inputs (user_id, place, words, trace_id) values ('u1', 'change_today', 'no legs', $1)`, [T(1)]);
  await q(`insert into coach_traces (id, user_id, mode, status, user_message) values ($1, 'u1', 'chat', 'success', 'no legs')`, [T(1)]);
  // Only the trace: the net keeps it, a refused one too.
  await q(`insert into coach_traces (id, user_id, mode, status, user_message) values ($1, 'u1', 'chat', 'unauthorized', 'knee hurts')`, [T(2)]);
  // No mode is the food box. No words or no account is no row.
  await q(`insert into coach_traces (id, user_id, status, user_message) values ($1, 'u2', 'success', '2 eggs')`, [T(3)]);
  await q(`insert into coach_traces (id, user_id, status, user_message) values ($1, 'u2', 'success', '  '), ($2, null, 'unauthorized', 'x')`, [T(4), T(5)]);
  assertEquals(await rows(), [
    { user_id: "u1", place: "change_today", words: "no legs" },
    { user_id: "u1", place: "chat", words: "knee hurts" },
    { user_id: "u2", place: "food", words: "2 eggs" },
  ]);
});

Deno.test("a broken copy never stops the message or the profile save", async () => {
  const { pg, q } = await db();
  await pg.exec(`alter table user_inputs add constraint broken check (words <> 'boom')`);
  await q(`insert into coach_traces (id, user_id, status, user_message) values ($1, 'u1', 'success', 'boom')`, [T(1)]);
  await q(`update user_profiles set injury_notes = 'boom' where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from coach_traces`))[0].n, 1);
  assertEquals((await q(`select injury_notes v from user_profiles where clerk_user_id = 'u1'`))[0].v, "boom");
});

Deno.test("a profile answer keeps its old text, also one older than this table; other columns are not logged", async () => {
  const { q, rows } = await db(`insert into user_profiles (clerk_user_id, injury_notes, created_at) values ('old', 'bad back', '2026-05-01');`);
  await q(`update user_profiles set injury_notes = 'back is fine now' where clerk_user_id = 'old'`);
  await q(`update user_profiles set injury_notes = 'back again' where clerk_user_id = 'old'`);
  assertEquals((await q(`select words, said_at::date::text d from user_inputs order by id`)).map((r) => [r.words, r.d === "2026-05-01"]), [["bad back", true], ["back is fine now", false], ["back again", false]]);
  await q(`delete from user_inputs`);
  await q(`update user_profiles set injury_notes = 'knee' where clerk_user_id = 'u1'`);
  await q(`update user_profiles set injury_notes = 'knee and back', xp = 5 where clerk_user_id = 'u1'`);
  await q(`update user_profiles set xp = 6 where clerk_user_id = 'u1'`);
  await q(`update user_profiles set session_minutes = 45 where clerk_user_id = 'u1'`);
  await q(`insert into user_profiles (clerk_user_id, training_preferences) values ('u3', 'home only')`);
  await q(`update user_profiles set injury_notes = '' where clerk_user_id = 'u1'`);
  assertEquals(await rows(), [
    { user_id: "u1", place: "profile.injury_notes", words: "knee" },
    { user_id: "u1", place: "profile.injury_notes", words: "knee and back" },
    { user_id: "u1", place: "profile.session_minutes", words: "45" },
    { user_id: "u3", place: "profile.training_preferences", words: "home only" },
    { user_id: "u1", place: "profile.injury_notes", words: "(cleared)" },
  ]);
});

Deno.test("a visitor's words move to the account that signs up on that phone, once", async () => {
  const { q, rows } = await db();
  const add = (user: string, words: string, at = "now()") => q(`insert into user_inputs (user_id, place, words, said_at) values ($1, 'onboarding_edit', $2, ${at})`, [user, words]);
  await add(`anon:${PHONE.slice(0, 12)}`, "no running");
  await add(`anon:${PHONE.slice(0, 12)}`, "old visitor", "now() - interval '8 days'");
  await add("anon:999999999999", "someone else");
  const claim = async (uid: string, device: string | null) => {
    await q(`select set_config('test.uid', $1, false)`, [uid]);
    return (await q(`select claim_visitor_inputs($1) n`, [device]))[0].n;
  };
  assertEquals(await claim("", PHONE), 0, "not signed in");
  assertEquals(await claim("u1", PHONE.slice(0, 12)), 0, "part of an id is not enough");
  assertEquals(await claim("u1", "%"), 0);
  assertEquals(await claim("u1", null), 0);
  assertEquals(await claim("u1", PHONE), 1);
  assertEquals(await claim("u2", PHONE), 0, "moves once");
  assertEquals((await rows()).map((r) => r.user_id), ["u1", `anon:${PHONE.slice(0, 12)}`, "anon:999999999999"]);
});

Deno.test("the app cannot read or write it, and only a signed-in person can claim", async () => {
  const { pg } = await db();
  for (const role of ["anon", "authenticated"]) {
    await pg.exec(`set role ${role}`);
    await assertRejects(() => pg.query(`select * from user_inputs`), Error, "permission denied");
    await assertRejects(() => pg.query(`insert into user_inputs (user_id, place, words) values ('u1', 'chat', 'x')`), Error, "permission denied");
    if (role === "anon") await assertRejects(() => pg.query(`select claim_visitor_inputs('x')`), Error, "permission denied");
    else assertEquals((await pg.query(`select claim_visitor_inputs('x')`)).rows.length, 1);
    await pg.exec(`reset role`);
  }
  await pg.exec(`set role service_role`);
  await pg.query(`insert into user_inputs (user_id, place, words) values ('u1', 'chat', 'x')`);
});

Deno.test("all of it goes with the account", async () => {
  const { q, rows } = await db();
  await q(`insert into user_inputs (user_id, place, words) values ('u1', 'chat', 'a'), ('u2', 'chat', 'b')`);
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await rows()).map((r) => r.user_id), ["u2"]);
});

Deno.test("today's words are copied in: full text, else the preview, then older chats; a deleted account stays gone", async () => {
  const { q, rows } = await db(`
    insert into coach_traces (id, user_id, mode, user_message, last_user_message_preview) values
      ('${T(1)}', 'u1', 'refine_plan', 'the whole message', 'the whole'),
      ('${T(2)}', 'u1', 'chat', null, 'only a preview'),
      ('${T(3)}', 'gone', 'chat', 'deleted account', null);
    insert into drona_word_facts values
      ('u1', 'chat_message', '${T(2)}', '2026-11-01', 'chat', 'only a preview'),
      ('u1', 'chat_message', '${T(4)}', '2026-07-01', 'chat', 'from July'),
      ('u1', 'workout_note', '${T(5)}', '2026-07-01', 'Push', 'a note'),
      ('gone', 'chat_message', '${T(6)}', '2026-07-01', 'chat', 'deleted');`);
  const got = await rows();
  assertEquals(new Set(got.map((r) => `${r.place}: ${r.words}`)), new Set(["refine_plan: the whole message", "chat: only a preview", "chat: from July"]));
  assertEquals(got.length, 3);
  assert((await q(`select said_at::date::text d from user_inputs where words = 'from July'`))[0].d === "2026-07-01");
});
