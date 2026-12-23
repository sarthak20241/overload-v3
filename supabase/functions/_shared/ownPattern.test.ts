// Run with: deno test --allow-all supabase/functions/_shared/ownPattern.test.ts
//
// TODAY with no goal plan: the workout that comes next in what the person
// trains. Every session here is made up. The shapes are the ones the old pick
// got wrong: weekday routines offered on the wrong day, one routine offered for
// weeks while they trained past it, blank workouts, muscles saved as "Other".

import { assert, assertEquals } from "jsr:@std/assert@1";
import { exerciseMuscle } from "./muscles.ts";
import { type HistoryWorkout } from "./historySplit.ts";
import { patternLine, pickOwnDay } from "./ownPattern.ts";
import { pickToday, resolveToday, type PickRoutine, type SavedPick } from "./todayPick.ts";
import { buildSuggestion } from "./dailySuggestion.ts";

type Ex = { name: string; muscle_group: string; target_muscle?: string; metric_type: string };
const ex = (name: string, muscle_group: string, target_muscle?: string): Ex => ({ name, muscle_group, target_muscle, metric_type: "weight_reps" });

const PUSH = [ex("Bench Press", "Chest"), ex("Overhead Press", "Shoulders"), ex("Triceps Pushdown", "Triceps")];
const PULL = [ex("Lat Pulldown", "Back"), ex("Seated Row", "Back"), ex("Biceps Curl", "Biceps")];
const LEGS = [ex("Squat", "Quads"), ex("Leg Curl", "Hamstrings"), ex("Calf Raise", "Calves")];
const SHOULDERS = [ex("Lateral Raise", "Shoulders"), ex("Rear Delt Fly", "Shoulders"), ex("Shrug", "Back")];

let serial = 0;
/** A session of 3 sets each, at 18:00 on `day`. `order` restarts per exercise, as the app saves it. */
const session = (day: string, exercises: Ex[], name = "Evening workout", routine_id: string | null = null, kg = 40): HistoryWorkout & { id: string; routine_id: string | null } => ({
  id: `w${++serial}`, name, routine_id,
  started_at: `${day}T18:00:00`, finished_at: `${day}T19:00:00`, created_at: `${day}T19:00:00`,
  workout_sets: exercises.flatMap((e) => [0, 1, 2].map((order) => ({ completed: true, set_type: "normal", order, reps: 10 - order, weight_kg: kg, exercises: e }))),
});
const routine = (id: string, name: string, exercises: Ex[], created_at = "2026-10-01T09:00:00"): PickRoutine => ({
  id, name, created_at, program_phase_id: null, routine_exercises: exercises.map((exercises) => ({ exercises })),
});
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const plus = (day: string, n: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return iso(new Date(y, m - 1, d + n, 12));
};
const morning = (day: string) => new Date(`${day}T08:00:00`);
/** What TODAY offers: the routine's name, or the built day's exercises. */
const offer = (workouts: unknown[], day: string, routines: PickRoutine[] = []) => {
  const p = pickToday({ routines, workouts: workouts as never, now: morning(day) });
  if (p.kind === "history") return p.split.days[0].workout.exercises.map((e) => e.name);
  return p.kind === "planned" ? p.routine.name : p.kind;
};
const names = (list: Ex[]) => list.map((e) => e.name);
const shuffled = <T>(list: T[]) => [...list].sort((a, b) => JSON.stringify(a).length % 7 - JSON.stringify(b).length % 7).reverse();

// Monday 2 Nov 2026 on. Push on Mondays, Pull on Wednesdays, Legs on Fridays.
const WEEKS = ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"];
const byWeekday = WEEKS.flatMap((m) => [session(m, PUSH), session(plus(m, 2), PULL), session(plus(m, 4), LEGS)]);

