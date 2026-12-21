// deno test --allow-all supabase/functions/ai-coach/routineSlots.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { withSlotTargets } from "./routineSlots.ts";

Deno.test("coach_find_routines: each exercise says its target; a run has no reps", () => {
  const slot = (metric_type: string | null, more = {}) =>
    ({ exercise_id: "e", sets: 1, reps_min: 8, reps_max: 8, target_duration_seconds: null, target_distance_m: null, exercises: { name: "X", metric_type }, ...more });
  const out = withSlotTargets({ id: "r", name: "Monday", routine_exercises: [slot("distance_duration", { target_duration_seconds: 1800 }), slot(null), slot("duration")] }) as { routine_exercises: Record<string, unknown>[] };
  assertEquals(out.routine_exercises.map((s) => [s.target, "reps_min" in s]), [["30 min", false], ["8", true], ["none set", false]]);
  // The exact columns stay, so an edit can send the slot back as it was.
  assertEquals(out.routine_exercises[0].target_duration_seconds, 1800);
  // A header-only read is untouched.
  assertEquals(withSlotTargets({ id: "r", name: "Monday" }), { id: "r", name: "Monday" });
});
