// When Drona's daily plan runs, and what reaches the TODAY card. In-memory store, scripted model.
import { assertEquals } from "jsr:@std/assert@1";
import type { BriefInput } from "../_shared/todayBrief.ts";
import type { SavedDay, SavedWeek } from "../_shared/todayNews.ts";
import { type CardRow, cardFor, type DayRow, MAX_TRIES, type NextUp, type Person, stepFor, type Store, type WeekRow } from "./run.ts";

const E = (name: string, muscle: string) => ({ id: name, name, muscle_group: muscle, target_muscle: muscle, swap_pattern: null, category: "Barbell", metric_type: "weight_reps" });
const CATALOG = [E("Squat", "Quads"), E("Row", "Back")];
const slot = (i: number) => ({ exercise: CATALOG[i], sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90 });
const ROUTINES = [{ id: "r-legs", name: "Legs", slots: [slot(0)] }, { id: "r-pull", name: "Pull", slots: [slot(1)] }];
const ex = (name: string) => ({ name, sets: 3, reps_min: 8, reps_max: 12, seconds: null, rest_seconds: 90, load: "normal" as const });
const brief = (today: string, more: Partial<BriefInput> = {}): BriefInput => ({
  today, time: "04:00", profile: { goal: "strength", minutes: 45 },
  program: { title: "Strong", objective: null, goal: "strength", start: "2026-06-08", total_weeks: 8, target_date: null, made: "2026-06-07" },
  phases: [], metrics: [], routines: ROUTINES, allRoutines: ROUTINES, sessions: [], offers: [], plannedDays: [], planChanges: [], notes: [], chat: [], cards: [], recovery: [], food: [], weights: [], ...more,
});
const WEEK: SavedWeek = {
  made_on: "2026-06-08", ends_on: "2026-06-14", focus: "Squat up.", if_then: [], standing: [], readings: [], question: null, seen: [],
  sessions: [{ id: "S1", name: "Legs", routine_id: "r-legs", exercises: [ex("Squat")], muscles: { quads: 3 }, why: "Legs first." }, { id: "S2", name: "Pull", routine_id: "r-pull", exercises: [ex("Row")], muscles: { back: 3 }, why: "Back work." }],
  days: ["08", "09", "10", "11", "12", "13", "14"].map((d) => ({ day: `2026-06-${d}`, session: d === "08" ? "S1" : d === "10" ? "S2" : null })),
};
const ROW: WeekRow = { id: 7, program: "2026-06-08|Strong", plan: WEEK };
const weekAnswer = { words: [], not_about_training: [], readings: [], readings_over: [], focus: "Go.", if_then: [], question: null, days: WEEK.days,
  sessions: WEEK.sessions.map((s) => ({ id: s.id, name: s.name, based_on: s.name, exercises: s.exercises, why: s.why })) };

function world(o: { b?: BriefInput; week?: WeekRow | null; days?: DayRow[]; taken?: boolean; model?: unknown[] } = {}) {
  const log: string[] = [];
  const cards: { row: CardRow; next: NextUp | null }[] = [];
  let calls = 0;
  const store: Store = {
    brief: () => Promise.resolve(o.b ?? brief("2026-06-08")),
    catalog: () => Promise.resolve(CATALOG),
    week: () => Promise.resolve(o.week === undefined ? ROW : o.week),
    days: () => Promise.resolve(o.days ?? []),
    today: (d) => Promise.resolve((o.days ?? []).find((x) => x.day === d) ?? null),
    tried: (_, n) => { log.push(`tried ${n}`); return Promise.resolve(); },
    saveWeek: (w) => { log.push(`week ${w.made_on}`); return Promise.resolve(); },
    saveDay: (_, p) => { log.push(`day ${p.by}`); return Promise.resolve(!o.taken); },
    show: (row, next) => { cards.push({ row, next }); return Promise.resolve(); },
    shown: () => { log.push("shown"); return Promise.resolve(); },
  };
  const answers = [...(o.model ?? [])];
  const deps = { anthropicKey: "k", fetchFn: (() => {
    calls += 1;
    const a = answers.shift();
    return Promise.resolve(a ? new Response(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(a) }], usage: {} })) : new Response("{}", { status: 529 }));
  }) as unknown as typeof fetch };
  return { store, deps, log, cards, calls: () => calls };
}
const me = (more: Partial<Person> = {}): Person => ({ user_id: "u", mode: "show", tried_on: null, tries: 0, ...more });
const at = (day: string, hour = 4) => ({ day: `2026-06-${day}`, hour });

Deno.test("only in the early morning, their time", async () => {
  const w = world();
  for (const h of [0, 2, 10, 18]) assertEquals(await stepFor(me(), w.store, w.deps, at("08", h)), "asleep");
  assertEquals([w.log, w.cards.length], [[], 0]);
});

