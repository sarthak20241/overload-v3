import { assert, assertEquals } from "jsr:@std/assert@1";
import { type PlannedRow, planIsSaved, type SentChange } from "./planSaved.ts";

const DAY = "2026-12-30";
const press = { name: "Seated Dumbbell Press", muscle_group: "Other", category: "Other", metric_type: "weight_reps", sets: 2, reps_min: 8, reps_max: 12, rest_seconds: 90, weight_kg: 12.5, target_duration_seconds: null, target_distance_m: null, note: "Ribs down" };
const light = { name: "Upper Dumbbell (Light)", exercises: [press] };
const sent: SentChange = { day: DAY, action: "workout", routine_id: "upper-b", workout: light };
const row = (over: Partial<PlannedRow> = {}): PlannedRow => ({ day: DAY, kind: "session", routine_id: "upper-b", workout: light, ...over });

Deno.test("the lost answer of 2026-12-30: the day holds the workout, so it is saved", () => {
  // The server fills in the muscle and the category; jsonb gives the keys back in another order.
  const stored = { exercises: [{ ...press, muscle_group: "Shoulders", category: "Dumbbell" }], name: light.name };
  assert(planIsSaved([sent], [row({ workout: stored })]));
});

Deno.test("another workout, another routine, or no row is not saved", () => {
  assertEquals(planIsSaved([sent], []), false);
  assertEquals(planIsSaved([sent], [row({ routine_id: null })]), false);
  assertEquals(planIsSaved([sent], [row({ workout: null })]), false);
  assertEquals(planIsSaved([sent], [row({ workout: { ...light, exercises: [{ ...press, sets: 3 }] } })]), false);
  assertEquals(planIsSaved([sent], [row({ workout: { ...light, exercises: [{ ...press, metric_type: "duration" }] } })]), false);
  // Drona's own morning plan already set the day: not what the card asked.
  assertEquals(planIsSaved([sent], [row({ workout: { ...light, name: "Upper Dumbbell" } })]), false);
});

Deno.test("a one-off has no routine on either side", () => {
  assert(planIsSaved([{ ...sent, routine_id: null }], [row({ routine_id: null })]));
});

Deno.test("a schedule card is saved only when every day is", () => {
  const card: SentChange[] = [
    { day: "2026-12-30", action: "rest" },
    { day: "2026-12-31", action: "session", routine_id: "push" },
    { day: "2027-01-01", action: "clear" },
  ];
  const rest: PlannedRow = { day: "2026-12-30", kind: "rest", routine_id: null, workout: null };
  const push: PlannedRow = { day: "2026-12-31", kind: "session", routine_id: "push", workout: null };
  assert(planIsSaved(card, [rest, push]));
  assertEquals(planIsSaved(card, [rest]), false);
  assertEquals(planIsSaved(card, [rest, { ...push, workout: light }]), false);
  assertEquals(planIsSaved(card, [rest, push, { ...push, day: "2027-01-01" }]), false);
  assertEquals(planIsSaved([], [rest]), false);
});
