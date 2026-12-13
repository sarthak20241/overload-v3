import { assertEquals } from "jsr:@std/assert@1";
import { type LoggedSession, planDayOf, type PlanRoutine, planWeek, weekSoFar } from "./weekPlan.ts";

const slot = (name: string, muscle: string, sets = 3) => ({
  exercise: { id: name, name, muscle_group: muscle, target_muscle: null, swap_pattern: null, category: "Barbell", metric_type: "weight_reps" },
  sets, reps_min: 8, reps_max: 12, rest_seconds: 90,
});
const routine = (id: string, ...muscles: string[]): PlanRoutine => ({ id, name: id, slots: muscles.map((m, i) => slot(`${id} ${m} ${i}`, m)) });

const PUSH = routine("Push", "Chest", "Chest", "Shoulders", "Triceps");
const PULL = routine("Pull", "Back", "Back", "Biceps");
const LEGS = routine("Legs", "Quads", "Hamstrings", "Calves");
const UPPER = routine("Upper", "Chest", "Back", "Shoulders");
const LOWER = routine("Lower", "Quads", "Glutes", "Hamstrings");
const FIVE = [PUSH, PULL, LEGS, UPPER, LOWER];
const FIVE_DAYS = [true, true, true, false, true, true, false];

/** A session of a routine, done in full. `blank`: logged with no link and no telling name. */
const did = (day: string, r: PlanRoutine, blank = false): LoggedSession => ({
  day,
  routine_id: blank ? null : r.id,
  name: blank ? "Evening workout" : r.name,
  exercises: r.slots.map((s) => ({ exercise: s.exercise, sets: Array.from({ length: s.sets }, () => ({ weight_kg: 50, reps: 10 })) })),
});

const PHASE = "2026-06-01";
const WEEK2 = "2026-06-08";

Deno.test("first week of a phase: the plan's own order", () => {
  assertEquals(planWeek({ routines: FIVE, trains: FIVE_DAYS, sessions: [], weekStart: PHASE, phaseStart: PHASE }).order,
    ["Push", "Pull", "Legs", "Upper", "Lower"]);
});

Deno.test("upper and lower missed last week: they open this week, and nothing is doubled", () => {
  const w = planWeek({
    routines: FIVE, trains: FIVE_DAYS, weekStart: WEEK2, phaseStart: PHASE,
    sessions: [did("2026-06-01", PUSH), did("2026-06-03", PULL), did("2026-06-05", LEGS)],
  });
  assertEquals(w.missed, ["Upper", "Lower"]);
  assertEquals(new Set(w.order.slice(0, 2)), new Set(["Upper", "Lower"]));
  assertEquals([...w.order].sort(), ["Legs", "Lower", "Pull", "Push", "Upper"]);
});

Deno.test("legs on the last day of last week: lower does not open the next one", () => {
  const w = planWeek({
    routines: FIVE, trains: FIVE_DAYS, weekStart: WEEK2, phaseStart: PHASE,
    sessions: [did("2026-06-03", PUSH), did("2026-06-05", PULL), did("2026-06-07", LEGS)],
  });
  assertEquals(w.order[0], "Upper");
});

Deno.test("a full week: the same order again", () => {
  const w = planWeek({
    routines: FIVE, trains: FIVE_DAYS, weekStart: WEEK2, phaseStart: PHASE,
    sessions: [did("2026-06-01", PUSH), did("2026-06-02", PULL), did("2026-06-03", LEGS), did("2026-06-05", UPPER), did("2026-06-06", LOWER)],
  });
  assertEquals(w, { order: ["Push", "Pull", "Legs", "Upper", "Lower"], missed: [], days: [0, 1, 2, 4, 5] });
});

Deno.test("a week off is a break, not five missed days: go on from the last day done", () => {
  const w = planWeek({
    routines: FIVE, trains: FIVE_DAYS, weekStart: "2026-06-15", phaseStart: PHASE,
    sessions: [did("2026-06-01", PUSH), did("2026-06-03", PULL)],
  });
  assertEquals(w.missed, []);
  assertEquals(w.order[0], "Legs");
});

Deno.test("more routines than training days: the ones left out last week come next", () => {
  const three = [true, false, true, false, true, false, false];
  const w = planWeek({
    routines: FIVE, trains: three, weekStart: WEEK2, phaseStart: PHASE,
    sessions: [did("2026-06-01", PUSH), did("2026-06-03", PULL), did("2026-06-05", LEGS)],
  });
  assertEquals(w.order.length, 3);
  assertEquals(w.order.slice(0, 2), ["Upper", "Lower"]);
});

Deno.test("fewer routines than training days: each repeats, never two days in a row", () => {
  const w = planWeek({ routines: [UPPER, LOWER], trains: [true, true, false, true, true, false, false], sessions: [], weekStart: PHASE, phaseStart: PHASE });
  assertEquals(w.order, ["Upper", "Lower", "Upper", "Lower"]);
});

Deno.test("a blank workout counts as the plan day it trained", () => {
  assertEquals(planDayOf(did("2026-06-01", PULL, true), FIVE), "Pull");
  assertEquals(planDayOf(did("2026-06-01", UPPER, true), FIVE), "Upper");
  // Arms alone is no day of this plan.
  assertEquals(planDayOf(did("2026-06-01", routine("x", "Biceps", "Triceps"), true), FIVE), null);
});

Deno.test("an exercise filed under Other is read by its exact tag", () => {
  const s = did("2026-06-01", PULL, true);
  for (const e of s.exercises) e.exercise = { ...e.exercise, muscle_group: "Other", target_muscle: e.exercise.muscle_group === "Back" ? "Lats" : "Biceps Long Head" };
  assertEquals(planDayOf(s, FIVE), "Pull");
});

Deno.test("what is left of the week, and today's own session does not count", () => {
  const plan = planWeek({ routines: FIVE, trains: FIVE_DAYS, sessions: [], weekStart: PHASE, phaseStart: PHASE });
  const w = weekSoFar(plan, FIVE, [did("2026-06-01", PULL, true), did("2026-06-03", PUSH)], PHASE, "2026-06-03");
  assertEquals(w.done, ["Pull"]);
  assertEquals(w.left, ["Legs", "Push", "Upper", "Lower"]);
  assertEquals(w.sets.get("back"), 6);
});

Deno.test("a day they passed over steps back one place; it is never offered again and again", () => {
  const plan = { order: ["Push", "Pull", "Legs", "Upper", "Lower"], missed: [] };
  const left = (...s: LoggedSession[]) => weekSoFar(plan, FIVE, s, PHASE, "2026-06-07").left;
  // Push was first; they did Pull. Legs is offered next, then Push again.
  assertEquals(left(did("2026-06-02", PULL)), ["Legs", "Push", "Upper", "Lower"]);
  // Something that is no day of the plan counts too.
  assertEquals(left(did("2026-06-02", routine("Arms", "Biceps", "Triceps"))).slice(0, 2), ["Pull", "Push"]);
  // Doing the first in line, or a session opened and left, moves nothing.
  assertEquals(left(did("2026-06-02", PUSH)), ["Pull", "Legs", "Upper", "Lower"]);
  assertEquals(left(did("2026-06-02", { id: "x", name: "x", slots: [slot("x", "Biceps", 1)] }))[0], "Push");
});
