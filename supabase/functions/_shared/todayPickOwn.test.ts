// Run with: deno test --allow-all supabase/functions/_shared/
//
// TODAY for someone who has a plan or routines but trains their own way. When
// most of their lifting sessions of the last 2 weeks (since the phase began,
// for a plan) count as none of its days, TODAY follows the split those
// sessions make, and keeps what the plan would have offered in `instead`.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { insteadOf, pickToday, type PickProgram, type PickRoutine, type PickWorkout } from "./todayPick.ts";
import { buildSuggestion, pickForUserDay } from "./dailySuggestion.ts";
import { historyReason } from "./historySplit.ts";

const routine = (id: string, name: string, muscles: string[], phase: string | null, created: string): PickRoutine => ({
  id, name, created_at: created, program_phase_id: phase,
  routine_exercises: muscles.map((m) => ({ exercises: { muscle_group: m } })),
});
const PLAN: PickProgram = {
  id: "prog", start_date: "2026-11-01",
  phases: [{ id: "ph1", duration_weeks: 8, start_offset_weeks: 0, week_pattern: null }],
};
const UPPER = routine("upper", "Upper A", ["Chest", "Back", "Shoulders"], "ph1", "2026-11-01T10:00:00");
const LOWER = routine("lower", "Lower A", ["Quads", "Glutes", "Hamstrings"], "ph1", "2026-11-01T10:00:01");

/** A session as an import brings it: named exercises, every muscle "Other". */
const own = (name: string, day: string, exercises: string[]): PickWorkout => ({
  name, started_at: `${day}T18:00:00`, finished_at: `${day}T19:00:00`, created_at: `${day}T19:00:00`,
  workout_sets: exercises.flatMap((ex) => [1, 2, 3].map((i) => ({
    completed: true, set_type: "normal", weight_kg: 20, reps: 10, order: i,
    exercises: { name: ex, muscle_group: "Other", category: "Custom", metric_type: "weight_reps" },
  }))),
});
/** A plan day done as it was given. */
const planned = (r: PickRoutine, day: string): PickWorkout => ({
  name: r.name, routine_id: r.id, started_at: `${day}T18:00:00`, finished_at: `${day}T19:00:00`,
  workout_sets: (r.routine_exercises ?? []).map((re) => ({ completed: true, exercises: re.exercises })),
});

const PUSH = ["Bench Press", "Shoulder Press", "Triceps Pushdown"];
const PULL = ["Lat Pulldown", "Seated Row", "Hammer Curl"];
const LEGS = ["Squat", "Leg Press", "Calf Raise"];
const OWN_WEEKS = [
  own("Pull 1", "2026-12-10", PULL), own("Legs", "2026-12-09", LEGS), own("Push 1 + Cardio", "2026-12-08", PUSH),
  own("Pull 1", "2026-12-06", PULL), own("Legs", "2026-12-04", LEGS), own("Push 1", "2026-12-02", PUSH),
];
const NOW = new Date("2026-12-12T09:00:00");

Deno.test("a plan they train around: TODAY follows their own split, and keeps the plan's day", () => {
  const pick = pickToday({ routines: [UPPER, LOWER], workouts: [...OWN_WEEKS, planned(UPPER, "2026-11-20")], program: PLAN, now: NOW });
  assert(pick.kind === "history");
  assertEquals(pick.split.rotation.map((d) => d.name), ["Push 1", "Legs", "Pull 1"]);
  assertEquals(pick.split.days[0].name, "Push 1");
  assertEquals(insteadOf(pick), { name: "Lower A", fromPlan: true });
  assertEquals(
    historyReason(pick.split, NOW, insteadOf(pick)),
    "You've been training your own Push 1, Legs and Pull 1 split lately, so this follows it. Your plan had Lower A next.",
  );
});

Deno.test("following the plan, even from blank workouts, keeps the plan's day", () => {
  const blankUpper: PickWorkout = { ...planned(UPPER, "2026-12-10"), routine_id: null, name: "Morning workout" };
  const workouts = [blankUpper, planned(LOWER, "2026-12-08"), planned(UPPER, "2026-12-06"), own("Push 1", "2026-12-04", PUSH), own("Push 1", "2026-12-02", PUSH)];
  const pick = pickToday({ routines: [UPPER, LOWER], workouts, program: PLAN, now: NOW });
  assertEquals(pick.kind, "planned");
});

Deno.test("a plan that began days ago is not judged on the weeks before it", () => {
  const fresh: PickProgram = { ...PLAN, start_date: "2026-12-09" };
  const pick = pickToday({ routines: [UPPER, LOWER], workouts: OWN_WEEKS, program: fresh, now: NOW });
  // Two own sessions since Dec 9: too few to say they train around it.
  assertEquals(pick.kind, "planned");
});

Deno.test("saved routines they never use: their own split, with the routine it replaces", () => {
  const routines = [routine("r1", "Full Body A", ["Chest", "Back", "Quads"], null, "2026-10-01T10:00:00")];
  const pick = pickToday({ routines, workouts: OWN_WEEKS, program: null, now: NOW });
  assert(pick.kind === "history");
  assertEquals(insteadOf(pick), { name: "Full Body A", fromPlan: false });
});

Deno.test("the server's saved row keeps the plan's day; the pick for Drona has their own", () => {
  const workouts = OWN_WEEKS.map((w) => ({
    name: w.name ?? null, routine_id: null, started_at: `${w.started_at}+05:30`, finished_at: `${w.finished_at}+05:30`,
    created_at: `${w.created_at}+05:30`, workout_sets: w.workout_sets,
  }));
  const program = { id: "prog", start_date: "2026-11-01", phases: [{ id: "ph1", duration_weeks: 8, start_offset_weeks: 0, training_block: null }] };
  const routines = [UPPER, LOWER].map((r) => ({ ...r, name: r.name ?? null, created_at: `${r.created_at}+05:30`, program_phase_id: r.program_phase_id ?? null }));
  const now = new Date("2026-12-12T09:00:00+05:30");
  const row = buildSuggestion({ routines, workouts, program, timeZone: "Asia/Kolkata", now });
  assertEquals(row?.kind, "planned");
  assertEquals(row?.routine_id, "upper");
  const pick = pickForUserDay({ routines, workouts, program, timeZone: "Asia/Kolkata", now });
  assert(pick?.kind === "history");
  assertEquals(pick.split.days[0].name, "Push 1");
});
