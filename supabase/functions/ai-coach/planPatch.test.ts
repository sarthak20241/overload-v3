// deno test --allow-all supabase/functions/ai-coach/planPatch.test.ts
// One change on the plan reveal: only the changed fields move, and the result
// is a whole program every app version can read.
import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import { applyPlanPatch, buildPlanPatchMessage, editPlanTool, NO_CAN, sanitizeCan } from "./planPatch.ts";
import { sanitizeAnonIntake, sanitizeAnonProgram } from "./anonOnboarding.ts";
import { normalizeMetrics } from "../_shared/phaseMetrics.ts";
import { fuelDaysFromCoach } from "../_shared/fuelDays.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
const ALL = { days: true, macros: true };

const phase = (name: string, weeks: number, extra: Record<string, unknown> = {}) => ({
  name,
  duration_weeks: weeks,
  diet: { calories: 2100, protein_g: 150, carb_g: 240, fat_g: 60 },
  training_directive: "Run twice a week",
  training_block: { split_type: "Upper/Lower", days_per_week: 4, week_pattern: ["Upper", "Lower", "Rest", "Upper", "Lower", "Rest", "Rest"] },
  ...extra,
});
// As the app holds it: stored metrics and fuel days, not the tool's words.
const program = {
  title: "Lean Cut",
  start_date: "2026-12-14",
  target_date: "2027-02-22",
  target_weight_kg: 74,
  rationale: "r",
  phases: [
    phase("Base", 6, {
      job_text: "Bring weight 80 to 77 kg",
      fuel_days: [{ dow: 6, kcal: 300, label: "Long run" }],
      metrics: [
        { kind: "bodyweight", is_hero: true, direction: "down", unit: "kg", target_value: 77, start_value: 80 },
        { kind: "sessions_per_week", is_hero: false, direction: "up", unit: "sessions", target_value: 4 },
      ],
    }),
    phase("Push", 4),
  ],
};
const apply = (patch: Record<string, unknown>, opts: Record<string, unknown> = {}) =>
  applyPlanPatch(structuredClone(program) as Any, { reply: "Done.", phases: [], ...patch }, { pinPhase1Fuel: true, can: ALL, frequency: 4, ...opts } as Any) as Any;

Deno.test("only the named field of the named phase moves", () => {
  const out = apply({ phases: [{ phase: 2, training_directive: "Bike twice a week" }] });
  assertEquals(out.program.phases[1], { ...program.phases[1], training_directive: "Bike twice a week" });
  assertEquals(out.program.phases[0].training_directive, "Run twice a week");
  assertEquals(out.program.target_date, program.target_date);
  assertEquals([out.daysPerWeek, out.macros], [null, null]);
});

Deno.test("what the app stored survives the trip: metrics and fuel days read the same", () => {
  const p = apply({}).program.phases[0];
  assertEquals(normalizeMetrics(p.metrics), (program.phases[0] as Any).metrics);
  assertEquals(fuelDaysFromCoach(p.fuel_days), (program.phases[0] as Any).fuel_days);
});

Deno.test("a new length moves the end date, counted from the start", () => {
  const out = apply({ phases: [{ phase: 2, duration_weeks: 6 }] });
  assertEquals(out.program.target_date, "2027-03-08"); // 12 weeks
});

Deno.test("split_into: same total, the weight goal shared out, names its own", () => {
  const out = apply({ phases: [{ phase: 1, split_into: [{ name: "Base A", duration_weeks: 2 }, { name: "Base B", duration_weeks: 4 }] }] });
  const ps = out.program.phases;
  assertEquals(ps.map((p: Any) => [p.name, p.duration_weeks]), [["Base A", 2], ["Base B", 4], ["Push", 4]]);
  assertEquals(ps.slice(0, 2).map((p: Any) => { const m = normalizeMetrics(p.metrics)[0]; return [m.start_value, m.target_value]; }), [[80, 79], [79, 77]]);
  assertEquals(ps[0].job_text, undefined);
  assertEquals(out.program.target_date, program.target_date);
  // Parts that do not add up: not a program we can trust.
  assertEquals(apply({ phases: [{ phase: 1, split_into: [{ name: "A", duration_weeks: 2 }, { name: "B", duration_weeks: 2 }] }] }), null);
});

