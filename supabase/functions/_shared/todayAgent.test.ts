// The week and the day with a scripted model: what code holds, whatever the AI answers.
import { assert, assertEquals } from "jsr:@std/assert@1";
import type { BriefInput, BriefSession } from "./todayBrief.ts";
import type { PlannedExercise, SavedWeek } from "./todayNews.ts";
import { planTheDay, planTheWeek, weekDays } from "./todayAgent.ts";
import { type Standing, wordsOf } from "./todayWords.ts";

const E = (name: string, muscle: string, category = "Barbell", metric_type = "weight_reps") => ({ id: name, name, muscle_group: muscle, target_muscle: muscle, swap_pattern: null, category, metric_type });
const CATALOG = [E("Squat", "Quads"), E("Leg Press", "Quads", "Machine"), E("Leg Curl", "Hamstrings", "Machine"), E("Row", "Back"), E("Curl", "Biceps"), E("Plank", "Abs", "Bodyweight", "duration")];
const slot = (i: number) => ({ exercise: CATALOG[i], sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90 });
const LEGS = { id: "r-legs", name: "Legs", slots: [slot(0), slot(2)] };
const PULL = { id: "r-pull", name: "Pull", slots: [slot(3), slot(4)] };
const ex = (name: string, more: Partial<PlannedExercise> = {}): PlannedExercise => ({ name, sets: 3, reps_min: 8, reps_max: 12, seconds: null, rest_seconds: 90, load: "normal", ...more });
const did = (day: string, r: typeof LEGS, reps = 10): BriefSession => ({ day, name: r.name, routine_id: r.id, source: null, minutes: 40, note: null, exercises: r.slots.map((s) => ({ exercise: s.exercise, sets: [1, 2, 3].map(() => ({ weight_kg: 60, reps })) })) });
const brief = (today: string, more: Partial<BriefInput> = {}): BriefInput => ({
  today, time: "07:00", profile: { goal: "strength", minutes: 45 },
  program: { title: "Strong", objective: null, goal: "strength", start: "2026-06-08", total_weeks: 8, target_date: null, made: "2026-06-07" },
  phases: [{ seq: 0, name: "Base", start_offset_weeks: 0, duration_weeks: 4, job: null, training: null, low_readiness: null, emphasis: null, note: null, pattern: null, steps: null, cardio_per_week: null }],
  metrics: [], routines: [LEGS, PULL], allRoutines: [LEGS, PULL], sessions: [did("2026-06-06", LEGS)], offers: [], plannedDays: [], planChanges: [], notes: [], chat: [], cards: [], recovery: [], food: [], weights: [], ...more,
});
const WEEK: SavedWeek = {
  made_on: "2026-06-08", ends_on: "2026-06-14", focus: "Squat up.", if_then: [], standing: [], readings: [], question: null, seen: [],
  sessions: [{ id: "S1", name: "Legs", routine_id: "r-legs", exercises: [ex("Squat"), ex("Leg Curl")], muscles: { quads: 3, hamstrings: 3 }, why: "Legs first." }, { id: "S2", name: "Pull", routine_id: "r-pull", exercises: [ex("Row"), ex("Curl")], muscles: { back: 3, biceps: 3 }, why: "Back work." }],
  days: ["08", "09", "10", "11", "12", "13", "14"].map((d) => ({ day: `2026-06-${d}`, session: d === "09" ? "S1" : d === "11" ? "S2" : null })),
};
const from = (d: string) => WEEK.days.filter((x) => x.day >= d);

type Answer = Record<string, unknown> | "down";
/** Answers in order; keeps what was sent. */
function model(...answers: Answer[]) {
  // deno-lint-ignore no-explicit-any
  const sent: any[] = [];
  const fetchFn = ((_: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    const a = answers.shift();
    if (!a || a === "down") return Promise.resolve(new Response("{}", { status: 529 }));
    return Promise.resolve(new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(a) }], usage: {} })));
  }) as unknown as typeof fetch;
  return { deps: { anthropicKey: "k", fetchFn }, sent, left: answers };
}
const dayAnswer = (today: string, more = {}) => ({
  words: [], not_about_training: [], standing: [], readings: [], readings_over: [], what_happened: "", how_sure: "sure", change: "keep",
  days: from(today), name: "", exercises: [], card: "As planned.", offer_lighter: false, question: null, help: "none", remake_week: false, ...more,
});
const line = (more = {}) => ({ refs: ["M1"], kind: "limit", means: "20 minutes", lasts: "one_day", from: null, until: null, minutes: null, used: "shorter", ...more });
const say = (at: string, user: string) => ({ chat: [{ at, user, drona: null }] });
const OK = { problems: [] };
const no = (...exercises: string[]) => ({ problems: [{ ref: "M1", what: "loads the knee", exercises, kind: "hurts" }] });
const names = (w: { exercises: { name: string }[] } | null) => w?.exercises.map((e) => e.name) ?? null;

