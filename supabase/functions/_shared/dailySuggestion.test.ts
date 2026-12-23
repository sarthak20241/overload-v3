// Run with: deno test supabase/functions/_shared/dailySuggestion.test.ts
//
// The server makes each user's TODAY pick at THEIR local midnight, from a
// runtime whose clock is UTC. These pin that the server sees the user's days
// the way their phone does.

import { assertEquals } from "jsr:@std/assert@1";
import { buildSuggestion, type SuggestionProgram, type SuggestionRoutine } from "./dailySuggestion.ts";
import { wallClock, isTimeZone } from "./wallClock.ts";

const PH = "phase-1";
const program: SuggestionProgram = {
  id: "prog-1",
  start_date: "2026-09-13",
  phases: [{
    id: PH, duration_weeks: 4, start_offset_weeks: 0,
    training_block: { split_type: "Push/Pull/Legs", days_per_week: 5, week_pattern: ["Push", "Pull", "Legs", "Rest", "Push", "Pull", "Rest"] },
  }],
};
const r = (id: string, created_at: string, phase: string | null = PH): SuggestionRoutine =>
  ({ id, name: id, created_at, program_phase_id: phase });
const routines = [
  r("Legs B", "2026-09-13T12:32:29Z"), r("Pull B", "2026-09-13T12:32:27Z"), r("Push B", "2026-09-13T12:32:26Z"),
  r("Legs A", "2026-09-13T12:32:25Z"), r("Pull A", "2026-09-13T12:32:24Z"), r("Push A", "2026-09-13T12:32:23Z"),
  r("Upper Body", "2026-08-22T10:28:58Z", null),
];
const done = (id: string, finishedUtc: string) =>
  ({ name: id, routine_id: id, started_at: finishedUtc, finished_at: finishedUtc, created_at: finishedUtc });
const IST = "Asia/Kolkata";

Deno.test("wall clock: a UTC moment reads as the user's local time", () => {
  assertEquals(wallClock("2026-09-13T18:30:00Z", IST), "2026-09-14T00:00:00");
  assertEquals(wallClock("2026-09-13T18:30:00Z", "America/New_York"), "2026-09-13T14:30:00");
  assertEquals(wallClock("2026-09-13T18:30:00Z", "Not/AZone"), null);
  assertEquals(isTimeZone(IST), true);
  assertEquals(isTimeZone("Mars/Olympus"), false);
});

Deno.test("the day is the user's day: 18:30 UTC is already tomorrow in India", () => {
  const row = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: new Date("2026-09-13T18:30:00Z") })!;
  assertEquals(row.day, "2026-09-14");
  assertEquals(row.kind, "planned");
  assertEquals(row.routine_id, "Push A");
});

Deno.test("at local midnight, yesterday's session moves the split on", () => {
  // Push A finished 20:00 IST on the 13th (14:30 UTC); run at 00:00 IST on the 14th.
  const row = buildSuggestion({ routines, workouts: [done("Push A", "2026-09-13T14:30:00Z")], program, timeZone: IST, now: new Date("2026-09-13T18:30:00Z") })!;
  assertEquals(row.routine_id, "Pull A");
});

Deno.test("a session finished after local midnight does not change the day's pick", () => {
  // 06:00 IST on the 14th is after that day began: the 00:00 pick stands.
  const at0000 = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: new Date("2026-09-13T18:30:00Z") })!;
  const at0700 = buildSuggestion({ routines, workouts: [done("Push A", "2026-09-14T00:30:00Z")], program, timeZone: IST, now: new Date("2026-09-14T01:30:00Z") })!;
  assertEquals(at0700.routine_id, at0000.routine_id);
  assertEquals(at0700.basis, at0000.basis);
});

Deno.test("00:10 in India is already today, though UTC still calls it yesterday", () => {
  // 00:10 IST on the 14th = 18:40 UTC on the 13th. A UTC server would count that
  // session as yesterday's and move the split on; for the user it is today's.
  const row = buildSuggestion({ routines, workouts: [done("Push A", "2026-09-13T18:40:00Z")], program, timeZone: IST, now: new Date("2026-09-13T19:00:00Z") })!;
  assertEquals(row.day, "2026-09-14");
  assertEquals(row.routine_id, "Push A");
});

