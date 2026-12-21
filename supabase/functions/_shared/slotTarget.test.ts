// deno test --allow-all supabase/functions/_shared/slotTarget.test.ts
import { assertEquals } from "jsr:@std/assert@1";
import { METRIC_TYPES } from "../../../lib/exercises.ts";
import { countsReps, setsTimesTarget, slotTarget } from "./slotTarget.ts";

const filler = { sets: 1, reps_min: 8, reps_max: 8 };

Deno.test("every exercise type: reps only where the app counts reps", () => {
  assertEquals(METRIC_TYPES.length, 9);
  for (const t of METRIC_TYPES) {
    assertEquals(countsReps({ metric_type: t.value }), (t.axes as string[]).includes("reps"), t.value);
  }
});

Deno.test("each type reads as its own target, never as the filler reps", () => {
  const at = (metric_type: string, more = {}) => setsTimesTarget({ ...filler, metric_type, ...more });
  for (const t of ["weight_reps", "bodyweight_reps", "weighted_bodyweight", "assisted_bodyweight"]) assertEquals(at(t, { reps_max: 10 }), "1x8-10");
  assertEquals(at("duration", { target_duration_seconds: 45 }), "1x45s");
  assertEquals(at("duration_weight", { target_duration_seconds: 90 }), "1x90s");
  assertEquals(at("resistance_duration", { target_duration_seconds: 1200 }), "1x20 min");
  assertEquals(at("distance_duration", { target_duration_seconds: 1800 }), "1x30 min");
  assertEquals(at("distance_duration", { target_distance_m: "5000" }), "1x5 km");
  assertEquals(at("distance_duration", { target_duration_seconds: 1800, target_distance_m: 5500 }), "1x30 min / 5.5 km");
  assertEquals(at("weight_distance", { target_distance_m: 40 }), "1x40 m");
  for (const t of ["duration", "duration_weight", "distance_duration", "weight_distance", "resistance_duration"]) {
    assertEquals(at(t), "1 sets, no time or distance set");
  }
});

Deno.test("no type known: a time or distance wins over the filler, else reps", () => {
  assertEquals(slotTarget({ ...filler, target_duration_seconds: 1800 }), "30 min");
  assertEquals(slotTarget({ reps_min: 8, reps_max: 12 }), "8-12");
  assertEquals(slotTarget({ reps_min: 0, reps_max: 0 }), "");
});
