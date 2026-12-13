// Two dumbbells count as two (20261213200000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/weights_held.check.ts
//
// What it pins: sets saved before the change (and by an old app after it) keep
// their volume, a pair counts twice, a one-side set never does, warm-ups stay
// out, and Drona's facts function is changed in place or the migration stops.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261213200000_weights_held.sql", import.meta.url));
const W = "00000000-0000-4000-8000-000000000001";
const E = "00000000-0000-4000-8000-000000000002";

const facts = (sums: number) => `
  create table facts (vol numeric);
  create function public.drona_rebuild_training_facts(p_user_id text, p_from date, p_to date) returns void language plpgsql as $f$
  begin
    ${Array.from({ length: sums }, () => "insert into facts select coalesce(sum(weight_kg * reps) filter (where weight_kg > 0), 0) from workout_sets;").join("\n")}
  end; $f$;`;

async function db(sums = 3) {
  const pg = new PGlite();
  await pg.exec(`
    create function current_clerk_user_id() returns text language sql stable as $$ select 'u1'::text $$;
    create table exercises (id uuid primary key, name text, muscle_group text, metric_type text);
    insert into exercises values ('${E}', 'Dumbbell Curl', 'Biceps', 'weight_reps');
    create table workouts (id uuid primary key, user_id text, started_at timestamptz);
    insert into workouts values ('${W}', 'u1', '2026-12-08T10:00Z');
    create table user_volume_stats (user_id text, muscle_group text, week_start date, total_volume_kg numeric, set_count int,
      updated_at timestamptz, primary key (user_id, muscle_group, week_start));
    create table workout_sets (id uuid primary key default gen_random_uuid(), workout_id uuid, exercise_id uuid,
      weight_kg numeric not null default 0, reps numeric not null default 0, completed boolean default true, "order" int default 0,
      duration_seconds int, distance_m numeric, resistance numeric, set_type text not null default 'normal', rpe numeric,
      is_unilateral boolean not null default false, reps_right numeric, weight_kg_right numeric, rpe_right numeric);
    insert into workout_sets (workout_id, exercise_id, weight_kg, reps) values ('${W}', '${E}', 5, 10);
    ${facts(sums)}`);
  const q = async (s: string) => (await pg.query<Record<string, unknown>>(s)).rows;
  return { pg, q };
}

async function volumes(q: (s: string) => Promise<Record<string, unknown>[]>) {
  await q(`select recompute_user_volume_stat('u1', 'Biceps', '2026-12-07')`);
  const [a] = await q(`select total_volume_kg v from user_volume_stats`);
  const [b] = await q(`select volume v from mcp_workout_totals('${W}')`);
  const [c] = await q(`select (coach_get_workout_detail('${W}')->>'working_volume_kg')::numeric v`);
  await q(`delete from facts`);
  await q(`select drona_rebuild_training_facts('u1', '2026-12-01', '2026-12-13')`);
  const d = await q(`select vol v from facts`);
  return [a, b, c, ...d].map((r) => Number(r.v));
}

Deno.test("an old set keeps its volume; a pair counts twice; everywhere the same", async () => {
  const { pg, q } = await db();
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  assertEquals(await volumes(q), [50, 50, 50, 50, 50, 50]);
  // The connector: a pair (5 x 10 x 2 = 100), and a set from a function not deployed yet (5 x 10 = 50).
  await q(`select mcp_insert_sets('${W}', '${E}', '[{"weight_kg":5,"reps":10,"weights_held":2},{"weight_kg":5,"reps":10}]', 1)`);
  assertEquals(await volumes(q), [200, 200, 200, 200, 200, 200]);
});

Deno.test("a one-side set is never doubled, a warm-up stays out, 3 is refused", async () => {
  const { pg, q } = await db();
  await pg.exec(SQL);
  await q(`insert into workout_sets (workout_id, exercise_id, weight_kg, reps, is_unilateral, reps_right, weights_held) values ('${W}', '${E}', 5, 10, true, 10, 2)`);
  await q(`insert into workout_sets (workout_id, exercise_id, weight_kg, reps, set_type, weights_held) values ('${W}', '${E}', 5, 10, 'warmup', 2)`);
  // 50 (old) + 5x10 left + 5x10 right.
  assertEquals((await volumes(q)).slice(0, 3), [150, 150, 150]);
  await assertRejects(() => q(`insert into workout_sets (workout_id, exercise_id, weights_held) values ('${W}', '${E}', 3)`));
});

Deno.test("a facts function that is not the one we know stops the migration", async () => {
  const { pg } = await db(2);
  await assertRejects(() => pg.exec(SQL), Error, "expected 3 volume sums");
});
