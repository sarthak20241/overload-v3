// The rules of the learning loop: pure functions, no files and no network, so
// core.test.ts can hold them. loop.ts does the reading and writing.

export type Verdict = "right" | "close" | "wrong" | "unsure";
export type Range = { low: number | null; best: number | null; high: number | null };

export interface TraceRow {
  id: string;
  user_id: string;
  created_at: string;
  input_text: string;
  card_open: boolean;
  answered_by: string | null;
  speed: string | null;
  status: string | null;
  meal_hint: string | null;
  served_text: string | null;
  served: { items?: ServedItem[] } | null;
  request: Record<string, unknown> | null;
  steps: { src?: string; tool: string; input?: unknown; result?: unknown }[] | null;
  steps_dropped?: number | null;
}
export interface ServedItem {
  food_name: string; grams?: number; quantity?: number; serving_label?: string; kcal: number;
  protein_g?: number; carb_g?: number; fat_g?: number; source?: string; origin?: string; copied_from?: string;
}
export interface TalkMessage { mid: string; at: string; local_date: string | null; local_hour: number | null; meal_hint: string | null; photo: boolean; text: string }
export interface Talk { sid: string; person: string; messages: TalkMessage[] }
export interface TrueFood {
  mid: string; said: string; food: string; brand: string | null; in_final: boolean; kind: string;
  grams: Range; per100: Record<string, number | null>; kcal: Range; protein_g_best?: number | null;
  sources?: { url: string; says: string }[]; sure?: string; note?: string | null; bank_id?: string | null;
}
export interface TrueTalk { sid: string; needs_history: boolean; right_reply: string | null; note?: string | null; foods: TrueFood[] }
export interface JudgedLine {
  sid: string; mid: string; food: string; app_name: string | null; app_grams: number | null; app_kcal: number | null; app_source?: string | null;
  true_low: number | null; true_best: number | null; true_high: number | null; verdict: Verdict; fault: string | null; why: string | null; truth_doubt?: string | null;
}
export interface JudgedMessage { sid: string; mid: string; done: "yes" | "partly" | "no"; user_signal: string; why: string | null;
  /** Its mark hangs only on a true value that was wrong, so it is in no score and no case. */
  doubt?: boolean }
export interface Judged { lines: JudgedLine[]; messages: JudgedMessage[] }

export const midOf = (id: string) => id.slice(0, 8);

// ── Names ───────────────────────────────────────────────────────────────────

/** Did the answer read something of the person that keeps no history? A tool is
 *  a step of its own, or a name inside a "turn_1" step of the agent. */
export function readsHome(r: Pick<TraceRow, "steps" | "steps_dropped">): string | null {
  if (r.steps_dropped) return "a part of its steps was not kept";
  const used = (r.steps ?? []).flatMap((s) => [s.tool, ...(/^turn_\d+$/.test(s.tool) && Array.isArray(s.input) ? s.input.map((x) => String(x?.name)) : [])]).map((t) => t.replace(/^coach_/, ""));
  if (used.some((t) => t === "list_logged_meals" || t === "copy_lines")) return "it read the diary, which can be changed since";
  if (used.includes("list_saved_meals")) return "it read the saved meals, which we do not hold";
  return null;
}

const FILLER = new Set(["with", "and", "the", "of", "a", "an", "in", "cooked", "raw", "plain", "homemade", "style", "piece", "slice", "cup", "serving"]);
/** One key for one food, whatever the order of its words. */
export function nameKey(name: string, brand?: string | null): string {
  const words = `${brand ?? ""} ${name}`.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").match(/[a-z0-9%]+/g) ?? [];
  const kept = words.filter((w) => !FILLER.has(w)).map((w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  return [...new Set(kept)].sort().join(" ");
}
/** Shares a word: wide on purpose, to look things up. Never use it to grade. */
export function sameFood(a: string, b: string): boolean {
  const x = new Set(nameKey(a).split(" ").filter((w) => w.length > 2));
  const y = nameKey(b).split(" ").filter((w) => w.length > 2);
  return y.some((w) => x.has(w));
}

/** How well two names fit, 0 to 1: the shared words against the shorter name.
 *  "Rice" and "White rice, cooked" fit; "chicken curry" and "chicken salad" do not.
 *  "Roti / Chapati" is one food with two names, and brackets only add detail. */
export function nameFit(a: string, b: string): number {
  const forms = (n: string) => [n, n.replace(/\([^)]*\)/g, " "), ...n.split("/")]
    .map((f) => new Set(nameKey(f).split(" ").filter((w) => w.length > 2 && !/\d/.test(w)))).filter((f) => f.size);
  const others = forms(b);
  return Math.max(0, ...forms(a).flatMap((x) => others.map((y) => [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size))));
}
/** Over half of the shorter name. */
export const fits = (a: string, b: string) => nameFit(a, b) > 0.5;

// ── Talks: what the truth agent may see (words only, never an answer) ───────

const MIN = 60_000;
export function makeTalks(rows: TraceRow[]): Talk[] {
  const by = new Map<string, TraceRow[]>();
  for (const r of [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))) by.set(r.user_id, [...(by.get(r.user_id) ?? []), r]);
  const talks: Talk[] = [];
  for (const [person, list] of by) {
    let cur: Talk | null = null;
    let last = 0;
    for (const r of list) {
      const now = Date.parse(r.created_at);
      // The same talk: the card was still open, or under 10 minutes went by.
      const same = cur && ((r.card_open && now - last < 240 * MIN) || now - last < 10 * MIN);
      if (!same) { cur = { sid: "", person, messages: [] }; talks.push(cur); }
      const q = r.request ?? {};
      cur!.messages.push({
        mid: midOf(r.id), at: r.created_at.slice(0, 16), local_date: (q.local_date as string) ?? null, local_hour: (q.local_hour as number) ?? null,
        meal_hint: r.meal_hint, photo: "photo" in q || "photos" in q, text: r.input_text,
      });
      last = now;
    }
  }
  talks.forEach((t, i) => (t.sid = `S${String(i + 1).padStart(3, "0")}`));
  return talks;
}
/** Where a round may end: at or before `limit`, and never in the middle of a talk. */
export function cutPoint(rows: TraceRow[], limit: string): string {
  const at = new Map(rows.map((r) => [midOf(r.id), Date.parse(r.created_at)]));
  const spans = makeTalks(rows).map((t) => t.messages.map((m) => at.get(m.mid)!)).map((x) => [Math.min(...x), Math.max(...x)]);
  let cut = Date.parse(limit);
  for (let again = true; again;) {
    again = false;
    for (const [from, to] of spans) if (from <= cut && to > cut) { cut = from - 1; again = true; }
  }
  return new Date(cut).toISOString();
}
/** The end of the next round: about `max` messages. One talk longer than that
 *  still comes in whole, or the loop would stand still in front of it. */
