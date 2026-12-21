// Run with: deno test --allow-all lib/activityView.test.ts
//
// Walks, runs and rides apart from training: which rows are activities, what
// an activity card shows, the week line and the 7 days of steps.

import { assertEquals } from "jsr:@std/assert@1";
import {
  activityItems,
  activityKind,
  activityToday,
  activityStats,
  activityWeek,
  formatDistance,
  formatPace,
  isActivityWorkout,
  sameSteps,
  SESSIONS_ONLY,
  splitActivities,
  averageLabel,
  daysLogged,
  noGoalStepsBar,
  stepsAverage,
  stepsByDay,
  stepsDays,
  stepsLevel,
} from "./activityView.ts";

const cardioSet = (extra: Record<string, unknown> = {}) => ({
  completed: true, set_type: "normal", exercises: { muscle_group: "Cardio", metric_type: "distance_duration" }, ...extra,
});
const chestSet = { completed: true, set_type: "normal", exercises: { muscle_group: "Chest" } };

Deno.test("a hub import is an activity, whatever its sets", () => {
  assertEquals(isActivityWorkout({ source: "health_connect", workout_sets: [] }), true);
  assertEquals(isActivityWorkout({ source: "healthkit" }), true);
});

Deno.test("an in-app session is an activity only when every exercise is cardio", () => {
  assertEquals(isActivityWorkout({ source: null, workout_sets: [cardioSet()] }), true);
  assertEquals(isActivityWorkout({ source: null, workout_sets: [cardioSet(), chestSet] }), false);
  // The dashboard keeps the server sets under `sets`.
  assertEquals(isActivityWorkout({ sets: [cardioSet()] }), true);
  // History rows group sets by exercise.
  assertEquals(isActivityWorkout({ exercises: [{ muscle_group: "Cardio", sets: [] }] }), true);
  assertEquals(isActivityWorkout({ exercises: [{ muscle_group: "Cardio" }, { muscle_group: "Legs" }] }), false);
  // A queued workout (lib/syncQueue) keeps the group on def.
  assertEquals(isActivityWorkout({ exercises: [{ def: { muscle_group: "Cardio" } }] }), true);
});

Deno.test("a session with nothing in it, or an MCP one, stays a workout", () => {
  assertEquals(isActivityWorkout({ source: null, workout_sets: [] }), false);
  assertEquals(isActivityWorkout({ source: "mcp", workout_sets: [chestSet] }), false);
  assertEquals(isActivityWorkout(null), false);
});

Deno.test("splitActivities keeps each list in order", () => {
  const a = { id: "a", source: "health_connect" };
  const b = { id: "b", workout_sets: [chestSet] };
  const c = { id: "c", workout_sets: [cardioSet()] };
  const { workouts, activities } = splitActivities([a, b, c]);
  assertEquals(workouts.map((w) => w.id), ["b"]);
  assertEquals(activities.map((w) => w.id), ["a", "c"]);
});

Deno.test("the kind comes from the name the import gave, or the exercise", () => {
  assertEquals(activityKind({ name: "Walk" }), "walk");
  assertEquals(activityKind({ name: "Treadmill run" }), "run");
  assertEquals(activityKind({ name: "Ride" }), "ride");
  assertEquals(activityKind({ name: "Hike" }), "hike");
  assertEquals(activityKind({ name: "Cardio", exercises: [{ name: "Stationary Bike" }] }), "ride");
  assertEquals(activityKind({ name: "Stairs" }), "other");
});

Deno.test("stats: distance and time from the sets, warm-ups and undone sets left out", () => {
  const w = {
    duration_seconds: 4000,
    workout_sets: [
      cardioSet({ distance_m: "10005", duration_seconds: 3600 }),
      cardioSet({ distance_m: 500, duration_seconds: 300, set_type: "warmup" }),
      cardioSet({ distance_m: 800, duration_seconds: 200, completed: false }),
    ],
  };
  assertEquals(activityStats(w), { distanceM: 10005, seconds: 3600 });
  // No set time: the workout's own.
  assertEquals(activityStats({ duration_seconds: 1800, workout_sets: [cardioSet({ distance_m: 2000 })] }), { distanceM: 2000, seconds: 1800 });
  // No distance at all.
  assertEquals(activityStats({ duration_seconds: 900, workout_sets: [cardioSet()] }), { distanceM: null, seconds: 900 });
});

