// The notification switches, limits and the workout reminder read
// (20261214100000, 20261214120000, 20261214130000, 20261214140000, 20261219190000) against a real Postgres (PGlite). Not in CI: it downloads
// PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/push_prefs.check.ts

import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const file = (n: string) => Deno.readTextFile(new URL(`../${n}.sql`, import.meta.url));
const BEFORE = await Promise.all([
  "20261120120000_push_tokens", "20261121130000_push_manual_send", "20261121140000_push_targets_unknown_zone",
].map(file));
const SQL = await file("20261214100000_push_prefs");
const WEEK = (await Promise.all(["20261214120000_push_week_left", "20261214130000_push_week_sessions_only", "20261214140000_push_food_day", "20261219190000_push_cardio_left"].map(file))).join("\n");

// 18:10 in Kolkata, Friday 2026-12-18.
const NOW = "2026-12-18T12:40:00Z";
const R1 = "00000000-0000-0000-0000-0000000000a1";
const E1 = "00000000-0000-0000-0000-0000000000e1";

async function db(people = "all") {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema private;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table private.runtime_config (key text primary key, value text not null);
    create table public.user_profiles (
      clerk_user_id text primary key, timezone text, created_at timestamptz not null default '2026-10-01', tier text default 'free',
      tier_expires_at timestamptz, connect_plan text, connect_expires_at timestamptz, unit_prefs jsonb, weekly_target_sessions int);
    create table coach_programs (id uuid primary key, user_id text, status text, start_date date, created_at timestamptz default now());
    create table coach_program_phases (id uuid primary key, program_id uuid, seq int, duration_weeks int, start_offset_weeks int, training_block jsonb, cardio_sessions_per_week int);
    create table coach_program_phase_metrics (phase_id uuid, seq int, kind text, target_value numeric);
    create table coach_trials (clerk_user_id text, expires_at timestamptz, ended_at timestamptz);
    create table meals (id uuid primary key default gen_random_uuid(), user_id text not null, logged_at timestamptz not null);
    create table meal_entries (id uuid primary key default gen_random_uuid(), meal_id uuid not null references meals(id) on delete cascade);
    create table exercises (id uuid primary key, name text, metric_type text, muscle_group text);
    create table routines (id uuid primary key, user_id text, name text);
    create table routine_exercises (routine_id uuid, exercise_id uuid, "order" int);
    create table workouts (id uuid primary key default gen_random_uuid(), user_id text, started_at timestamptz, finished_at timestamptz,
      created_at timestamptz default now(), source text);
    create table workout_sets (workout_id uuid, exercise_id uuid, weight_kg numeric, reps int, completed boolean default true, set_type text default 'normal');
    create table daily_suggestions (user_id text, day date, kind text, routine_id uuid, scheduled boolean);
    create table planned_days (user_id text, day date, kind text, routine_id uuid, workout jsonb);
    insert into user_profiles (clerk_user_id, timezone) values ('u1', 'Asia/Kolkata'), ('u2', 'Asia/Kolkata');
    insert into exercises values ('${E1}', 'Barbell Row', 'weight_reps');
    insert into routines values ('${R1}', 'u1', 'Pull A');
    insert into routine_exercises values ('${R1}', '${E1}', 0);
    insert into daily_suggestions values ('u1', '2026-12-18', 'planned', '${R1}', true);
  `);
  for (const s of BEFORE) await pg.exec(s);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  await pg.exec(WEEK);
  await pg.exec(WEEK);
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = (uid: string | null) =>
    pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
  if (people) await q(`insert into private.runtime_config values ('push_workout_people', $1)`, [people]);
  await q(`insert into push_tokens (token, user_id, platform) values ('ExponentPushToken[a]', 'u1', 'ios')`);
  const one = async (s: string, p: unknown[] = []) => (await q(s, p))[0].v;
  return {
    pg, q, as, one,
    set: (workout: boolean | null, at: string | null, food: boolean | null = null, news: boolean | null = null) =>
      one(`select set_push_prefs($1, $2, $3, $4) v`, [workout, at, food, news]),
    blocks: (kind: string, uid = "u1", now = NOW) => one(`select push_blocks($1, $2, $3) v`, [uid, kind, now]),
    due: (now = NOW) => one(`select get_workout_push_candidates($1) v`, [now]),
    sent: (kind: string, key: string, at: string, uid = "u1") =>
      q(`insert into push_sends (user_id, kind, lapse_key, title, body, status, sent_at) values ($1, $2, $3, 't', 'b', 'sent', $4)`, [uid, kind, key, at]),
  };
}

Deno.test("switches: own row only, a null keeps the rest, a bad time is refused", async () => {
  const { as, one, set, q } = await db();
  await as(null);
  assertEquals(await set(true, "18:00"), false);
  await as("nobody");
  assertEquals(await set(true, "18:00"), false);
  await as("u1");
  for (const at of ["03:00", "22:00", "25:00", "6pm"]) assertEquals(await set(true, at), false, String(at));
  assertEquals(await set(true, "18:00"), true);
  assertEquals(await set(null, null, false), true);
  const p = await one(`select get_push_prefs() v`);
  assertEquals([p.workout, p.workout_at, p.food, p.news, p.has_routine], [true, "18:00", false, true, true]);
  // Off and on again: the time is still there.
  await set(false, null);
  assertEquals(await set(true, null), true);
  assertEquals((await q(`select count(*)::int n from push_prefs`))[0].n, 1);
  await as("u2");
  const other = await one(`select get_push_prefs() v`);
  assertEquals([other.workout, other.workout_at, other.food, other.has_routine], [null, "17:00", true, false]);
  // Switched on with no time: the one in use is kept.
  assertEquals(await set(true, null), true);
  assertEquals((await one(`select get_push_prefs() v`)).workout_at, "17:00");
});

Deno.test("who: the list decides; no row means nobody", async () => {
  for (const [people, u1, u2] of [["", false, false], ["u1, x", true, false], ["all", true, true]] as const) {
    const { one } = await db(people);
    assertEquals([await one(`select push_workout_open('u1') v`), await one(`select push_workout_open('u2') v`)], [u1, u2], people);
  }
  const { as, set, due, q } = await db("someone-else");
  await as("u1");
  assertEquals(await set(true, "18:00"), false);
  assertEquals(await set(null, null, false), true); // the other switches are for everyone
  // On while they were on the list, then taken off it: nothing more is sent, and "off" still saves.
  await q(`update private.runtime_config set value = 'u1'`);
  assertEquals(await set(true, "18:00"), true);
  assertEquals((await due()).length, 1);
  await q(`update private.runtime_config set value = 'someone-else'`);
  assertEquals(await due(), []);
  assertEquals(await set(false, null), true);
});

Deno.test("access: early accounts, live Pro, Connect or a trial; not a lapsed one", async () => {
  const { q, one } = await db();
  const at = async (sets: string) => {
    await q(`update user_profiles set created_at = '2026-12-01', tier = 'free', tier_expires_at = null, connect_plan = null, connect_expires_at = null where clerk_user_id = 'u1'`);
    if (sets) await q(`update user_profiles set ${sets} where clerk_user_id = 'u1'`);
    return await one(`select push_has_access('u1', $1) v`, [NOW]);
  };
  assertEquals(await at(""), false);
  assertEquals(await at("created_at = '2026-11-08T23:59:00Z'"), true);
  assertEquals(await at("tier = 'pro'"), true);
  assertEquals(await at("tier = 'pro', tier_expires_at = '2026-12-17'"), false);
  assertEquals(await at("connect_plan = 'annual', connect_expires_at = '2027-01-01'"), true);
  await q(`insert into coach_trials values ('u1', '2026-12-20', null)`);
  assertEquals(await at(""), true);
  await q(`update coach_trials set ended_at = now()`);
  assertEquals(await at(""), false);
});

Deno.test("limits: one a day on their own clock, four a week; the workout reminder is not held by them", async () => {
  const { as, set, blocks, sent } = await db();
  await as("u1");
  await set(true, "18:00");
  assertEquals(await blocks("manual"), []);
  await sent("manual", "m1", "2026-12-17T19:00:00Z"); // 00:30 on the 18th in Kolkata
  assertEquals(await blocks("manual"), ["daily_limit"]);
  assertEquals(await blocks("food_lapse"), ["daily_limit"]);
  assertEquals(await blocks("workout"), []);
  assertEquals(await blocks("manual", "u1", "2026-12-18T19:00:00Z"), []);
  for (const d of [14, 15, 16]) await sent("manual", `m${d}`, `2026-12-${d}T06:00:00Z`);
  assertEquals(await blocks("manual", "u1", "2026-12-18T19:00:00Z"), ["weekly_limit"]);
  await set(false, null, false, false);
  assertEquals((await blocks("workout"))[0], "switched_off");
  assertEquals((await blocks("food_lapse"))[0], "switched_off");
  assertEquals((await blocks("manual"))[0], "switched_off");
});

Deno.test("on by default: no row, 17:00 or an hour before the usual start; off means off", async () => {
  const { as, set, due, one, q } = await db();
  const at = () => one(`select to_char(push_workout_at('u1', 'Asia/Kolkata'), 'HH24:MI') v`);
  assertEquals(await at(), "17:00");
  assertEquals((await due("2026-12-18T11:40:00Z")).map((c: any) => [c.user_id, c.recent]), [["u1", []]]); // 17:10
  assertEquals(await due("2026-12-18T11:20:00Z"), []); // 16:50
  await as("u1");
  // Only the food switch touched: the reminder stays on.
  await set(null, null, false);
  assertEquals((await due("2026-12-18T11:40:00Z")).length, 1);
  await set(false, null);
  assertEquals(await due("2026-12-18T11:40:00Z"), []);
  await q(`delete from push_prefs`);
  const live = async (utc: string) => {
    await q(`delete from workouts`);
    for (let d = 1; d <= 6; d++) await q(`insert into workouts (user_id, started_at, finished_at, created_at) values ('u1', $1::timestamptz, $1::timestamptz, $1::timestamptz)`, [`2026-12-0${d}T${utc}Z`]);
  };
  await live("13:00:00"); // 18:30
  assertEquals(await at(), "17:30");
  await live("00:10:00"); // 05:40: nobody picked 04:30, so not before 07:00
  assertEquals(await at(), "07:00");
  await live("16:45:00"); // 22:15
  assertEquals(await at(), "20:30");
  await set(true, "18:00");
  assertEquals(await at(), "18:00");
});

Deno.test("zone: a known one only, and an unknown one stops nothing", async () => {
  const { as, due, one, q, blocks } = await db();
  for (const z of ["Asia/Kolkata", "America/Argentina/Buenos_Aires", "Etc/GMT+5", "UTC"]) assertEquals(await one(`select push_zone($1) v`, [z]), z);
  for (const z of [null, "", "Not/AZone", "5", "x'; drop"]) assertEquals(await one(`select push_zone($1) v`, [z]), null, String(z));
  await q(`update user_profiles set timezone = 'Not/AZone' where clerk_user_id = 'u1'`);
  assertEquals([await due(), await blocks("manual")], [[], []]);
  await as("u1");
  await q(`select hold_workout_push()`);
  assertEquals((await one(`select get_push_prefs() v`)).workout_at, "17:00");
  assert(!SQL.includes("pg_timezone_names z"), "the slow view is back");
});

Deno.test("limits: a reminder nobody chose keeps to one a day and four a week, and counts", async () => {
  const { as, set, blocks, sent } = await db();
  for (const d of [14, 15, 16]) await sent("workout", `2026-12-${d}`, `2026-12-${d}T11:30:00Z`);
  assertEquals(await blocks("workout"), []);
  await sent("food_lapse", "f1", "2026-12-18T04:00:00Z");
  assertEquals(await blocks("workout"), ["daily_limit", "weekly_limit"]);
  assertEquals(await blocks("manual"), ["daily_limit", "weekly_limit"]);
  await as("u1");
  await set(true, "18:00");
  assertEquals(await blocks("workout"), []);
  assertEquals(await blocks("manual"), ["daily_limit"]);
});

Deno.test("reminder: due from its time for 90 minutes, with today's session and the last top set", async () => {
  const { as, set, due, q } = await db();
  await as("u1");
  await set(true, "18:00");
  await q(`insert into workouts (id, user_id, started_at, finished_at) values ('${R1}', 'u1', '2026-12-11T12:30:00Z', '2026-12-11T13:30:00Z')`);
  await q(`insert into workout_sets (workout_id, exercise_id, weight_kg, reps, set_type, completed) values
    ('${R1}', '${E1}', 100, 1, 'warmup', true), ('${R1}', '${E1}', 60, 8, 'normal', true), ('${R1}', '${E1}', 90, 8, 'normal', false)`);
  assertEquals(await due("2026-12-18T12:29:00Z"), []);
  assertEquals(await due("2026-12-18T14:00:00Z"), []);
  const [c] = await due();
  assertEquals([c.user_id, c.today, c.session, c.exercises, c.scheduled, c.unit], ["u1", "2026-12-18", "Pull A", 1, true, "kg"]);
  assertEquals(c.lift, { name: "Barbell Row", weight_kg: 60, reps: 8 });
  assertEquals([c.first_trained, c.trained, c.recent, c.tokens], ["2026-12-11", ["2026-12-11"], [], ["ExponentPushToken[a]"]]);
  // A walk from the watch is not a workout.
  await q(`insert into workouts (user_id, started_at, source) values ('u1', '2026-12-18T04:00:00Z', 'healthkit')`);
  assertEquals((await due())[0].trained, ["2026-12-11"]);
  // Behind the paywall: nothing.
  await q(`update user_profiles set created_at = '2026-12-01' where clerk_user_id = 'u1'`);
  assertEquals(await due(), []);
});

Deno.test("week: the running phase's goal, else the profile's; sessions since Monday on their own clock", async () => {
  const { due, one, q } = await db();
  const goal = (day = "2026-12-18") => one(`select push_week_goal('u1', $1) v`, [day]);
  assertEquals(await goal(), null);
  await q(`update user_profiles set weekly_target_sessions = 3 where clerk_user_id = 'u1'`);
  assertEquals(await goal(), 3);
  // Two phases of two weeks from 2026-12-10: the second starts on the 24th.
  await q(`insert into coach_programs (id, user_id, status, start_date) values ('${R1}', 'u1', 'active', '2026-12-10')`);
  await q(`insert into coach_program_phases values ('${R1}', '${R1}', 0, 2, 0, '{"days_per_week": 4}'), ('${E1}', '${R1}', 1, 2, 2, '{"days_per_week": "x"}')`);
  assertEquals([await goal("2026-12-09"), await goal("2026-12-10"), await goal("2026-12-23"), await goal("2026-12-24"), await goal("2027-01-07")], [3, 4, 4, null, 3]);
  await q(`insert into coach_program_phase_metrics values ('${R1}', 1, 'sessions_per_week', 5), ('${R1}', 0, 'steps', 8000)`);
  assertEquals(await goal(), 5);
  await q(`update coach_programs set status = 'ended'`);
  assertEquals(await goal(), 3);
  // Monday the 14th began at 18:30 UTC on the 13th. One before it, one just after, one not finished.
  await q(`insert into workouts (user_id, started_at, finished_at) values
    ('u1', '2026-12-13T18:00:00Z', '2026-12-13T19:00:00Z'), ('u1', '2026-12-13T18:40:00Z', '2026-12-13T19:30:00Z'),
    ('u1', '2026-12-16T12:00:00Z', '2026-12-16T13:00:00Z'), ('u1', '2026-12-17T12:00:00Z', null)`);
  const [c] = await due("2026-12-18T11:40:00Z");
  assertEquals([c.week_goal, c.week_done], [3, 2]);
  // A walk or a run the watch sent is not a session; one logged through ChatGPT or Claude is.
  await q(`insert into workouts (user_id, started_at, finished_at, source) values
    ('u1', '2026-12-15T12:00:00Z', '2026-12-15T13:00:00Z', 'health_connect'), ('u1', '2026-12-16T02:00:00Z', '2026-12-16T03:00:00Z', 'healthkit')`);
  assertEquals((await due("2026-12-18T11:40:00Z"))[0].week_done, 2);
  await q(`insert into workouts (user_id, started_at, finished_at, source) values ('u1', '2026-12-15T15:00:00Z', '2026-12-15T16:00:00Z', 'mcp')`);
  assertEquals((await due("2026-12-18T11:40:00Z"))[0].week_done, 3);
});

Deno.test("reminder: a day that is only next in their rotation comes through, marked as not scheduled", async () => {
  const { as, set, due, q } = await db();
  await as("u1");
  await set(true, "18:00");
  // What _shared/dailySuggestion.ts writes for a pick with no weekday behind it.
  await q(`update daily_suggestions set kind = 'planned', scheduled = false`);
  const [c] = await due();
  assertEquals([c.session, c.scheduled], ["Pull A", false]);
});

Deno.test("reminder: a planned rest wins, so does a day's own workout; a rest pick sends nothing", async () => {
  const { as, set, due, q } = await db();
  await as("u1");
  await set(true, "18:00");
  await q(`insert into planned_days values ('u1', '2026-12-18', 'rest', null, null)`);
  assertEquals(await due(), []);
  await q(`update planned_days set kind = 'session', workout = '{"name": "Quick legs", "exercises": [{}, {}]}'`);
  const [c] = await due();
  assertEquals([c.session, c.exercises, c.lift, c.scheduled], ["Quick legs", 2, null, true]);
  await q(`delete from planned_days`);
  await q(`update daily_suggestions set kind = 'rest', routine_id = null`);
  assertEquals(await due(), []);
});

Deno.test("reminder: a tap or a workout within a day counts as used; a new time starts the count again", async () => {
  const { as, set, due, sent, one, q } = await db();
  await as("u1");
  await set(true, "18:00");
  await q(`update push_prefs set workout_set_at = '2026-12-01'`);
  for (const d of [15, 16, 17]) await sent("workout", `2026-12-${d}`, `2026-12-${d}T12:30:00Z`);
  await q(`insert into workouts (user_id, started_at) values ('u1', '2026-12-15T13:00:00Z')`);
  assertEquals(await one(`select note_push_opened('workout', '2026-12-16') v`), true);
  assertEquals(await one(`select note_push_opened('workout', '2026-12-16') v`), false);
  await as("u2");
  assertEquals(await one(`select note_push_opened('workout', '2026-12-17') v`), false);
  assertEquals((await due())[0].recent.map((r: any) => r.used), [false, true, true]);
  // A walk the watch sent does not count as used.
  await q(`insert into workouts (user_id, started_at, source) values ('u1', '2026-12-17T13:00:00Z', 'health_connect')`);
  assertEquals((await due())[0].recent.map((r: any) => r.used), [false, true, true]);
  await q(`update push_prefs set workout_set_at = '2026-12-17'`);
  assertEquals((await due())[0].recent.length, 1);
});

Deno.test("hold: a started workout takes today's one reminder row", async () => {
  const { as, set, q } = await db();
  await as("u1");
  await set(false, null);
  await q(`select hold_workout_push()`); // reminder off: nothing
  assertEquals((await q(`select count(*)::int n from push_sends`))[0].n, 0);
  await set(true, "18:00");
  await q(`select hold_workout_push()`);
  await q(`select hold_workout_push()`);
  const rows = await q(`select status, lapse_key = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD') same from push_sends`);
  assertEquals(rows, [{ status: "held", same: true }]);
});