Deno.test("blank workouts, no names, no routines: the day that comes next, built from their sessions", () => {
  // The old pick read only names, so it offered "Build a session".
  assertEquals(offer(byWeekday, "2026-11-30"), names(PUSH));
  assertEquals(offer([...byWeekday, session("2026-11-30", PUSH)], "2026-12-01"), names(PULL));
  const p = pickOwnDay(byWeekday, [], morning("2026-11-30"))!;
  assert("split" in p);
  const bench = p.split.days[0].workout.exercises[0];
  assertEquals([bench.sets, bench.reps_min, bench.reps_max, bench.weight_kg], [3, 8, 10, 40]);
  // No name to go by: the day is called after its muscles, and leg muscles are Legs.
  assertEquals(p.split.rotation.map((d) => d.name), ["Chest, Shoulders & Triceps", "Back & Biceps", "Legs"]);
});

Deno.test("by weekday: the habit of this weekday wins when the order is broken, and no name says the day", () => {
  // Mondays push, Thursdays legs; the days between change every week.
  const weeks = WEEKS.flatMap((m, i) => [
    session(m, PUSH),
    ...(i % 2 ? [session(plus(m, 1), PULL), session(plus(m, 2), SHOULDERS)] : [session(plus(m, 1), SHOULDERS), session(plus(m, 2), PULL)]),
    session(plus(m, 3), LEGS),
  ]);
  // This week they missed everything but Tuesday's. Thursday is still legs.
  const now = [...weeks, session("2026-12-01", PULL)];
  assertEquals(offer(now, "2026-12-03"), names(LEGS));
  assertEquals(patternLine(pickOwnDay(now, [], morning("2026-12-03"))!.why), "You did this on your last 4 Thursdays.");
});

Deno.test("by rotation: push, pull, legs on whatever day comes", () => {
  let day = "2026-11-01";
  const list: HistoryWorkout[] = [];
  const gaps = [1, 2, 1, 3, 1, 1, 2, 2, 1, 3, 1, 2, 1];
  gaps.forEach((g, i) => { day = plus(day, g); list.push(session(day, [PUSH, PULL, LEGS][i % 3])); });
  // 13 sessions: the last one is push.
  assertEquals(offer(list, plus(day, 1)), names(PULL));
  assertEquals(offer(list, plus(day, 2)), names(PULL));
  assertEquals(offer([...list, session(plus(day, 1), PULL)], plus(day, 2)), names(LEGS));
});

Deno.test("a saved routine that is that day is offered as itself, started from it or not", () => {
  const routines = [routine("a", "Chest stuff", PUSH), routine("b", "Back stuff", PULL)];
  assertEquals(offer(byWeekday, "2026-11-30", routines), "Chest stuff");
  // Legs has no routine: the day is built, and no other routine is put in its place.
  const now = [...byWeekday, session("2026-11-30", PUSH), session("2026-12-02", PULL)];
  assertEquals(offer(now, "2026-12-04", routines), names(LEGS));
});

Deno.test("routines named after weekdays: Friday is never offered on a Monday", () => {
  const routines = [routine("fri", "Friday", LEGS), routine("mon", "Monday", PUSH), routine("wed", "Wednesday", PULL)];
  const id = (e: Ex[]) => e === PUSH ? "mon" : e === PULL ? "wed" : "fri";
  const log = WEEKS.flatMap((m) => [[m, PUSH], [plus(m, 2), PULL], [plus(m, 4), LEGS]] as [string, Ex[]][])
    // One Friday missed: "longest ago" then says Friday on Monday.
    .filter(([d]) => d !== "2026-11-27").map(([d, e]) => session(d, e, "", id(e)));
  assertEquals(offer(log, "2026-11-30", routines), "Monday");
});

Deno.test("two saved routines with the same exercises stay two days: no Tuesday on a Friday", () => {
  const routines = [routine("tue", "Tuesday", PULL), routine("fri", "Friday", PULL), routine("mon", "Monday", PUSH)];
  const log = WEEKS.flatMap((m) => [session(m, PUSH, "", "mon"), session(plus(m, 1), PULL, "", "tue"), session(plus(m, 4), PULL, "", "fri")]);
  assertEquals(offer(log, "2026-12-01", routines), "Tuesday");
  assertEquals(offer([...log, session("2026-11-30", PUSH, "", "mon"), session("2026-12-01", PULL, "", "tue")], "2026-12-04", routines), "Friday");
});

