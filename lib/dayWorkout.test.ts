// Run with: deno test --allow-all --unstable-sloppy-imports lib/dayWorkout.test.ts
//
// A day's own workout (plan_day_workout): the card, the request it sends, the
// routine shape the TODAY card and the workout screen read, and the one-shot
// hand-off to Start. The saved routine is never part of any of it.

import { assertEquals } from "jsr:@std/assert@1";
import {
  clearDayWorkoutStart,
  DAY_START_TTL_MS,
  dayExerciseLine,
  dayWorkoutChange,
  dayWorkoutRoutine,
  parseCoachDayWorkout,
  peekDayWorkoutStart,
  setDayWorkoutStart,
} from "./dayWorkout.ts";
import { METRIC, unitsForCountry } from "./unitPrefs.ts";

const TODAY = "2026-12-09";
const routines = [{ id: "r-push", name: "Push" }, { id: "r-pull", name: "Pull" }];
const lighterPush = {
  summary: "Today's Push, lighter. Your saved Push stays as it is.",
  date: TODAY,
  based_on_routine: "push",
  name: "Push, lighter",
  exercises: [
    { name: "Dumbbell Bench Press", muscle_group: "Chest", category: "Dumbbell", metric_type: "weight_reps", sets: 3, reps: "8-10", rest_seconds: 120, weight_kg: 20 },
    { name: "Plank", muscle_group: "Core", metric_type: "duration", sets: 3, duration_seconds: 45, rest_seconds: 60 },
  ],
};

Deno.test("a changed routine for today: matched to the saved routine, sent with its id", () => {
  const c = parseCoachDayWorkout(lighterPush, routines, TODAY)!;
  assertEquals(c.problem, null);
  assertEquals(c.base?.id, "r-push");
  assertEquals(c.workout.exercises.map((e) => dayExerciseLine(e, METRIC)), ["3 x 8-10 · 20 kg · rest 2:00", "3 x 45s · rest 1:00"]);
  // A target to load: a round number on an American bar.
  assertEquals(dayExerciseLine(c.workout.exercises[0], unitsForCountry("US")), "3 x 8-10 · 45 lbs · rest 2:00");
  assertEquals(dayWorkoutChange(c).routine_id, "r-push");
  assertEquals(dayWorkoutChange(c).action, "workout");
});

Deno.test("a one-off has no routine; a routine they do not have, or a past day, is the card's reason", () => {
  const oneOff = parseCoachDayWorkout({ ...lighterPush, based_on_routine: undefined, name: "Hotel gym" }, routines, TODAY)!;
  assertEquals([oneOff.base, oneOff.problem, dayWorkoutChange(oneOff).routine_id], [null, null, null]);
  assertEquals(parseCoachDayWorkout({ ...lighterPush, based_on_routine: "Arms" }, routines, TODAY)!.problem, 'You have no saved routine called "Arms".');
  assertEquals(parseCoachDayWorkout({ ...lighterPush, date: "2026-12-08" }, routines, TODAY)!.problem, "That day has passed.");
  assertEquals(parseCoachDayWorkout({ ...lighterPush, exercises: [] }, routines, TODAY), null);
});

Deno.test("the routine shape: the base routine's id (rotation counts it) or 'new'; known exercises keep their ids", () => {
  const c = parseCoachDayWorkout(lighterPush, routines, TODAY)!;
  const r = dayWorkoutRoutine(TODAY, c.workout, "r-push", "user_1", (n) =>
    n === "Plank" ? { id: "ex-plank", name: "Plank", muscle_group: "Core", category: "Bodyweight", metric_type: "duration" } : null);
  assertEquals([r.id, r.name, r.day_workout], ["r-push", "Push, lighter", TODAY]);
  assertEquals(r.routine_exercises.map((e) => e.exercise_id), [`temp-day-${TODAY}-0`, "ex-plank"]);
  assertEquals(r.routine_exercises[0].target_weight_kg, 20);
  assertEquals(r.routine_exercises[1].exercises.category, "Bodyweight");
  assertEquals(dayWorkoutRoutine(TODAY, c.workout, null, "user_1").id, "new");
});

Deno.test("Start hands it over once, to the screen it opens, and not after ten minutes", () => {
  const c = parseCoachDayWorkout(lighterPush, routines, TODAY)!;
  const r = dayWorkoutRoutine(TODAY, c.workout, "r-push", "user_1");
  setDayWorkoutStart(r, 1000);
  assertEquals(peekDayWorkoutStart("r-pull", 1000), null);
  assertEquals(peekDayWorkoutStart("r-push", 2000)?.name, "Push, lighter");
  clearDayWorkoutStart();
  assertEquals(peekDayWorkoutStart("r-push", 2000), null);
  setDayWorkoutStart(r, 1000);
  assertEquals(peekDayWorkoutStart("r-push", 1000 + DAY_START_TTL_MS + 1), null);
});
