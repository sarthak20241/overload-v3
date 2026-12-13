// Run with: deno test supabase/functions/ai-coach/schedule.test.ts
//
// What Drona is told about the TODAY card and the days set by hand.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { scheduleForContext } from "./schedule.ts";

const TODAY = "2026-12-09";

Deno.test("today's card from the rotation, with the days planned ahead", () => {
  const s = scheduleForContext(
    TODAY,
    { day: TODAY, kind: "planned", resumes_on: null, routines: { name: "Pull" } },
    [
      { day: "2026-12-11", kind: "session", routines: [{ name: "Legs" }] },
      { day: "2026-12-10", kind: "rest" },
      { day: "2026-12-08", kind: "rest" }, // past: dropped
    ],
  )!;
  assertEquals(s.today_card, { session: "Pull", set_by: "rotation" });
  assertEquals(s.planned_days, [{ day: "2026-12-10", rest: true }, { day: "2026-12-11", session: "Legs" }]);
});

Deno.test("a day set by hand says so, and a rest day names what follows", () => {
  const s = scheduleForContext(
    TODAY,
    { day: TODAY, kind: "rest", resumes_on: "2026-12-10", routines: { name: "Pull" } },
    [{ day: TODAY, kind: "rest" }, { day: "2026-12-10", kind: "session", routines: { name: "Pull" } }],
  )!;
  assertEquals(s.today_card, { rest: true, next: "Pull", next_on: "2026-12-10", set_by: "plan" });
});

Deno.test("yesterday's row is not today's card; nothing at all is null", () => {
  assertEquals(scheduleForContext(TODAY, { day: "2026-12-08", kind: "planned", resumes_on: null, routines: { name: "Push" } }, []), null);
  assertEquals(scheduleForContext(TODAY, null, null), null);
  const onlyPlan = scheduleForContext(TODAY, null, [{ day: "2026-12-12", kind: "session", routines: null }])!;
  assertEquals(onlyPlan.today_card, undefined);
  assertEquals(onlyPlan.planned_days, [{ day: "2026-12-12", session: "(deleted routine)" }]);
});

Deno.test("a day's own workout reads as its exercises, and what it was made from", () => {
  const workout = {
    name: "Push, lighter",
    exercises: [
      { name: "Dumbbell Bench Press", sets: 3, reps_min: 8, reps_max: 10, rest_seconds: 120, weight_kg: 20, note: "slow lowering" },
      { name: "Plank", sets: 3, reps_min: 0, reps_max: 0, rest_seconds: 60, target_duration_seconds: 45 },
    ],
  };
  const s = scheduleForContext(
    TODAY,
    { day: TODAY, kind: "planned", resumes_on: null, routines: { name: "Push" } },
    [
      { day: TODAY, kind: "session", workout, routines: { name: "Push" } },
      { day: "2026-12-11", kind: "session", workout: { name: "Hotel gym", exercises: [] }, routines: null },
    ],
  )!;
  assertEquals(s.today_card, {
    session: "Push, lighter",
    changed_copy_of: "Push",
    exercises: ["Dumbbell Bench Press 3x8-10 @20kg, rest 120s (slow lowering)", "Plank 3x45s, rest 60s"],
    set_by: "plan",
  });
  assertEquals((s.planned_days as Record<string, unknown>[])[1], { day: "2026-12-11", session: "Hotel gym", one_off: true, exercises: [] });
});

Deno.test("no routines: today_card is the day from the user's own sessions, with the rotation", () => {
  const exercise = (name: string, weight: number) => ({
    name, muscle_group: "Other", category: "Custom", metric_type: "weight_reps", sets: 3, reps_min: 8, reps_max: 10,
    rest_seconds: 90, weight_kg: weight, target_duration_seconds: null, target_distance_m: null, note: null,
  });
  const day = (name: string, last: string, ex: ReturnType<typeof exercise>[]) => ({
    key: name.toLowerCase(), name, sessions: 2,
    lastDone: Date.parse(`${last}T18:00:00`),
    workout: { name, exercises: ex },
  });
  const push = day("Push 1", "2026-12-08", [exercise("Bench Press (Barbell)", 40)]);
  const pull = day("Pull 1", "2026-12-07", [exercise("Lat Pulldown (Cable)", 30)]);
  const s = scheduleForContext("2026-12-12", { day: "2026-12-12", kind: "new", resumes_on: null }, [], { days: [push, pull], rotation: [pull, push] });
  const card = s?.today_card as Record<string, unknown>;
  assertEquals(card.session, "Push 1");
  assertEquals(card.from_history, true);
  assertEquals(card.exercises, ["Bench Press (Barbell) 3x8-10 @40kg, rest 90s"]);
  assertEquals(card.rotation, [
    { day: "Pull 1", last_done: "2026-12-07", sessions_12_weeks: 2 },
    { day: "Push 1", last_done: "2026-12-08", sessions_12_weeks: 2 },
  ]);
  // Without a split to read, the card still says there are no routines.
  const none = scheduleForContext("2026-12-12", { day: "2026-12-12", kind: "new", resumes_on: null }, [], null);
  assertEquals(none?.today_card, { no_routines: true, set_by: "rotation" });
  assert(String(s?.note).includes("They have no saved routines"));
});

Deno.test("with saved routines, a day from their own sessions is not told as having none", () => {
  const day = {
    key: "pull", name: "Pull", sessions: 3, lastDone: Date.parse("2026-12-08T18:00:00"),
    workout: { name: "Pull", exercises: [] },
  };
  const row = { day: "2026-12-12", kind: "new", resumes_on: null };
  const s = scheduleForContext("2026-12-12", row, [], { days: [day], rotation: [day] }, true)!;
  assertEquals((s.today_card as Record<string, unknown>).session, "Pull");
  assert(!String(s.note).includes("no saved routines:"));
  // Nothing readable: say nothing, not "no routines".
  assertEquals(scheduleForContext("2026-12-12", row, [], null, true), null);
});

Deno.test("a day set by Drona's own morning plan is not told as the user's choice", () => {
  const row = { day: "2026-06-08", kind: "session", workout: { name: "Legs", exercises: [], why: "Legs moved to today." }, routines: null };
  const mine = scheduleForContext("2026-06-08", null, [{ ...row, source: "drona" }])! as any;
  assertEquals([mine.today_card.by_your_daily_plan, mine.today_card.why], [true, "Legs moved to today."]);
  assert(mine.note.includes("the user did not"));
  const theirs = scheduleForContext("2026-06-08", null, [{ ...row, source: "coach" }])! as any;
  assertEquals([theirs.today_card.by_your_daily_plan, theirs.note.includes("by_your_daily_plan")], [undefined, false]);
});