Deno.test("food nudge: not when switched off, and a 30 day pause after three unused", async () => {
  const { as, set, one, sent, q } = await db();
  const food = (now = NOW) => one(`select get_food_lapse_candidates($1) v`, [now]);
  await q(`insert into meals (id, user_id, logged_at) values ('${R1}', 'u1', '2026-12-14T06:00:00Z')`);
  await q(`insert into meal_entries (meal_id) values ('${R1}')`);
  assertEquals((await food()).length, 1);
  for (const [k, at] of [["a", "2026-11-20"], ["b", "2026-11-28"], ["c", "2026-12-06"]]) await sent("food_lapse", k, `${at}T06:00:00Z`);
  assertEquals((await food()).length, 0);
  await as("u1");
  await one(`select note_push_opened('food_lapse', 'b') v`);
  assertEquals((await food()).length, 1);
  await set(null, null, false);
  assertEquals((await food()).length, 0);
});

Deno.test("evening food: their own evening, no food today, the food switch; beside a workout reminder, not a second food message", async () => {
  const { as, set, one, sent, q, blocks } = await db();
  const at = "2026-12-18T14:40:00Z"; // 20:10
  const eve = (now = at) => one(`select get_food_day_candidates($1, 20, 21) v`, [now]);
  const meal = async (day: string, food = true) => {
    const [m] = await q(`insert into meals (user_id, logged_at) values ('u1', $1) returning id`, [day]);
    if (food) await q(`insert into meal_entries (meal_id) values ($1)`, [m.id]);
  };
  assertEquals(await eve(), []); // never logged
  await meal("2026-12-16T06:00:00Z");
  await meal("2026-12-18T06:00:00Z", false); // an empty meal is no food
  await meal("2026-12-19T06:00:00Z"); // planned for tomorrow
  assertEquals(await eve(), [{ user_id: "u1", today: "2026-12-18", last: "2026-12-16", tokens: ["ExponentPushToken[a]"] }]);
  assertEquals([await eve("2026-12-18T14:20:00Z"), await eve("2026-12-18T15:30:00Z")], [[], []]); // 19:50, 21:00
  // A workout reminder that day, and four in the week, do not stop it.
  for (const d of [15, 16, 17, 18]) await sent("workout", `2026-12-${d}`, `2026-12-${d}T11:30:00Z`);
  assertEquals((await eve()).length, 1);
  // It does not stop a workout reminder either, but counts for the rest.
  await q(`delete from push_sends`);
  for (const d of [15, 16, 17, 18]) await sent("food_day", `2026-12-${d}`, `2026-12-${d}T14:30:00Z`);
  assertEquals([await blocks("workout"), await blocks("manual"), await blocks("food_day")], [[], ["daily_limit", "weekly_limit"], ["daily_limit", "weekly_limit"]]);
  await q(`delete from push_sends`);
  await sent("food_lapse", "f", "2026-12-18T05:00:00Z");
  assertEquals(await eve(), []);
  await q(`delete from push_sends`);
  await as("u1");
  await set(null, null, false);
  assertEquals(await eve(), []);
  await set(null, null, true);
  await meal("2026-12-18T07:00:00Z");
  assertEquals(await eve(), []);
});

