// Run with: deno test supabase/functions/_shared/plannedDays.test.ts
//
// What Drona may plan: today and the next four weeks, the account's own
// routines, each day once. Everything is checked before anything is written.

import { assertEquals } from "jsr:@std/assert@1";
import { addDaysISO, cleanDayWorkout, cleanPlanChanges, fillMuscles, isISODay, MAX_DAY_EXERCISES, MAX_PLAN_CHANGES, missingMuscle, plannedFor, repRange } from "./plannedDays.ts";

const TODAY = "2026-12-09";
const mine = new Set(["push", "pull", "legs"]);

Deno.test("days: real calendar days only, and plain day arithmetic", () => {
  assertEquals(isISODay("2026-12-09"), true);
  assertEquals(isISODay("2026-02-30"), false);
  assertEquals(isISODay("9 Dec"), false);
  assertEquals(addDaysISO("2026-12-31", 1), "2027-01-01");
  assertEquals(addDaysISO("2026-03-01", -1), "2026-02-28");
});

Deno.test("swap today, move a session, skip a day, clear one", () => {
  const r = cleanPlanChanges([
    { day: TODAY, action: "rest" },
    { day: "2026-12-10", action: "session", routine_id: "pull" },
    { day: "2026-12-12", action: "clear" },
  ], TODAY, mine);
  assertEquals(r, {
    changes: [
      { day: TODAY, action: "rest" },
      { day: "2026-12-10", action: "session", routine_id: "pull" },
      { day: "2026-12-12", action: "clear" },
    ],
  });
});

Deno.test("refused: the past, too far ahead, a day twice, someone else's routine, nothing", () => {
  const err = (raw: unknown) => "error" in cleanPlanChanges(raw, TODAY, mine);
  assertEquals(err([{ day: "2026-12-08", action: "rest" }]), true);
  assertEquals(err([{ day: addDaysISO(TODAY, 29), action: "rest" }]), true);
  assertEquals(err([{ day: addDaysISO(TODAY, 28), action: "rest" }]), false);
  assertEquals(err([{ day: TODAY, action: "rest" }, { day: TODAY, action: "clear" }]), true);
  assertEquals(err([{ day: TODAY, action: "session", routine_id: "someone-elses" }]), true);
  assertEquals(err([{ day: TODAY, action: "session" }]), true);
  assertEquals(err([{ day: TODAY, action: "move" }]), true);
  assertEquals(err([]), true);
  assertEquals(err("rest today"), true);
  const many = Array.from({ length: MAX_PLAN_CHANGES + 1 }, (_, i) => ({ day: addDaysISO(TODAY, i), action: "rest" }));
  assertEquals(err(many), true);
});

Deno.test("a planned session for a deleted routine no longer applies; a rest always does", () => {
  const rows = [
    { day: TODAY, kind: "session" as const, routine_id: "gone" },
    { day: "2026-12-10", kind: "rest" as const, routine_id: null },
    { day: "2026-12-11", kind: "session" as const, routine_id: "legs" },
  ];
  assertEquals(plannedFor(rows, TODAY, mine), null);
  assertEquals(plannedFor(rows, "2026-12-10", mine)?.kind, "rest");
  assertEquals(plannedFor(rows, "2026-12-11", mine)?.routine_id, "legs");
  assertEquals(plannedFor(null, TODAY, mine), null);
});

// A day's own workout (2026-12-09 ask): an edited routine for one day, or a
// brand-new one-off, never touching the saved routine.
const todaysPush = {
  name: "Push, lighter today",
  exercises: [
    { name: "Dumbbell Bench Press", muscle_group: "Chest", category: "Dumbbell", metric_type: "weight_reps", sets: 3, reps: "8-10", rest_seconds: 120, weight_kg: 20 },
    { name: "Push-Up", muscle_group: "Chest", category: "Bodyweight", metric_type: "bodyweight_reps", sets: 2, reps_min: 12, reps_max: 15 },
    { name: "Plank", muscle_group: "Core", metric_type: "duration", sets: 3, duration_seconds: 45 },
  ],
};

Deno.test("a day's workout: reps as a range or numbers, time slots without reps, defaults filled", () => {
  const r = cleanDayWorkout(todaysPush);
  if ("error" in r) throw new Error(r.error);
  const [bench, pushup, plank] = r.workout.exercises;
  assertEquals([bench.sets, bench.reps_min, bench.reps_max, bench.rest_seconds, bench.weight_kg], [3, 8, 10, 120, 20]);
  assertEquals([pushup.reps_min, pushup.reps_max, pushup.rest_seconds, pushup.weight_kg], [12, 15, 90, null]);
  assertEquals([plank.reps_min, plank.target_duration_seconds, plank.category], [0, 45, "Other"]);
  assertEquals(repRange("6 to 8"), [6, 8]);
  assertEquals(repRange(5), [5, 5]);
  assertEquals(repRange("AMRAP"), null);
});

