import { assert, assertEquals } from "jsr:@std/assert@1";
import * as C from "./core.ts";
import { again, parseEnv, rows, rpc, runFor } from "./store.ts";

const row = (id: string, user: string, at: string, text: string, open = false): C.TraceRow => ({ id: id.padEnd(8, "0") + "-x", user_id: user, created_at: at, input_text: text, card_open: open, answered_by: null, speed: "auto", status: "ok", meal_hint: null, served_text: "SECRET", served: { items: [{ food_name: "SECRET", kcal: 999 }] }, request: { local_date: "2026-12-20" }, steps: [] });
const food = (o: Partial<C.TrueFood>): C.TrueFood => ({ mid: "a", said: "x", food: "Rice", brand: null, in_final: true, kind: "table", grams: { low: 100, best: 100, high: 100 }, per100: { kcal: 130 }, kcal: { low: 120, best: 130, high: 135 }, sources: [{ url: "u", says: "s" }], sure: "high", ...o });
const talk = (foods: C.TrueFood[], sid = "S001"): C.TrueTalk => ({ sid, needs_history: false, right_reply: null, foods });
const line = (o: Partial<C.JudgedLine>): C.JudgedLine => ({ sid: "S001", mid: "m1", food: "Rice", app_name: "Rice", app_grams: 100, app_kcal: 130, true_low: 120, true_best: 130, true_high: 135, verdict: "right", fault: null, why: null, ...o });