Deno.test("distance and pace read the way a runner says them", () => {
  assertEquals(formatDistance(640, "km"), "640 m");
  assertEquals(formatDistance(8240, "km"), "8.24 km");
  assertEquals(formatDistance(42195, "km"), "42.2 km");
  assertEquals(formatPace("run", { distanceM: 10005, seconds: 4414 }, "km"), "7:21 /km");
  assertEquals(formatPace("ride", { distanceM: 24300, seconds: 3600 }, "km"), "24.3 km/h");
  // A bike computer left running: 1 km in an hour is not a ride speed.
  assertEquals(formatPace("ride", { distanceM: 1000, seconds: 3600 }, "km"), null);
  assertEquals(formatPace("ride", { distanceM: 1000, seconds: 3600 }, "mi"), null);
  // A watch left running on a short walk: no pace rather than 81 min/km.
  assertEquals(formatPace("walk", { distanceM: 627, seconds: 3058 }, "km"), null);
  assertEquals(formatPace("run", { distanceM: null, seconds: 600 }, "km"), null);
  assertEquals(formatPace("swim", { distanceM: 1500, seconds: 1800 }, "km"), null);
});

Deno.test("the same walk in miles", () => {
  assertEquals(formatDistance(8240, "mi"), "5.12 mi");
  assertEquals(formatDistance(42195, "mi"), "26.2 mi");
  // 10 km in 1:13:34 is 7:21 a km, 11:50 a mile.
  assertEquals(formatPace("run", { distanceM: 10005, seconds: 4414 }, "mi"), "11:50 /mi");
  assertEquals(formatPace("ride", { distanceM: 24300, seconds: 3600 }, "mi"), "15.1 mph");
});

Deno.test("the week line counts this week's activities only", () => {
  // Saturday 12 Dec 2026, local time.
  const now = new Date(2026, 11, 12, 20, 0);
  const at = (d: number, h = 8) => new Date(2026, 11, d, h).toISOString();
  const list = [
    { started_at: at(12), duration_seconds: 1800, workout_sets: [cardioSet({ distance_m: 2000 })] },
    { started_at: at(7), duration_seconds: 600, workout_sets: [cardioSet({ distance_m: 1000 })] }, // Monday
    { started_at: at(6), duration_seconds: 900, workout_sets: [] }, // last Sunday
  ];
  assertEquals(activityWeek(list, now), { count: 2, seconds: 2400, distanceM: 3000 });
});

Deno.test("steps: 7 local days oldest first, a 0 kept as no reading, the average leaves today out", () => {
  const now = new Date(2026, 11, 12, 9, 0);
  const days = stepsDays([
    { metric_date: "2026-12-12", value: 1200 },
    { metric_date: "2026-12-11", value: "10400" },
    { metric_date: "2026-12-10", value: 0 },
    { metric_date: "2026-12-06", value: 8000 },
    { metric_date: "2026-12-01", value: 99999 }, // older than the window
  ], now);
  assertEquals(days.map((d) => d.date), [
    "2026-12-06", "2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12",
  ]);
  assertEquals(days.map((d) => d.steps), [8000, null, null, null, null, 10400, 1200]);
  assertEquals(stepsAverage(days), { steps: 9200, days: 2 });
  assertEquals(stepsAverage(stepsDays([], now)), null);
  assertEquals(averageLabel(2), "2-day average");
  assertEquals(averageLabel(1), "1-day average");
  // A lone reading 5 days back is a 1-day average, never "yesterday".
  assertEquals(stepsAverage(stepsDays([{ metric_date: "2026-12-07", value: 7000 }], now)), { steps: 7000, days: 1 });
});

