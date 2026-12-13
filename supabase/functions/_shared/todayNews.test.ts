import { assert, assertEquals } from "jsr:@std/assert@1";
import type { BriefInput, BriefSession } from "./todayBrief.ts";
import { lowRecovery, mayBePain, newsToday, onlyWeakSign, type PlannedExercise, type SavedDay, type SavedWeek, whereWeStand } from "./todayNews.ts";
import { type Standing, wordsOf } from "./todayWords.ts";

// Week Mon 8 to Sun 14 June 2026: legs Tue, pull Thu, legs Sat.
const ex = (name: string): PlannedExercise => ({ name, sets: 4, reps_min: 8, reps_max: 12, seconds: null, rest_seconds: 90, load: "normal" });
const week = (more: Partial<SavedWeek> = {}): SavedWeek => ({
  made_on: "2026-06-08", ends_on: "2026-06-14", focus: "legs", if_then: [], standing: [], readings: [], question: null, seen: [],
  sessions: [
    { id: "S1", name: "Legs A", routine_id: "legs", exercises: [ex("Squat"), ex("Leg Curl")], muscles: { quads: 4, hamstrings: 4 }, why: "" },
    { id: "S2", name: "Pull", routine_id: "pull", exercises: [ex("Row"), ex("Curl")], muscles: { back: 4, biceps: 4 }, why: "" },
    { id: "S3", name: "Legs B", routine_id: "legs", exercises: [ex("Lunge"), ex("Leg Curl")], muscles: { quads: 4, hamstrings: 4 }, why: "" },
  ],
  days: [["08", null], ["09", "S1"], ["10", null], ["11", "S2"], ["12", null], ["13", "S3"], ["14", null]].map(([d, session]) => ({ day: `2026-06-${d}`, session: session as string | null })),
  ...more,
});
const MUSCLE: Record<string, string> = { Squat: "Quads", "Leg Curl": "Hamstrings", Lunge: "Quads", Row: "Back", Curl: "Biceps", Bench: "Chest", Run: "Cardio" };
const did = (day: string, names: string[], more: Partial<BriefSession> = {}): BriefSession => ({
  day: `2026-06-${day}`, name: "Session", routine_id: null, source: null, minutes: 50, note: null,
  exercises: names.map((name) => ({ exercise: { id: name, name, muscle_group: MUSCLE[name], target_muscle: MUSCLE[name] }, sets: Array.from({ length: name === "Run" ? 0 : 4 }, () => ({ weight_kg: 50, reps: 10 })) })), ...more,
});
const at = (day: string, more: Partial<BriefInput> = {}): BriefInput => ({
  today: `2026-06-${day}`, profile: {}, program: null, phases: [], metrics: [], routines: [], allRoutines: [], sessions: [did("07", ["Bench"])], offers: [], plannedDays: [],
  planChanges: [], notes: [], chat: [], cards: [], recovery: [], food: [], weights: [], ...more,
});
const morning = (day: string, more: Partial<SavedDay> = {}): SavedDay => ({
  day: `2026-06-${day}`, by: "drona", change: "keep", how_sure: "sure", session: null, workout: null, card: "", question: null, offer_lighter: false, days: [],
  added: [], ended: [], readings: [], seen: [], help: "none", remake_week: false, ...more,
});
const kinds = (b: BriefInput, w = week(), m: SavedDay[] = []) => newsToday(b, w, m).map((n) => n.kind);
const hotel: Standing = { id: "F1", kind: "limit", means: "in a hotel, no kit", from: "2026-06-11", until: "2026-06-13", minutes: null, quotes: [] };

Deno.test("a normal morning has no news: after the planned session, after a rest day, on the first day", () => {
  assertEquals(kinds(at("08")), []);
  assertEquals(kinds(at("09")), []);
  assertEquals(kinds(at("10", { sessions: [did("07", ["Bench"]), did("09", ["Squat", "Leg Curl"])] })), []);
});

Deno.test("new words wake Drona once; answered words do not wake it again", () => {
  const b = at("09", { chat: [{ at: "2026-06-08 21:00", user: "my knee hurts on stairs", drona: "ok" }] });
  const [n] = newsToday(b, week(), []);
  assertEquals([n.kind, n.refs], ["words", ["M1"]]);
  const key = wordsOf(b)[0].key;
  assertEquals(kinds(b, week({ seen: [key] })), []);
  assertEquals(kinds({ ...b, today: "2026-06-10", sessions: [did("09", ["Squat", "Leg Curl"])] }, week(), [morning("09", { seen: [key] })]), []);
  assert(mayBePain(b, whereWeStand(week(), [], b.today)));
  assert(!mayBePain(b, whereWeStand(week({ seen: [key] }), [], b.today)));
});

Deno.test("what the week plan knew is already in its sessions: no news on that day", () => {
  assertEquals(kinds(at("11", { sessions: [did("09", ["Squat", "Leg Curl"])] }), week({ standing: [hotel] })), []);
});