export function roundEnd(rows: TraceRow[], limit: string, max: number): string {
  for (let n = max;; n += max) {
    const last = n >= rows.length;
    const cut = cutPoint(rows, last || Date.parse(rows[n - 1].created_at) > Date.parse(limit) ? limit : rows[n - 1].created_at);
    if (last || rows.some((r) => Date.parse(r.created_at) <= Date.parse(cut))) return cut;
  }
}
/** Without the rows that an earlier round already has. */
export const notPulled = <T extends { id: string }>(rows: T[], had: { id: string }[]): T[] => { const ids = new Set(had.map((r) => r.id)); return rows.filter((r) => !ids.has(r.id)); };
/** The card on screen when a message came: what the person's last message left
 *  there. Null when we cannot know it (they changed it by hand since). */
export function cardBefore(rows: TraceRow[], r: TraceRow & { card_lines?: number }): ServedItem[] | null {
  if (!r.card_open) return [];
  const prev = rows.filter((x) => x.user_id === r.user_id && x.created_at < r.created_at).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const items = prev?.served?.items ?? [];
  return items.length && items.length === r.card_lines ? items : null;
}
const size = (t: Talk) => t.messages.length;
/** Even packs; one person's talks stay together, so a pack reads as a story. */
export function splitTalks(talks: Talk[], perPack: number): Talk[][] {
  const total = talks.reduce((a, t) => a + size(t), 0);
  if (!total) return [];
  const packs: Talk[][] = Array.from({ length: Math.ceil(total / perPack) }, () => []);
  const load = packs.map(() => 0);
  const groups = new Map<string, Talk[]>();
  for (const t of talks) groups.set(t.person, [...(groups.get(t.person) ?? []), t]);
  for (const g of [...groups.values()].sort((a, b) => b.reduce((s, t) => s + size(t), 0) - a.reduce((s, t) => s + size(t), 0))) {
    const i = load.indexOf(Math.min(...load));
    packs[i].push(...g);
    load[i] += g.reduce((s, t) => s + size(t), 0);
  }
  return packs.filter((p) => p.length);
}

// ── The truth bank: a food looked up once is never looked up again ──────────

export interface BankFood {
  id: string; key: string; food: string; brand: string | null; kind: string;
  per100: Record<string, number | null>; sources: { url: string; says: string }[]; sure: string;
  round: string; used: number; checked_by_owner: string | null;
  /** A later round found another number. The owner decides; until then the first stays. */
  conflicts: { round: string; kcal: number }[];
}
const BANKABLE = new Set(["label", "table", "range"]);
export function mergeBank(bank: BankFood[], talks: TrueTalk[], round: string): { added: number; reused: number; conflicts: string[] } {
  const byKey = new Map(bank.map((b) => [b.key, b]));
  const out = { added: 0, reused: 0, conflicts: [] as string[] };
  for (const f of talks.flatMap((t) => t.foods)) {
    const kcal = f.per100?.kcal;
    if (!BANKABLE.has(f.kind) || typeof kcal !== "number") continue;
    const key = nameKey(f.food, f.brand);
    if (!key) continue;
    const old = (f.bank_id ? bank.find((b) => b.id === f.bank_id) : null) ?? byKey.get(key);
    if (!old) {
      const row: BankFood = { id: `T${bank.length + 1}`, key, food: f.food, brand: f.brand, kind: f.kind, per100: f.per100, sources: f.sources ?? [], sure: f.sure ?? "low", round, used: 1, checked_by_owner: null, conflicts: [] };
      bank.push(row); byKey.set(key, row); out.added++;
      continue;
    }
    old.used++; out.reused++;
    const was = old.per100.kcal ?? 0;
    if (Math.abs(was - kcal) > 0.25 * Math.max(was, kcal, 1) && !old.checked_by_owner && !old.conflicts.some((c) => c.round === round)) {
      old.conflicts.push({ round, kcal });
      out.conflicts.push(`${old.id} ${old.food}: ${was} before, ${kcal} now (per 100)`);
    }
  }
  return out;
}
/** The bank rows worth showing for these messages. */
export function knownFor(bank: BankFood[], texts: string[], max = 80): BankFood[] {
  const said = new Set(texts.flatMap((t) => nameKey(t).split(" ")).filter((w) => w.length > 3));
  return bank.filter((b) => !b.conflicts.length || b.checked_by_owner)
    .map((b) => ({ b, n: b.key.split(" ").filter((w) => said.has(w)).length }))
    .filter((x) => x.n > 0).sort((a, b) => b.n - a.n || b.b.used - a.b.used).slice(0, max).map((x) => x.b);
}
export function checkTruth(talks: Talk[], out: TrueTalk[]): string[] {
  const bad: string[] = [];
  const got = new Map(out.map((t) => [t.sid, t]));
  for (const t of talks) {
    const o = got.get(t.sid);
    if (!o) { bad.push(`${t.sid} is missing`); continue; }
    const mids = new Set(t.messages.map((m) => m.mid));
    for (const f of o.foods) {
      if (!mids.has(f.mid)) bad.push(`${t.sid}: ${f.food} has a message id that is not in the talk (${f.mid})`);
      const [k, g, c] = [f.per100?.kcal, f.grams?.best, f.kcal?.best];
      if (typeof k === "number" && typeof g === "number" && typeof c === "number" && Math.abs(c - k * g / 100) > Math.max(3, 0.05 * c) && f.kind !== "user_said") {
        bad.push(`${t.sid}: ${f.food}: ${c} kcal is not ${k} per 100 x ${g} g`);
      }
      if (["label", "table"].includes(f.kind) && !f.bank_id && !f.sources?.length) bad.push(`${t.sid}: ${f.food} has no source`);
    }
  }
  return bad;
}