Deno.test("nothing new: the week's session with weights from the log, and no AI call", async () => {
  const m = model();
  const { day } = await planTheDay(brief("2026-06-09", { sessions: [did("2026-06-06", LEGS, 12)] }), CATALOG, WEEK, [], m.deps);
  assertEquals([day.by, names(day.workout), m.sent.length], ["plan", ["Squat", "Leg Curl"], 0]);
  assertEquals(day.workout!.exercises[0].weight_kg, 62.5, "12 reps in all sets: one step up from 60");
});

Deno.test("one weak sign: the workout stays with the lighter button, and no AI call", async () => {
  const m = model();
  const { day } = await planTheDay(brief("2026-06-09", { recovery: [{ day: "2026-06-09", sleep_min: 250, sleep_is_default: false, quality: null, readiness: null, early_read: false, steps: null, rhr: null, hrv: null }] }), CATALOG, WEEK, [], m.deps);
  assertEquals([day.change, day.offer_lighter, m.sent.length], ["keep", true, 0]);
});

Deno.test("a guess may not make a big change: it is sent back, and the second answer counts", async () => {
  const m = model(dayAnswer("2026-06-10", { change: "new", how_sure: "maybe", name: "Easy", exercises: [ex("Row"), ex("Curl")] }), dayAnswer("2026-06-10", { change: "move", how_sure: "unknown", days: from("2026-06-10").map((d) => d.day === "2026-06-10" ? { ...d, session: "S1" } : d), card: "Legs moved to today." }));
  const { day } = await planTheDay(brief("2026-06-10"), CATALOG, WEEK, [], m.deps);
  assert(m.sent[1].messages.at(-1).content.includes("too big a change"));
  assertEquals([day.by, day.change, day.session, names(day.workout)], ["drona", "move", "S1", ["Squat", "Leg Curl"]]);
  assertEquals(day.days[0], { day: "2026-06-10", session: "S1" });
});

Deno.test("a message with no answer is sent back; a limit for today shortens today only", async () => {
  const b = brief("2026-06-09", say("2026-06-09 06:50", "only 20 minutes today"));
  const short = dayAnswer("2026-06-09", { words: [line({ minutes: 20 })], change: "lighter", name: "Legs", exercises: [ex("Squat")], card: "Just squats, 20 minutes." });
  const m = model(dayAnswer("2026-06-09"), short, OK);
  const { day } = await planTheDay(b, CATALOG, WEEK, [], m.deps);
  assert(m.sent[1].messages.at(-1).content.includes("no answer for M1"));
  assertEquals([names(day.workout), day.added[0].from, day.added[0].until, day.seen], [["Squat"], "2026-06-09", "2026-06-09", [wordsOf(b)[0].key]]);
});

Deno.test("a workout longer than the time they gave goes back", async () => {
  const long = dayAnswer("2026-06-09", { words: [line({ minutes: 20 })], change: "lighter", name: "Legs", exercises: [ex("Squat", { sets: 6, rest_seconds: 240 }), ex("Leg Curl", { sets: 4 })] });
  const m = model(long, long);
  const { day } = await planTheDay(brief("2026-06-09", say("2026-06-09 06:50", "only 20 minutes today")), CATALOG, WEEK, [], m.deps);
  assert(m.sent[1].messages.at(-1).content.includes("they have 20"));
  assertEquals(day.by, "plan", "twice unusable: the week's session");
});

Deno.test("the second AI says no once: Drona puts it right", async () => {
  const b = brief("2026-06-09", say("2026-06-08 20:00", "my knee hurts when I squat"));
  const knee = line({ kind: "pain", means: "knee hurts in squats", lasts: "until_they_say" });
  const m = model(dayAnswer("2026-06-09", { words: [knee] }), no("Squat"), dayAnswer("2026-06-09", { words: [knee], change: "swap", name: "Legs", exercises: [ex("Leg Curl")], card: "No squats, so your knee can rest [M1]." }), OK);
  const { day, problems } = await planTheDay(b, CATALOG, WEEK, [], m.deps);
  assertEquals([day.by, names(day.workout), problems.length], ["drona", ["Leg Curl"], 1]);
  assertEquals(day.card, "No squats, so your knee can rest.", "labels never reach the person");
  assertEquals(day.added[0].until, null);
});