Deno.test("not stuck: a routine they keep training past is dropped, and comes back when they do it", () => {
  const routines = [routine("legs", "Legs", LEGS), routine("push", "Push", PUSH), routine("pull", "Pull", PULL)];
  const log = [
    session("2026-11-01", LEGS, "Legs", "legs"), session("2026-11-02", PUSH, "Push", "push"), session("2026-11-03", PULL, "Pull", "pull"),
    session("2026-11-04", LEGS, "Legs", "legs"), session("2026-11-05", PUSH, "Push", "push"), session("2026-11-06", PULL, "Pull", "pull"),
  ];
  const offers: unknown[] = [];
  let day = "2026-11-07";
  // They stop doing legs: push and pull from here on.
  for (let i = 0; i < 10; i++) {
    offers.push(offer(log, day, routines));
    log.push(i % 2 ? session(day, PULL, "Pull", "pull") : session(day, PUSH, "Push", "push"));
    day = plus(day, 1);
  }
  assertEquals(offers[0], "Legs");
  assert(offers.filter((o) => o === "Legs").length <= 3, `legs offered ${offers.join(", ")}`);
  assertEquals(offers.slice(-3), ["Pull", "Push", "Pull"]);
});

Deno.test('muscle "Other" is read from target_muscle, and cardio in either column is not a lift', () => {
  assertEquals(exerciseMuscle({ muscle_group: "Other", target_muscle: "Lats" }), "back");
  assertEquals(exerciseMuscle({ muscle_group: "Chest", target_muscle: "Lats" }), "chest");
  assertEquals(exerciseMuscle({ muscle_group: "Other", target_muscle: null }), null);
  // New exercises each time, so only the muscles tell the days apart.
  const other = (n: string, m: string) => ex(n, "Other", m);
  const p = pickOwnDay([
    session("2026-11-02", [other("Press A", "Mid Chest"), other("Press B", "Upper Chest"), other("Dip", "Triceps")]),
    session("2026-11-03", [other("Row A", "Lats"), other("Row B", "Upper Back"), other("Curl A", "Biceps")]),
    session("2026-11-05", [other("Press A", "Mid Chest"), other("Press C", "Chest"), other("Extension", "Triceps")]),
  ], [], morning("2026-11-06"))!;
  assert("split" in p);
  assertEquals(p.split.days[0].name, "Back & Biceps");
  assertEquals(p.split.days[0].workout.exercises[0].muscle_group, "Lats");
});

Deno.test("two spellings of one day are one day; push 1 and push 2 stay two", () => {
  const list = [
    session("2026-11-02", PUSH, "Chest & Tricep"), session("2026-11-04", PULL, "Back"),
    session("2026-11-06", PUSH, "Chest and Triceps"), session("2026-11-08", PULL, "Back"),
    session("2026-11-10", PUSH, "Chest & Tricep"), session("2026-11-12", PULL, "Back"),
  ];
  const p = pickOwnDay(list, [], morning("2026-11-14"))!;
  assert("split" in p);
  assertEquals(p.split.rotation.map((d) => d.name), ["Chest & Tricep", "Back"]);
  assertEquals(p.split.days[0].sessions, 3);
  const two = [
    session("2026-11-02", PUSH, "Push 1"), session("2026-11-04", PUSH, "Push 2"),
    session("2026-11-06", PUSH, "Push 1"), session("2026-11-08", PUSH, "Push 2"),
  ];
  const q = pickOwnDay(two, [], morning("2026-11-10"))!;
  assert("split" in q);
  assertEquals(q.split.rotation.map((d) => d.name), ["Push 1", "Push 2"]);
  assertEquals(q.split.days[0].name, "Push 1");
});