Deno.test("a day's workout: silly numbers clamped; no name, no exercises or too many refused", () => {
  const r = cleanDayWorkout({ name: "X", exercises: [{ name: "Squat", sets: 40, reps: "300", rest_seconds: 2, weight_kg: 5000 }] });
  if ("error" in r) throw new Error(r.error);
  assertEquals([r.workout.exercises[0].sets, r.workout.exercises[0].reps_max, r.workout.exercises[0].rest_seconds, r.workout.exercises[0].weight_kg], [10, 100, 15, 1000]);
  assertEquals("error" in cleanDayWorkout({ exercises: [{ name: "Squat" }] }), true);
  assertEquals("error" in cleanDayWorkout({ name: "Legs", exercises: [] }), true);
  assertEquals("error" in cleanDayWorkout({ name: "Legs", exercises: [{ sets: 3 }] }), true);
  const many = Array.from({ length: MAX_DAY_EXERCISES + 1 }, (_, i) => ({ name: `Ex ${i}` }));
  assertEquals("error" in cleanDayWorkout({ name: "Legs", exercises: many }), true);
});

Deno.test("a workout change: from one of their routines or a one-off, checked like the rest", () => {
  const edited = cleanPlanChanges([{ day: TODAY, action: "workout", routine_id: "push", workout: todaysPush }], TODAY, mine);
  if ("error" in edited) throw new Error(edited.error);
  assertEquals(edited.changes[0].action, "workout");
  const oneOff = cleanPlanChanges([{ day: TODAY, action: "workout", workout: { ...todaysPush, name: "Hotel gym" } }], TODAY, mine);
  if ("error" in oneOff) throw new Error(oneOff.error);
  assertEquals((oneOff.changes[0] as { routine_id: string | null }).routine_id, null);
  assertEquals("error" in cleanPlanChanges([{ day: TODAY, action: "workout", routine_id: "theirs", workout: todaysPush }], TODAY, mine), true);
  assertEquals("error" in cleanPlanChanges([{ day: TODAY, action: "workout", workout: { name: "Empty" } }], TODAY, mine), true);
});

Deno.test("a one-off workout applies without a routine; an edited routine needs its routine", () => {
  const w = { name: "Hotel gym", exercises: [] };
  assertEquals(plannedFor([{ day: TODAY, kind: "session", routine_id: null, workout: w }], TODAY, mine)?.workout?.name, "Hotel gym");
  assertEquals(plannedFor([{ day: TODAY, kind: "session", routine_id: null }], TODAY, mine), null);
  assertEquals(plannedFor([{ day: TODAY, kind: "session", routine_id: "gone", workout: w }], TODAY, mine), null);
});

Deno.test("a muscle Drona left out comes from the catalog, so the dashboard body lights up", () => {
  const cleaned = cleanDayWorkout({
    name: "Legs Home",
    exercises: [
      { name: "barbell squats", sets: 3, reps: "5-8" },
      { name: "Seated Calf Raise", sets: 4, reps: "10-15", muscle_group: "Calves", category: "Machine" },
      { name: "Sandbag walk", sets: 2, reps: "10" },
      { name: "Hams Curls", sets: 3, reps: "10", category: "Cable" },
    ],
  });
  if ("error" in cleaned) throw new Error(cleaned.error);
  const before = structuredClone(cleaned.workout);
  assertEquals(missingMuscle(cleaned.workout), true);
  const filled = fillMuscles(cleaned.workout, [
    { name: "Barbell Squats", muscle_group: "Quads", category: "Barbell" },
    { name: "Seated Calf Raise", muscle_group: "Wrong", category: "Wrong" },
    { name: "Hams Curls", muscle_group: "Hamstrings", category: "Machine" },
    // Their own copy with no real muscle never hides the catalog's.
    { name: "Barbell Squats", muscle_group: "Other", category: "Other", created_by: "u1" },
    // Their own row wins over the catalog's.
    { name: "Hams Curls", muscle_group: "Glutes", category: "Machine", created_by: "u1" },
  ]);
  assertEquals(filled.exercises.map((e) => [e.name, e.muscle_group, e.category]), [
    ["barbell squats", "Quads", "Barbell"],
    ["Seated Calf Raise", "Calves", "Machine"], // what Drona sent stays
    ["Sandbag walk", "Other", "Other"], // not in any list
    ["Hams Curls", "Glutes", "Cable"], // the category Drona sent stays
  ]);
  assertEquals(cleaned.workout, before); // the input is not changed
  assertEquals(filled.exercises[0].reps_max, 8);
  assertEquals(missingMuscle({ name: "x", exercises: [filled.exercises[1]] }), false);
});