// ── The judge: an agent reads, code does the arithmetic ─────────────────────

export function verdictOf(kcal: number | null, low: number | null, high: number | null): Verdict {
  if (kcal === null || low === null || high === null) return "unsure";
  if (kcal >= low * 0.95 && kcal <= high * 1.05) return "right";
  const off = kcal < low ? low - kcal : kcal - high;
  return off <= 15 || off <= 0.15 * (kcal < low ? low : high) ? "close" : "wrong";
}
/** Marks for messages that are in the round. An agent can write a wrong id. */
export function knownMarks(j: Judged, mids: Set<string>): { judged: Judged; unknown: string[] } {
  const unknown = [...new Set([...j.messages, ...j.lines].map((x) => x.mid).filter((x) => !mids.has(x)))];
  return { judged: { messages: j.messages.filter((x) => mids.has(x.mid)), lines: j.lines.filter((x) => mids.has(x.mid)) }, unknown };
}
const NOT_ARITHMETIC = new Set(["identity", "missing", "extra"]);
/** Puts the arithmetic verdict in place of the judge's where only numbers
 *  decide. Returns how often the judge slipped. */
export function settleVerdicts(j: Judged): number {
  let slips = 0;
  for (const l of j.lines) {
    if (l.verdict === "unsure" || l.truth_doubt || (l.fault && NOT_ARITHMETIC.has(l.fault))) continue;
    const v = verdictOf(l.app_kcal, l.true_low, l.true_high);
    if (v !== "unsure" && v !== l.verdict) { l.verdict = v; slips++; }
  }
  return slips;
}

/** A card with a fault we made ourselves. The judge is not told. If it does
 *  not find them, its marks for the round do not count. */
export interface Plant { sid: string; mid: string; fault: "missing" | "identity"; food: string; truth: string; to?: string }
export interface JudgeTalk { sid: string; person: string; messages: ({ mid: string; items: ServedItem[] } & Record<string, unknown>)[]; truth: TrueTalk }
export function plantFaults(old: JudgeTalk[], n: number, first = 900, at = "2026-01-01T12:00"): { talks: JudgeTalk[]; plants: Plant[] } {
  const usable = old.filter((t) => t.messages.length === 1 && t.messages[0].items.length >= 2 && t.truth.foods.filter((f) => f.in_final).length >= 2);
  const talks: JudgeTalk[] = [];
  const plants: Plant[] = [];
  const step = Math.max(1, Math.floor(usable.length / Math.max(1, n)));
  for (let i = 0; i < usable.length && plants.length < n; i += step) {
    const t = structuredClone(usable[i]);
    const m = t.messages[0];
    const trueOf = (y: ServedItem) => t.truth.foods.filter((f) => f.in_final && fits(f.food, y.food_name));
    const x = m.items.findIndex((y) => y.kcal > 40 && trueOf(y).length === 1 && m.items.filter((z) => sameFood(z.food_name, y.food_name)).length === 1);
    if (x < 0) continue;
    const truth = trueOf(m.items[x])[0].food;
    // It must look like any other talk: the next number, a real-looking id and date.
    t.sid = t.truth.sid = `S${String(first + plants.length).padStart(3, "0")}`;
    m.mid = (hash(`${t.sid}${m.mid}`) >>> 0).toString(16).padStart(8, "0");
    m.at = at;
    for (const f of t.truth.foods) f.mid = m.mid;
    const food = m.items[x].food_name;
    if (plants.length % 2 === 0) { m.items.splice(x, 1); plants.push({ sid: t.sid, mid: m.mid, fault: "missing", food, truth }); }
    else {
      const to = sameFood(food, "Boiled potatoes") ? "Grilled salmon" : "Boiled potatoes";
      m.items[x] = { ...m.items[x], food_name: to };
      plants.push({ sid: t.sid, mid: m.mid, fault: "identity", food, truth, to });
    }
    // The app's own words can name the food we took away.
    if ("served_text" in m) m.served_text = "Here it is.";
    talks.push(t);
  }
  return { talks, plants };
}
function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return h;
}
export function scorePlants(j: Judged, plants: Plant[]): { found: number; of: number; missed: Plant[] } {
  const missed = plants.filter((p) => !j.lines.some((l) => l.sid === p.sid && l.fault && l.verdict !== "right" &&
    // The judge copies the true food's name; a swapped line can also be marked by the name we gave it.
    (nameKey(l.food ?? "") === nameKey(p.truth) || (!!p.to && nameKey(l.app_name ?? "") === nameKey(p.to)))));
  return { found: plants.length - missed.length, of: plants.length, missed };
}
export function dropPlants(j: Judged, plants: Plant[]): Judged {
  const s = new Set(plants.map((p) => p.sid));
  return { lines: j.lines.filter((l) => !s.has(l.sid)), messages: j.messages.filter((m) => !s.has(m.sid)) };
}
/** Below this share of found plants the round's marks do not count.
 *  With four planted faults, the judge may miss one. */
export const JUDGE_FLOOR = 0.75;

// ── Score per code version ──────────────────────────────────────────────────

/** The range the true rate is in, 95 times of 100 (Wilson). Few messages give
 *  a wide range, so a lucky day does not read as a better app. */
export function rateRange(hits: number, n: number): { rate: number; low: number; high: number } {
  if (!n) return { rate: 0, low: 0, high: 1 };
  const z = 1.96, p = hits / n, d = 1 + z * z / n;
  const mid = (p + z * z / (2 * n)) / d, w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return { rate: p, low: Math.max(0, mid - w), high: Math.min(1, mid + w) };
}
export interface Deploy { sha: string; live_at: string }
/** What one deploy run did to the coach, from its log: the commit it checked out
 *  and the second `ai-coach` went live. Null when the run did not deploy it.
 *  (The run's own sha is the PR's branch, not the merged code.) */
