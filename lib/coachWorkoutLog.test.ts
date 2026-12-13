// Run with: deno test --allow-all lib/coachWorkoutLog.test.ts
//
// A workout from another app, added through Drona (log_outside_workout): what
// the card holds, what it refuses, and the queue entry the tap saves.

import { assertEquals } from "jsr:@std/assert@1";
import {
  buildOutsideWorkoutEntry,
  estimateMinutes,
  outsideSessionKey,
  parseCoachWorkoutLog,
  setLabel,
  startedAtFor,
  volumeOf,
} from "./coachWorkoutLog.ts";
import { METRIC, unitsForCountry } from "./unitPrefs.ts";

const TODAY = "2026-12-09";

// The Bevel case, read off a screenshot: Push on Monday the 7th.
const bevelPush = {
  summary: "Your Push from Bevel on Monday. Save it so Pull is next.",
  name: "Push",
  date: "2026-12-07",
  routine_name: "Push",
  source_app: "Bevel",
  exercises: [
    {
      name: "Dumbbell Bench Press", muscle_group: "Chest", category: "Dumbbell", metric_type: "weight_reps",
      sets: [{ weight_kg: 10, reps: 12, set_type: "warmup" }, { weight_kg: 20, reps: 10 }, { weight_kg: 20, reps: "8" }],
    },
    { name: "Push-Up", muscle_group: "Chest", category: "Bodyweight", metric_type: "bodyweight_reps", sets: [{ reps: 15 }, { reps: 12 }] },
    { name: "Ghost", sets: [{ weight_kg: 5 }] }, // no reps, time or distance: dropped
  ],
  unclear: ["Last set's weight was cut off, assumed 20 kg"],
};

Deno.test("a screenshot's sets become a card: empty sets and exercises dropped, numbers cleaned", () => {
  const log = parseCoachWorkoutLog(bevelPush, TODAY)!;
  assertEquals(log.problem, null);
  assertEquals(log.exercises.map((e) => e.name), ["Dumbbell Bench Press", "Push-Up"]);
  assertEquals(log.exercises[0].sets.map((s) => setLabel(s, METRIC)), ["10 kg x 12, warm-up", "20 kg x 10", "20 kg x 8"]);
  assertEquals(setLabel(log.exercises[0].sets[1], unitsForCountry("US")), "44.1 lbs x 10");
  assertEquals(log.exercises[1].sets.map((s) => setLabel(s, METRIC)), ["15 reps", "12 reps"]);
  assertEquals(log.routineName, "Push");
  assertEquals(log.sourceApp, "Bevel");
  assertEquals(log.unclear, ["Last set's weight was cut off, assumed 20 kg"]);
  // No length given: about 2.5 minutes a set, at least 10.
  assertEquals(log.durationGiven, false);
  assertEquals(log.durationMinutes, 13);
  // Warm-ups move no volume.
  assertEquals(volumeOf(log), 720); // a dumbbell in each hand counts twice
});

Deno.test("refused on the card: a day not yet here, or older than 30 days; nothing at all is no card", () => {
  assertEquals(parseCoachWorkoutLog({ ...bevelPush, date: "2026-12-10" }, TODAY)!.problem?.startsWith("That day has not happened"), true);
  assertEquals(parseCoachWorkoutLog({ ...bevelPush, date: "2026-11-08" }, TODAY)!.problem?.includes("last 30 days"), true);
  assertEquals(parseCoachWorkoutLog({ ...bevelPush, date: "2026-11-09" }, TODAY)!.problem, null);
  assertEquals(parseCoachWorkoutLog({ name: "Push", exercises: [{ name: "Ghost", sets: [{ weight_kg: 5 }] }] }, TODAY), null);
  assertEquals(parseCoachWorkoutLog(null, TODAY), null);
});

Deno.test("silly numbers are clamped, and a bad date reads as today", () => {
  const log = parseCoachWorkoutLog({
    name: "Run", date: "yesterday", duration_minutes: 999,
    exercises: [{ name: "Outdoor Run", sets: [{ distance_m: 5000, duration_seconds: 1500, rpe: 14 }] }],
  }, TODAY)!;
  assertEquals(log.day, TODAY);
  assertEquals(log.durationMinutes, 360);
  assertEquals(log.exercises[0].metricType, "distance_duration");
  assertEquals(log.exercises[0].sets[0].rpe, null);
  assertEquals(setLabel(log.exercises[0].sets[0], METRIC), "5 km, 25:00");
  assertEquals(setLabel(log.exercises[0].sets[0], unitsForCountry("US")), "3.11 mi, 25:00");
  assertEquals(estimateMinutes(log.exercises), 28);
});