Deno.test("rest days follow the phase's pattern in the user's zone", () => {
  const workouts = [done("Push A", "2026-09-13T04:00:00Z"), done("Pull A", "2026-09-14T04:00:00Z"), done("Legs A", "2026-09-15T04:00:00Z")];
  const row = buildSuggestion({ routines, workouts, program, timeZone: IST, now: new Date("2026-09-15T18:30:00Z") })!;
  assertEquals(row.day, "2026-09-16");
  assertEquals(row.kind, "rest");
  assertEquals(row.routine_id, "Push B");
  assertEquals(row.resumes_on, "2026-09-17");
  assertEquals(row.snapshot.kind, "rest");
  assertEquals(row.snapshot.exercises, []);
});

Deno.test("the basis moves when a late-synced session from before today appears", () => {
  const without = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: new Date("2026-09-14T03:00:00Z") })!;
  const withLate = buildSuggestion({ routines, workouts: [done("Push A", "2026-09-13T14:30:00Z")], program, timeZone: IST, now: new Date("2026-09-14T03:00:00Z") })!;
  assertEquals(without.basis === withLate.basis, false);
  assertEquals(withLate.routine_id, "Pull A");
});

Deno.test("no routines: build one", () => {
  const row = buildSuggestion({ routines: [], workouts: [], program: null, timeZone: IST, now: new Date("2026-09-14T03:00:00Z") })!;
  assertEquals(row.kind, "new");
  assertEquals(row.routine_id, null);
  assertEquals(row.snapshot, { kind: "new", source: "none", name: null, reason: null, exercises: [] });
});

Deno.test("an unknown zone builds nothing", () => {
  assertEquals(buildSuggestion({ routines, workouts: [], program, timeZone: "Nope/Zone", now: new Date() }), null);
});

import { latestWorkoutBeforeDay, planKey, suggestionBasis } from "./todayPick.ts";

Deno.test("the server's basis equals the phone's for the same data, so the app does not re-ask forever", () => {
  // The phone runs in the user's zone: use this runtime's zone as the user's.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = new Date("2026-09-15T09:00:00Z");
  const workouts = [done("Push A", "2026-09-13T04:00:00Z"), done("Pull A", "2026-09-14T04:00:00Z")];
  const row = buildSuggestion({ routines, workouts, program, timeZone: zone, now })!;
  const phoneProgram = {
    id: program.id, start_date: program.start_date,
    phases: program.phases.map((p) => ({ id: p.id, duration_weeks: p.duration_weeks, start_offset_weeks: p.start_offset_weeks })),
  };
  const phoneBasis = suggestionBasis(planKey(phoneProgram, routines, now), latestWorkoutBeforeDay(workouts, now));
  assertEquals(row.basis, phoneBasis);
});

Deno.test("a last session older than the app's 90-day read gives the server and the phone one basis", () => {
  // The server reads 200 days of workouts, the dashboard 90. A test account
  // whose last session was 109 days back got "#<that session>" from the server
  // and "#0" on the phone, so every app open asked again and the card showed
  // the phone's own pick instead of the saved one (2026-11-18).
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const now = new Date("2026-11-18T09:00:00Z");
  const old = done("Push A", "2026-08-01T14:22:48Z");
  const row = buildSuggestion({ routines, workouts: [old], program: null, timeZone: zone, now })!;
  const phoneBasis = suggestionBasis(planKey(null, routines, now), latestWorkoutBeforeDay([], now));
  assertEquals(row.basis, phoneBasis);
  // Inside the window both still see it.
  const recent = done("Push A", "2026-09-01T14:22:48Z");
  const row2 = buildSuggestion({ routines, workouts: [recent], program: null, timeZone: zone, now })!;
  assertEquals(row2.basis, suggestionBasis(planKey(null, routines, now), latestWorkoutBeforeDay([recent], now)));
  assertEquals(row2.basis.endsWith("#0"), false);
});

