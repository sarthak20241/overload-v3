// Run with: deno test supabase/functions/ai-coach/schedule.test.ts
//
// What Drona is told about the TODAY card and the days set by hand.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { scheduleForContext, weekForContext } from "./schedule.ts";
import { readWeekPlan } from "./weekPlanRead.ts";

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

Deno.test("no routines: today_card is the day from the user's own sessions, with the rotation", () => {
  const exercise = (name: string, weight: number) => ({
    name, muscle_group: "Other", category: "Custom", metric_type: "weight_reps", sets: 3, reps_min: 8, reps_max: 10,
    rest_seconds: 90, weight_kg: weight, target_duration_seconds: null, target_distance_m: null, note: null,
  });
  const day = (name: string, last: string, ex: ReturnType<typeof exercise>[]) => ({
    key: name.toLowerCase(), name, sessions: 2,
    lastDone: Date.parse(`${last}T18:00:00`),
    workout: { name, exercises: ex },
  });
  const push = day("Push 1", "2026-12-08", [exercise("Bench Press (Barbell)", 40)]);
  const pull = day("Pull 1", "2026-12-07", [exercise("Lat Pulldown (Cable)", 30)]);
  const s = scheduleForContext("2026-12-12", { day: "2026-12-12", kind: "new", resumes_on: null }, [], { days: [push, pull], rotation: [pull, push] });
  const card = s?.today_card as Record<string, unknown>;
  assertEquals(card.session, "Push 1");
  assertEquals(card.from_history, true);
  assertEquals(card.exercises, ["Bench Press (Barbell) 3x8-10 @40kg, rest 90s"]);
  assertEquals(card.rotation, [
    { day: "Pull 1", last_done: "2026-12-07", sessions_12_weeks: 2 },
    { day: "Push 1", last_done: "2026-12-08", sessions_12_weeks: 2 },
  ]);
  // Without a split to read, the card still says there are no routines.
  const none = scheduleForContext("2026-12-12", { day: "2026-12-12", kind: "new", resumes_on: null }, [], null);
  assertEquals(none?.today_card, { no_routines: true, set_by: "rotation" });
  assert(String(s?.note).includes("They have no saved routines"));
});

Deno.test("with saved routines, a day from their own sessions is not told as having none", () => {
  const day = {
    key: "pull", name: "Pull", sessions: 3, lastDone: Date.parse("2026-12-08T18:00:00"),
    workout: { name: "Pull", exercises: [] },
  };
  const row = { day: "2026-12-12", kind: "new", resumes_on: null };
  const s = scheduleForContext("2026-12-12", row, [], { days: [day], rotation: [day] }, true)!;
  assertEquals((s.today_card as Record<string, unknown>).session, "Pull");
  assert(!String(s.note).includes("no saved routines:"));
  // Nothing readable: say nothing, not "no routines".
  assertEquals(scheduleForContext("2026-12-12", row, [], null, true), null);
});

Deno.test("a day set by Drona's own morning plan is not told as the user's choice", () => {
  const row = { day: "2026-06-08", kind: "session", workout: { name: "Legs", exercises: [], why: "Legs moved to today." }, routines: null };
  const mine = scheduleForContext("2026-06-08", null, [{ ...row, source: "drona" }])! as any;
  assertEquals([mine.today_card.by_your_daily_plan, mine.today_card.why], [true, "Legs moved to today."]);
  assert(mine.note.includes("the user did not"));
  const theirs = scheduleForContext("2026-06-08", null, [{ ...row, source: "coach" }])! as any;
  assertEquals([theirs.today_card.by_your_daily_plan, theirs.note.includes("by_your_daily_plan")], [undefined, false]);
});

const ex = (name: string, more = {}) => ({ name, sets: 3, reps_min: 8, reps_max: 12, seconds: null, rest_seconds: 90, load: "normal", ...more });
const WEEK = {
  ends_on: "2026-12-12",
  focus: "Squat up.",
  sessions: [
    { id: "S1", name: "Legs", why: "Legs first.", exercises: [ex("Squat")] },
    { id: "S2", name: "Pull", why: "Back work.", exercises: [ex("Row", { load: "lighter" }), ex("Plank", { seconds: 40 })] },
    { id: "S3", name: "Push", why: "Chest.", exercises: [ex("Bench", { reps_min: 5, reps_max: 5 })] },
  ],
  days: [{ day: "2026-12-09", session: "S1" }, { day: "2026-12-10", session: null }, { day: "2026-12-11", session: "S2" }, { day: "2026-12-12", session: "S3" }],
};