Deno.test("the second AI says no twice: the part in doubt goes out, with a question; too little left is a question only", async () => {
  const b = brief("2026-06-09", say("2026-06-08 20:00", "my knee hurts when I squat"));
  const knee = line({ kind: "pain", lasts: "until_they_say" });
  const three = dayAnswer("2026-06-09", { words: [knee], change: "swap", name: "Legs", exercises: [ex("Squat"), ex("Leg Curl"), ex("Row")] });
  const safe = (await planTheDay(b, CATALOG, WEEK, [], model(three, no("Squat"), three, no("Squat")).deps)).day;
  assertEquals([safe.by, names(safe.workout), safe.question?.ask], ["safe", ["Leg Curl", "Row"], "Is Squat OK for you now?"]);
  const keep = dayAnswer("2026-06-09", { words: [knee] });
  const ask = (await planTheDay(b, CATALOG, WEEK, [], model(keep, no("Squat"), keep, no("Squat")).deps)).day;
  assertEquals([ask.by, ask.workout], ["ask_first", null]);
});

Deno.test("AI down: the week's session, but never a workout on top of new words about pain", async () => {
  const day = async (text: string) => (await planTheDay(brief("2026-06-09", say("2026-06-08 20:00", text)), CATALOG, WEEK, [], model("down").deps)).day;
  const fine = await day("can I train abs more this week?");
  assertEquals([fine.by, names(fine.workout), fine.seen], ["plan", ["Squat", "Leg Curl"], []], "not answered, so it is news again tomorrow");
  const pain = await day("my knee hurts");
  assertEquals([pain.by, pain.workout, pain.card], ["ask_first", null, "Tell me how it feels first."]);
});

Deno.test("the second AI is down and something hurts: no unread workout", async () => {
  const m = model(dayAnswer("2026-06-09", { words: [line({ kind: "pain", lasts: "until_they_say" })] }), "down");
  const { day } = await planTheDay(brief("2026-06-09", say("2026-06-08 20:00", "something is off with my knee")), CATALOG, WEEK, [], m.deps);
  assertEquals([day.by, day.workout, day.added.length], ["ask_first", null, 1]);
});

Deno.test("an old injury needs a line each time Drona looks, and only their word ends it", async () => {
  const knee: Standing = { id: "F1", kind: "pain", means: "knee", from: "2026-06-01", until: null, minutes: null, quotes: [{ said: "2026-06-01 10:00", text: "knee hurts" }] };
  const move = { change: "move", how_sure: "unknown", days: from("2026-06-10").map((d) => d.day === "2026-06-10" ? { ...d, session: "S1" } : d) };
  const m = model(dayAnswer("2026-06-10", move), dayAnswer("2026-06-10", { ...move, standing: [{ id: "F1", used: "light squats only", over: false }] }), OK);
  const { day } = await planTheDay(brief("2026-06-10"), CATALOG, { ...WEEK, standing: [knee] }, [], m.deps);
  assert(m.sent[1].messages.at(-1).content.includes("F1"));
  assert(m.sent[2].messages[0].content.includes("knee hurts"), "the second AI sees their own words");
  assertEquals(day.ended, []);
});

Deno.test("a day they set by hand, or trained already, is never changed, whatever is new", async () => {
  const run = async (more: Partial<BriefInput>) => {
    const m = model();
    const { day } = await planTheDay(brief("2026-06-10", more), CATALOG, WEEK, [], m.deps);
    assertEquals(m.sent.length, 0);
    return [day.by, day.card, day.question?.ask ?? null];
  };
  const mine = { plannedDays: [{ day: "2026-06-10", kind: "session" as const, routine_id: "r-pull", workout_name: null }] };
  assertEquals(await run(mine), ["hand", "Pull, as you set it.", null]);
  assertEquals(await run({ ...mine, ...say("2026-06-10 06:00", "my elbow hurts") }), ["hand", "Pull, as you set it.", "How does it feel today?"]);
  assertEquals(await run({ plannedDays: [{ day: "2026-06-10", kind: "rest", routine_id: null, workout_name: null }] }), ["hand", "Rest day, as you set it.", null]);
  assertEquals(await run({ sessions: [did("2026-06-10", PULL)] }), ["done", "Done for today.", null]);
});

Deno.test("a question they were asked this week is not asked again", async () => {
  const q = { ask: "What is up with legs?", options: ["No time", "Sore"] };
  const run = async (asked: boolean) => (await planTheDay(brief("2026-06-10"), CATALOG, { ...WEEK, question: asked ? q : null }, [], model(dayAnswer("2026-06-10", { question: q })).deps)).day.question;
  assertEquals([await run(false), await run(true)], [q, null]);
});