Deno.test("a limit the week plan did not know stays news on its training days, until its last day", () => {
  const m = [morning("10", { added: [{ ...hotel, id: "F9", from: "2026-06-10" }] })];
  const trained = { sessions: [did("09", ["Squat", "Leg Curl"]), did("11", ["Row", "Curl"])] };
  assertEquals(kinds(at("12", trained), week(), m), [], "a rest day has nothing to change");
  assertEquals(kinds(at("13", trained), week(), m), ["since_plan"]);
  assertEquals(kinds(at("13", trained), week(), [morning("10", { added: [{ ...hotel, id: "F9", until: "2026-06-12" }] })]), []);
  assertEquals(kinds(at("13", trained), week(), [...m, morning("12", { ended: ["F9"] })]), []);
});

Deno.test("legs missed with no word: news, with the number of days, for three mornings", () => {
  const w = (mornings: string[]) => mornings.map((d) => morning(d, { days: [{ day: `2026-06-${d}`, session: "S1" }] }));
  const recent = { sessions: [did("08", ["Bench"])] };
  assertEquals(kinds(at("10", recent)), ["missed"]);
  assert(newsToday(at("11", recent), week(), w(["10"]))[0].text.includes("2 days in a row"));
  assertEquals(kinds(at("12", recent), week(), w(["10", "11"])), ["missed"]);
  assertEquals(kinds(at("13", { sessions: [did("09", ["Bench"], { exercises: [] }), did("10", ["Bench"])] }), week(), w(["10", "11", "12"])), ["missed"], "done something on the 10th: counts from there");
  assertEquals(kinds(at("13", recent), week(), w(["10", "11", "12"])), ["away"]);
});

Deno.test("another session, a workout on a rest day, and a main lift left out are news", () => {
  assertEquals(kinds(at("10", { sessions: [did("09", ["Bench"])] })), ["other_session"]);
  assertEquals(kinds(at("11", { sessions: [did("09", ["Squat", "Leg Curl"]), did("10", ["Bench"])] })), ["other_session"]);
  assertEquals(kinds(at("10", { sessions: [did("09", ["Leg Curl"])] })), ["cut_short"]);
  assertEquals(kinds(at("10", { sessions: [did("09", ["Lunge", "Leg Curl"], { name: "My own leg day" })] })), [], "other exercises for the same muscles are the same session");
});

Deno.test("gone for longer does not wake Drona every morning", () => {
  const b = { sessions: [did("04", ["Bench"])] };
  assertEquals(kinds(at("09", b)), ["away"]);
  assertEquals(kinds(at("10", b)), []);
});

Deno.test("a long run is news only before a training day", () => {
  const run = did("10", ["Run"], { minutes: 70 });
  const trained = [did("09", ["Squat", "Leg Curl"])];
  assertEquals(kinds(at("11", { sessions: [...trained, run] })), ["long_cardio"]);
  assertEquals(kinds(at("11", { sessions: [...trained, { ...run, minutes: 30 }] })), []);
  assertEquals(kinds(at("11", { sessions: [...trained, { ...run, name: "Evening Walk" }] })), [], "a walk is not leg work");
});

Deno.test("recovery is measured against their own normal, and invented numbers do not count", () => {
  const days = (today: number, n = 8, more = {}) => [...Array.from({ length: n }, (_, i) => ({ day: `2026-06-0${i + 1}`, sleep_min: 430, sleep_is_default: false, quality: null, readiness: 70, early_read: false, steps: null, rhr: null, hrv: null })),
    { day: "2026-06-09", sleep_min: 430, sleep_is_default: false, quality: null, readiness: today, early_read: false, steps: null, rhr: null, hrv: null, ...more }];
  assert(lowRecovery(at("09", { recovery: days(50) }))!.includes("usual is 70"));
  assertEquals(lowRecovery(at("09", { recovery: days(60) })), null);
  assertEquals(lowRecovery(at("09", { recovery: days(50, 3) })), null, "too little history");
  assertEquals(lowRecovery(at("09", { recovery: days(50, 8, { early_read: true }) })), null);
  assertEquals(lowRecovery(at("09", { recovery: days(70, 8, { sleep_min: 240 }) })), "slept 4h 00m");
  assertEquals(lowRecovery(at("09", { recovery: days(70, 8, { sleep_min: 240, sleep_is_default: true }) })), null);
  const news = newsToday(at("09", { recovery: days(50) }), week(), []);
  assert(onlyWeakSign(news));
  assert(!onlyWeakSign([...news, { kind: "missed", text: "" }]));
});

Deno.test("where we stand: later mornings win, and questions are remembered for a week", () => {
  const now = whereWeStand(week({ standing: [hotel], question: { ask: "Knee OK?", options: [] } }), [
    morning("09", { days: [{ day: "2026-06-11", session: "S1" }], ended: ["F1"], question: { ask: "Why no legs?", options: [] } }),
    morning("12", { days: [{ day: "2026-06-11", session: null }] }),
  ], "2026-06-11");
  assertEquals(now.days.find((d) => d.day === "2026-06-11")!.session, "S1", "a later morning is not known yet");
  assertEquals(now.standing, []);
  assertEquals(now.asked.map((a) => a.ask), ["Why no legs?", "Knee OK?"]);
});

Deno.test("a day they set to rest themselves is told as their choice, not as a miss", () => {
  const b = at("10", { plannedDays: [{ day: "2026-06-09", kind: "rest", routine_id: null, workout_name: null }] });
  const [n] = newsToday(b, week(), []);
  assert(n.text.includes("their choice"), n.text);
});