Deno.test("targets carry the blocks; account delete takes the switches; the app reads no table", async () => {
  const { as, set, one, q } = await db();
  await as("u1");
  await set(null, null, null, false);
  assertEquals((await one(`select get_push_targets(null, $1) v`, [NOW]))[0].blocks, ["switched_off"]);
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from push_prefs`))[0].n, 0);
  for (const role of ["anon", "authenticated"]) {
    assertEquals(await one(`select has_table_privilege('${role}', 'push_prefs', 'select') v`), false);
    for (const f of ["push_has_access(text,timestamptz)", "push_workout_open(text)", "push_zone(text)", "push_session_starts(text,text)", "push_workout_at(text,text)", "push_week_goal(text,date)", "push_blocks(text,text,timestamptz)",
      "get_workout_push_candidates(timestamptz)", "get_food_lapse_candidates(timestamptz,int,int)", "get_food_day_candidates(timestamptz,int,int)", "get_cardio_push_candidates(timestamptz,int,int)", "get_push_targets(text[],timestamptz)"]) {
      assertEquals(await one(`select has_function_privilege('${role}', '${f}', 'execute') v`), false, `${role} ${f}`);
    }
  }
  for (const f of ["get_push_prefs()", "set_push_prefs(boolean,text,boolean,boolean,text)", "note_push_opened(text,text)", "hold_workout_push()"]) {
    assert(await one(`select has_function_privilege('authenticated', '${f}', 'execute') v`), f);
    assertEquals(await one(`select has_function_privilege('anon', '${f}', 'execute') v`), false, f);
  }
});

Deno.test("cardio left: Saturday and Sunday afternoon, an open goal of the running phase, once a week", async () => {
  const { pg, q, one, as, set, sent, blocks } = await db();
  const SAT = "2026-12-19T11:00:00Z"; // 16:30 in Kolkata
  const due = (now = SAT) => one(`select get_cardio_push_candidates($1, 16, 19) v`, [now]);
  const P = "00000000-0000-0000-0000-0000000000b1", W = "00000000-0000-0000-0000-0000000000c1", S = "00000000-0000-0000-0000-0000000000c2";
  await pg.exec(`insert into exercises values ('${W}', 'Outdoor Walk', 'distance_duration', 'Cardio'), ('${S}', 'Yoga Flow', 'duration', 'Other');`);
  assertEquals(await due(), []); // no program
  await q(`insert into coach_programs (id, user_id, status, start_date) values ($1, 'u1', 'active', '2026-12-07')`, [P]);
  await pg.exec(`insert into coach_program_phases (id, program_id, seq, duration_weeks, start_offset_weeks, cardio_sessions_per_week) values
    (gen_random_uuid(), '${P}', 0, 1, 0, 5), (gen_random_uuid(), '${P}', 1, 4, 1, 2)`);
  const row = (done: number, done_today = false) => [{ user_id: "u1", week: "2026-12-14", goal: 2, done, done_today, tokens: ["ExponentPushToken[a]"] }];
  assertEquals(await due(), row(0));
  assertEquals([await due("2026-12-18T11:00:00Z"), await due("2026-12-19T10:00:00Z"), await due("2026-12-19T13:40:00Z")], [[], [], []]); // Friday, 15:30, 19:10
  assertEquals((await due("2026-12-20T11:00:00Z")).length, 1);

  const log = async (at: string, ex: string, over: { finished?: boolean; type?: string } = {}) => {
    const id = (await q(`insert into workouts (user_id, started_at, finished_at) values ('u1', $1, $2) returning id`, [at, over.finished === false ? null : at]))[0].id;
    await q(`insert into workout_sets (workout_id, exercise_id, set_type) values ($1, $2, $3)`, [id, ex, over.type ?? "normal"]);
  };
  // Not cardio sessions: yoga, a lift, a warm-up walk, an unfinished one, last week's.
  await log("2026-12-15T05:00:00Z", S);
  await log("2026-12-15T05:00:00Z", E1);
  await log("2026-12-15T05:00:00Z", W, { type: "warmup" });
  await log("2026-12-15T05:00:00Z", W, { finished: false });
  await log("2026-12-13T05:00:00Z", W);
  assertEquals(await due(), row(0));
  await log("2026-12-16T05:00:00Z", W);
  assertEquals(await due(), row(1));
  // Any push today, four in the week, the switch or the list stops it; so does this week's own message.
  await sent("workout", "2026-12-19", "2026-12-19T05:00:00Z");
  assertEquals(await due(), []);
  assertEquals((await due("2026-12-20T11:00:00Z")).length, 1);
  await q(`delete from push_sends`);
  await sent("cardio", "2026-12-14", "2026-12-19T11:00:00Z");
  // On purpose: it is the day's one push, so that evening's food message waits for tomorrow.
  assertEquals(await blocks("food_day", "u1", "2026-12-19T14:40:00Z"), ["daily_limit"]);
  assertEquals(await blocks("food_day", "u1", "2026-12-20T14:40:00Z"), []);
  assertEquals(await due("2026-12-20T11:00:00Z"), []);
  await q(`delete from push_sends`);
  for (const d of [15, 16, 17, 18]) await sent("food_day", `2026-12-${d}`, `2026-12-${d}T14:30:00Z`);
  assertEquals(await due(), []);
  await q(`delete from push_sends`);
  await as("u1");
  await set(false, null);
  assertEquals(await due(), []);
  await set(true, null);
  assertEquals(await due(), row(1));
  await q(`update private.runtime_config set value = 'u2'`);
  assertEquals(await due(), []);
  await q(`update private.runtime_config set value = 'all'`);
  // A program that began in the middle of this week waits for its first full one.
  await q(`update coach_programs set start_date = '2026-12-16'`);
  assertEquals(await due(), []);
  await q(`update coach_programs set start_date = '2026-12-07'`);
  await log("2026-12-19T05:00:00Z", W);
  assertEquals(await due(), []); // goal met
});