Deno.test("talks: an open card or 10 minutes keeps a talk together, and no answer leaks to the truth agent", () => {
  const t = C.makeTalks([row("a", "P1", "2026-12-20T10:00:00Z", "rice"), row("b", "P1", "2026-12-20T10:05:00Z", "more"), row("c", "P1", "2026-12-20T12:00:00Z", "fix it", true), row("d", "P1", "2026-12-20T18:00:00Z", "dinner"), row("e", "P2", "2026-12-20T10:01:00Z", "egg")]);
  assertEquals(t.map((x) => x.messages.length), [3, 1, 1]);
  assert(!JSON.stringify(t).includes("SECRET"));
});
Deno.test("cut: a round never ends in the middle of a talk", () => {
  const rows = [row("a", "P1", "2026-12-20T10:00:00.000Z", "x"), row("b", "P1", "2026-12-20T10:05:00.000Z", "x"), row("c", "P2", "2026-12-20T09:55:00.000Z", "x"), row("d", "P2", "2026-12-20T10:02:00.000Z", "x")];
  assertEquals(C.cutPoint(rows, "2026-12-20T10:03:00.000Z"), "2026-12-20T09:54:59.999Z");
  assertEquals(C.cutPoint(rows, "2026-12-20T11:00:00.000Z"), "2026-12-20T11:00:00.000Z");
});
Deno.test("card before: known only when the count still fits", () => {
  const a = row("a", "P1", "2026-12-20T10:00:00Z", "x"), b = { ...row("b", "P1", "2026-12-20T10:05:00Z", "x", true), card_lines: 1 };
  assertEquals(C.cardBefore([a, b], b)?.length, 1);
  assertEquals(C.cardBefore([a, b], { ...b, card_lines: 2 }), null);
  assertEquals(C.cardBefore([a, b], a), []);
});
Deno.test("issues: when our true value was wrong, no issue is made", () => {
  const list: C.Issue[] = [];
  const r = C.mergeIssues(list, [cause({ where: "truth_wrong" })], "r", new Map([["m1", "2026-12-20T10:00:00Z"]]));
  assertEquals([list.length, r.truth_wrong.length], [0, 1]);
});
Deno.test("packs: every talk once, one person in one pack", () => {
  const t = C.makeTalks(Array.from({ length: 30 }, (_, i) => row(`m${i}`, `P${i % 5}`, `2026-12-${10 + Math.floor(i / 5)}T10:00:00Z`, "x")));
  const p = C.splitTalks(t, 12);
  assertEquals(p.flat().length, t.length);
  assertEquals(new Set(p.flatMap((x, i) => [...new Set(x.map((y) => y.person))].map((q) => `${q}|${i}`))).size, 5);
});
Deno.test("bank: a food is kept once; another number is a conflict and the first one stays", () => {
  const bank: C.BankFood[] = [];
  C.mergeBank(bank, [talk([food({}), food({ food: "rice, cooked" })])], "r1");
  assertEquals(bank.length, 1);
  const r = C.mergeBank(bank, [talk([food({ per100: { kcal: 360 } })])], "r2");
  assertEquals([bank[0].per100.kcal, r.conflicts.length], [130, 1]);
  assertEquals(C.knownFor(bank, ["100 g rice"]).length, 0); // not shown until the owner settles it
  bank[0].checked_by_owner = "r2";
  assertEquals(C.knownFor(bank, ["100 g rice"]).length, 1);
});
Deno.test("bank: numbers a person typed for their own food are never a truth for others", () => {
  const bank: C.BankFood[] = [];
  C.mergeBank(bank, [talk([food({ kind: "user_said" }), food({ kind: "not_sure", per100: { kcal: null } })])], "r1");
  assertEquals(bank.length, 0);
});
Deno.test("truth check: a lost talk, bad arithmetic and a missing source are refused", () => {
  const t: C.Talk[] = [{ sid: "S001", person: "P1", messages: [{ mid: "a", at: "", local_date: null, local_hour: null, meal_hint: null, photo: false, text: "" }] }, { sid: "S002", person: "P1", messages: [] }];
  assertEquals(C.checkTruth(t, [talk([food({ kcal: { low: 1, best: 500, high: 600 }, sources: [] })])]).length, 3);
});
Deno.test("judge: code does the arithmetic, the judge keeps identity faults and doubts", () => {
  const j: C.Judged = { messages: [], lines: [line({ app_kcal: 169, verdict: "right" }), line({ fault: "identity", verdict: "wrong" }), line({ app_kcal: 500, truth_doubt: "truth looks low" })] };
  assertEquals(C.settleVerdicts(j), 1);
  assertEquals(j.lines.map((l) => l.verdict), ["wrong", "wrong", "right"]);
});
Deno.test("verdict: 5% slack, 15% or 15 kcal is close", () => {
  assertEquals([C.verdictOf(141, 120, 135), C.verdictOf(150, 120, 135), C.verdictOf(169, 120, 135), C.verdictOf(5, 7, 20), C.verdictOf(5, null, 20)], ["right", "close", "wrong", "close", "unsure"]);
});
Deno.test("plants: made from old talks, found or missed is counted, and they never reach the score", () => {
  const old: C.JudgeTalk[] = Array.from({ length: 6 }, (_, i) => ({ sid: `S00${i}`, person: "P1", messages: [{ mid: `m${i}`, served_text: "Rice and egg", items: [{ food_name: "Rice", kcal: 130 }, { food_name: "Egg", kcal: 78 }] }], truth: talk([food({ mid: `m${i}` }), food({ mid: `m${i}`, food: "Egg" })], `S00${i}`) }));
  const { talks, plants } = C.plantFaults(old, 2);
  assertEquals(plants.map((p) => p.fault), ["missing", "identity"]);
  assert(!JSON.stringify(talks).includes("Rice and egg"));
  assertEquals(old[0].messages[0].items.length, 2); // the old talk is untouched
  const j: C.Judged = { lines: [line({ sid: plants[0].sid, app_name: null, fault: "missing", verdict: "wrong" }), line({ sid: "S901" }), line({})], messages: [] };
  const s = C.scorePlants(j, plants);
  assertEquals([s.found, s.of, s.missed[0].sid], [1, 2, "S901"]);
  assertEquals(C.dropPlants(j, plants).lines.length, 1);
});
Deno.test("score: each message counts for the code that was live then", () => {
  const dep = [{ sha: "new", live_at: "2026-12-21T00:00:00Z" }, { sha: "old", live_at: "2026-12-19T00:00:00Z" }];
  const at = new Map([["m1", "2026-12-20T10:00:00.5+00:00"], ["m2", "2026-12-21T10:00:00+00:00"]]);
  const s = C.scoreByVersion({ lines: [line({}), line({ mid: "m2", verdict: "wrong" })], messages: [{ sid: "", mid: "m1", done: "yes", user_signal: "none", why: null }, { sid: "", mid: "m2", done: "no", user_signal: "none", why: null }] }, at, dep);
  assertEquals(s.map((x) => [x.version, x.good, x.bad, x.wrong]), [["old", 1, 0, 0], ["new", 0, 1, 1]]);
});
Deno.test("rate range: 9 of 10 is not proof of a better app than 72 of 100", () => {
  assert(C.rateRange(9, 10).low < C.rateRange(72, 100).rate);
});
const cause = (o: Partial<C.CauseRow>): C.CauseRow => ({ mid: "m1", food: "Rice", issue: "new:a", where: "saved_food", cause: "c", proof: "p", fix_idea: "f", title: "t", sure: "high", ...o });
Deno.test("issues: a new one is made once, a fixed one that shows again comes back, no proof is refused", () => {
  const list: C.Issue[] = [];
  const at = new Map([["m1", "2026-12-20T10:00:00Z"], ["m2", "2026-12-20T11:00:00Z"], ["m3", "2026-12-25T10:00:00Z"]]);
  const a = C.mergeIssues(list, [cause({}), cause({ mid: "m2" }), cause({ mid: "m2", proof: "" }), cause({ issue: "I9" })], "r1", at);
  assertEquals([list.length, list[0].seen.length, a.refused.length], [1, 2, 2]);
  list[0].state = "watching"; list[0].fixed_at = "2026-12-24T00:00:00Z";
  // An old message seen late is not a return.
  assertEquals(C.mergeIssues(list, [cause({ issue: "I1", food: "Dal" })], "r2", at).came_back, []);
  assertEquals(C.mergeIssues(list, [cause({ issue: "I1", mid: "m3" })], "r2", at).came_back, ["I1"]);
  assertEquals(C.rankIssues(list)[0].state, "came_back");
});
Deno.test("issues: a fix closes only after enough clean messages", () => {
  const list: C.Issue[] = [];
  C.mergeIssues(list, [cause({})], "r1", new Map([["m1", "2026-12-20T10:00:00Z"]]));
  list[0].state = "watching"; list[0].fixed_at = "2026-12-21T00:00:00Z";
  assertEquals(C.watchFixed(list, Array(99).fill("2026-12-22T00:00:00Z"), "r2"), []);
  // The same round again (a run that stopped while it saved) does not count twice.
  assertEquals(C.watchFixed(list, Array(99).fill("2026-12-22T00:00:00Z"), "r2"), []);
  assertEquals(C.watchFixed(list, ["2026-12-20T00:00:00Z"], "r3"), []);
  assertEquals(C.watchFixed(list, ["2026-12-22T00:00:00Z"], "r4"), ["I1"]);
});
Deno.test("replay grade: right food and number, a lost line, a question", () => {
  const want = { kind: "log" as const, foods: [{ names: ["Rice"], low: 120, high: 135 }], total: null };
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "White rice, cooked", kcal: 130 }] }), []);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Rice", kcal: 169 }] }).length, 1);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Dal", kcal: 130 }] }).length, 1);
  assertEquals(C.gradeCase({ want: { kind: "reply", foods: [], total: null } }, { kind: "log", items: [] }).length, 1);
});
Deno.test("replay grade: the same wrong food fails also when its calories fit", () => {
  const want = { kind: "log" as const, foods: [{ names: ["Plain oats"], low: 100, high: 200, not: "Mango oats" }], total: null };
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Mango oats", kcal: 150 }] }).length, 1);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Oats", kcal: 150 }] }), []);
});
Deno.test("replay grade: a question on an open card can be answered with a corrected card, on no card it logs nothing", () => {
  const want = { kind: "reply" as const, foods: [], total: null };
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [] }, true), []);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [] }, false).length, 1);
  assertEquals(C.gradeCase({ want }, { kind: "failed", items: [] }, true).length, 1);
});
Deno.test("reads: unread answers stop the gate; a reader's no is a miss; a left-out answer is refused", () => {
  const before = run("b", { t1: 0, c1: 2 }), after = run("a", { t1: 0, c1: 2 });
  after.results[0].to_read = 2;
  assertEquals(C.gate(before, after, "I1").keep, false);
  const ask = ["x", "y"].map((ref) => ({ ref, case: "t1", text: "", card: [], right_reply: null, first_fault: null, app_said: "", app_card: null }));
  assertEquals(C.takeReads(after, ask, [{ ref: "x", good: true, why: "" }]), ["y"]);
  assertEquals(after.results[0].to_read, 2);
  assertEquals(C.takeReads(after, ask, [{ ref: "x", good: true, why: "" }, { ref: "y", good: false, why: "false claim" }]), []);
  assertEquals([after.results[0].passed, after.results[0].to_read, after.results[0].bad.length], [1, 0, 1]);
  assertEquals(C.gate(before, after, "I1").keep, true);
});
Deno.test("replay grade: one shared word is not the same food, and the best line is taken", () => {
  const want = { kind: "log" as const, foods: [{ names: ["Chicken curry"], low: 100, high: 200 }], total: null };
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Chicken salad", kcal: 150 }] }).length, 1);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Chicken salad", kcal: 900 }, { food_name: "Curry, chicken", kcal: 150 }] }), []);
  for (const [a, b] of [["White rice, cooked", "Rice"], ["Dried figs (anjeer)", "2 anjeer"], ["Roti (whole wheat)", "Roti / Chapati"]]) assert(C.fits(a, b), `${a} / ${b}`);
});
Deno.test("plants: a fault on another food with a shared word does not count as found", () => {
  const p: C.Plant = { sid: "S9", mid: "m", fault: "missing", food: "chicken curry", truth: "Chicken curry" };
  const at = (food: string) => C.scorePlants({ messages: [], lines: [line({ sid: "S9", food, app_name: null, fault: "missing", verdict: "wrong" })] }, [p]).found;
  assertEquals([at("Chicken salad"), at("Chicken curry")], [0, 1]);
});
const kase = (foods: string[], set: C.CaseSet = "train", text = "x") => ({ set, input: { text }, want: { foods: foods.map((f) => ({ names: [f], low: 1, high: 2 })) } }) as unknown as C.ReplayCase;
Deno.test("held back: cases that share any food are on one side, and seen stays seen", () => {
  const all = Array.from({ length: 300 }, (_, i) => kase([`food${i}`]));
  C.placeCases([], all);
  const held = all.filter((x) => x.set === "held");
  assert(held.length > 70 && held.length < 130);
  const other = all.find((x) => x.set === "train")!;
  const h = held[0].want.foods[0].names[0], t = other.want.foods[0].names[0];
  // A second food in the case counts too, and a new case follows the old ones.
  const more = [kase(["Zebra", h]), kase(["zebra, cooked"]), kase([t, "Apple"])];
  C.placeCases(all, more);
  assertEquals(more.map((x) => x.set), ["held", "held", "train"]);
  // This one ties a held food to one the fixer has seen.
  const tie = kase([h, t]);
  C.placeCases([...all, ...more], [tie]);
  assertEquals([tie.set, held[0].set, more[1].set], ["train", "train", "train"]);
});
Deno.test("pull: a talk longer than the limit still comes in whole", () => {
  const rows = Array.from({ length: 9 }, (_, i) => row(`m${i}`, "u1", `2026-12-20T10:0${i}:00.000Z`, "x", i > 0));
  const in_ = (max: number, limit = "2026-12-20T12:00:00.000Z", list = rows) => { const end = C.roundEnd(list, limit, max); return list.filter((r) => Date.parse(r.created_at) <= Date.parse(end)).length; };
  assertEquals(in_(4), 9);
  assertEquals(in_(4, "2026-12-20T10:05:00.000Z"), 0); // It can still go on, so it waits.
  assertEquals(in_(9, undefined, [...rows, row("n1", "u2", "2026-12-20T11:00:00.000Z", "y")]), 9);
});
Deno.test("a true value that was wrong takes its message out of the score, but not another fault", () => {
  const j = (): C.Judged => ({ lines: [line({ verdict: "wrong" }), line({ food: "Egg", verdict: "right" })], messages: [{ sid: "S001", mid: "m1", done: "no", user_signal: "", why: "calories" }] });
  const doubt = cause({ where: "truth_wrong", issue: "" });
  const at = new Map([["m1", "2026-12-20T10:00:00Z"]]);
  const a = j(); C.doubtTruth(a, [doubt], []);
  assertEquals([a.lines[0].verdict, a.lines[1].verdict, a.messages[0].doubt], ["unsure", "right", true]);
  assertEquals(C.scoreByVersion(a, at, []).map((s) => [s.messages, s.bad, s.lines, s.unsure]), [[0, 0, 2, 1]]);
  const b = j(); C.doubtTruth(b, [doubt], [cause({ food: null, where: "prompt" })]);
  assertEquals(b.messages[0].doubt, undefined);
  // A cause that was refused (no proof, no such issue) is not a fault of another kind.
  for (const no of [cause({ food: null, proof: "" }), cause({ food: null, issue: "I99" })]) {
    const g = C.mergeIssues([], [doubt, no], "r1", at), c = j();
    C.doubtTruth(c, g.truth_wrong, g.kept);
    assertEquals([g.refused.length, c.messages[0].doubt], [1, true]);
  }
  const g = C.mergeIssues([], [doubt, cause({ food: null })], "r1", at), d = j();
  C.doubtTruth(d, g.truth_wrong, g.kept);
  assertEquals(d.messages[0].doubt, undefined);
});
Deno.test("cases: an answer that read the diary or the saved meals is seen in both kinds of trace", () => {
  const step = (tool: string, input?: unknown) => ({ steps: [{ tool: "one_context" }, { tool, input }] });
  for (const t of ["coach_list_logged_meals", "list_logged_meals", "copy_lines"]) {
    assert(C.readsHome(step(t))?.includes("diary"), t);
    assert(C.readsHome(step("turn_2", [{ name: "lookup_food", input: {} }, { name: t, input: {} }]))?.includes("diary"), t);
  }
  assert(C.readsHome(step("turn_1", [{ name: "coach_list_saved_meals" }]))?.includes("saved meals"));
  assert(C.readsHome({ steps: [], steps_dropped: 2 }));
  assertEquals(C.readsHome(step("turn_1", [{ name: "log_meal", input: { text: "copy_lines" } }])), null);
});
Deno.test("deploys: a log whose words changed is not skipped in silence", () => {
  const sha = "a".repeat(40), at = "2026-12-20T10:00:00.1Z ";
  const good = `${at}git log -1 --format=%H\n${at}${sha}\n${at}Deployed Functions on project ***: ai-coach`;
  assertEquals([C.readDeployLog(good)?.sha, C.deployUnclear(good)], [sha, false]);
  assertEquals(C.deployUnclear(`${at}Deployed Functions on project ***: mcp`), false);
  assertEquals(C.deployUnclear(`${at}Deployed Functions on project ***: ai-coach`), true);
  assertEquals(C.deployUnclear(`${at}Functions are live: ai-coach`), true);
});
Deno.test("issues: a round that is finished twice does not make its new issue twice", () => {
  const list: C.Issue[] = [], at = new Map([["m1", "2026-12-20T10:00:00Z"]]);
  for (let k = 0; k < 2; k++) C.mergeIssues(list, [cause({ issue: "new:a#0" })], "r1", at);
  assertEquals([list.length, list[0].seen.length], [1, 1]);
  C.mergeIssues(list, [cause({ issue: "new:a#0" })], "r2", at);
  assertEquals(list.length, 2);
});
Deno.test("replay grade: raw rice was wrong, cooked rice is not the same mistake", () => {
  const want = { kind: "log" as const, foods: [{ names: ["Rice"], low: 120, high: 140, not: "Raw rice" }], total: null };
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Cooked rice", kcal: 130 }] }), []);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Rice, raw", kcal: 130 }] }).length, 1);
});
Deno.test("gate: a good answer that fails half the time is broken; one miss in five can be luck", () => {
  const before = run("b", { t1: 0, h1: 2, c1: 2 });
  assertEquals(C.gate(before, run("a", { t1: 2, h1: 2, c1: 1 }), "I1").keep, false);
  const five = (p: Record<string, number>) => { const r = run("x", p); r.repeat = 5; r.results.forEach((x) => x.of = 5); return r; };
  assertEquals(C.gate(five({ t1: 0, h1: 5, c1: 5 }), five({ t1: 5, h1: 5, c1: 4 }), "I1").keep, true);
  assertEquals(C.gate(five({ t1: 0, h1: 5, c1: 5 }), five({ t1: 5, h1: 5, c1: 3 }), "I1").keep, false);
});
const run = (label: string, p: Record<string, number>): C.ReplayRun => ({ label, at: "", sha: "", repeat: 2, results: Object.entries(p).map(([id, passed]) => ({ id, passed, of: 2, set: id.startsWith("h") ? "held" : "train", role: id.startsWith("c") ? "control" : "fault", issues: id.startsWith("c") ? [] : ["I1"], bad: [] })) });
Deno.test("gate: better on the target alone is not enough", () => {
  const before = run("b", { t1: 0, t2: 0, h1: 1, c1: 2, c2: 2 });
  assertEquals(C.gate(before, run("a", { t1: 2, t2: 2, h1: 1, c1: 2, c2: 2 }), "I1").keep, true);
  assertEquals(C.gate(before, run("a", { t1: 2, t2: 2, h1: 0, c1: 2, c2: 2 }), "I1").keep, false); // held back got worse
  assertEquals(C.gate(before, run("a", { t1: 2, t2: 2, h1: 2, c1: 0, c2: 2 }), "I1").keep, false); // a good answer broke
  assertEquals(C.gate(before, before, "I1").keep, false); // nothing got better
  assertEquals(C.gate(before, run("a", { t1: 2 }), "I1").keep, false); // fewer cases is not a win
  assertEquals(C.gate(before, before, "I2").keep, false);
});
Deno.test("jobs: each one does only its own step, waits for the one before, and never goes back", () => {
  assertEquals([C.turnOf("truth", null), C.turnOf("judge", null)], ["run", "nothing"]);
  assertEquals([C.turnOf("judge", "truth"), C.turnOf("judge", "judge"), C.turnOf("judge", "cause")], ["wait", "run", "nothing"]);
  assertEquals([C.turnOf("cause", "truth"), C.turnOf("truth", "cause")], ["wait", "nothing"]);
});
Deno.test("reads: a lost connection or a busy server is tried again, a real no is not", async () => {
  let n = 0;
  assertEquals((await again(() => (++n < 3 ? Promise.reject(new TypeError("reset")) : Promise.resolve(new Response("ok"))), 1)).status, 200);
  assertEquals(n, 3);
  n = 0;
  assertEquals((await again(() => { n++; return Promise.resolve(new Response("", { status: 503 })); }, 1)).status, 503);
  assertEquals(n, 4);
  n = 0;
  assertEquals((await again(() => { n++; return Promise.resolve(new Response("", { status: 401 })); }, 1)).status, 401);
  assertEquals(n, 1);
});
Deno.test("reads: a paged read with no order is refused before it is sent", async () => {
  let said = "";
  await rows("meals?select=id").catch((e) => (said = e.message));
  assert(said.includes("needs an order"));
});
Deno.test("command line: a switch before a name does not swallow it, an option keeps its value", () => {
  assertEquals(C.plainWords(["--show", "before-I3", "--issue", "I3", "--dry"]), ["before-I3"]);
  assertEquals(C.plainWords(["truth", "--min", "15"]), ["truth"]);
});
Deno.test("time zone: half hours, far zones, and a person who travelled", () => {
  const india = "Asia/Kolkata";
  // 18:40 UTC is 00:10 the next day in India. With 5 whole hours it was still the day before.
  assertEquals(C.zoneAt("2026-12-23T18:40:00Z", india, 0, "2026-12-24"), india);
  assertEquals(C.dayIn("2026-12-23T18:40:00Z", india), "2026-12-24");
  // The profile says India, the phone's clock said New York.
  assertEquals(C.zoneAt("2026-12-23T18:40:00Z", india, 13, "2026-12-23"), "Etc/GMT+5");
  // 13 hours ahead is the next day, not 11 hours behind.
  assertEquals(C.dayIn("2026-12-23T18:40:00Z", C.zoneAt("2026-12-23T18:40:00Z", null, 7, "2026-12-24")), "2026-12-24");
  assertEquals([C.zoneAt("2026-12-23T18:40:00Z", "nonsense", 18, null), C.zoneAt("2026-12-23T18:40:00Z", null, null, null)], ["UTC", "UTC"]);
});
Deno.test("saved label: found by the food's name, never for another food", () => {
  const labels = [{ asked: "Amul cheese slices" }];
  assertEquals(C.labelFor(labels, "amul cheese slice")?.asked, "Amul cheese slices");
  assertEquals([C.labelFor(labels, "Maggi noodles"), C.labelFor([], "Maggi noodles")], [null, null]);
});
Deno.test("judge: a mark for a message that is not in the round is dropped and named", () => {
  const j = { lines: [line({ mid: "m1" }), line({ mid: "zz" })], messages: [] };
  const k = C.knownMarks(j, new Set(["m1"]));
  assertEquals([k.judged.lines.length, k.unknown], [1, ["zz"]]);
});
Deno.test("deploys: the merged commit and the second the coach went live, or nothing", () => {
  const sha = "fbb8fa6a604953e96763cadac344ba73b57cb111";
  const log = (fn: string) => `Deploy\tRun\t2026-12-24T13:31:20.50Z [command]/usr/bin/git log -1 --format=%H\nDeploy\tRun\t2026-12-24T13:31:20.51Z ${sha}\nDeploy\tRun\t2026-12-24T13:33:30.77Z Deployed Functions on project ***: ${fn}\n`;
  assertEquals(C.readDeployLog(log("ai-coach")), { sha, live_at: "2026-12-24T13:33:30Z" });
  assertEquals(C.readDeployLog(log("user-sync")), null);
});
Deno.test("key file: export, quotes and a comment behind a value", () => {
  assertEquals(parseEnv(`A=one\nexport B="two # not a comment"\nC=three # why\n# D=four\nE='x'`), { A: "one", B: "two # not a comment", C: "three", E: "x" });
});
Deno.test("reads only: a function that is not on the list is refused before it is sent", async () => {
  let said = "";
  await rpc("delete_everything", {}).catch((e) => (said = e.message));
  assert(said.includes("only reads"));
});
Deno.test("account ids: a known one gets its number, an unknown one is hidden too", () => {
  const a = `user_${"a".repeat(27)}`, b = `user_${"b".repeat(27)}`;
  assertEquals(C.hideIds(`{"x":"${a}","y":"${b}","z":"user_name"}`, { [a]: "P1" }), '{"x":"P1","y":"P?","z":"user_name"}');
});
Deno.test("issues: a rare fault needs more clean messages before its issue closes", () => {
  const list: C.Issue[] = [];
  C.mergeIssues(list, [cause({})], "r1", new Map([["m1", "2026-12-20T10:00:00Z"]]));
  // Seen once in 270 messages; seen in 30 of 270 it would be 27, so the least is 100.
  assertEquals(C.cleanNeeded(list[0], 270), 810);
  assertEquals(C.cleanNeeded({ ...list[0], seen: Array.from({ length: 30 }, (_, k) => ({ ...list[0].seen[0], mid: `x${k}` })) }, 270), 100);
  Object.assign(list[0], { state: "watching", fixed_at: "2026-12-21T00:00:00Z", clean_needed: 810 });
  assertEquals(C.watchFixed(list, Array(809).fill("2026-12-22T00:00:00Z"), "r2"), []);
  assertEquals(C.watchFixed(list, ["2026-12-22T00:00:00Z"], "r3"), ["I1"]);
});
Deno.test("case: a food that a later message names again is still wanted by the first one", () => {
  const later = food({ mid: "m2", said: "Amorra brownie", food: "Amorra brownie (one serving)", kcal: { low: 137, best: 200, high: 387 } });
  const extra = line({ food: "Amira brownie (double)", app_name: "Amira brownie", app_kcal: 330, true_low: null, true_high: null, fault: "extra", verdict: "wrong" });
  const items = [{ food_name: "Amira brownie", kcal: 330 }];
  const want = C.wantOf("m1", talk([later]), [extra], [], items);
  assert(typeof want !== "string");
  assertEquals([want.kind, want.foods[0].low, want.foods[0].not], ["log", 137, "Amira brownie"]);
  assertEquals(C.gradeCase({ want }, { kind: "log", items: [{ food_name: "Amorra brownie", kcal: 330 }] }), []);
  assertEquals(C.gradeCase({ want }, { kind: "log", items }).length, 1);
  // Not one clear food: no case, and not a false "no food logged".
  assertEquals(typeof C.wantOf("m1", talk([]), [extra], [], items), "string");
  assertEquals(typeof C.wantOf("m1", talk([later, { ...later, mid: "m3" }]), [extra], [], items), "string");
  // A question that was logged as food still wants a reply, and an open card is read by an agent.
  assertEquals(C.wantOf("m1", { ...talk([later]), right_reply: "Say the calories." }, [extra], [], items), { kind: "reply", foods: [], total: null });
  assertEquals(C.wantOf("m1", talk([later]), [extra], items, items), { kind: "reply", foods: [], total: null });
});
Deno.test("case: the whole card has a true sum only when every line of it has a mark", () => {
  const rice = line({ food: "White rice, cooked", app_name: "cooked rice", true_low: 140, true_high: 350 });
  const total = (names: string[], lines = [rice]) => { const w = C.wantOf("m1", talk([]), lines, [], names.map((food_name) => ({ food_name, kcal: 200 }))); return typeof w === "string" ? w : w.total; };
  assertEquals(total(["cooked rice"]), { low: 140, high: 350 });
  assertEquals(total(["Lentil soup", "cooked rice"]), null);
  // A food that the app lost has a mark, so the sum is known.
  assertEquals(total(["cooked rice"], [rice, line({ food: "Dal", app_name: null, app_kcal: null, true_low: 100, true_high: 150, fault: "missing" })]), { low: 240, high: 500 });
});
Deno.test("commands: one that hangs is stopped, also when its child keeps the pipe", async () => {
  const at = Date.now();
  assertEquals((await runFor(300, ".", "sh", "-c", "sleep 4 & sleep 4")).code, 124);
  assert(Date.now() - at < 2500);
  assertEquals(await runFor(5000, ".", "sh", "-c", "echo hi; exit 3"), { code: 3, out: "hi\n", err: "" });
});
Deno.test("issues: what a cause could not see is kept, half an answer is not", () => {
  const list: C.Issue[] = [], at = new Map([["m1", "2026-12-20T10:00:00Z"], ["m2", "2026-12-20T11:00:00Z"]]);
  C.mergeIssues(list, [cause({ blind: { missing: "why the label was dropped", log: "the reason, in the find_label step" } }), cause({ mid: "m2", blind: { missing: "x", log: "" } })], "r1", at);
  assertEquals(list[0].seen.map((s) => s.blind?.log), ["the reason, in the find_label step", undefined]);
});
Deno.test("issues: one with two causes is split, and its cases follow", () => {
  const list: C.Issue[] = [], mids = ["m1", "m2", "m3"], at = new Map(mids.map((x, i) => [x, `2026-12-2${i}T10:00:00Z`]));
  C.mergeIssues(list, mids.map((mid) => cause({ mid })), "r1", at);
  list[0].tries.push({ at: "", what: "typo search", result: "STOP", kept: false });
  const cases = mids.map((mid) => ({ mid, issues: ["I1", "I7"] }));
  const part = (title: string, m: string[]) => ({ title, where: "w", cause: "c", fix_idea: "f", mids: m });
  let said = ""; try { C.splitIssue(list, cases, "I1", [part("A", ["zz"])]); } catch (e) { said = (e as Error).message; }
  assert(said.includes("zz")); assertEquals(list.length, 1);
  assertEquals(C.splitIssue(list, cases, "I1", [part("A", ["m1", "m2"]), part("B", ["m2"])]), ["I2", "I3"]);
  assertEquals(cases.map((c) => c.issues), [["I7", "I2"], ["I7", "I2", "I3"], ["I1", "I7"]]);
  assertEquals([list[0].state, list[0].seen.length, list[1].last_seen, list[1].tries.length], ["open", 1, "2026-12-21T10:00:00Z", 1]);
  C.splitIssue(list, cases, "I1", [part("C", ["m3"])]);
  assertEquals([list[0].state, C.rankIssues(list).map((i) => i.id)], ["closed", ["I2", "I4", "I3"]]);
});
const idea = (o: Partial<C.IdeaRow>): C.IdeaRow => ({ idea: "new", kind: "want", title: "Calories left today", need: "n", what: "w", today: "t", proof: "p", measure: "m", sure: "high", mids: ["m1"], ...o });
Deno.test("ideas: code counts who asked, and the owner's own messages stand apart", () => {
  const who = new Map([["m1", "P1-owner"], ["m2", "P2"], ["m3", "P2"], ["m4", "P3"]]), list: C.Idea[] = [];
  assertEquals(C.mergeIdeas(list, [idea({})], who, [], "t").fresh, ["N1"]);
  // The same idea again, by its id or by its title, is one idea.
  assertEquals(C.mergeIdeas(list, [idea({ idea: "N1", mids: ["m2", "m3"] }), idea({ title: "calories left, today", mids: ["m4", "m2"] })], who, [], "t"), { fresh: [], again: ["N1"], refused: [] });
  assertEquals(C.askedBy(list[0]), { users: 2, messages: 3, owner: 1 });
});
Deno.test("ideas: no proof, a message that is not there, or too many are refused", () => {
  const who = new Map([["m1", "P1"]]), issues = [{ id: "I1", seen: [{ mid: "m1", round: "r", at: "", food: null, proof: "" }] }], list: C.Idea[] = [];
  const bad = [idea({ proof: " " }), idea({ mids: ["zz"] }), idea({ mids: [] }), idea({ idea: "N9" }), idea({ kind: "x" as C.IdeaKind }), idea({ measure: "" }), idea({ kind: "log", mids: [], issues: ["I9"] })];
  assertEquals([C.mergeIdeas(list, bad, who, issues, "t").refused.length, list.length], [bad.length, 0]);
  // An issue is proof for a log, and a free idea needs no message. But only a few free ones.
  C.mergeIdeas(list, [idea({ kind: "log", mids: [], issues: ["I1"] }), ...["a", "b", "c", "d", "e"].map((x) => idea({ kind: "app", title: `idea ${x}${x}${x}`, mids: [] }))], who, issues, "t");
  assertEquals([list.filter((i) => i.kind === "log")[0].seen.length, list.filter((i) => i.kind === "app").length], [1, C.IDEA_CAP.app]);
});
Deno.test("jobs: ideas wait for an open round and never hold up the next one", () => {
  assertEquals([C.turnOf("ideas", "cause"), C.turnOf("ideas", null), C.turnOf("truth", null)], ["wait", "run", "run"]);
});
Deno.test("jobs: nothing to do comes with the reason, and a broken truth job does not look like a quiet day", () => {
  const now = "2026-12-30T04:19:00Z", at = "2026-12-30T03:41:00Z";
  const quiet: C.PullNote = { at, how: "quiet", said: "Only 9 new messages in finished talks." };
  const good = C.whyNothing(null, quiet, now);
  assertEquals([good.includes("Only 9 new messages"), good.includes("PROBLEM")], [true, false]);
  assertEquals(C.whyNothing(null, { ...quiet, at: "2026-12-29T03:41:00Z" }, now).startsWith("PROBLEM"), true);
  const bad = C.whyNothing(null, { at, how: "failed", said: "no network" }, now);
  assertEquals([bad.startsWith("PROBLEM"), bad.includes("no network")], [true, true]);
  assertEquals(C.whyNothing(null, { at, how: "looking", said: "" }, now).startsWith("PROBLEM"), true);
  assertEquals(C.whyNothing(null, { at, how: "started", said: "Round r1." }, now).includes("PROBLEM"), false);
  assertEquals(C.whyNothing(null, null, now).includes("not known"), true);
  assertEquals(C.whyNothing({ id: "r1", stage: "cause" }, quiet, now), "Round r1 is already at the cause step.");
});
Deno.test("pull: the last message of a round does not come again in the next one", () => {
  // A round ends on the millisecond, the database keeps microseconds: "after .257" gives .257714 again.
  const last = row("a", "P1", "2026-12-23T15:25:20.257714+00:00", "x"), fresh = row("b", "P1", "2026-12-23T15:26:00.1+00:00", "y");
  assertEquals(C.notPulled([last, fresh], [last]).map((r) => r.id), [fresh.id]);
});
Deno.test("issues: a part of a split issue starts clean, without the old fix", () => {
  const list: C.Issue[] = [];
  C.mergeIssues(list, [cause({})], "r1", new Map([["m1", "2026-12-20T10:00:00Z"]]));
  Object.assign(list[0], { state: "came_back", fixed_at: "2026-12-19T00:00:00Z", fixed_by: "640", clean_needed: 300, clean_round: "r1", split_into: ["I9"] });
  C.splitIssue(list, [], "I1", [{ title: "A", where: "w", cause: "c", fix_idea: "f", mids: ["m1"] }]);
  const i = list[1];
  assertEquals([i.state, i.fixed_at, i.fixed_by, i.clean_since_fix, i.clean_needed, i.clean_round, i.split_into], ["open", null, null, 0, undefined, undefined, undefined]);
});
Deno.test("ideas: the owner stands apart also when the ids come from the live database", () => {
  // As start() writes traces.json, and think() reads it.
  const own = `user_${"a".repeat(27)}`, other = `user_${"b".repeat(27)}`;
  const saved = JSON.parse(C.hideIds(JSON.stringify([row("m1", own, "2026-12-20T10:00:00Z", "x"), row("m2", other, "2026-12-20T10:00:00Z", "y")]), { [own]: "P1-owner", [other]: "P2" })) as C.TraceRow[];
  const list: C.Idea[] = [];
  C.mergeIdeas(list, [idea({ mids: saved.map((t) => C.midOf(t.id)) })], new Map(saved.map((t) => [C.midOf(t.id), t.user_id])), [], "t");
  assertEquals(C.askedBy(list[0]), { users: 1, messages: 1, owner: 1 });
  assert(!JSON.stringify(list).includes("user_"));
});