export function readDeployLog(log: string): Deploy | null {
  const lines = log.split("\n");
  const live = lines.find((l) => /Deployed Functions on project \S+: ai-coach\s*$/.test(l));
  const at = lines.findIndex((l) => l.includes("git log -1 --format=%H"));
  const sha = at < 0 ? null : lines[at + 1]?.match(/\b[0-9a-f]{40}\b/)?.[0];
  const time = live?.match(/\d{4}-\d\d-\d\dT[\d:]+/)?.[0];
  return sha && time ? { sha, live_at: `${time}Z` } : null;
}
/** A finished deploy always names what it deployed. When the words of the log
 *  change, say so: a version that is lost in silence gets its score elsewhere. */
export const deployUnclear = (log: string): boolean => !readDeployLog(log) && (!/Deployed Functions on project/.test(log) || /Deployed Functions on project.*\bai-coach\b/.test(log));
export function versionAt(deploys: Deploy[], at: string): string {
  let v = "before";
  for (const d of [...deploys].sort((a, b) => a.live_at.localeCompare(b.live_at))) if (Date.parse(d.live_at) <= Date.parse(at)) v = d.sha;
  return v;
}
export interface Score { version: string; from: string; to: string; messages: number; good: number; partly: number; bad: number; lines: number; right: number; close: number; wrong: number; unsure: number }
export function scoreByVersion(j: Judged, atOf: Map<string, string>, deploys: Deploy[]): Score[] {
  const by = new Map<string, Score>();
  const get = (mid: string) => {
    const at = atOf.get(mid);
    if (!at) return null;
    const v = versionAt(deploys, at);
    const s = by.get(v) ?? { version: v, from: at, to: at, messages: 0, good: 0, partly: 0, bad: 0, lines: 0, right: 0, close: 0, wrong: 0, unsure: 0 };
    if (at < s.from) s.from = at;
    if (at > s.to) s.to = at;
    by.set(v, s);
    return s;
  };
  for (const m of j.messages) { const s = m.doubt ? null : get(m.mid); if (s) { s.messages++; s[m.done === "yes" ? "good" : m.done === "partly" ? "partly" : "bad"]++; } }
  for (const l of j.lines) { const s = get(l.mid); if (s) { s.lines++; s[l.verdict]++; } }
  return [...by.values()].sort((a, b) => a.from.localeCompare(b.from));
}

// ── The issue list: what the loop learned ───────────────────────────────────

export type IssueState = "open" | "fixing" | "watching" | "closed" | "came_back";
/** What the cause agent could not see, and what the app must log so that the next one can. */
export interface Blind { missing: string; log: string }
export interface Sighting { mid: string; round: string; at: string; food: string | null; proof: string; sure?: string; blind?: Blind }
export interface Issue {
  id: string; title: string; where: string; cause: string; fix_idea: string; state: IssueState;
  /** The round and the name a cause agent gave it: a round that is finished twice finds it again. */
  born?: string;
  /** Two causes were in one issue: these took its messages. */
  split_into?: string[];
  first_seen: string; last_seen: string; seen: Sighting[];
  fixed_at: string | null; fixed_by: string | null;
  /** What was tried, and what the replay said. A next try reads this first. */
  tries: { at: string; what: string; result: string; kept: boolean }[];
  /** Messages judged since the fix went live. */
  clean_since_fix: number;
  /** How many of them close the issue; set when the fix goes live. */
  clean_needed?: number;
  /** The round counted last, so a round that is finished twice counts once. */
  clean_round?: string;
}
export interface CauseRow { mid: string; food: string | null; issue: string; where: string; cause: string; proof: string; fix_idea: string; title?: string; sure: "high" | "medium" | "low"; blind?: Blind | null }
const nextId = (letter: string, list: { id: string }[]) => `${letter}${Math.max(0, ...list.map((x) => Number(x.id.slice(1)) || 0)) + 1}`;
export function mergeIssues(issues: Issue[], rows: CauseRow[], round: string, atOf: Map<string, string>): { fresh: string[]; again: string[]; came_back: string[]; refused: string[]; truth_wrong: CauseRow[]; kept: CauseRow[] } {
  const out = { truth_wrong: [] as CauseRow[], kept: [] as CauseRow[], fresh: [] as string[], again: [] as string[], came_back: [] as string[], refused: [] as string[] };
  // "new:abc" names one new issue shared by several rows of a round.
  const minted = new Map<string, Issue>();
  for (const r of rows) {
    const at = atOf.get(r.mid);
    if (!at) { out.refused.push(`${r.mid}: not a message of this round`); continue; }
    if (!r.proof?.trim()) { out.refused.push(`${r.mid}: no proof`); continue; }
    // The app was right and our true value was not: a question for the owner, not an issue.
    if (r.where === "truth_wrong") { out.truth_wrong.push(r); continue; }
    const born = `${round} ${r.issue}`;
    let i = r.issue.startsWith("new") ? minted.get(r.issue) ?? issues.find((x) => x.born === born) : issues.find((x) => x.id === r.issue);
    if (!i && !r.issue.startsWith("new")) { out.refused.push(`${r.mid}: no issue ${r.issue}`); continue; }
    if (!i) {
      i = { id: nextId("I", issues), born, title: r.title ?? r.cause.slice(0, 80), where: r.where, cause: r.cause, fix_idea: r.fix_idea, state: "open", first_seen: at, last_seen: at, seen: [], fixed_at: null, fixed_by: null, tries: [], clean_since_fix: 0 };
      issues.push(i); minted.set(r.issue, i); out.fresh.push(i.id);
    }
    out.kept.push(r);
    if (i.seen.some((s) => s.mid === r.mid && s.food === r.food)) continue;
    i.seen.push({ mid: r.mid, round, at, food: r.food, proof: r.proof, sure: r.sure, ...(r.blind?.missing?.trim() && r.blind.log?.trim() ? { blind: { missing: r.blind.missing, log: r.blind.log } } : {}) });
    if (at > i.last_seen) i.last_seen = at;
    if (at < i.first_seen) i.first_seen = at;
    if (i.fixed_at && Date.parse(at) > Date.parse(i.fixed_at)) {
      if (i.state !== "came_back") out.came_back.push(i.id);
      i.state = "came_back"; i.clean_since_fix = 0;
    } else if (!out.fresh.includes(i.id) && !out.again.includes(i.id)) out.again.push(i.id);
  }
  return out;
}
export interface IssuePart { title: string; where: string; cause: string; fix_idea: string; mids: string[] }
/** One issue that holds more than one cause becomes several. One message can be
 *  in two parts. What no part takes stays in the old issue; empty, it closes. */