Deno.test("dashboard steps bar with no goal: to the person's own average, 10k with no history, never under 2k", () => {
  const now = new Date(2026, 11, 12, 9, 0);
  const week = stepsDays([
    { metric_date: "2026-12-10", value: 10000 },
    { metric_date: "2026-12-11", value: 12000 },
    { metric_date: "2026-12-12", value: 3900 },
  ], now);
  const b = noGoalStepsBar(week, 3900);
  assertEquals([b.target, b.met, b.value, b.line], [11000, false, "3.9k / 11k", "7.1k to your 2-day average"]);
  assertEquals(noGoalStepsBar(week, 12000).line, "Above your 2-day average");
  // No earlier reading: 10k.
  const none = noGoalStepsBar(stepsDays([{ metric_date: "2026-12-12", value: 500 }], now), 500);
  assertEquals([none.target, none.line], [10000, "9.5k to 10k"]);
  // A tiny history does not fill the bar at once.
  const tiny = noGoalStepsBar(stepsDays([{ metric_date: "2026-12-11", value: 300 }], now), 400);
  assertEquals([tiny.target, tiny.met, tiny.line], [2000, false, "1.6k to 2k"]);
  assertEquals(noGoalStepsBar(stepsDays([{ metric_date: "2026-12-11", value: 300 }], now), 2500).line, "Past 2k today");
});

Deno.test("the weekly goal's read leaves out what a watch sent, and both reads use it", () => {
  assertEquals(SESSIONS_ONLY, "source.is.null,source.not.in.(healthkit,health_connect)");
  for (const f of ["pillarData", "phaseMetricSeries"]) {
    const code = Deno.readTextFileSync(new URL(`./${f}.ts`, import.meta.url));
    assertEquals(code.includes(".or(SESSIONS_ONLY)"), true, f);
  }
});

Deno.test("past steps in the Activity view: the grid's shade, the days counted, the list", () => {
  const steps = stepsByDay([
    { metric_date: "2026-11-29", value: "23051" },
    { metric_date: "2026-12-18", value: 5457 },
    { metric_date: "2026-12-19", value: 10644 },
    { metric_date: "2026-12-17", value: 0 }, // no reading, so no row and no colour
    { metric_date: "2026-12-16", value: null },
  ]);
  assertEquals([...steps.keys()], ["2026-11-29", "2026-12-18", "2026-12-19"]);
  assertEquals([undefined, 0, 1, 4999, 5000, 7500, 9999, 10000].map(stepsLevel), [0, 0, 1, 1, 2, 3, 3, 4]);

  const at = (m: number, d: number, h: number) => new Date(2026, m - 1, d, h).toISOString();
  // Late and early on a local day: the day is the person's, not UTC's.
  const walks = [
    { id: "early", started_at: at(12, 18, 0) },
    { id: "late", started_at: at(12, 18, 23) },
    { id: "alone", started_at: at(12, 10, 9) },
  ];
  // Dec 18 has two walks and steps: one day. From December on, November is out.
  assertEquals(daysLogged(walks, steps, new Date(2026, 0, 1)), 4);
  assertEquals(daysLogged(walks, steps, new Date(2026, 11, 1)), 3);
  assertEquals(
    activityItems(walks, steps).map((i) => i.kind === "steps" ? `${i.date} ${i.steps}` : i.workout.id),
    ["2026-12-19 10644", "late", "early", "2026-12-18 5457", "alone", "2026-11-29 23051"],
  );
  // A re-read with the same steps is the same; a new count or a new day is not.
  assertEquals(sameSteps(steps, new Map(steps)), true);
  assertEquals(sameSteps(steps, new Map([...steps, ["2026-12-19", 10700]])), false);
  assertEquals(sameSteps(steps, new Map([...steps, ["2026-12-15", 100]])), false);
  // No recorded walk at all still fills the list: the person this was made for.
  assertEquals(activityItems([], steps).length, 3);
});