Deno.test("the week: only the coming days, with the workouts they hold", () => {
  const w = weekForContext(TODAY, WEEK, null, [])! as any;
  assertEquals(w.days, [
    { day: "2026-12-10", weekday: "Thursday", rest: true },
    { day: "2026-12-11", weekday: "Friday", session: "Pull" },
    { day: "2026-12-12", weekday: "Saturday", session: "Push" },
  ]);
  assertEquals(w.sessions.map((s: any) => [s.name, s.exercises]), [
    ["Pull", ["Row 3x8-12, lighter than last time", "Plank 3x40s"]],
    ["Push", ["Bench 3x5"]],
  ]);
});

Deno.test("the week: the last morning's order wins, and the user's own day wins over both", () => {
  const moved = [{ day: "2026-12-10", session: "S2" }, { day: "2026-12-11", session: null }];
  const w = weekForContext(TODAY, WEEK, moved, [
    { day: "2026-12-12", kind: "rest", source: "coach" },
    { day: "2026-12-11", kind: "rest", source: "drona" },
  ])! as any;
  assertEquals(w.days.map((d: any) => [d.day, d.session ?? "rest", d.set_by_user ?? false]), [["2026-12-10", "Pull", false], ["2026-12-11", "rest", false], ["2026-12-12", "rest", true]]);
  assertEquals(w.sessions.map((s: any) => s.name), ["Pull"]);
});

Deno.test("the week: gone when it is over, and the schedule says other days follow it", () => {
  assertEquals(weekForContext("2026-12-13", WEEK, null, []), null);
  assertEquals((weekForContext("2026-12-12", WEEK, null, [])! as any).days, []);
  const s = scheduleForContext(TODAY, null, [], null, false, weekForContext(TODAY, WEEK, null, []))! as any;
  assert(s.week_plan && s.note.includes("every other day follows week_plan") && s.week_plan.to_move.includes("plan_day_workout"));
  assertEquals([s.week_plan.until, s.week_plan.next_week_made_on], ["2026-12-12 (Saturday)", "2026-12-13 (Sunday)"]);
  const none = scheduleForContext(TODAY, null, [{ day: TODAY, kind: "rest" }])! as any;
  assert(!("week_plan" in none) && none.note.includes("every other day follows the rotation") && !none.note.includes("week_plan"));
});

/** Answers each table from `rows`, and keeps which tables and users were asked. */
function fakeDb(rows: Record<string, unknown>, asked: string[] = []) {
  return {
    asked,
    from(table: string) {
      // deno-lint-ignore no-explicit-any
      const q: any = {};
      for (const m of ["select", "order", "limit", "lte"]) q[m] = () => q;
      q.eq = (col: string, v: unknown) => { if (col === "user_id") asked.push(`${table}:${v}`); return q; };
      q.maybeSingle = () => Promise.resolve(rows[table] instanceof Error ? { data: null, error: rows[table] } : { data: rows[table] ?? null, error: null });
      return q;
    },
  };
}

Deno.test("reading the week: shown people only, their own rows, this program, and a fault costs only the week", async () => {
  const rows = {
    drona_today_people: { mode: "show" },
    drona_week_plans: { id: 1, program: "2026-12-06|Strong", plan: WEEK },
    coach_programs: { title: "Strong", start_date: "2026-12-06" },
    drona_day_plans: { plan: { days: [{ day: "2026-12-10", session: "S2" }] } },
  };
  const db = fakeDb(rows);
  assertEquals(await readWeekPlan(db, "u1", TODAY), { week: WEEK, days: [{ day: "2026-12-10", session: "S2" }] });
  assertEquals(db.asked.sort(), ["coach_programs:u1", "drona_day_plans:u1", "drona_today_people:u1", "drona_week_plans:u1"]);
  for (const more of [{ drona_today_people: { mode: "hidden" } }, { drona_today_people: null }, { coach_programs: { title: "New", start_date: "2026-12-09" } }, { drona_week_plans: new Error("down") }]) {
    assertEquals(await readWeekPlan(fakeDb({ ...rows, ...more }), "u1", TODAY), null);
  }
  const other = fakeDb({ drona_today_people: null });
  await readWeekPlan(other, "u2", TODAY);
  assertEquals(other.asked, ["drona_today_people:u2"], "one read for someone without a plan");
});