Deno.test("days a week: every phase follows, and a week that does not add up is dropped", () => {
  const week = ["Upper", "Lower", "Push", "Rest", "Pull", "Legs", "Rest"];
  const out = apply({ days_per_week: 5, phases: [{ phase: 1, training_block: { split_type: "Hybrid", week_pattern: week } }] });
  assertEquals(out.daysPerWeek, 5);
  assertEquals(out.program.phases.map((p: Any) => p.training_block.days_per_week), [5, 5]);
  assertEquals(out.program.phases[0].training_block.week_pattern, week);
  assertEquals(out.program.phases[1].training_block.week_pattern, undefined);
  assertEquals(normalizeMetrics(out.program.phases[0].metrics)[1].target_value, 5);
  // An app that cannot move the answer never gets another number.
  const old = apply({ days_per_week: 5 }, { can: NO_CAN });
  assertEquals([old.daysPerWeek, old.program.phases[0].training_block.days_per_week], [null, 4]);
});

Deno.test("phase 1 fuel: calories stay, protein moves only for an app that can take it", () => {
  const diet = { calories: 1200, protein_g: 180, carb_g: 10, fat_g: 60 };
  const out = apply({ phases: [{ phase: 1, diet }, { phase: 2, diet: { calories: 2300, protein_g: 180, fat_g: 60 } }] });
  assertEquals(out.program.phases[0].diet, { calories: 2100, protein_g: 180, carb_g: 210, fat_g: 60 });
  assertEquals(out.macros, { protein: 180, fat: 60 });
  assertEquals(out.program.phases[1].diet, { calories: 2300, protein_g: 180, carb_g: 260, fat_g: 60 });
  const old = apply({ phases: [{ phase: 1, diet }] }, { can: NO_CAN });
  assertEquals([old.program.phases[0].diet, old.macros], [program.phases[0].diet, null]);
});

Deno.test("remove, add, and the patches that are not a program", () => {
  const added = { after: 1, name: "Break", duration_weeks: 1, diet: { calories: 2500, protein_g: 150 }, training_directive: "Rest up", training_block: {} };
  assertEquals(apply({ new_phases: [added] }).program.phases.map((p: Any) => p.name), ["Base", "Break", "Push"]);
  assertEquals(apply({ phases: [{ phase: 2, remove: true }] }).program.phases.length, 1);
  assertEquals(apply({ phases: [{ phase: 1, remove: true }, { phase: 2, remove: true }] }), null);
  assertEquals(apply({ phases: [{ phase: 3, name: "Ghost" }] }), null);
  assertEquals(apply({ phases: [], reply: "" }), null);
  // Never "Done." over a change that was dropped: food that cannot add up, one phase edited twice.
  assertEquals(apply({ phases: [{ phase: 2, diet: { protein_g: 500, fat_g: 100 } }] }), null);
  assertEquals(apply({ phases: [{ phase: 2, remove: true }, { phase: 2, name: "Back" }] }), null);
  assertEquals(apply({ new_phases: [{ after: 2, name: "No food", duration_weeks: 2 }] }), null);
});

Deno.test("the brief: the words are fenced, and an older app is sent back to its questions", () => {
  const s = sanitizeAnonIntake({ goal: "fat_loss", frequency: 4, targets: { kcal: 2100, protein: 150, carb: 240, fat: 60 } });
  const shown = sanitizeAnonProgram({ ...program, phases: [{ ...program.phases[0], activity: { steps_per_day: 8000 } }] })!;
  const now = buildPlanPatchMessage(s, shown, 'no """ runs', ["more rest"], ALL);
  assertStringIncludes(now, '"""\nno " runs\n"""');
  assertStringIncludes(now, "Movement: 8000 steps a day");
  assertStringIncludes(now, "Fuel days: Saturday +300 kcal (Long run)");
  assertStringIncludes(now, "1. more rest");
  assertStringIncludes(now, "set days_per_week");
  const old = buildPlanPatchMessage(s, shown, "5 days", [], NO_CAN);
  assert(!old.includes("days_per_week"));
  assertStringIncludes(old, "change nothing and tell me to change that answer");
  assert(!JSON.stringify(editPlanTool(false)).includes('"days_per_week"'));
  assertEquals(sanitizeCan(["days", 7]), { days: true, macros: false });
  assertEquals(sanitizeCan("days"), NO_CAN);
});