// ─── Today's line on the TODAY card's sheets ──────────────────────────────────
const NOW = new Date(2026, 11, 21, 15, 30); // 3:30 PM local
const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 11, 21 + dayOffset, h, m).toISOString();
const hub = (name: string, startedAt: string, seconds: number | null, distanceM: number | null) => ({
  name, source: "health_connect", started_at: startedAt, duration_seconds: seconds,
  workout_sets: [cardioSet({ duration_seconds: seconds, distance_m: distanceM })],
});

Deno.test("activityToday totals today by kind, in the order they happened", () => {
  const line = activityToday([
    hub("Run", at(7), 1800, 5230),
    hub("Walk", at(12), 1620, 2100),
  ], "km", NOW);
  assertEquals(line?.text, "5.2 km run · 27 min walk");
  assertEquals(line?.kind, "run");
});

Deno.test("activityToday leaves out a walk under 10 minutes, and says nothing when that is all", () => {
  assertEquals(activityToday([hub("Walk", at(9), 9 * 60, 700)], "km", NOW), null);
  // With no time, a walk under 1 km is the short one.
  assertEquals(activityToday([hub("Walk", at(9), null, 800)], "km", NOW), null);
  assertEquals(activityToday([hub("Walk", at(9), null, 1500)], "km", NOW)?.text, "1.5 km walk");
  const line = activityToday([hub("Walk", at(9), 5 * 60, 400), hub("Walk", at(13), 20 * 60, 1600)], "km", NOW);
  assertEquals(line?.text, "20 min walk");
  assertEquals(line?.parts[0].count, 1);
});

Deno.test("activityToday counts only today's local day, up to now", () => {
  assertEquals(activityToday([hub("Run", at(20, 0, -1), 1800, 5000)], "km", NOW), null);
  assertEquals(activityToday([hub("Run", at(18), 1800, 5000)], "km", NOW), null);
  assertEquals(activityToday([], "km", NOW), null);
});

Deno.test("activityToday adds up two of a kind and names the count", () => {
  const line = activityToday([hub("Run", at(6), 1500, 5000), hub("Run", at(14), 1600, 5400)], "km", NOW);
  assertEquals(line?.text, "10.4 km in 2 runs");
  const walks = activityToday([hub("Walk", at(8), 1200, null), hub("Walk", at(13), 900, null)], "km", NOW);
  assertEquals(walks?.text, "35 min in 2 walks");
});

Deno.test("activityToday reads in miles for a miles person", () => {
  assertEquals(activityToday([hub("Run", at(7), 1800, 5150)], "mi", NOW)?.text, "3.2 mi run");
  // Rounding never shows "1000 m" or "100.0 km".
  assertEquals(activityToday([hub("Run", at(7), 300, 999.6)], "km", NOW)?.text, "1 km run");
  assertEquals(activityToday([hub("Ride", at(7), 14400, 99960)], "km", NOW)?.text, "100 km ride");
});

Deno.test("activityToday: a ride in distance, an hour as 1h, named cardio by its own name", () => {
  assertEquals(activityToday([hub("Ride", at(7), 3900, 21000)], "km", NOW)?.text, "21 km ride");
  assertEquals(activityToday([hub("Walk", at(7), 3900, null)], "km", NOW)?.text, "1h 5m walk");
  assertEquals(activityToday([hub("Elliptical", at(7), 1500, null)], "km", NOW)?.text, "25 min elliptical");
  assertEquals(activityToday([hub("HIIT", at(7), 1200, null)], "km", NOW)?.text, "20 min HIIT");
  // Nothing to measure: the word alone, starting the line with a capital.
  assertEquals(activityToday([{ name: "Run", source: "healthkit", started_at: at(7) }], "km", NOW)?.text, "Run");
});

Deno.test("activityToday: an in-app cardio session counts like an import", () => {
  const w = { name: "Morning run", started_at: at(7), sets: [cardioSet({ distance_m: 3000, duration_seconds: 1000 })] };
  assertEquals(isActivityWorkout(w), true);
  assertEquals(activityToday([w], "km", NOW)?.text, "3 km run");
});