Deno.test("a quiet day: the week's session on the card, tied to its routine, with no AI", async () => {
  const w = world();
  assertEquals(await stepFor(me(), w.store, w.deps, at("08")), "card");
  assertEquals(w.calls(), 0);
  assertEquals([w.cards[0].row.routine_id, w.cards[0].row.workout!.name, w.cards[0].row.workout!.why], ["r-legs", "Legs", "Legs first."]);
  assertEquals(w.log, ["tried 1", "day plan", "shown"]);
});

Deno.test("hidden: decided and saved, never shown", async () => {
  const w = world();
  assertEquals(await stepFor(me({ mode: "hidden" }), w.store, w.deps, at("08")), "day");
  assertEquals([w.cards.length, w.log.includes("shown")], [0, false]);
});

Deno.test("no week, a finished week, a new program, or a week Drona gave up on: the week first, the day on the next run", async () => {
  const remake = { day: "2026-06-08", remake_week: true, days: WEEK.days, added: [], ended: [], seen: [], readings: [], by: "drona", question: null } as unknown as SavedDay;
  const ask = (more: Parameters<typeof world>[0], b = brief("2026-06-08")) => world({ b, model: [weekAnswer, { problems: [] }], ...more });
  for (const w of [ask({ week: null }), ask({ week: { ...ROW, program: "old" } }), ask({ week: { ...ROW, plan: { ...WEEK, ends_on: "2026-06-07" } } })]) {
    assertEquals(await stepFor(me(), w.store, w.deps, at("08")), "week");
    assertEquals([w.log, w.cards.length], [["tried 1", "week 2026-06-08"], 0]);
  }
  const w = world({ b: brief("2026-06-09"), days: [{ day: "2026-06-08", week_id: 7, shown_at: "x", plan: remake }], model: [] });
  assertEquals(await stepFor(me(), w.store, w.deps, at("09")), "no_week", "it asked for a new week, and the model was down");
});

Deno.test("one decision a day; a card that did not get there is tried again without AI", async () => {
  const plan = { day: "2026-06-08", by: "plan", change: "keep", session: "S1", card: "Legs first.", days: WEEK.days, workout: { name: "Legs", exercises: [{ name: "Squat", sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 90 }] } } as unknown as SavedDay;
  const shown = world({ days: [{ day: "2026-06-08", week_id: 7, shown_at: "x", plan }] });
  assertEquals([await stepFor(me(), shown.store, shown.deps, at("08")), shown.log], ["done", []]);
  const not = world({ days: [{ day: "2026-06-08", week_id: 7, shown_at: null, plan }] });
  assertEquals([await stepFor(me(), not.store, not.deps, at("08")), not.calls(), not.cards.length], ["card", 0, 1]);
  const raced = world({ taken: true });
  assertEquals([await stepFor(me(), raced.store, raced.deps, at("08")), raced.cards.length], ["day", 0]);
});

Deno.test("a fault does not call the AI all morning, and the count starts again the next day", async () => {
  const w = world({ week: null });
  assertEquals(await stepFor(me({ tried_on: "2026-06-08", tries: MAX_TRIES }), w.store, w.deps, at("08")), "gave_up");
  assertEquals(w.calls(), 0);
  assertEquals(await stepFor(me({ tried_on: "2026-06-07", tries: MAX_TRIES }), w.store, w.deps, at("08")), "no_week");
});

Deno.test("a day they set themselves, and no goal plan: the card is left alone", async () => {
  const hand = world({ b: brief("2026-06-08", { plannedDays: [{ day: "2026-06-08", kind: "session", routine_id: "r-pull", workout_name: null }] }) });
  assertEquals([await stepFor(me(), hand.store, hand.deps, at("08")), hand.cards.length], ["day", 0]);
  const none = world({ b: brief("2026-06-08", { program: null }) });
  assertEquals([await stepFor(me(), none.store, none.deps, at("08")), none.log], ["no_plan", []]);
});

Deno.test("a rest day names what follows; a brand-new workout is not counted as the routine; a deleted routine is not named", () => {
  const base = { day: "2026-06-09", by: "drona", change: "rest", session: null, workout: null, card: "Rest.", days: WEEK.days.slice(1) } as unknown as SavedDay;
  assertEquals(cardFor(base, WEEK, new Set(["r-pull"])), { row: { day: "2026-06-09", kind: "rest", routine_id: null, workout: null }, next: { routine_id: "r-pull", day: "2026-06-10" } });
  const workout = { name: "Hotel", exercises: [{ name: "Squat", sets: 3, reps_min: 8, reps_max: 12, rest_seconds: 60 }] };
  const day = (more: object) => cardFor({ ...base, session: "S1", workout, ...more } as unknown as SavedDay, WEEK, new Set(["r-legs"]))!.row.routine_id;
  assertEquals([day({ change: "new" }), day({ change: "swap" })], [null, "r-legs"]);
  assertEquals(cardFor({ ...base, session: "S1", change: "keep", workout } as unknown as SavedDay, WEEK, new Set())!.row.routine_id, null);
});
