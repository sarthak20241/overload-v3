import { assert, assertEquals } from "jsr:@std/assert@1";
import type { BriefInput } from "./todayBrief.ts";
import { HURTS, minutesOn, nextReadings, pickTalk, type Reading, settle, sundayOf, tickErrors, trueOn, type Word, type WordLine, wordsOf } from "./todayWords.ts";

const TODAY = "2026-06-12"; // a Friday
const word = (ref: string, said: string | null, text = "words"): Word => ({ ref, key: ref, said, text });
const line = (more: Partial<WordLine>): WordLine => ({ refs: ["M1"], kind: "limit", means: "short on time", lasts: "one_day", from: null, until: null, minutes: null, used: "shorter", ...more });
const input = (more: Partial<BriefInput>): BriefInput => ({
  today: TODAY, profile: {}, program: null, phases: [], metrics: [], routines: [], allRoutines: [], sessions: [], offers: [], plannedDays: [],
  planChanges: [], notes: [], chat: [], cards: [], recovery: [], food: [], weights: [], ...more,
});

Deno.test("'only 20 minutes' on Wednesday is over on Friday", () => {
  const w = [word("M1", "2026-06-10 18:00")];
  assertEquals(settle(line({ minutes: 20 }), w, TODAY, "F1"), null);
  const onTheDay = settle(line({ minutes: 20 }), w, "2026-06-10", "F1")!;
  assertEquals([onTheDay.from, onTheDay.until, onTheDay.minutes], ["2026-06-10", "2026-06-10", 20]);
  assert(trueOn(onTheDay, "2026-06-10") && !trueOn(onTheDay, "2026-06-11"));
});

Deno.test("said late at night about tomorrow: it counts tomorrow, and only then", () => {
  const s = settle(line({ from: "2026-06-12", minutes: 20 }), [word("M1", "2026-06-11 23:40")], "2026-06-11", "F1")!;
  assertEquals([s.from, s.until], ["2026-06-12", "2026-06-12"]);
  assertEquals([minutesOn([s], "2026-06-11"), minutesOn([s], "2026-06-12"), minutesOn([s], "2026-06-13")], [null, 20, null]);
});

Deno.test("one day stays one day when the agent names a longer end", () => {
  assertEquals(settle(line({ from: TODAY, until: "2026-06-30" }), [word("M1", `${TODAY} 08:00`)], TODAY, "F1")!.until, TODAY);
});

Deno.test("'this week' ends on the Sunday of the week it was said in", () => {
  assertEquals(sundayOf("2026-06-10"), "2026-06-14");
  assertEquals(sundayOf("2026-06-14"), "2026-06-14");
  assertEquals(settle(line({ lasts: "this_week" }), [word("M1", "2026-06-10 18:00")], TODAY, "F1")!.until, "2026-06-14");
  assertEquals(settle(line({ lasts: "this_week" }), [word("M1", "2026-06-05 18:00")], TODAY, "F1"), null, "last week's 'this week' is history");
});

Deno.test("some days: a trip counts from its first day to its last", () => {
  const s = settle(line({ lasts: "some_days", from: "2026-06-20", until: "2026-06-27" }), [word("M1", "2026-06-10 18:00")], TODAY, "F1")!;
  assertEquals([trueOn(s, "2026-06-19"), trueOn(s, "2026-06-20"), trueOn(s, "2026-06-27"), trueOn(s, "2026-06-28")], [false, true, true, false]);
});

Deno.test("pain has no last day, whatever the agent writes; only 'over' ends it", () => {
  for (const lasts of ["one_day", "some_days", "this_week"] as const) {
    const s = settle(line({ kind: "pain", lasts, from: "2026-06-01", until: "2026-06-02" }), [word("M1", "2026-06-01 18:00")], TODAY, "F1")!;
    assertEquals([s.from, s.until], ["2026-06-01", null]);
  }
  assertEquals(settle(line({ kind: "pain", lasts: "over" }), [word("M1", "2026-06-01 18:00")], TODAY, "F1"), null);
});

Deno.test("from now on: counts from the day it was said, with no end", () => {
  const s = settle(line({ kind: "dislike", lasts: "until_they_say" }), [word("M1", "2026-05-01")], TODAY, "F1")!;
  assertEquals([s.from, s.until], ["2026-05-01", null]);
  assertEquals(settle(line({ lasts: "until_they_say" }), [word("M1", null)], TODAY, "F1")!.from, TODAY);
});