export function splitIssue(issues: Issue[], cases: Pick<ReplayCase, "mid" | "issues">[], id: string, parts: IssuePart[]): string[] {
  const old = issues.find((x) => x.id === id);
  if (!old) throw new Error(`no issue ${id}`);
  if (!["open", "came_back"].includes(old.state)) throw new Error(`${id} is ${old.state}: only an open issue can be split`);
  if (!Array.isArray(parts) || !parts.length) throw new Error("no parts");
  for (const p of parts) {
    if (![p.title, p.where, p.cause, p.fix_idea].every((x) => typeof x === "string" && x.trim()) || !Array.isArray(p.mids) || !p.mids.length) throw new Error("each part needs title, where, cause, fix_idea and mids");
    const no = p.mids.filter((x) => !old.seen.some((s) => s.mid === x));
    if (no.length) throw new Error(`${id} was not seen in ${no.join(", ")}`);
  }
  const made = parts.map((p) => {
    const seen = old.seen.filter((s) => p.mids.includes(s.mid)), at = seen.map((s) => s.at).sort();
    // A fix of the old issue proves nothing about one part of it, so only the tries come along.
    const i: Issue = { id: nextId("I", issues), title: p.title, where: p.where, cause: p.cause, fix_idea: p.fix_idea, state: "open", seen, first_seen: at[0], last_seen: at.at(-1)!,
      fixed_at: null, fixed_by: null, clean_since_fix: 0, tries: old.tries.map((t) => ({ ...t, what: `(as ${id}) ${t.what}` })) };
    issues.push(i);
    return i;
  });
  const taken = new Set(parts.flatMap((p) => p.mids));
  old.seen = old.seen.filter((s) => !taken.has(s.mid));
  old.split_into = [...(old.split_into ?? []), ...made.map((i) => i.id)];
  if (!old.seen.length) old.state = "closed";
  for (const c of cases) {
    if (!c.issues.includes(id) || !taken.has(c.mid)) continue;
    c.issues = [...c.issues.filter((x) => x !== id), ...made.filter((i) => i.seen.some((s) => s.mid === c.mid)).map((i) => i.id)];
  }
  return made.map((i) => i.id);
}
/** Our true value was wrong: that mark must not count against the app. The
 *  message goes out of the score too, unless it has a fault of another kind.
 *  Give it the rows that mergeIssues took: a refused cause proves nothing. */
export function doubtTruth(j: Judged, wrong: CauseRow[], other: CauseRow[]): void {
  for (const x of wrong) for (const l of j.lines) if (l.mid === x.mid && (!x.food || l.food === x.food)) { l.verdict = "unsure"; l.truth_doubt ??= x.cause; }
  for (const m of j.messages) {
    if (m.done === "yes" || !wrong.some((x) => x.mid === m.mid)) continue;
    if (!other.some((x) => x.mid === m.mid) && !j.lines.some((l) => l.mid === m.mid && l.verdict === "wrong")) m.doubt = true;
  }
}
/** A fixed issue never closes before this many judged messages without it. */
export const CLEAN_TO_CLOSE = 100;
/** How many clean messages prove a fix. A fault that hits 1 in N messages has a
 *  5% chance to stay away for 3 x N of them, so a rare one must wait longer. */
export function cleanNeeded(i: Issue, judged: number): number {
  const hit = new Set(i.seen.map((s) => s.mid)).size;
  return Math.max(CLEAN_TO_CLOSE, hit ? Math.ceil(3 * judged / hit) : 0);
}
export function watchFixed(issues: Issue[], messageTimes: string[], round: string): string[] {
  const closed: string[] = [];
  for (const i of issues) {
    if (i.state !== "watching" || !i.fixed_at || i.clean_round === round) continue;
    i.clean_round = round;
    i.clean_since_fix += messageTimes.filter((t) => Date.parse(t) > Date.parse(i.fixed_at!)).length;
    if (i.clean_since_fix >= (i.clean_needed ?? CLEAN_TO_CLOSE)) { i.state = "closed"; closed.push(i.id); }
  }
  return closed;
}
/** Most seen first; one that came back leads. */
export const rankIssues = (issues: Issue[]) =>
  issues.filter((i) => i.state !== "closed").sort((a, b) =>
    Number(b.state === "came_back") - Number(a.state === "came_back") || new Set(b.seen.map((s) => s.mid)).size - new Set(a.seen.map((s) => s.mid)).size || b.last_seen.localeCompare(a.last_seen));

// ── Ideas: what nobody asked the loop to fix ────────────────────────────────

/** want: people tried to do it. log: a cause could not be seen. loop: the loop
 *  changes itself. app: a free idea. The loop only proposes; the owner decides. */