Deno.test("a freestyle session reads as the program day it trained", () => {
  // The rows as the function reads them: exercises embedded under the routine,
  // sets under the workout. Push A and Pull A from their routines, then legs
  // with no routine: Legs A is done, so Push B is next.
  const legsDay = { muscle_group: "Quads" };
  const withMuscles = routines.map((x) => x.id === "Legs A"
    ? { ...x, routine_exercises: [{ exercises: legsDay }, { exercises: { muscle_group: "Hamstrings" } }] }
    : x);
  const freestyle = {
    name: "Evening", routine_id: null,
    started_at: "2026-09-15T12:00:00Z", finished_at: "2026-09-15T13:00:00Z", created_at: "2026-09-15T12:00:00Z",
    workout_sets: [{ completed: true, set_type: "normal", exercises: legsDay }, { completed: true, set_type: "normal", exercises: { muscle_group: "Hamstrings" } }],
  };
  const row = buildSuggestion({
    routines: withMuscles,
    workouts: [done("Push A", "2026-09-13T12:00:00Z"), done("Pull A", "2026-09-14T12:00:00Z"), freestyle],
    program: { ...program, phases: [{ ...program.phases[0], training_block: {} }] },
    timeZone: IST,
    now: new Date("2026-09-15T18:30:00Z"),
  })!;
  assertEquals(row.routine_id, "Push B");
});

// ── Days planned by hand (plannedDays.ts) ───────────────────────────────────
// The case that asked for them (2026-12-08): Push was done in another app, so
// the card kept offering Push, and "do Pull tomorrow instead" had no way in.

Deno.test("a planned session replaces the rotation's pick for that day only", () => {
  // Fresh split: the rotation says Push A. Drona set Pull A for today.
  const at = new Date("2026-09-14T03:00:00Z"); // 08:30 IST on the 14th
  const plain = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at })!;
  assertEquals(plain.routine_id, "Push A");
  const planned = [{ day: "2026-09-14", kind: "session" as const, routine_id: "Pull A" }];
  const row = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at, planned })!;
  assertEquals(row.kind, "planned");
  assertEquals(row.routine_id, "Pull A");
  assertEquals(row.scheduled, true);
  // The basis is the plain pick's: the phone cannot see the plan, and a basis
  // it cannot match would make every open ask again.
  assertEquals(row.basis, plain.basis);
  // Another day's row changes nothing today.
  const tomorrowOnly = [{ day: "2026-09-15", kind: "session" as const, routine_id: "Legs A" }];
  assertEquals(buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at, planned: tomorrowOnly })!.routine_id, "Push A");
});

Deno.test("moving today's session to tomorrow: today rests, and names it for tomorrow", () => {
  const at = new Date("2026-09-14T13:00:00Z"); // 18:30 IST
  const planned = [
    { day: "2026-09-14", kind: "rest" as const, routine_id: null },
    { day: "2026-09-15", kind: "session" as const, routine_id: "Pull A" },
  ];
  const row = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at, planned })!;
  assertEquals(row.kind, "rest");
  assertEquals(row.routine_id, "Pull A");
  assertEquals(row.resumes_on, "2026-09-15");
});

Deno.test("a skipped day names the rotation's next session, after any other planned rest", () => {
  const at = new Date("2026-09-14T03:00:00Z");
  const skipTwo = [
    { day: "2026-09-14", kind: "rest" as const, routine_id: null },
    { day: "2026-09-15", kind: "rest" as const, routine_id: null },
  ];
  const row = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at, planned: skipTwo })!;
  assertEquals(row.kind, "rest");
  assertEquals(row.routine_id, "Push A"); // the rotation did not move: nothing was trained
  assertEquals(row.resumes_on, "2026-09-16");
});

Deno.test("the day after a planned rest is the rotation's again, and a missed session stays due", () => {
  // Rested on the 14th by plan; on the 15th the pick is the plain rule: still Push A.
  const planned = [{ day: "2026-09-14", kind: "rest" as const, routine_id: null }];
  const row = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: new Date("2026-09-15T03:00:00Z"), planned })!;
  assertEquals(row.kind, "planned");
  assertEquals(row.routine_id, "Push A");
});

