// Run with: deno test --allow-all supabase/functions/_shared/
//
// TODAY with no routines: the split a person's own sessions follow. A real
// account imported its Hevy history (Push 1 / Pull 1 / Legs / Pull 2, every
// exercise muscle "Other") and was offered "Build a session" every day. The
// sessions here are made up in that shape.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { sessionKey, splitSignature, type HistoryWorkout } from "./historySplit.ts";
import { patternLine, pickOwnDay } from "./ownPattern.ts";
import { pickToday, pickUpNext, type PickRoutine } from "./todayPick.ts";
import { buildSuggestion } from "./dailySuggestion.ts";

const set = (name: string, weight: number, reps: number, extra: Record<string, unknown> = {}) => ({
  completed: true, set_type: "normal", weight_kg: weight, reps,
  exercises: { name, muscle_group: "Other", category: "Custom", metric_type: "weight_reps" }, ...extra,
});
const sets = (name: string, weight: number, reps: number[]) => reps.map((r, i) => set(name, weight, r, { order: i }));

const PUSH = [...sets("Bench Press (Barbell)", 40, [8, 8, 6]), ...sets("Shoulder Press (Dumbbell)", 12, [10, 9, 8]), ...sets("Triceps Pushdown", 20, [12, 10, 10])];
const PULL1 = [...sets("Lat Pulldown (Cable)", 30, [10, 8, 8]), ...sets("Dumbbell Row", 15, [10, 10, 9]), ...sets("Hammer Curl (Dumbbell)", 7.5, [12, 10, 10])];
const PULL2 = [...sets("Lat Pulldown - Close Grip (Cable)", 35, [9, 8, 6]), ...sets("Face Pull", 30, [13, 9, 9]), ...sets("Hammer Curl (Cable)", 25, [8, 6, 5])];
const LEGS = [...sets("Romanian Deadlift (Smith Machine)", 30, [8, 8, 8]), ...sets("Lunge (Dumbbell)", 12.5, [10, 10]), ...sets("Standing Calf Raise (Smith)", 20, [12, 12, 12])];
const CARDIO = [{ completed: true, set_type: "normal", duration_seconds: 1800, exercises: { name: "Treadmill", muscle_group: "Other", metric_type: "duration" } }];

const w = (name: string, day: string, s: unknown[]): HistoryWorkout => ({
  name, started_at: `${day}T18:00:00`, finished_at: `${day}T19:00:00`, created_at: "2026-12-11T17:15:00", workout_sets: s as HistoryWorkout["workout_sets"],
});

const HISTORY: HistoryWorkout[] = [
  w("Pull 2", "2026-12-10", PULL2),
  w("Legs", "2026-12-09", LEGS),
  w("Push 1 + Cardio", "2026-12-08", PUSH),
  w("Pull 1", "2026-12-07", PULL1),
  w("mini legs", "2026-12-03", LEGS.slice(0, 3)),
  w("Evening workout 🏋️", "2026-12-02", CARDIO),
  w("Pull + Cardio", "2026-12-01", [...PULL1, ...CARDIO]),
  w("Push 1", "2026-11-30", PUSH),
  w("Legs", "2026-11-29", LEGS),
  w("Late night workout 🌙", "2026-11-28", CARDIO),
  w("FBD", "2026-11-22", [...PUSH.slice(0, 3), ...LEGS.slice(0, 3), ...PULL1.slice(0, 3)]),
  w("Pull 1", "2026-11-16", PULL1),
  w("Push 1", "2026-11-11", PUSH),
  w("Legs", "2026-11-10", LEGS),
  w("Pull 1", "2026-11-09", PULL1),
  w("Pull 2", "2026-10-01", PULL2),
];
const NOW = new Date("2026-12-12T19:00:00");
/** The day and the rotation, for someone with no routines. */
const splitOf = (workouts: HistoryWorkout[], now: Date) => {
  const pick = pickOwnDay(workouts, [], now);
  return pick && "split" in pick ? pick.split : null;
};

Deno.test("session names: the day, not how it went", () => {
  assertEquals(sessionKey("Push 1 + Cardio"), "push 1");
  assertEquals(sessionKey("Push 1, light"), "push 1");
  assertEquals(sessionKey("mini legs"), "legs");
  assertEquals(sessionKey("Leg 2"), "legs 2");
  assertEquals(sessionKey("Legs 1 | Short"), "legs 1");
  assertEquals(sessionKey("Upper body + Abs"), "upper");
  assertEquals(sessionKey("Sunday core"), "core");
  assertEquals(sessionKey("Late night workout 🌙"), null);
  assertEquals(sessionKey("Evening workout 🏋️"), null);
  assertEquals(sessionKey("Imported Workout"), null);
  assertEquals(sessionKey("Cardio"), null);
  assertEquals(sessionKey("Elliptical"), null);
  // A day's own name stays whole: "&" is part of it, "heavy" is a different day, a row is a lift.
  assertEquals(sessionKey("Chest & Triceps + Cardio"), "chest triceps");
  assertEquals(sessionKey("Heavy Legs"), "heavy legs");
  assertEquals(sessionKey("Back + Row"), "back");
  assertEquals(sessionKey("Row day"), "row");
  assertEquals(sessionKey("Day 1"), "day 1");
  assertEquals(sessionKey("Morning Day 2 + abs"), "day 2");
  assertEquals(sessionKey("Workout A"), "workout a");
});

