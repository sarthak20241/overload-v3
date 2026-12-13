// Run with: deno test --allow-all --no-check --unstable-sloppy-imports lib/programUnits.test.ts
//
// A plan as the person reads it: numbers and sentences move together, custom
// metrics never move, and a metric person gets the very same object back.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { metricInUnits, metricValueIn, programInUnits } from "./programUnits.ts";
import { METRIC, unitsForCountry } from "./unitPrefs.ts";

const US = unitsForCountry("US");
const metric = (kind: string, target_value: number, unit: string, extra = {}) =>
  ({ kind, target_value, unit, is_hero: false, ...extra }) as any;
const program = {
  title: "Cut to 68 kg",
  objective: "Drop from 72.5 to 68 kg.",
  target_weight_kg: 68,
  phases: [{
    job_text: "Bring weight 72.5 to 71 kg", coach_line: null,
    training_directive: "Hold 100 kg on squat", diet_directive: "1.8 g/kg protein",
    metrics: [metric("bodyweight", 71, "kg", { is_hero: true, start_value: 72.5 }), metric("custom", 15, "kg")],
  }],
} as any;

Deno.test("US: numbers and words are both in pounds, the stored kg field is not", () => {
  const p = programInUnits(program, US);
  assertEquals(p.title, "Cut to 149.9 lbs");
  assertEquals(p.phases[0].job_text, "Bring weight 159.8 to 156.5 lbs");
  assertEquals(p.phases[0].training_directive, "Hold 220.5 lbs on squat");
  assertEquals(p.phases[0].diet_directive, "1.8 g/kg protein");
  assertEquals([p.phases[0].metrics[0].target_value, p.phases[0].metrics[0].start_value, p.phases[0].metrics[0].unit], [156.5, 159.8, "lbs"]);
  assertEquals(p.target_weight_kg, 68);
});

Deno.test("a custom metric is the person's own number", () => {
  assertEquals(programInUnits(program, US).phases[0].metrics[1].target_value, 15);
});

Deno.test("metric: the same object, so nothing redraws", () => {
  assert(programInUnits(program, METRIC) === program);
  assertEquals(programInUnits(null, US), null);
});

Deno.test("distance in miles, steps untouched", () => {
  assertEquals(metricInUnits(metric("distance", 5, "km"), US).target_value, 3.1);
  assertEquals(metricInUnits(metric("steps", 8000, "steps"), US).target_value, 8000);
  assertEquals(Math.round(metricValueIn("lift_e1rm" as any, 100, US)), 220);
});