Deno.test("a session after a long break did not come after the one before it", () => {
  const list = [session("2026-10-05", PULL), session("2026-11-12", LEGS), session("2026-11-14", PUSH), session("2026-11-16", PULL)];
  const p = pickOwnDay(list, [], morning("2026-11-17"))!;
  assert(p.why.clue === "gap");
});

Deno.test("nothing to follow is null, never a crash: one session, a long break, old one-off days", () => {
  assertEquals(pickOwnDay([], [], morning("2026-11-30")), null);
  assertEquals(pickOwnDay([session("2026-11-28", PUSH)], [], morning("2026-11-30")), null);
  assertEquals(pickOwnDay(byWeekday, [], morning("2026-12-25")), null);
  // Trained within 3 weeks, but each day only once and over two weeks ago.
  assertEquals(pickOwnDay([session("2026-11-10", PUSH), session("2026-11-12", LEGS)], [], morning("2026-11-30")), null);
  assertEquals(offer([session("2026-11-10", PUSH), session("2026-11-12", LEGS)], "2026-11-30", [routine("a", "Push", PUSH)]), "Push");
});

Deno.test("today's own session never changes the morning's pick", () => {
  const before = pickOwnDay(byWeekday, [], morning("2026-11-30"));
  assertEquals(pickOwnDay([...byWeekday, session("2026-11-30", LEGS)], [], morning("2026-11-30")), before);
});

Deno.test("the line counts what the log says", () => {
  assertEquals(patternLine({ clue: "weekday", weekday: 1, times: 3, of: 4 }), "You did this on 3 of your last 4 Mondays.");
  assertEquals(patternLine({ clue: "order", after: "Pull", times: 3, of: 3 }), "This came after Pull the last 3 times.");
  assertEquals(patternLine({ clue: "order", after: "Pull", times: 3, of: 4 }), "This came after Pull 3 of the last 4 times.");
  assertEquals(patternLine({ clue: "gap", days: 6, longest: true }), "You last did this 6 days ago. It has waited longest.");
  assertEquals(patternLine({ clue: "gap", days: 1, longest: false }), "You last did this yesterday.");
  // "Up next" is picked for tomorrow and read today.
  assertEquals(patternLine({ clue: "gap", days: 4, longest: false }, 1), "You last did this 3 days ago.");
});

Deno.test("the app and the server make the same pick and the same basis, whatever order rows come in", () => {
  const routines = [routine("a", "Chest stuff", PUSH), routine("b", "Back stuff", PULL)];
  // The older session sits in the server's 200-day read and not in the phone's 90.
  const old = session("2026-07-20", LEGS);
  const server = (workouts: unknown[], day: string) => buildSuggestion({
    routines: shuffled(routines) as never, workouts: shuffled([old, ...workouts]) as never, program: null, timeZone: "UTC",
    now: new Date(`${day}T00:05:00Z`),
  })!;
  const asUtc = byWeekday.map((w) => ({ ...w, started_at: `${w.started_at}Z`, finished_at: `${w.finished_at}Z`, created_at: `${w.created_at}Z` }));
  let log: HistoryWorkout[] = [];
  byWeekday.forEach((w, i) => {
    const day = plus(String(w.started_at).slice(0, 10), 1);
    log = byWeekday.slice(0, i + 1);
    const row = server(asUtc.slice(0, i + 1), day);
    const app = pickToday({ routines, workouts: log as never, now: morning(day) });
    assertEquals(row.routine_id, app.kind === "planned" ? app.routine.id : null, day);
    assertEquals(row.kind, app.kind === "planned" ? "planned" : "new", day);
    // Any order of rows, the same day.
    assertEquals(offer(shuffled(log), day, shuffled(routines)), offer(log, day, routines), day);
  });
});

// ── The day's saved row, with a day built from their sessions ───────────────