export const IDEA_KINDS = ["want", "log", "loop", "app"] as const;
export type IdeaKind = typeof IDEA_KINDS[number];
export interface Idea {
  id: string; kind: IdeaKind; title: string; need: string; idea: string; today: string; proof: string; measure: string; sure: string;
  state: "new" | "yes" | "no" | "done"; owner_why?: string; at: string;
  seen: { mid: string; person: string }[];
}
export interface IdeaRow { idea: string; kind: IdeaKind; title: string; need: string; what: string; today: string; proof: string; measure: string; sure: string; mids?: string[]; issues?: string[] }
/** New ideas of one kind in one run. A long list is a list nobody reads. */
export const IDEA_CAP: Record<IdeaKind, number> = { want: 6, log: 5, loop: 4, app: 3 };
/** Code counts who asked; the agent only names the messages. */
export function mergeIdeas(ideas: Idea[], rows: IdeaRow[], personOf: Map<string, string>, issues: Pick<Issue, "id" | "seen">[], at: string): { fresh: string[]; again: string[]; refused: string[] } {
  const out = { fresh: [] as string[], again: [] as string[], refused: [] as string[] };
  const count = { want: 0, log: 0, loop: 0, app: 0 };
  for (const r of rows) {
    const no = (why: string) => out.refused.push(`${r?.title ?? r?.idea ?? "?"}: ${why}`);
    if (!r || !IDEA_KINDS.includes(r.kind)) { no("no such kind"); continue; }
    if (!r.proof?.trim()) { no("no proof"); continue; }
    const lost = [...(r.mids ?? []).filter((x) => !personOf.has(x)), ...(r.issues ?? []).filter((x) => !issues.some((i) => i.id === x))];
    if (lost.length) { no(`it names what is not there: ${lost.join(", ")}`); continue; }
    const mids = [...new Set([...(r.mids ?? []), ...issues.filter((i) => r.issues?.includes(i.id)).flatMap((i) => i.seen.map((s) => s.mid))])];
    if ((r.kind === "want" || r.kind === "log") && !mids.length) { no("no message shows it"); continue; }
    const named = r.idea !== "new";
    let i = ideas.find((x) => (named ? x.id === r.idea : x.kind === r.kind && nameKey(x.title) === nameKey(r.title ?? "")));
    if (named && !i) { no(`no idea ${r.idea}`); continue; }
    if (!i) {
      if (![r.title, r.need, r.what, r.today, r.measure].every((x) => typeof x === "string" && x.trim())) { no("title, need, what, today or measure is empty"); continue; }
      if (count[r.kind] >= IDEA_CAP[r.kind]) { no(`more than ${IDEA_CAP[r.kind]} new ${r.kind} ideas in one run`); continue; }
      count[r.kind]++;
      i = { id: nextId("N", ideas), kind: r.kind, title: r.title, need: r.need, idea: r.what, today: r.today, proof: r.proof, measure: r.measure, sure: r.sure ?? "low", state: "new", at, seen: [] };
      ideas.push(i); out.fresh.push(i.id);
    } else if (!out.fresh.includes(i.id) && !out.again.includes(i.id)) out.again.push(i.id);
    for (const mid of mids) if (!i.seen.some((s) => s.mid === mid)) i.seen.push({ mid, person: personOf.get(mid) ?? "?" });
  }
  return out;
}
/** The owner's own messages are shown apart: they are not a sign that users want it. */
export function askedBy(i: Pick<Idea, "seen">): { users: number; messages: number; owner: number } {
  const own = (s: { person: string }) => s.person.endsWith("-owner");
  return { users: new Set(i.seen.filter((s) => !own(s)).map((s) => s.person)).size, messages: i.seen.filter((s) => !own(s)).length, owner: i.seen.filter(own).length };
}
export const rankIdeas = (ideas: Idea[]) => [...ideas].sort((a, b) => {
  const x = askedBy(a), y = askedBy(b);
  return IDEA_KINDS.indexOf(a.kind) - IDEA_KINDS.indexOf(b.kind) || y.users - x.users || y.messages - x.messages || y.owner - x.owner || Number(a.id.slice(1)) - Number(b.id.slice(1));
});

// ── Replay cases and the gate ───────────────────────────────────────────────

export type CaseSet = "train" | "held";
export interface ReplayCase {
  id: string; mid: string; person: string; at: string; set: CaseSet; role: "fault" | "control"; issues: string[];
  input: { text: string; mode: "fast" | "auto" | "super"; meal: string; local_date: string | null; time_zone: string; recent_turns: { role: "user" | "drona"; text: string }[]; card: ServedItem[] };
  /** The person's saved foods and diary as they were at that moment. */
  memory: Record<string, unknown>[];
  labels: Record<string, unknown>[];
  want: { kind: "log" | "reply"; foods: { names: string[]; low: number; high: number; not?: string }[]; total: { low: number; high: number } | null;
    /** Code cannot see everything wrong here (the words, a question), so an agent reads the answer too. */
    read: boolean; right_reply: string | null; first_fault: string | null };
}
/** About one case in three is held back: the agent that writes a fix never sees
 *  it. Cases that share a food, also through a third case, go to one side. New
 *  cases follow the old ones. A new case can tie a held-back food to one the
 *  fixer has seen: then all of them are "train", because seen stays seen. */
