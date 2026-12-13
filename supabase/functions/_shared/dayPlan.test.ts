import { assert, assertEquals } from "jsr:@std/assert@1";
import { estimateWorkoutMinutes } from "../ai-coach/sessionTime.ts";
import { type DayPlan, type DayPlanInput, kitAllows, limitsOn, nextWeight, planDay, tiredMuscles } from "./dayPlan.ts";
import { type EngineExercise, type LoggedSession, type PlanRoutine, planWeek } from "./weekPlan.ts";

const ex = (name: string, muscle: string, pattern: string, category = "Barbell", metric_type = "weight_reps"): EngineExercise =>
  ({ id: name, name, muscle_group: muscle, target_muscle: muscle, swap_pattern: pattern, category, metric_type });
const slot = (exercise: EngineExercise, sets = 3) => ({ exercise, sets, reps_min: 8, reps_max: 12, rest_seconds: 90 });

const BENCH = ex("Bench Press", "Chest", "horizontal_press");
const FLY = ex("Cable Fly", "Chest", "fly", "Cable");
const OHP = ex("Overhead Press", "Shoulders", "vertical_press");
const PUSHDOWN = ex("Cable Pushdown", "Triceps", "elbow_extension", "Cable");
const ROW = ex("Barbell Row", "Back", "horizontal_pull");
const PULLDOWN = ex("Lat Pulldown", "Back", "vertical_pull", "Cable");
const CURL = ex("Barbell Curl", "Biceps", "curl");
const SQUAT = ex("Back Squat", "Quads", "squat");
const RDL = ex("Romanian Deadlift", "Hamstrings", "hinge");
const CALF = ex("Calf Raise Machine", "Calves", "calf_raise", "Machine");
const HOME = [
  ex("Push-Up", "Chest", "horizontal_press", "Bodyweight", "bodyweight_reps"),
  ex("Pike Push-Up", "Shoulders", "vertical_press", "Bodyweight", "bodyweight_reps"),
  ex("Pull-Up", "Back", "vertical_pull", "Bodyweight", "bodyweight_reps"),
  ex("Superman", "Back", "back_extension", "Bodyweight", "bodyweight_reps"),
  ex("Bodyweight Squat", "Quads", "squat", "Bodyweight", "bodyweight_reps"),
  ex("Dumbbell Row", "Back", "horizontal_pull", "Dumbbell"),
];
const PUSH: PlanRoutine = { id: "Push", name: "Push", slots: [slot(BENCH, 4), slot(FLY), slot(OHP), slot(PUSHDOWN)] };
const PULL: PlanRoutine = { id: "Pull", name: "Pull", slots: [slot(ROW, 4), slot(PULLDOWN), slot(CURL)] };
const LEGS: PlanRoutine = { id: "Legs", name: "Legs", slots: [slot(SQUAT, 4), slot(RDL), slot(CALF)] };
const PPL = [PUSH, PULL, LEGS];
const CATALOG = [...PPL.flatMap((r) => r.slots.map((s) => s.exercise)), ...HOME];

const did = (day: string, r: PlanRoutine, weight = 50, reps = 10): LoggedSession => ({
  day, routine_id: r.id, name: r.name,
  exercises: r.slots.map((s) => ({ exercise: s.exercise, sets: Array.from({ length: s.sets }, () => ({ weight_kg: weight, reps })) })),
});

const START = "2026-06-01";
const plan = (today: string, sessions: LoggedSession[], more: Partial<DayPlanInput> = {}, weekStart = START): DayPlan => {
  const week = planWeek({ routines: PPL, trains: [true, false, true, false, true, false, false], sessions, weekStart, phaseStart: START });
  const p = planDay({ today, weekStart, phaseStart: START, week, routines: PPL, sessions, catalog: CATALOG, ...more });
  assert(p);
  return p;
};
const names = (p: DayPlan) => p.workout.exercises.map((e) => e.name);
const setsOf = (p: DayPlan, name: string) => p.workout.exercises.find((e) => e.name === name)?.sets;

Deno.test("an ordinary day: the plan's day as it is, and a true line", () => {
  const p = plan(START, []);
  assertEquals(names(p), ["Bench Press", "Cable Fly", "Overhead Press", "Cable Pushdown"]);
  assertEquals(p.changes, []);
  assertEquals(p.reason, "Push is next in your plan.");
});

Deno.test("the saved routine is never changed", () => {
  const before = JSON.stringify(PPL);
  plan("2026-06-03", [did("2026-06-02", PUSH)], { lowReadiness: true, limits: [{ kit: "none", minutes: 20 }] });
  assertEquals(JSON.stringify(PPL), before);
});