Deno.test("the rotation: days done twice in 12 weeks, plus a numbered day of a regular family", () => {
  const split = splitOf(HISTORY, NOW)!;
  assert(split);
  // FBD once, a bare "Pull" beside Pull 1 / Pull 2, and cardio are no days of their own.
  assertEquals(split.rotation.map((d) => d.name), ["Pull 1", "Push 1", "Legs", "Pull 2"]);
});

Deno.test("today: no second pull day running, so Pull 1 waits after Pull 2", () => {
  const split = splitOf(HISTORY, NOW)!;
  assertEquals(split.days[0].name, "Push 1");
  // Then the rest, the one trained longest ago first.
  assertEquals(split.days.map((d) => d.name), ["Push 1", "Pull 1", "Legs", "Pull 2"]);
});

Deno.test("the day's workout: the exercises they repeat, each with its last sets, reps and top weight", () => {
  const split = splitOf(HISTORY, NOW)!;
  const legs = split.days.find((d) => d.name === "Legs")!;
  // All three, though the "mini legs" of Dec 3 had one.
  assertEquals(legs.workout.exercises.map((e) => e.name), ["Romanian Deadlift (Smith Machine)", "Lunge (Dumbbell)", "Standing Calf Raise (Smith)"]);
  const bench = split.days[0].workout.exercises[0];
  assertEquals([bench.name, bench.sets, bench.reps_min, bench.reps_max, bench.weight_kg], ["Bench Press (Barbell)", 3, 6, 8, 40]);
  assertEquals(bench.note, "Last time 40 kg x 8, 8, 6");
});

Deno.test("the line under the card says why this day", () => {
  assertEquals(patternLine(pickOwnDay(HISTORY, [], NOW)!.why), "You last did this 4 days ago.");
});

Deno.test("no split: too little, or a history weeks old", () => {
  assertEquals(splitOf([], NOW), null);
  assertEquals(splitOf([w("Push 1", "2026-12-10", PUSH)], NOW), null);
  assertEquals(splitOf(HISTORY, new Date("2027-01-05T10:00:00")), null);
});

Deno.test("a session today does not count yet; tomorrow it turns the rotation", () => {
  const today = w("Push 1", "2026-12-12", PUSH);
  const withToday = [today, ...HISTORY];
  assertEquals(splitOf(withToday, new Date("2026-12-12T08:00:00"))!.days[0].name, "Push 1");
  assertEquals(pickToday({ routines: [], workouts: withToday as never, now: new Date("2026-12-12T21:00:00") }).kind, "complete");
  const next = pickUpNext({ routines: [], workouts: withToday as never, now: new Date("2026-12-12T21:00:00") }).pick;
  assert(next.kind === "history");
  assertEquals(next.split.days[0].name, "Legs");
});

Deno.test("TODAY with no routines offers the day from history; with none to read, Build", () => {
  const pick = pickToday({ routines: [], workouts: HISTORY as never, now: NOW });
  assert(pick.kind === "history");
  assertEquals(pick.split.days[0].name, "Push 1");
  assertEquals(pickToday({ routines: [], workouts: [], now: NOW }).kind, "new");
});

Deno.test("history gets a separate snapshot while the old wire row stays 'new'", () => {
  const row = buildSuggestion({ routines: [], workouts: HISTORY as never, program: null, timeZone: "Asia/Kolkata", now: new Date("2026-12-12T00:05:00+05:30") });
  assertEquals(row?.kind, "new");
  assertEquals(row?.routine_id, null);
  assertEquals(row?.snapshot.kind, "planned");
  assertEquals(row?.snapshot.source, "history");
  assertEquals(row?.snapshot.name, "Push 1");
  assert((row?.snapshot.exercises.length ?? 0) > 0);
  assert(!!row?.snapshot.reason);
});

Deno.test("saved as routines (muscles all Other), the rotation still reads the same", () => {
  const split = splitOf(HISTORY, NOW)!;
  const routines: PickRoutine[] = split.rotation.map((d, i) => ({
    id: `r${i}`, name: d.name, created_at: `2026-12-12T13:00:0${i}Z`, program_phase_id: null,
    routine_exercises: d.workout.exercises.map((e) => ({ exercises: { name: e.name, muscle_group: "Other" } })),
  })).reverse();
  const today = pickToday({ routines, workouts: HISTORY as never, now: NOW });
  assert(today.kind === "planned");
  // "Push 1 + Cardio" counts as Push 1 by name; Pull 1 waits behind Pull 2.
  assertEquals(today.routine.name, "Push 1");
  const after = pickToday({ routines, workouts: [w("Push 1", "2026-12-12", PUSH), ...HISTORY] as never, now: new Date("2026-12-13T09:00:00") });
  assert(after.kind === "planned");
  assertEquals(after.routine.name, "Legs");
});

Deno.test("the save offer's signature changes only when the days do", () => {
  const a = splitOf(HISTORY, NOW)!;
  const b = splitOf([w("Push 1", "2026-12-12", PUSH), ...HISTORY], new Date("2026-12-13T09:00:00"))!;
  assertEquals(splitSignature(a), splitSignature(b));
  assertEquals(splitSignature(a), "leg|pull 1|pull 2|push 1");
});