export function placeCases(old: ReplayCase[], fresh: ReplayCase[]): void {
  const all = [...old, ...fresh];
  const keys = all.map((c) => (c.want.foods.length ? c.want.foods.map((f) => nameKey(f.names[0])) : [`text ${nameKey(c.input.text)}`]));
  const group = all.map((_, i) => i);
  const top = (i: number): number => (group[i] === i ? i : group[i] = top(group[i]));
  const first = new Map<string, number>();
  keys.forEach((k, i) => k.forEach((w) => { if (first.has(w)) group[top(i)] = top(first.get(w)!); else first.set(w, i); }));
  const groups = Map.groupBy(all.map((_, i) => i), top);
  for (const g of groups.values()) {
    const was = new Set(g.filter((i) => i < old.length).map((i) => all[i].set));
    const set = was.has("train") ? "train" : was.has("held") ? "held" : hash(g.flatMap((i) => keys[i]).sort()[0]) % 3 === 0 ? "held" : "train";
    for (const i of g) all[i].set = set;
  }
}
const prep = (name: string) => ["raw", "cooked"].filter((w) => new RegExp(`\\b${w}\\b`, "i").test(name)).join();
export function gradeCase(c: { want: Pick<ReplayCase["want"], "kind" | "foods" | "total"> }, got: { kind: string; items: { food_name: string; said_name?: string; kcal: number }[] }, cardOpen = false): string[] {
  // A question about the open card can be answered by a corrected card.
  if (c.want.kind === "reply") return got.kind === "reply" || (cardOpen && got.kind === "log") ? [] : [`ended as ${got.kind}, want a reply and no food logged`];
  if (got.kind !== "log") return [`ended as ${got.kind}, want a card`];
  const bad: string[] = [];
  const left = [...got.items];
  for (const f of c.want.foods) {
    // The best fitting line, not the first one that shares a word.
    const score = left.map((i) => Math.max(...f.names.flatMap((n) => [nameFit(n, i.food_name), i.said_name ? nameFit(n, i.said_name) : 0])));
    const best = Math.max(0, ...score);
    const at = best > 0.5 ? score.indexOf(best) : -1;
    if (at < 0) { bad.push(`no line for ${f.names[0]}`); continue; }
    const [i] = left.splice(at, 1);
    // "Raw rice" was wrong; "Cooked rice" is another food.
    if (f.not && nameKey(f.not) === nameKey(i.food_name) && prep(f.not) === prep(i.food_name)) { bad.push(`${f.names[0]}: still the wrong food, ${i.food_name}`); continue; }
    const v = verdictOf(i.kcal, f.low, f.high);
    if (v === "wrong") bad.push(`${f.names[0]}: ${Math.round(i.kcal)} kcal, true ${Math.round(f.low)} to ${Math.round(f.high)}`);
  }
  if (c.want.total) {
    const sum = got.items.reduce((a, i) => a + i.kcal, 0);
    if (verdictOf(sum, c.want.total.low, c.want.total.high) === "wrong") bad.push(`whole card ${Math.round(sum)} kcal, true ${Math.round(c.want.total.low)} to ${Math.round(c.want.total.high)}`);
  }
  return bad;
}
/** What the right answer to this message holds, from the marks and the true talk.
 *  A string says why that is not known. `before` is the card on screen. */
export function wantOf(mid: string, talk: TrueTalk | undefined, lines: JudgedLine[], before: ServedItem[], items: ServedItem[]): Pick<ReplayCase["want"], "kind" | "foods" | "total"> | string {
  const foods: ReplayCase["want"]["foods"] = lines.filter((l) => l.fault !== "extra" && l.true_low !== null && l.true_high !== null).map((l) => {
    const t = talk?.foods.find((f) => f.mid === l.mid && f.food === l.food);
    // The app's own name is a good second name, but not when it was the wrong food.
    const wrong = l.fault === "identity";
    return { names: [...new Set([l.food, t?.said, wrong ? null : l.app_name].filter((x): x is string => !!x))], low: l.true_low!, high: l.true_high!, ...(wrong && l.app_name ? { not: l.app_name } : {}) };
  });
  // On a fresh card, a food line that is only "extra" with no question behind it: the person
  // named the food again in another message, and the truth stands there. Alone,
  // this message still wants that food, so "no food logged" would be a false test.
  if (!before.length && !foods.length && !talk?.right_reply && lines.length) {
    for (const l of lines) {
      const real = (talk?.foods ?? []).filter((f) => f.mid !== mid && f.in_final && f.kcal.low !== null && f.kcal.high !== null && !!l.app_name && sameFood(f.food, l.app_name));
      if (real.length !== 1) return "its food was named again in another message, so its own true answer is not known";
      foods.push({ names: [...new Set([real[0].food, real[0].said])], low: real[0].kcal.low!, high: real[0].kcal.high!, ...(nameKey(l.app_name!) === nameKey(real[0].food) ? {} : { not: l.app_name! }) });
    }
  }
  // The whole card is graded only on a fresh card (on an open one the other lines are not this
  // message's), and only when each of its lines has a mark: else a food with no true value is left out of the sum.
  const marked = items.every((i) => lines.some((l) => l.app_name && fits(l.app_name, i.food_name)));
  const total = !before.length && foods.length && marked ? { low: foods.reduce((a, f) => a + f.low, 0), high: foods.reduce((a, f) => a + f.high, 0) } : null;
  return { kind: foods.length ? "log" : "reply", foods, total };
}
export interface ReplayRun { label: string; at: string; sha: string; repeat: number;
  /** A print of the food code that ran, changes that are not committed included. */
  code?: string;
  results: { id: string; set: CaseSet; role: "fault" | "control"; issues: string[]; passed: number; of: number; bad: string[]; to_read?: number }[] }
/** Answers for an agent to read: mixed, with no word on which code made them. */
export interface ToRead { ref: string; case: string; text: string; card: ServedItem[]; right_reply: string | null; first_fault: string | null; app_said: string; app_card: { food_name: string; grams: number; kcal: number }[] | null }
export function takeReads(run: ReplayRun, asked: ToRead[], marks: { ref: string; good: boolean; why: string }[]): string[] {
  const by = new Map(marks.map((x) => [x.ref, x]));
  const lost = asked.filter((a) => typeof by.get(a.ref)?.good !== "boolean").map((a) => a.ref);
  if (lost.length) return lost;
  for (const a of asked) {
    const r = run.results.find((x) => x.id === a.case)!, k = by.get(a.ref)!;
    if (!r.to_read) continue;
    r.to_read--;
    if (k.good) r.passed++; else if (r.set === "train") r.bad.push(k.why);
  }
  return [];
}
const share = (r: ReplayRun["results"]) => (r.length ? r.reduce((a, x) => a + x.passed / x.of, 0) / r.length : null);
/** Keep a change only when the target got better, nothing held back got
 *  worse, and no control broke. */
