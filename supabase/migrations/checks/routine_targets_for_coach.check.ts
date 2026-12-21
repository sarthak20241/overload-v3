// The routine-targets migration (20261222140000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/routine_targets_for_coach.check.ts
//
// What it pins: every exercise type reads as its own target, the same words in
// SQL and in TypeScript; a run's filler reps never reach Drona; the plan log
// stores a time or distance and its change; an old snapshot logs nothing false.

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";
import { METRIC_TYPES } from "../../../lib/exercises.ts";
import { slotTarget } from "../../functions/_shared/slotTarget.ts";

const read = (f: string) => Deno.readTextFile(new URL(`../${f}`, import.meta.url));
const SQL = await read("20261222140000_routine_targets_for_coach.sql");
const OLD = await read("0123_plan_change_log.sql");
const CANCEL = await read("0125_plan_change_cancel.sql");
/** One function of an older migration, as text. */
const fn = (sql: string, name: string) => new RegExp(`create or replace function private\\.${name}\\(.*?as (\\$\\w*\\$).*?\\1;`, "s").exec(sql)![0];

const RUN = "00000000-0000-0000-0000-0000000000e1";
const BENCH = "00000000-0000-0000-0000-0000000000e2";
const R1 = "00000000-0000-0000-0000-0000000000a1";

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema private;
    create function current_clerk_user_id() returns text language sql stable as $$ select 'u1'::text $$;
    create function private.plan_change_source() returns text language sql as $$ select 'chat'::text $$;
    create function private.plan_change_card() returns uuid language sql as $$ select null::uuid $$;
    create table exercises (id uuid primary key, name text, muscle_group text, metric_type text);
    create table routines (id uuid primary key, user_id text, name text, description text, created_at timestamptz default now());
    create table routine_exercises (id uuid primary key default gen_random_uuid(), routine_id uuid, exercise_id uuid,
      sets int, reps_min int not null default 8, reps_max int not null default 12, rest_seconds int, "order" int, note text,
      superset_group int, target_duration_seconds int, target_distance_m numeric);
    create table routine_snapshots (routine_id uuid primary key, user_id text, exercises jsonb, updated_at timestamptz);
    create table plan_changes (id uuid primary key default gen_random_uuid(), user_id text, entity text, entity_id text, action text,
      changes jsonb, source text, card_id uuid, label text, updated_at timestamptz default now());
    -- What get_user_coach_context reads besides routines; empty here.
    create table user_profiles (clerk_user_id text, goal text, experience_level text, training_age_months int, weekly_target_sessions int,
      weight_kg numeric, height_cm numeric, body_fat_percent numeric, gender text, date_of_birth date, level int, xp int, streak int,
      daily_calorie_target int, protein_target_g int, carb_target_g int, fat_target_g int);
    create table workouts (user_id text, started_at timestamptz, finished_at timestamptz, total_volume_kg numeric);
    create table user_lift_stats (user_id text, exercise_name text, muscle_group text, estimated_1rm numeric, top_set_weight numeric,
      top_set_reps numeric, last_set_weight numeric, last_set_reps numeric, last_performed_at timestamptz, sessions_last_28d int);
    create table user_volume_stats (user_id text, muscle_group text, total_volume_kg numeric, set_count int, week_start date);
    create table daily_metrics (user_id text, metric_date date, metric_type text, value numeric, source text);
    create table user_nutrition_stats (user_id text, day date, kcal numeric, protein_g numeric, carb_g numeric, fat_g numeric, entry_count int);
    create table coach_programs (id uuid, user_id text, status text, title text, objective text, goal text, target_weight_kg numeric,
      target_date date, start_date date, total_weeks int);
    create table coach_program_phases (program_id uuid, seq int, name text, start_offset_weeks int, duration_weeks int, diet_calorie_target int,
      diet_protein_g int, diet_carb_g int, diet_fat_g int, diet_directive text, training_directive text, readiness_directive text);
    insert into exercises values ('${RUN}', 'Treadmill Run', 'Cardio', 'distance_duration'), ('${BENCH}', 'Bench Press', 'Chest', 'weight_reps');
    insert into routines (id, user_id, name) values ('${R1}', 'u1', 'Monday');
    insert into routine_exercises (routine_id, exercise_id, sets, reps_min, reps_max, rest_seconds, "order", target_duration_seconds)
      values ('${R1}', '${BENCH}', 3, 8, 10, 90, 0, null), ('${R1}', '${RUN}', 1, 8, 8, 0, 1, 1800);
  `);
  await pg.exec(`${fn(OLD, "routine_exercise_map")}\n${fn(CANCEL, "cancel_exercise_pairs")}\n${fn(CANCEL, "record_plan_change")}`);
  // A snapshot from before this migration: no target in it.
  await pg.exec(`insert into routine_snapshots select '${R1}', 'u1', private.routine_exercise_map('${R1}'), now()`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const diff = () => q(`select private.diff_routine_exercises('${R1}', false)`);
  return { q, diff };
}

Deno.test("SQL and TypeScript say the same target, for all nine types", async () => {
  const { q } = await db();
  for (const { value } of METRIC_TYPES) {
    for (const [lo, hi, s, m] of [[8, 8, null, null], [8, 12, null, null], [8, 8, 1800, null], [8, 12, 45, null], [8, 8, 90, 5000], [8, 8, null, 5500], [8, 8, null, 1000], [8, 8, null, 1005], [8, 8, null, 40.5], [0, 0, null, null]]) {
      const [{ t }] = await q(`select private.slot_target($1, $2, $3, $4, $5) t`, [value, lo, hi, s, m]);
      const ts = slotTarget({ metric_type: value, reps_min: lo, reps_max: hi, target_duration_seconds: s, target_distance_m: m });
      assertEquals(t, ts || "none set", `${value} ${lo}-${hi} ${s}s ${m}m`);
    }
  }
});

Deno.test("Drona's context: 30 min, not 8-8", async () => {
  const { q } = await db();
  const [{ c }] = await q(`select get_user_coach_context() c`);
  assertEquals(c.active_routines[0].exercises, [
    { name: "Bench Press", muscle: "Chest", sets: 3, target: "8-10", rest_s: 90 },
    { name: "Treadmill Run", muscle: "Cardio", sets: 1, target: "30 min", rest_s: 0 },
  ]);
});

Deno.test("an old snapshot: a save with no change logs nothing", async () => {
  const { q, diff } = await db();
  await diff();
  assertEquals(await q(`select * from plan_changes`), []);
});

Deno.test("the plan log keeps a new time, and a run added with its time", async () => {
  const { q, diff } = await db();
  await q(`update routine_exercises set target_duration_seconds = 1200 where exercise_id = $1`, [RUN]);
  await diff();
  let [{ changes }] = await q(`select changes from plan_changes`);
  assertEquals(changes.changed, [{ exercise_id: RUN, name: "Treadmill Run", metric_type: "distance_duration", fields: { target_duration_seconds: { from: 1800, to: 1200 } } }]);
  await q(`delete from plan_changes`);
  await q(`insert into routine_exercises (routine_id, exercise_id, sets, reps_min, reps_max, rest_seconds, "order", target_distance_m)
    values ($1, $2, 1, 8, 8, 0, 2, 5000)`, [R1, RUN]);
  await diff();
  [{ changes }] = await q(`select changes from plan_changes`);
  assertEquals([changes.added[0].metric_type, changes.added[0].target_distance_m], ["distance_duration", 5000]);
  assertEquals(changes.changed, undefined);
});
