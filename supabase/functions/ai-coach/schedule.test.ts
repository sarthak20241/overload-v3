// Run with: deno test supabase/functions/ai-coach/schedule.test.ts
//
// What Drona is told about the TODAY card and the days set by hand.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { dayWorkoutLines, scheduleForContext, weekForContext } from "./schedule.ts";
import { dailyPlanStory, HOW_IT_WORKS } from "./dailyPlan.ts";
import { FROM_HOUR, UNTIL_HOUR } from "../drona-today/run.ts";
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
      const answer = () => Promise.resolve(rows[table] instanceof Error ? { data: null, error: rows[table] } : { data: rows[table] ?? null, error: null });
      // deno-lint-ignore no-explicit-any
      const q: any = { maybeSingle: answer, then: (ok: any, no: any) => answer().then(ok, no) };
      for (const m of ["select", "order", "limit", "lte", "gte"]) q[m] = () => q;
      q.eq = (col: string, v: unknown) => { if (col === "user_id") asked.push(`${table}:${v}`); return q; };
      return q;
    },
  };
}
const morning = (day: string, week_id: number, plan = {}, trace = {}) => ({ day, week_id, plan: { by: "plan", card: "", days: [], readings: [], question: null, ...plan }, trace });
const ROWS = {
  drona_today_people: { mode: "show" },
  drona_week_plans: { id: 2, program: "2026-12-06|Strong", plan: { ...WEEK, made_on: "2026-12-08", readings: [], if_then: ["If Pull is missed, drop arms."], question: null }, trace: { words: [] } },
  coach_programs: { title: "Strong", start_date: "2026-12-06" },
  drona_day_plans: [morning("2026-12-09", 2, { days: [{ day: "2026-12-10", session: "S2" }] }), morning("2026-12-07", 1, { days: [{ day: "2026-12-10", session: "S9" }] })],
};

Deno.test("reading the week: shown people only, their own rows, this program, and a fault costs only the week", async () => {
  const db = fakeDb(ROWS);
  const got = (await readWeekPlan(db, "u1", TODAY))!;
  assertEquals([got.week.focus, got.days], ["Squat up.", [{ day: "2026-12-10", session: "S2" }]]);
  assertEquals(db.asked.sort(), ["coach_programs:u1", "drona_day_plans:u1", "drona_today_people:u1", "drona_week_plans:u1"]);
  for (const more of [{ drona_today_people: { mode: "hidden" } }, { drona_today_people: null }, { coach_programs: { title: "New", start_date: "2026-12-09" } }, { drona_week_plans: new Error("down") }]) {
    assertEquals(await readWeekPlan(fakeDb({ ...ROWS, ...more }), "u1", TODAY), null);
  }
  const other = fakeDb({ drona_today_people: null });
  await readWeekPlan(other, "u2", TODAY);
  assertEquals(other.asked, ["drona_today_people:u2"], "one read for someone without a plan");
});

Deno.test("a morning of last week never moves this week's days", async () => {
  const got = await readWeekPlan(fakeDb({ ...ROWS, drona_day_plans: [ROWS.drona_day_plans[1]] }), "u1", TODAY);
  assertEquals([got!.days, (got!.story as any).mornings.length], [null, 1]);
});

Deno.test("an odd saved row costs the reasons, not the week", async () => {
  const bad = { ...ROWS.drona_week_plans, plan: { ...ROWS.drona_week_plans.plan, if_then: "not a list" } };
  const got = await readWeekPlan(fakeDb({ ...ROWS, drona_week_plans: bad }), "u1", TODAY);
  assertEquals([got?.week.focus, got?.story], ["Squat up.", null]);
});

Deno.test("the hours Drona names are the hours it works", () => {
  assert(HOW_IT_WORKS.includes(`between ${FROM_HOUR}:00 and ${UNTIL_HOUR}:00 their time`));
});

Deno.test("the story: why each morning decided what it did, without the planning page's labels or our faults", () => {
  const word = { means: "Only 20 minutes on Monday.", used: "Legs cut to 20 minutes. [S1, M3]", lasts: "one_day", until: "2026-12-08", refs: ["M3"] };
  const s = dailyPlanStory(
    { plan: { ...WEEK, made_on: "2026-12-06", if_then: [], question: null, readings: [{ says: "Skips arms.", because: "Two weeks.", sure: "maybe", until: "2026-12-20" }] }, trace: { words: [{ ...word, until: null, lasts: "until_they_say" }] } },
    [
      morning("2026-12-09", 1, { by: "safe", card: "Same day, no squats.", workout: { name: "Legs" } }, { what_happened: "No usable answer: S1 has 30 sets.", news: [] }),
      morning("2026-12-08", 1, { by: "drona", card: "Short Legs.", workout: { name: "Legs" }, question: { ask: "Is Tuesday free?", options: [] }, remake_week: true }, { what_happened: "Pull was missed for work.", words: [word], news: [{ kind: "words", text: "not answered yet: M3" }, { kind: "missed", text: '"Pull" [S2] was not done.' }] }),
      morning("2026-12-07", 1, { session: null, card: "Rest." }),
      morning("2026-12-06", 1, { by: "hand", card: "Push, as you set it." }),
    ],
  ) as any;
  assertEquals(s.this_week.your_conclusions, [{ you_think: "Skips arms.", because: "Two weeks.", how_sure: "maybe", until: "2026-12-20" }]);
  assertEquals(s.this_week.what_they_told_you[0].counts_until, "they say it changed");
  const [safe, changed, rest, hand] = s.mornings;
  assertEquals(changed.what_was_new, ["They told you something.", '"Pull" was not done.']);
  assertEquals(changed.what_they_told_you, [{ they_meant: "Only 20 minutes on Monday.", what_you_did: "Legs cut to 20 minutes.", counts_until: "2026-12-08" }]);
  assertEquals([changed.session, changed.why, changed.you_wanted_to_ask, "week" in changed], ["Legs", "Short Legs.", "Is Tuesday free?", true]);
  assertEquals([rest.session, hand.session, "how_you_read_the_last_days" in safe], ["rest", undefined, false]);
  assert(!/\[S\d|M3|30 sets/.test(JSON.stringify(s)));
});

Deno.test("a run or a hold in a day's workout shows its time or distance, not its filler reps", () => {
  assertEquals(dayWorkoutLines({ exercises: [
    { name: "Treadmill Run", metric_type: "distance_duration", sets: 1, reps_min: 8, reps_max: 8, rest_seconds: 15, target_duration_seconds: 1800 },
    { name: "Farmer Carry", metric_type: "weight_distance", sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 60, target_distance_m: 40, weight_kg: 24 },
    { name: "Plank", metric_type: "duration", sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 60 },
  ] } as never), [
    "Treadmill Run 1x30 min, rest 15s",
    "Farmer Carry 3x40 m @24kg, rest 60s",
    "Plank 3 sets, no time or distance set, rest 60s",
  ]);
});