export function gate(before: ReplayRun, after: ReplayRun, issue: string): { keep: boolean; why: string[] } {
  const why: string[] = [];
  const old = new Map(before.results.map((r) => [r.id, r]));
  const pairs = after.results.filter((r) => old.has(r.id));
  if (pairs.length !== after.results.length || pairs.length !== before.results.length || pairs.some((r) => old.get(r.id)!.set !== r.set)) why.push("STOP the two runs hold different cases");
  if ([...before.results, ...after.results].some((r) => r.to_read)) why.push("STOP some answers are not read yet (run `read <name>`)");
  if (before.repeat !== after.repeat) why.push("STOP the two runs have a different number of repeats");
  const cmp = (name: string, f: (r: ReplayRun["results"][number]) => boolean, need: "up" | "not_down") => {
    const b = share(before.results.filter(f)), a = share(after.results.filter(f));
    if (b === null || a === null) { why.push(need === "up" ? `STOP no ${name}` : `${name}: none yet`); return; }
    const ok = need === "up" ? a > b : a >= b - 1e-9;
    why.push(`${ok ? "ok" : "STOP"} ${name}: ${Math.round(b * 100)}% before, ${Math.round(a * 100)}% after`);
  };
  cmp(`cases of ${issue}`, (r) => r.role === "fault" && r.issues.includes(issue), "up");
  cmp("held-back cases", (r) => r.set === "held", "not_down");
  cmp("all cases", () => true, "not_down");
  // With 2 repeats each miss counts. With 5, one miss in five can be luck.
  const broke = pairs.filter((r) => r.role === "control" && old.get(r.id)!.passed === old.get(r.id)!.of && r.passed / r.of < 0.75);
  if (broke.length) why.push(`STOP good answers that broke: ${broke.map((r) => `${r.id} (${r.passed} of ${r.of})`).join(", ")}${broke.some((r) => r.passed) ? ". Is it luck? Replay before and after with --repeat 5" : ""}`);
  if (before.code && before.code === after.code) why.push("note: both runs ran the same code, so only data can have changed");
  return { keep: !why.some((w) => w.startsWith("STOP")), why };
}

// ── Scheduled jobs ──────────────────────────────────────────────────────────

export type Stage = "truth" | "judge" | "cause" | "done";
/** What a job of one step does now. `run`: its step is open. `wait`: the step
 *  before it is still open. `nothing`: no round, or its step is behind us. */
export type Job = "truth" | "judge" | "cause" | "ideas";
export function turnOf(job: Job, open: Stage | null): "run" | "wait" | "nothing" {
  const order: string[] = ["truth", "judge", "cause", "ideas"];
  // Ideas come from finished rounds, so they never hold up the next one.
  if (open === null) return job === "truth" || job === "ideas" ? "run" : "nothing";
  if (open === job) return "run";
  return order.indexOf(open) < order.indexOf(job) ? "wait" : "nothing";
}

/** What the look for new messages ended with. The other jobs run in their own
 *  sessions, so without this note they can only say "nothing", not why. */
export interface PullNote { at: string; how: "started" | "quiet" | "looking" | "failed"; said: string }
/** A moment in the owner's own time, as on the clock of this computer. */
export const ownerTime = (at: string) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Why a job has nothing to do, in words for the owner. The jobs run once a day,
 *  one after the other, so an older note means that the truth job did not run. */
export function whyNothing(open: { id: string; stage: Stage } | null, note: PullNote | null, now: string): string {
  if (open) return `Round ${open.id} is already at the ${open.stage} step.`;
  if (!note) return "No round is open, and the truth job left no note. The reason is not known: look at the last run of food-loop-truth.";
  const when = ownerTime(note.at);
  const old = Date.parse(now) - Date.parse(note.at) > 20 * 3_600_000 ? "PROBLEM: the truth job left no newer note, so it did not run today or it broke early. " : "";
  if (note.how === "failed") return `${old}PROBLEM: the truth job failed at ${when}: ${note.said}`;
  if (note.how === "looking") return `${old}PROBLEM: the truth job began at ${when} and did not finish.`;
  if (note.how === "started") return `${old}${note.said} (${when}). That round is finished.`;
  return `${old}The truth job looked at ${when}. ${note.said}`;
}

// ── The command line ────────────────────────────────────────────────────────

/** Options that stand alone. Every other --option takes the word after it. */
export const SWITCHES = new Set(["dry", "show", "all"]);
/** The words that are neither an option nor the value of one. */
export function plainWords(args: string[]): string[] {
  return args.filter((a, i) => !a.startsWith("--") && !(args[i - 1]?.startsWith("--") && !SWITCHES.has(args[i - 1].slice(2))));
}

// ── The person's own day ────────────────────────────────────────────────────

const clock = (at: string | number, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(at));
const part = (at: string | number, zone: string, type: string) => clock(at, zone).find((x) => x.type === type)!.value;
export const dayIn = (at: string | number, zone: string) => ["year", "month", "day"].map((x) => part(at, zone, x)).join("-");
/** The zone the message was sent in: the profile's, when its clock agrees with
 *  the phone's date and hour of that moment. Else (the person travelled, or no
 *  zone is saved) a whole-hour zone that does agree: up to an hour off. */
export function zoneAt(at: string, saved: string | null, hour: number | null, date: string | null): string {
  const agrees = (z: string) => (hour === null || Number(part(at, z, "hour")) === hour) && (!date || dayIn(at, z) === date);
  try { if (saved && agrees(saved)) return saved; } catch { /* not a zone */ }
  if (hour === null) return "UTC";
  // Etc/GMT-5 is five hours AHEAD of UTC. Closest to UTC first.
  for (let n = 0; n <= 14; n++) for (const h of n && n <= 12 ? [n, -n] : [n]) {
    const z = h ? `Etc/GMT${h > 0 ? "-" : "+"}${Math.abs(h)}` : "UTC";
    if (agrees(z)) return z;
  }
  return "UTC";
}
/** The saved label for a name the agent asks for, or none: a label of another
 *  food would let a case pass on a wrong search. */
export function labelFor<T extends { asked: string }>(labels: T[], name: string): T | null {
  const best = labels.map((l) => ({ l, fit: nameKey(l.asked) === nameKey(name) ? 2 : nameFit(l.asked, name) })).sort((a, b) => b.fit - a.fit)[0];
  return best && best.fit > 0.5 ? best.l : null;
}

// ── Account ids ─────────────────────────────────────────────────────────────

/** Every account id in a text becomes P1, P2; one we have no number for, "P?". */
export const hideIds = (text: string, people: Record<string, string>) => text.replace(/\buser_[A-Za-z0-9]{20,}/g, (id) => people[id] ?? "P?");