const NO_LEGS = [routine("a", "Chest stuff", PUSH), routine("b", "Back stuff", PULL)];
const LEGS_NEXT = [...byWeekday, session("2026-11-30", PUSH), session("2026-12-02", PULL)];
const view = (saved: Partial<SavedPick> | null, requesting = false, routines = NO_LEGS) => {
  const now = morning("2026-12-04");
  const probe = resolveToday({ routines, workouts: LEGS_NEXT as never, now, saved: null, dataReady: false, requesting: false });
  const row = saved && { day: "2026-12-04", routine_id: null, resumes_on: null, scheduled: false, basis: probe.basis, kind: "new" as const, ...saved };
  return resolveToday({ routines, workouts: LEGS_NEXT as never, now, saved: row, dataReady: true, requesting });
};

Deno.test("with routines, a 'new' row shows the day from their sessions, with no second request", () => {
  const r = view({});
  assert(r.view.kind === "history");
  assertEquals(r.view.split.days[0].workout.exercises.map((e) => e.name), names(LEGS));
  assertEquals(r.needsRequest, false);
});

Deno.test("while the server is asked, the day still shows; with no routines nothing is asked", () => {
  const r = view(null, true);
  assertEquals([r.view.kind, r.needsRequest], ["history", true]);
  assertEquals(view(null, false, []).needsRequest, false);
});

Deno.test("a day set by hand wins over the day from their sessions", () => {
  const planned = view({ kind: "planned", routine_id: "b", scheduled: true });
  assert(planned.view.kind === "planned");
  assertEquals(planned.view.routine.id, "b");
  assertEquals(planned.view.why, undefined);
  const rest = view({ kind: "rest", resumes_on: "2026-12-05", scheduled: true });
  assert(rest.view.kind === "rest");
  assertEquals(rest.view.next, null);
});

Deno.test("server: a planned day applies when the rotation's pick is a day from their sessions", () => {
  const build = (planned: unknown[]) => buildSuggestion({
    routines: NO_LEGS as never, program: null, timeZone: "UTC", now: new Date("2026-12-04T00:05:00Z"), planned: planned as never,
    workouts: LEGS_NEXT.map((w) => ({ ...w, started_at: `${w.started_at}Z`, finished_at: `${w.finished_at}Z`, created_at: `${w.created_at}Z` })) as never,
  })!;
  assertEquals([build([]).kind, build([]).routine_id], ["new", null]);
  const set = build([{ day: "2026-12-04", kind: "session", routine_id: "b", workout: null }]);
  assertEquals([set.kind, set.routine_id], ["planned", "b"]);
  const rest = build([{ day: "2026-12-04", kind: "rest", routine_id: null, workout: null }]);
  assertEquals([rest.kind, rest.routine_id, rest.resumes_on], ["rest", null, "2026-12-05"]);
});

Deno.test("a rest set by hand keeps that day's workout for the next session", () => {
  const five = [PUSH, PULL, LEGS, SHOULDERS];
  const log = WEEKS.flatMap((m) => five.map((e, i) => session(plus(m, i), e)));
  // Monday 30 is push for them, Tuesday pull. They rest on Monday.
  const on = (day: string, rests: string[], list = log) => {
    const p = pickOwnDay(list, [], morning(day), rests)!;
    return p.routine ? null : { day: p.split.days[0].workout.exercises.map((e) => e.name), line: patternLine(p.why) };
  };
  assertEquals(on("2026-12-01", [])!.day, names(PULL)); // the fault: push was jumped
  assertEquals(on("2026-12-01", ["2026-11-30"]), { day: names(PUSH), line: "Moved from Monday, your rest day." });
  // Two rests: still the first day's workout.
  assertEquals(on("2026-12-02", ["2026-11-30", "2026-12-01"])!.day, names(PUSH));
  // Once they train it, the rest is spent.
  assertEquals(on("2026-12-02", ["2026-11-30"], [...log, session("2026-12-01", PUSH)])!.line.startsWith("Moved"), false);
  // A rest on a day they never train puts nothing off, and one from long ago is over.
  assertEquals(on("2026-11-30", ["2026-11-29"])!.day, names(PUSH));
  assertEquals(on("2026-12-08", ["2026-11-30"])!.day, names(PULL));
});
