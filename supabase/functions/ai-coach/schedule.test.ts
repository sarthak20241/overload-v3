// Run with: deno test supabase/functions/ai-coach/schedule.test.ts
//
// What Drona is told about the TODAY card and the days set by hand.

import { assertEquals } from "jsr:@std/assert@1";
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