Deno.test("a trip from a date on: the same day before it, home moves after it", () => {
  const limits = [{ from: "2026-06-03", until: "2026-06-10", kit: "none" as const, why: "your trip" }];
  assertEquals(plan("2026-06-02", [], { limits }).changes, []);
  const p = plan("2026-06-03", [], { limits });
  assertEquals(names(p), ["Push-Up", "Push-Up Wide", "Pike Push-Up", "Push-Ups - Close Triceps Position"]);
  assertEquals(p.reason, "Changed for your trip.");
  assertEquals(p.workout.exercises[0].weight_kg, null);
  assertEquals([p.workout.exercises[0].reps_min, p.workout.exercises[0].reps_max], [10, 20]);
  assertEquals(plan("2026-06-11", [], { limits }, "2026-06-08").changes.filter((c) => c.kind === "swapped"), []);
});

Deno.test("no equipment means no bar either; with weights at home a dumbbell row is fine", () => {
  const [, , pullUp, superman, , dbRow] = HOME;
  assertEquals([pullUp, superman, dbRow, ROW].map((e) => kitAllows("none", e)), [false, true, false, false]);
  assertEquals([pullUp, superman, dbRow, ROW].map((e) => kitAllows("weights", e)), [false, true, true, false]);
});

Deno.test("two limits on one day: the strictest of each", () => {
  const l = limitsOn([{ kit: "weights", minutes: 45 }, { kit: "none", minutes: 60 }, { until: "2026-05-01", minutes: 10 }], START);
  assertEquals([l.kit, l.minutes], ["none", 45]);
});

Deno.test("a sore knee: squats go, the rest of the day stays", () => {
  const p = plan(START, [], { limits: [{ avoid_muscles: ["Quads"], why: "your knee" }], week: { order: ["Legs"], missed: [] } });
  assert(!names(p).includes("Back Squat"));
  assert(names(p).includes("Romanian Deadlift"));
  assertEquals(p.reason, "Changed for your knee.");
});

Deno.test("muscles that worked yesterday wait: another day of the week takes the place", () => {
  const p = plan("2026-06-03", [did("2026-06-02", { ...PUSH, id: "own", name: "Chest day" })], { week: { order: ["Push", "Push", "Pull"], missed: [] } });
  assertEquals(p.routine_id, "Pull");
  assertEquals(p.reason.startsWith("Push waits a day: your chest"), true);
});

Deno.test("tired means yesterday's real work, or a very big day two days ago", () => {
  assertEquals([...tiredMuscles([did("2026-06-02", PULL)], "2026-06-03")], ["back"]);
  assertEquals([...tiredMuscles([did("2026-06-01", PULL)], "2026-06-03")], []);
});

Deno.test("low readiness: one set less, and no weight goes up", () => {
  const sessions = [did("2026-05-28", PUSH, 60, 12)];
  const fresh = plan(START, sessions);
  const low = plan(START, sessions, { lowReadiness: true });
  assertEquals([setsOf(fresh, "Bench Press"), setsOf(low, "Bench Press")], [4, 3]);
  assertEquals([fresh.workout.exercises[0].weight_kg, low.workout.exercises[0].weight_kg], [62.5, 60]);
});

Deno.test("back is about to be left out of the week: it is blended in, with a lift they do", () => {
  // Saturday. Push and legs are done twice over, Pull never came, one day is left after today.
  const order = ["Push", "Pull", "Legs"];
  const sessions = [did("2026-05-25", PULL), did("2026-05-27", PUSH), did("2026-06-01", PUSH), did("2026-06-04", LEGS)];
  const p = plan("2026-06-07", sessions, { week: { order: [...order, "Push", "Pull"], missed: [] }, routines: PPL });
  assertEquals(p.routine_id, "Pull");
  // The last Pull of the week cannot come: more back goes into this one, or the week stays short.
  const back = p.workout.exercises.filter((e) => e.muscle_group === "Back").reduce((n, e) => n + e.sets, 0);
  assert(back >= 7);
});

Deno.test("three days a week on a five-day plan: what they never reach is added, within limits", () => {
  const UPPER: PlanRoutine = { id: "Upper", name: "Upper", slots: [slot(ex("Incline Press", "Chest", "horizontal_press")), slot(ex("Seal Row", "Back", "horizontal_pull"))] };
  const LOWER: PlanRoutine = { id: "Lower", name: "Lower", slots: [slot(ex("Leg Press", "Quads", "squat", "Machine"), 4), slot(ex("Leg Curl", "Hamstrings", "leg_curl", "Machine"), 4)] };
  const routines = [...PPL, UPPER, LOWER];
  const past = ["2026-06-01", "2026-06-03", "2026-06-05"].map((d, i) => did(d, PPL[i]));
  const week = { order: ["Upper", "Push", "Pull", "Legs", "Lower"], missed: ["Upper", "Lower"] };
  const p = planDay({ today: "2026-06-08", weekStart: "2026-06-08", phaseStart: START, week, routines, sessions: past, catalog: CATALOG });
  assert(p);
  const added = p.changes.filter((c) => c.kind === "added");
  assert(added.length >= 1 && added.length <= 2);
  assert(added.reduce((n, c) => n + (c.kind === "added" ? c.sets : 0), 0) <= 6);
  assert(p.reason.includes("so your week does not end short on"));
  assert(p.workout.name.startsWith("Upper + "));
});