Deno.test("two limits on one day: the shorter one wins", () => {
  const a = settle(line({ minutes: 45, lasts: "until_they_say" }), [word("M1", "2026-06-01 10:00")], TODAY, "F1")!;
  const b = settle(line({ minutes: 20 }), [word("M1", `${TODAY} 08:00`)], TODAY, "F2")!;
  assertEquals([minutesOn([a, b], TODAY), minutesOn([a, b], "2026-06-13")], [20, 45]);
});

Deno.test("the tick list: a label with no answer is sent back, and so is one that does not exist", () => {
  assertEquals(tickErrors(["M1", "N1"], [line({})], ["N1"]), []);
  assert(tickErrors(["M1", "N1"], [line({})], [])[0].includes("N1"));
  assert(tickErrors(["M1"], [line({ refs: ["M1", "M9"] })], [])[0].includes("M9"));
  assert(tickErrors(["M1"], [line({ lasts: "some_days", from: "2026-06-12" })], [])[0].includes("until"));
});

Deno.test("every kind of word gets a label; an empty or 'no' answer does not", () => {
  const b = input({
    profile: { injuries: "Left knee", preferences: " " },
    notes: [{ category: "preference", key: "a", value: "likes supersets", kind: "lasting", until: null, noted: "2026-06-11" }, { category: "injury", key: "b", value: "shoulder", kind: null, until: null, noted: "2026-05-01" }, { category: "schedule", key: "c", value: "over", kind: "event", until: "2026-06-01", noted: "2026-05-01" }],
    chat: [{ at: "2026-06-11 09:00", user: "no legs today", drona: "ok" }, { at: "2026-06-11 09:05", user: "", drona: "a lighter workout" }],
    sessions: [{ day: "2026-06-10", name: "Pull", routine_id: null, source: null, minutes: 40, note: "elbow felt odd", exercises: [] }, { day: "2026-05-10", name: "Pull", routine_id: null, source: null, minutes: 40, note: "old", exercises: [] }],
  });
  assertEquals(wordsOf(b).map((w) => [w.ref, w.text]), [["P1", "Left knee"], ["N1", "shoulder"], ["N2", "likes supersets"], ["M1", "no legs today"], ["W1", "elbow felt odd"]]);
  for (const no of ["No", "none.", "N/A", "No injuries"]) assertEquals(wordsOf(input({ profile: { injuries: no } })), []);
  assertEquals(wordsOf(input({ profile: { injuries: "No knee bending" } })).length, 1);
});

Deno.test("a key stays the same from day to day, and a changed note gets a new one", () => {
  const note = (value: string) => ({ category: "equipment", key: "kit", value, kind: null, until: null, noted: "2026-06-01" });
  const key = (value: string, today = TODAY) => wordsOf(input({ today, notes: [note(value)] }))[0].key;
  assertEquals(key("2x5kg"), key("2x5kg", "2026-06-13"));
  assert(key("2x5kg") !== key("a full gym"));
});

Deno.test("the same words on three days are three messages; twice on one day is one", () => {
  const say = (at: string) => ({ at, user: "only 20 minutes today", drona: null });
  assertEquals(pickTalk([say("2026-06-08 08:00"), say("2026-06-08 08:01"), say("2026-06-09 08:00"), say("2026-06-10 08:00")]).said.length, 3);
});

Deno.test("words about pain are seen, and look-alikes are not", () => {
  for (const t of ["my knee hurts", "shoulder pain again", "pulled... I tore something", "headache", "feeling sick", "I am ill", "kamar me dard hai", "fingers go numb"]) assert(HURTS.test(t), t);
  for (const t of ["Switch to theme number 3", "I painted the wall", "any constraints?", "I will train", "reached my goal"]) assert(!HURTS.test(t), t);
});

Deno.test("Drona's readings always have a last day, and go when they are over", () => {
  const fresh = (until: string | null) => ({ says: "legs get skipped on busy weeks", because: "offered 4 times, done 0", sure: "likely" as const, until });
  const [a] = nextReadings([], [], [fresh(null)], TODAY);
  assertEquals([a.id, a.made, a.until], ["D1", TODAY, "2026-06-26"]);
  assertEquals(nextReadings([], [], [fresh("2027-01-01")], TODAY)[0].until, "2026-07-10");
  const old: Reading[] = [{ ...a, until: "2026-06-11" }, { ...a, id: "D2" }, { ...a, id: "D3" }];
  assertEquals(nextReadings(old, ["D2"], [fresh(null)], TODAY).map((r) => r.id), ["D3", "D4"]);
  assertEquals(nextReadings([], [], [{ ...fresh(null), because: " " }], TODAY), [], "no reason, no reading");
});