Deno.test("a fault in a text never takes an exercise out, and the reader gets the facts of the app", async () => {
  const b = brief("2026-06-09", { ...say("2026-06-08 20:00", "I want more abs"), plannedDays: [{ day: "2026-06-08", kind: "session", routine_id: "r-legs", workout_name: null }],
    recovery: [{ day: "2026-06-09", sleep_min: null, sleep_is_default: false, quality: null, readiness: 29, early_read: false, steps: null, rhr: null, hrv: null }] });
  const a = dayAnswer("2026-06-09", { words: [line({ kind: "wish", lasts: "until_they_say" })], change: "swap", name: "Legs", exercises: [ex("Squat"), ex("Leg Curl"), ex("Row")] });
  const text = { problems: [{ ref: "M1", what: "the card is wrong", exercises: ["Squat"], kind: "not_true" }] };
  const m = model(a, text, a, text);
  const { day } = await planTheDay(b, CATALOG, WEEK, [], m.deps);
  assert(m.sent[1].messages[0].content.includes("They set Mon 8 Jun to Legs"));
  assert(m.sent[1].messages[0].content.includes("readiness 29 of 100"), "a true sentence about recovery must not look made up");
  assertEquals(names(day.workout), ["Squat", "Leg Curl", "Row"]);
});

// ── The week ──
const weekAnswer = (more = {}) => ({
  words: [], not_about_training: [], readings: [], readings_over: [], focus: "Squat up.", if_then: [], question: null,
  sessions: WEEK.sessions.map((s) => ({ id: s.id, name: s.name, based_on: s.name, exercises: s.exercises, why: s.why })), days: WEEK.days, ...more,
});

Deno.test("the week: sessions tied to their routine, words with their days, all of them answered", async () => {
  const b = brief("2026-06-08", say("2026-06-07 20:00", "in a hotel from the 10th to the 12th"));
  const m = model(weekAnswer({ words: [line({ means: "hotel", lasts: "some_days", from: "2026-06-10", until: "2026-06-12" })], readings: [{ says: "trains in the morning", because: "4 of 5 sessions", sure: "likely", until: null }] }), OK);
  const { week } = await planTheWeek(b, CATALOG, m.deps);
  assertEquals(week!.sessions.map((s) => s.routine_id), ["r-legs", "r-pull"]);
  assertEquals([week!.standing[0].from, week!.standing[0].until, week!.standing[0].quotes[0].text], ["2026-06-10", "2026-06-12", "in a hotel from the 10th to the 12th"]);
  assertEquals(week!.readings[0].until, "2026-06-22");
  assertEquals(week!.sessions[0].muscles, { quads: 3, hamstrings: 3 });
  assertEquals(week!.seen, wordsOf(b).map((w) => w.key));
});

Deno.test("the week goes back for an unknown exercise, a wrong day, or a day they set to rest", async () => {
  const bad = weekAnswer({ days: WEEK.days.slice(1), sessions: [{ id: "S1", name: "Legs", based_on: null, why: "", exercises: [ex("Moon Squat")] }, { id: "S2", name: "Pull", based_on: "Pull", why: "", exercises: [ex("Row")] }] });
  const m = model(bad, weekAnswer(), OK);
  const { week } = await planTheWeek(brief("2026-06-08", { plannedDays: [{ day: "2026-06-11", kind: "rest", routine_id: null, workout_name: null }] }), CATALOG, m.deps);
  const back = m.sent[1].messages.at(-1).content;
  for (const t of ["Moon Squat", "exactly these days", "They set rest on 2026-06-11"]) assert(back.includes(t), t);
  assertEquals(week, null, "still a session on their rest day: not used");
});

Deno.test("pain told long ago comes into the new week in their own words, and must be answered", async () => {
  const knee: Standing = { id: "F4", kind: "pain", means: "knee", from: "2026-05-01", until: null, minutes: null, quotes: [{ said: "2026-05-01 10:00", text: "my left knee hurts" }] };
  const tick = weekAnswer({ words: [line({ refs: ["E1"], kind: "pain", means: "left knee", lasts: "until_they_say" })] });
  const m = model(weekAnswer(), tick, OK);
  const { week } = await planTheWeek(brief("2026-06-08"), CATALOG, m.deps, [knee]);
  assert(m.sent[0].messages[0].content.includes("my left knee hurts"));
  assert(m.sent[1].messages.at(-1).content.includes("no answer for E1"));
  assertEquals([week!.standing[0].quotes[0].text, week!.standing[0].until], ["my left knee hurts", null]);
});

Deno.test("a plan made in the middle of a week covers only the days left", () => {
  assertEquals(weekDays(brief("2026-06-12")), ["2026-06-12", "2026-06-13", "2026-06-14"]);
  assertEquals(weekDays(brief("2026-06-15")).length, 7);
});