Deno.test("a planned routine that was deleted falls back to the rotation", () => {
  const planned = [{ day: "2026-09-14", kind: "session" as const, routine_id: "Gone" }];
  const row = buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: new Date("2026-09-14T03:00:00Z"), planned })!;
  assertEquals(row.routine_id, "Push A");
});

Deno.test("a session done in another app and logged for yesterday moves the rotation on", () => {
  // The Bevel case: Push A logged afterwards for the 13th, linked to its routine.
  const row = buildSuggestion({
    routines, workouts: [done("Push A", "2026-09-13T12:00:00Z")], program, timeZone: IST, now: new Date("2026-09-14T03:00:00Z"),
  })!;
  assertEquals(row.routine_id, "Pull A");
});

Deno.test("a one-off workout keeps the rotation's row; an edited routine names that routine", () => {
  const at = new Date("2026-09-14T03:00:00Z");
  const oneOff = [{ day: "2026-09-14", kind: "session" as const, routine_id: null, workout: { name: "Hotel gym", exercises: [] } }];
  assertEquals(buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at, planned: oneOff })!.routine_id, "Push A");
  const edited = [{ day: "2026-09-14", kind: "session" as const, routine_id: "Pull A", workout: { name: "Pull, lighter", exercises: [] } }];
  assertEquals(buildSuggestion({ routines, workouts: [], program, timeZone: IST, now: at, planned: edited })!.routine_id, "Pull A");
});

Deno.test("snapshot preserves ordered exercise targets independently of routine edits", () => {
  const slots = [
    { order: 2, sets: 1, reps_min: 8, reps_max: 12, target_duration_seconds: 60, exercises: [{ name: "Bike", metric_type: "duration" }] },
    { order: 1, sets: 3, reps_min: 8, reps_max: 10, exercises: [{ name: "Squat", metric_type: "weight_reps" }] },
  ];
  const input = [{ id: "new", name: "Legs", created_at: null, program_phase_id: null, routine_exercises: slots }];
  const row = buildSuggestion({ routines: input, workouts: [], program: null, timeZone: IST, now: new Date("2026-09-14T03:00:00Z") })!;
  slots[1].exercises[0].name = "Edited";
  assertEquals(row.snapshot.source, "routine");
  assertEquals(row.snapshot.exercises.map((s) => [s.name, s.sets, s.reps_min, s.reps_max, s.target_duration_seconds]),
    [["Squat", 3, 8, 10, null], ["Bike", 1, null, null, 60]]);
});

Deno.test("still open: the first day after a plan session went by, for the workout reminder", () => {
  // Push A done on the 13th, so Pull A is up on the 14th.
  const workouts = [done("Push A", "2026-09-13T14:30:00Z")];
  const on = (day: string, planned: Parameters<typeof buildSuggestion>[0]["planned"] = []) =>
    buildSuggestion({ routines, workouts, program, timeZone: IST, now: new Date(`${day}T03:00:00Z`), planned })!;
  const rest = (day: string, source = "coach") => ({ day, kind: "rest" as const, routine_id: null, source });
  assertEquals(on("2026-09-14").snapshot.still_open, undefined);
  assertEquals(on("2026-09-15").snapshot.still_open, true);
  assertEquals(on("2026-09-15").snapshot.name, "Pull A");
  assertEquals(on("2026-09-16").snapshot.still_open, undefined); // said yesterday
  assertEquals(on("2026-09-16", [rest("2026-09-14"), rest("2026-09-15")]).snapshot.still_open, true); // first day back
  assertEquals(on("2026-09-15", [rest("2026-09-15")]).snapshot.still_open, undefined); // resting today
  // They already chose today: nothing to ask.
  assertEquals(on("2026-09-15", [{ day: "2026-09-15", kind: "session", routine_id: "Pull A" }]).snapshot.still_open, undefined);
});
