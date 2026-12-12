// Run with: deno test --allow-all supabase/functions/ai-coach/userUnits.test.ts
import { assert, assertEquals } from "jsr:@std/assert@1";
import { unitsForContext } from "./userUnits.ts";
import { UNIT_OPTIONS, unitsForCountry } from "../../../lib/unitPrefs.ts";

Deno.test("metric, unset or broken: nothing is added", () => {
  for (const v of [null, undefined, "lbs", [], {}, { lift: "stone" }, { lift: "constructor" }, unitsForCountry("DE")]) {
    assertEquals(unitsForContext(v), null);
  }
});

Deno.test("US: every unit, and the rule covers each", () => {
  const u = unitsForContext(unitsForCountry("US"))!;
  assertEquals(
    [u.lifted_weights, u.body_weight, u.height_and_tape, u.distance, u.food_amounts],
    ["lbs", "lbs", "feet and inches", "miles", "oz"],
  );
  for (const f of ["2.205", "2.54", "1.609", "28.35", "steps of 5"]) assert(u.rule.includes(f), f);
});

Deno.test("only the units that differ are named in the rule", () => {
  const gb = unitsForContext(unitsForCountry("GB"))!;
  assertEquals(gb.lifted_weights, "kg");
  assert(gb.rule.includes("1.609") && gb.rule.includes("2.54"));
  assert(!gb.rule.includes("lbs") && !gb.rule.includes("oz"));
  // Pounds on the scale only: no word about loading a bar.
  const body = unitsForContext({ lift: "kg", body: "lbs" })!;
  assert(body.rule.includes("2.205") && !body.rule.includes("steps of 5"));
});

Deno.test("every word the app can store is known here", () => {
  for (const [kind, options] of Object.entries(UNIT_OPTIONS)) {
    const metric = { lift: "kg", body: "kg", length: "cm", distance: "km", food: "g" } as Record<string, string>;
    for (const o of options) {
      assertEquals(unitsForContext({ [kind]: o }) === null, o === metric[kind], `${kind} ${o}`);
    }
  }
});