Deno.test("twenty minutes is twenty minutes", () => {
  const p = plan(START, [], { limits: [{ minutes: 20 }] });
  const min = estimateWorkoutMinutes({ exercises: p.workout.exercises.map((e) => ({ sets: e.sets, reps: `${e.reps_min}-${e.reps_max}`, rest_seconds: e.rest_seconds })) });
  assert(min <= 20, `${min}`);
  assert(p.changes.some((c) => c.kind === "shorter"));
});

Deno.test("weights: up when every top set reached the range, same when not, lighter after a break", () => {
  const s = slot(BENCH);
  assertEquals(nextWeight(s, [did("2026-05-28", PUSH, 60, 12)], START)?.weight, 62.5);
  assertEquals(nextWeight(s, [did("2026-05-28", PUSH, 60, 11)], START)?.weight, 60);
  assertEquals(nextWeight(s, [did("2026-05-01", PUSH, 60, 12)], START), { weight: 54, last: 60, move: "back" });
  // Not a break: the chest kept working, on another lift.
  const fly = did("2026-05-25", { ...PUSH, slots: [slot(FLY)] });
  assertEquals(nextWeight(s, [did("2026-05-01", PUSH, 60, 10), fly], START)?.weight, 60);
  // 2.5 kg on a 10 kg lift is too big a jump: more reps first.
  assertEquals(nextWeight(s, [did("2026-05-28", PUSH, 10, 12)], START)?.weight, 10);
  assertEquals(nextWeight(s, [], START), null);
});

Deno.test("a finished week: the next one is called extra", () => {
  const p = plan("2026-06-07", [did("2026-06-01", PUSH), did("2026-06-02", PULL), did("2026-06-03", LEGS)]);
  assertEquals(p.extra, true);
  assertEquals(p.changes.filter((c) => c.kind === "added"), []);
});

Deno.test("a new plan is trusted: nothing is added in its first days, whatever they did before it", () => {
  const before = ["2026-05-12", "2026-05-19", "2026-05-26"].map((d) => did(d, PUSH));
  assertEquals(plan("2026-06-02", before).changes.filter((c) => c.kind === "added"), []);
});

Deno.test("the same muscle two days in a row: kept when the plan means it, eased when days got pushed together", () => {
  const A: PlanRoutine = { id: "A", name: "A", slots: [slot(BENCH, 4), slot(ROW, 4), slot(SQUAT)] };
  const B: PlanRoutine = { id: "B", name: "B", slots: [slot(FLY, 4), slot(RDL, 4), slot(CALF)] };
  const order = { order: ["A", "B"], missed: [] };
  const day = (days: number[]) => planDay({
    today: "2026-06-02", weekStart: START, phaseStart: START, week: { ...order, days }, routines: [A, B], sessions: [did("2026-06-01", A)], catalog: CATALOG,
  })!;
  assertEquals(setsOf(day([0, 1]), "Cable Fly"), 4);
  assertEquals(setsOf(day([0, 3]), "Cable Fly"), 2);
  assertEquals(day([0, 3]).changes, [{ kind: "eased", muscles: ["chest"] }]);
});

Deno.test("no equipment: only hand-picked home moves stand in, never whatever the list tags alike", () => {
  const odd = ex("Isometric Neck Exercise", "Shoulders", "raise", "Bodyweight", "bodyweight_reps");
  const p = plan(START, [], {
    catalog: [...CATALOG, odd], week: { order: ["Pull"], missed: [] }, limits: [{ kit: "none" }],
  });
  assertEquals(names(p), ["Doorway Towel Row", "Prone Lat Pulldown", "Towel Curl"]);
  assertEquals(p.reason, "Changed to fit what you can do today.");
});

Deno.test("weights at home: never a sport move for an ordinary lift, and a goblet squat stays", () => {
  const curl = ex("Seated Leg Curl", "Hamstrings", "leg_curl", "Machine");
  const day: PlanRoutine = { id: "Legs", name: "Legs", slots: [slot(curl), slot(ex("Goblet Squat", "Quads", "squat", "Other"))] };
  const p = planDay({
    today: START, weekStart: START, phaseStart: START, week: { order: ["Legs"], missed: [] }, routines: [day], sessions: [],
    catalog: [curl, ex("Dumbbell Clean", "Hamstrings", "olympic", "Dumbbell")], limits: [{ kit: "weights" }],
  })!;
  assertEquals(names(p), ["Sliding Leg Curl", "Goblet Squat"]);
});