Deno.test("start: a past day ends at 6 pm, today ends now, a given time is kept, never in the future", () => {
  const now = new Date(2026, 11, 9, 9, 30);
  const past = parseCoachWorkoutLog({ ...bevelPush, duration_minutes: 60 }, TODAY)!;
  assertEquals(startedAtFor(past, now).getTime(), new Date(2026, 11, 7, 17, 0).getTime());
  const today = parseCoachWorkoutLog({ ...bevelPush, date: TODAY, duration_minutes: 45 }, TODAY)!;
  assertEquals(startedAtFor(today, now).getTime(), new Date(2026, 11, 9, 8, 45).getTime());
  const timed = parseCoachWorkoutLog({ ...bevelPush, start_time: "07:15", duration_minutes: 50 }, TODAY)!;
  assertEquals(startedAtFor(timed, now).getTime(), new Date(2026, 11, 7, 7, 15).getTime());
  const late = parseCoachWorkoutLog({ ...bevelPush, date: TODAY, start_time: "20:00", duration_minutes: 30 }, TODAY)!;
  assertEquals(startedAtFor(late, now).getTime(), new Date(2026, 11, 9, 9, 0).getTime());
});

Deno.test("the queue entry: linked to its routine (the rotation counts it), catalog spelling, sets in order", () => {
  const log = parseCoachWorkoutLog({ ...bevelPush, duration_minutes: 50 }, TODAY)!;
  const entry = buildOutsideWorkoutEntry(log, {
    clientId: "c-1",
    ownerId: "user_1",
    now: new Date(2026, 11, 9, 9, 30),
    routineId: "r-push",
    catalogDef: (n) => (n === "Push-Up" ? { name: "Push-Up", muscle_group: "Chest", category: "Bodyweight", metric_type: "bodyweight_reps" } : null),
  });
  assertEquals(entry.linkedRoutineId, "r-push");
  assertEquals(entry.notes, "Added with Drona from Bevel.");
  assertEquals(entry.durationSeconds, 3000);
  assertEquals(entry.totalVolumeKg, 720);
  assertEquals(entry.exercises.map((e) => e.sets[0].weights_held), [2, 1]);
  assertEquals(entry.phase, "queued");
  assertEquals(entry.exercises.map((e) => e.def.name), ["Dumbbell Bench Press", "Push-Up"]);
  assertEquals(entry.exercises.flatMap((e) => e.sets.map((s) => s.order)), [0, 1, 2, 3, 4]);
  assertEquals(entry.exercises[0].sets[0].set_type, "warmup");
  assertEquals(entry.exercises.every((e) => e.resolvedExerciseId === null), true);
});

Deno.test("the same session twice has one key; a changed set or day is another session", () => {
  const a = parseCoachWorkoutLog(bevelPush, TODAY)!;
  const again = parseCoachWorkoutLog({ ...bevelPush, summary: "Said differently" }, TODAY)!;
  assertEquals(outsideSessionKey(a), outsideSessionKey(again));
  const otherDay = parseCoachWorkoutLog({ ...bevelPush, date: "2026-12-06" }, TODAY)!;
  assertEquals(outsideSessionKey(a) === outsideSessionKey(otherDay), false);
  const heavier = structuredClone(bevelPush);
  (heavier.exercises[0].sets[1] as { weight_kg: number }).weight_kg = 22.5;
  assertEquals(outsideSessionKey(a) === outsideSessionKey(parseCoachWorkoutLog(heavier, TODAY)!), false);
});

Deno.test("XP stays sane: weight and reps capped per set, a session past the volume cap is refused", () => {
  const big = parseCoachWorkoutLog({
    name: "Typo",
    exercises: [{ name: "Squat", sets: [{ weight_kg: 9000, reps: 9000 }] }],
  }, TODAY)!;
  assertEquals(big.exercises[0].sets[0].weightKg, 500);
  assertEquals(big.exercises[0].sets[0].reps, 200);
  assertEquals(volumeOf(big), 100_000);
  assertEquals(typeof big.problem, "string");
  const many = parseCoachWorkoutLog({
    name: "Long",
    exercises: Array.from({ length: 40 }, (_, i) => ({ name: `Ex ${i}`, sets: Array.from({ length: 40 }, () => ({ weight_kg: 20, reps: 10 })) })),
  }, TODAY)!;
  assertEquals(many.exercises.length, 20);
  assertEquals(many.exercises[0].sets.length, 20);
  assertEquals(volumeOf(many), 80_000);
  assertEquals(typeof many.problem, "string");
  assertEquals(parseCoachWorkoutLog(bevelPush, TODAY)!.problem, null);
});

Deno.test("no category from Drona: the catalog row says it is a dumbbell lift, for the sets and the total", () => {
  const log = parseCoachWorkoutLog({ ...bevelPush, exercises: [{ name: "hammer curls", sets: [{ weight_kg: 5, reps: 10 }] }] }, TODAY)!;
  const entry = buildOutsideWorkoutEntry(log, {
    clientId: "c-2", ownerId: "user_1", now: new Date(2026, 11, 9, 9, 30), routineId: null,
    catalogDef: () => ({ name: "Hammer Curls", muscle_group: "Biceps", category: "Dumbbell", metric_type: "weight_reps" }),
  });
  assertEquals([entry.totalVolumeKg, entry.exercises[0].sets[0].weights_held], [100, 2]);
});
