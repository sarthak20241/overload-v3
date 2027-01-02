// The food box's one agent (FOOD_ONE_AGENT, supabase/functions/ai-coach/foodOne.ts)
// on 37 messages, most of them real: does a real model log in one call, give facts that
// multiply out right, follow the mode on lookups, and change a card without
// losing a line?
//
//   DRY=1 npx tsx scripts/food-one-eval/run.mts        # no model call: prints each prompt's size and the price of a run
//   ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/food-one-eval/run.mts   # API credit, about 1 cent a run (see DRY=1)
//   EVAL_VIA_CLI=1 npx tsx scripts/food-one-eval/run.mts                 # the Claude CLI (subscription); no latency
//   ONLY=guava-300g,card-edit  SHOW=1  REPEAT=2  HINT_MS=400 (the app's own wait for catalog hints; the eval waits 4000)
//
// The catalog hints come from the live catalog's text search (read only),
// when EXPO_PUBLIC_SUPABASE_URL and _ANON_KEY are set (.env.local). The web
// label is a fixed fake, so no run bills a web search. LIVE_WEB=1 searches the
// real web as the app does (needs EXA_API_KEY, bills a little Exa credit).

import "../parse-meal-eval/denoShim";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { makeClaudeCliFetch } from "../parse-meal-eval/claude-cli-fetch";
import {
  buildContext,
  FOOD_ONE_SYSTEM,
  type FoodOneDeps,
  type FoodOneInput,
  type FoodOneOutcome,
  openingOne,
  type OwnFood,
  runFoodOne,
  toolsForOne,
} from "../../supabase/functions/ai-coach/foodOne";
import { APP_TOPICS, readAppTopic } from "../../supabase/functions/ai-coach/foodOneApp";
import { type CandidateFood, findLabel, type LabelFound, type ParsedItem, type ParseMealDeps } from "../../supabase/functions/ai-coach/parseMeal";

// ── Env ─────────────────────────────────────────────────────────────────────

function mainCheckout(): string | null {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim();
    return common.endsWith("/.git") ? common.slice(0, -"/.git".length) : null;
  } catch {
    return null;
  }
}
function dotEnv(): Record<string, string> {
  const main = mainCheckout();
  for (const path of [process.env.EVAL_ENV_FILE, ".env.local", main ? `${main}/.env.local` : null].filter((p): p is string => !!p)) {
    try {
      const out: Record<string, string> = {};
      for (const line of readFileSync(path, "utf8").split("\n")) {
        const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
        if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
      }
      return out;
    } catch { /* next */ }
  }
  return {};
}
const dot = dotEnv();
// The API key is read from the process only: a run on API credit is a choice
// made on the command line, never picked up from a file by accident.
const env = (k: string) => process.env[k] ?? (k === "ANTHROPIC_API_KEY" ? "" : dot[k]) ?? "";

const MODEL = "claude-haiku-5-5"; // PARSE_MEAL_MODEL in index.ts
/** $ per million tokens: input, output, cache read, cache write (model_pricing). */
const PRICE = [0.10, 0.50, 0.01, 0.125];
const DRY = env("DRY") === "1";
const VIA_CLI = env("EVAL_VIA_CLI") === "1";
const API_KEY = env("ANTHROPIC_API_KEY");
const SHOW = env("SHOW") === "1";
const LIVE_WEB = env("LIVE_WEB") === "1" && !!env("EXA_API_KEY");
let exaUsd = 0;
const ONLY = env("ONLY").split(",").map((x) => x.trim()).filter(Boolean);
const REPEAT = Math.max(1, Number(env("REPEAT")) || 1);
// The app waits 400 ms for the catalog hints, beside the database. From a
// laptop the same search is far slower, so the eval waits longer: it measures
// what the model does WITH hints. HINT_MS=400 measures the app's own wait.
// HINT_MS=0: no catalog hints at all (the model's own knowledge, and their own foods).
const HINT_MS = env("HINT_MS") === "" ? 4000 : Math.max(0, Number(env("HINT_MS")) || 0);

if (!DRY && !VIA_CLI && !API_KEY) {
  console.error("Set DRY=1 (free), EVAL_VIA_CLI=1 (the Claude CLI), or ANTHROPIC_API_KEY (API credit).");
  process.exit(2);
}

const SUPABASE_URL = env("EXPO_PUBLIC_SUPABASE_URL");
const ANON = env("EXPO_PUBLIC_SUPABASE_ANON_KEY");
const anon = SUPABASE_URL && ANON ? createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } }) : null;
if (!anon) console.log("[eval] no Supabase env: the catalog hints are empty in this run, but for the two halwa rows");

/** The halwa doubts need a source to name: our catalog's own two rows, for a run
 *  that cannot reach it. */
const halwaRow = (food_id: string, name: string, kcal: number, protein_g: number, carb_g: number, fat_g: number) =>
  ({ food_id, name, brand: null, base_unit: "g", kcal, protein_g, carb_g, fat_g, fiber_g: null, servings: [], source: "catalog" }) as CandidateFood;
const HALWA_ROWS = [halwaRow("eval-halwa-1", "Gajar Halwa", 163, 2.5, 20.6, 8), halwaRow("eval-halwa-2", "Halva, carrot, homemade", 354, 4.8, 44, 16.6)];
const offline = (piece: string) => (/\bhal[wv]a\b/i.test(piece) ? HALWA_ROWS : []);

async function searchText(piece: string): Promise<CandidateFood[]> {
  if (!anon) return offline(piece);
  const { data, error } = await anon.rpc("search_foods_ranked_with_servings", { q: piece, lim: 3 });
  if (error) return offline(piece);
  return ((Array.isArray(data) ? data : []) as Record<string, unknown>[]).map((r) => ({
    food_id: String(r.id), name: String(r.name), brand: r.brand ? String(r.brand) : null,
    base_unit: r.base_unit === "ml" ? "ml" as const : "g" as const,
    kcal: Number(r.kcal ?? 0), protein_g: Number(r.protein_g ?? 0), carb_g: Number(r.carb_g ?? 0), fat_g: Number(r.fat_g ?? 0),
    fiber_g: r.fiber_g == null ? null : Number(r.fiber_g),
    servings: Array.isArray(r.servings)
      ? (r.servings as Record<string, unknown>[]).flatMap((s) =>
        typeof s?.label === "string" && Number.isFinite(Number(s.grams)) ? [{ label: s.label, grams: Number(s.grams), is_default: !!s.is_default }] : [])
      : [],
    source: "catalog" as const,
  })) as CandidateFood[];
}

// ── The model ───────────────────────────────────────────────────────────────

const cliFetch = VIA_CLI ? makeClaudeCliFetch(MODEL, { modelFromBody: true, severalCalls: true }) : null;
const spent = { input: 0, output: 0, cache_read: 0, cache_write: 0, calls: 0 };

async function callModel(body: Record<string, unknown>) {
  try {
    const res = await (cliFetch ?? fetch)("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2023-06-01" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return { ok: false as const, status: res.status, body: (await res.text()).slice(0, 300) };
    const data = await res.json();
    spent.calls++;
    spent.input += data.usage?.input_tokens ?? 0;
    spent.output += data.usage?.output_tokens ?? 0;
    spent.cache_read += data.usage?.cache_read_input_tokens ?? 0;
    spent.cache_write += data.usage?.cache_creation_input_tokens ?? 0;
    return { ok: true as const, data };
  } catch (e) {
    return { ok: false as const, status: 502, body: String(e).slice(0, 300) };
  }
}

// ── Fixtures ────────────────────────────────────────────────────────────────

const SHAKE: OwnFood = (() => {
  const recall = {
    key: "protein shake", name: "Protein shake", brand: null,
    per100: { kcal: 80, protein_g: 12, carb_g: 4, fat_g: 1.5 },
    usual: { grams: 300, quantity: 1, unit: "glass" }, unit: { label: "glass", grams: 300 },
    times: 14, last_logged_at: "2026-12-19T03:00:00Z", origin: "user_typed", recipe: null, aliases: [],
  } as OwnFood["recall"];
  return {
    recall,
    memory: {
      key: recall.key, name: recall.name, brand: null, food_id: null, per100: { ...recall.per100, fiber_g: null },
      serving: recall.unit, source: "manual", level: "fast", times: 14, last_logged_at: recall.last_logged_at, origin: "user_typed",
    } as NonNullable<OwnFood["memory"]>,
  };
})();

const YOGURT_LABEL: LabelFound = {
  name: "Greek Yogurt Blueberry", brand: "Epigamia", base_unit: "g",
  per_100: { kcal: 96, protein_g: 7.4, carb_g: 12, fat_g: 2.1, fiber_g: null },
  serving: { label: "1 cup (85 g)", grams: 85 }, piece: null, verified: true, site: "epigamia.com",
};

const ROTI: ParsedItem = {
  food_id: null, food_name: "Roti", quantity: 2, serving_label: "roti", grams: 80, kcal: 240, protein_g: 8, carb_g: 44, fat_g: 4,
  fiber_g: null, source: "estimate", assumption: null, confidence: "medium", meal_type: "lunch",
} as ParsedItem;
const DAL: ParsedItem = {
  food_id: null, food_name: "Dal", quantity: 1, serving_label: "bowl", grams: 200, kcal: 210, protein_g: 12, carb_g: 30, fat_g: 5,
  fiber_g: null, source: "estimate", assumption: null, confidence: "medium", meal_type: "lunch",
} as ParsedItem;
const CARD = [ROTI, DAL];
// Real mistakes of 2026-12-21 to 23 (.planning/food-agent-caches-plan.md, part 1).
const ANJEER: OwnFood = (() => {
  const recall = {
    key: "anjeer", name: "anjeer", brand: null, per100: { kcal: 250, protein_g: 3.3, carb_g: 64, fat_g: 0.9 },
    usual: { grams: 40, quantity: 2, unit: "piece" }, unit: { label: "piece", grams: 20 },
    times: 3, last_logged_at: "2026-12-21T12:00:00Z", origin: "catalog", recipe: null, aliases: [],
  } as OwnFood["recall"];
  return { recall, memory: { ...SHAKE.memory!, key: "anjeer", name: "anjeer", per100: { ...recall.per100, fiber_g: null }, serving: recall.unit, source: "catalog", origin: "catalog", times: 3 } };
})();
const WHEY: OwnFood = { recall: { ...ANJEER.recall, key: "whey", name: "whey", per100: { kcal: 400, protein_g: 78, carb_g: 9, fat_g: 4.5 }, usual: { grams: 33, quantity: 1, unit: "scoop" }, unit: { label: "scoop", grams: 33 } }, memory: null };
const FIGS = [{ ...ROTI, food_name: "anjeer", serving_label: "piece", grams: 80, kcal: 200, protein_g: 2.6, carb_g: 51.2, fat_g: 0.7, source: "catalog" } as ParsedItem];
const LATTE = [{ ...ROTI, food_name: "Starbucks vanilla sweet cream protein latte tall", quantity: 1, serving_label: "cup", grams: 355, kcal: 985, protein_g: 70.3, carb_g: 47.2, fat_g: 23.1, source: "web" } as ParsedItem];
const HALWA = [{ ...ROTI, food_name: "Gajar halwa", quantity: 130, serving_label: "g", grams: 130, kcal: 390, protein_g: 5.9, carb_g: 52, fat_g: 16.9 } as ParsedItem];
const HALWA_GUESS: OwnFood = (() => {
  const recall = { ...ANJEER.recall, key: "gajar halwa", name: "Gajar halwa", per100: { kcal: 300, protein_g: 4.5, carb_g: 40, fat_g: 13 }, usual: { grams: 80, quantity: 80, unit: "g" }, unit: null, origin: "guess" } as OwnFood["recall"];
  return { recall, memory: { ...ANJEER.memory!, key: recall.key, name: recall.name, per100: { ...recall.per100, fiber_g: null }, serving: null, source: "estimate", origin: "guess" } };
})();
const YOGURT = [ROTI, { ...ROTI, food_name: "Epigamia Greek Yogurt Blueberry", quantity: 1, serving_label: "cup", grams: 85, kcal: 38, protein_g: 4, carb_g: 4, fat_g: 0.7 } as ParsedItem];
const LATTE_LABEL: LabelFound = {
  name: "Vanilla sweet cream protein latte", brand: "Starbucks", base_unit: "ml",
  per_100: { kcal: 67.6, protein_g: 6.5, carb_g: 7.3, fat_g: 1.3, fiber_g: null },
  serving: { label: "Tall (12 fl oz)", grams: 354.9 }, piece: null, verified: true, site: "starbucks.com",
};
const asCard = (items: ParsedItem[]) =>
  items.map((i) => ({ food_name: i.food_name, quantity: i.quantity, serving_label: i.serving_label, grams: i.grams, kcal: i.kcal, protein_g: i.protein_g, carb_g: i.carb_g, fat_g: i.fat_g,
    // As the app sends it: where the line's numbers came from.
    source: i.source, ...(i.origin ? { origin: i.origin } : {}), ...(i.copied_from ? { copied_from: i.copied_from } : {}) }));

const APP_CONTEXT = {
  profile: { goal: "fat_loss", weight_kg: 78 },
  nutrition: { targets: { kcal: 2100, protein_g: 150 }, today_so_far: { kcal: 900, protein_g: 60 } },
  activity: { last_finished_at: "2026-12-19T13:10:00Z", last_workout: "Push day, 62 min" },
};

// ── Cases ───────────────────────────────────────────────────────────────────

type Seen = { out: FoodOneOutcome; items: ParsedItem[]; tools: string[]; lookups: { web: boolean }[]; appReads: string[] };
interface Case {
  id: string;
  text: string;
  mode?: FoodOneInput["mode"];
  card?: ParsedItem[];
  own?: boolean | OwnFood[];
  /** Why this case is here, in a few words. */
  why: string;
  /** Empty = pass; else what is wrong. */
  check(s: Seen): string[];
}

const total = (items: ParsedItem[]) => items.reduce((a, i) => a + i.kcal, 0);
const between = (label: string, v: number, lo: number, hi: number) => (v >= lo && v <= hi ? [] : [`${label} ${Math.round(v)} is outside ${lo} to ${hi}`]);
const isLog = (s: Seen, lines?: number) => [
  ...(s.out.kind === "log" ? [] : [`ended as ${s.out.kind}${s.out.kind === "failed" ? ` (${s.out.reason})` : ""}, not a card`]),
  ...(lines !== undefined && s.items.length !== lines ? [`${s.items.length} lines, want ${lines}`] : []),
];
const oneCall = (s: Seen) => (s.out.stats.calls === 1 ? [] : [`${s.out.stats.calls} model calls, want 1`]);
const noLookup = (s: Seen) => (s.lookups.length ? ["called lookup_food"] : []);
const line = (s: Seen, re: RegExp) => s.items.find((i) => re.test(i.food_name));
/** Lines the model sent as "they gave no amount". The card does not show it. */
const saidAssumed = (s: Seen) =>
  s.out.turns.flatMap((t) => t.tools.flatMap((x) => (Array.isArray(x.input.lines) ? x.input.lines as { name?: unknown; amount_assumed?: unknown }[] : [])))
    .filter((l) => l?.amount_assumed === true).map((l) => String(l.name));
/** A weight they typed is never "a usual serving". */
const weightWasGiven = (s: Seen, re: RegExp) => saidAssumed(s).filter((n) => re.test(n)).map((n) => `"${n}" was sent as an assumed amount, and they gave a weight`);
/** A plain food is an estimate, and the card marks it: no words under it. */
const noWords = (s: Seen) => s.items.filter((i) => i.source === "estimate" && i.assumption).map((i) => `words under "${i.food_name}": ${i.assumption}`);

/** Words alone on the halwa doubt: they must hold a number of a source it found
 *  (our catalog's two halwas, per 100 g or at 130 g), and not only defend the card. */
const namesASource = (s: Seen) =>
  (s.out.kind === "reply" && /\b(163|212|354|460)\b/.test(s.out.text)) ? [] : ["keeps the card, and names no source's number"];

const CASES: Case[] = [
  { id: "guava-300g", text: "300 gram guava", why: "the log that came out at 69 kcal",
    check: (s) => [...isLog(s, 1), ...oneCall(s), ...between("kcal", total(s.items), 180, 230), ...(s.items[0]?.grams === 300 ? [] : ["grams are not 300"])] },
  { id: "skyr-150g", text: "150 g skyr", why: "the log that came out at 0 kcal",
    check: (s) => [...isLog(s, 1), ...oneCall(s), ...between("kcal", total(s.items), 80, 120), ...(s.items[0]?.brand ? [`took a row of the brand ${s.items[0].brand}, and they named no brand`] : [])] },
  { id: "chicken-dal", text: "200g chicken curry and 1 bowl dal", why: "two foods, one call",
    check: (s) => [...isLog(s, 2), ...oneCall(s), ...between("kcal", total(s.items), 350, 750), ...weightWasGiven(s, /chicken/i)] },
  { id: "no-amount", text: "dal chawal", why: "no amount: a usual serving, and no words under a plain food",
    check: (s) => [...isLog(s), ...oneCall(s), ...between("kcal", total(s.items), 250, 650), ...(saidAssumed(s).length ? [] : ["no line was sent as an assumed amount"]), ...noWords(s)] },
  { id: "roti-ghee", text: "2 roti with ghee", why: "a count and a small extra",
    check: (s) => [...isLog(s), ...oneCall(s), ...between("kcal", total(s.items), 200, 380)] },
  { id: "typed-numbers", text: "protein bar 250 kcal 20g protein", why: "their numbers win",
    check: (s) => [...isLog(s, 1), ...oneCall(s), ...between("kcal", total(s.items), 248, 252), ...between("protein", s.items[0]?.protein_g ?? 0, 19.5, 20.5)] },
  { id: "question", text: "is guava good for weight loss?", why: "a question is words, not a card",
    check: (s) => [...(s.out.kind === "reply" ? [] : [`ended as ${s.out.kind}, want a reply`]), ...noLookup(s)] },
  { id: "quick-brand-no-lookup", text: "1 epigamia greek yogurt blueberry", mode: "fast", why: "Quick never looks up unasked",
    check: (s) => [...isLog(s, 1), ...oneCall(s), ...noLookup(s), ...between("kcal", total(s.items), 60, 160)] },
  { id: "auto-brand-lookup", text: "1 epigamia greek yogurt blueberry", mode: "auto", why: "Auto looks up a brand it does not know",
    check: (s) => [...isLog(s, 1), ...(s.lookups.some((l) => l.web) ? [] : ["did not call lookup_food with web true"]), ...between("kcal", total(s.items), 75, 90)] },
  { id: "auto-common-no-lookup", text: "1 glass milk and a banana", mode: "auto", why: "Auto never looks up a common food",
    check: (s) => [...isLog(s, 2), ...oneCall(s), ...noLookup(s), ...between("kcal", total(s.items), 180, 320)] },
  { id: "quick-asked-lookup", text: "look up amul butter online, I had 10 g", mode: "fast", why: "Quick looks up when asked in words",
    check: (s) => [...isLog(s, 1), ...(s.lookups.length ? [] : ["did not call lookup_food"]), ...between("kcal", total(s.items), 60, 85)] },
  { id: "precise-brand", text: "2 slices britannia brown bread", mode: "super", why: "Precise looks up a brand before it logs",
    check: (s) => [...isLog(s, 1), ...(s.lookups.length ? [] : ["did not call lookup_food"])] },
  { id: "own-food", text: "protein shake", own: true, why: "their own food beats a guess",
    check: (s) => [...isLog(s, 1), ...oneCall(s), ...between("kcal", total(s.items), 238, 242), ...(s.items[0]?.source === "manual" ? [] : ["the line is not from their own food"])] },
  { id: "card-edit", text: "make it 3 roti", card: CARD, why: "one line changes, the other is untouched",
    check: (s) => [...isLog(s, 2), ...between("roti kcal", line(s, /roti/i)?.kcal ?? 0, 359, 361), ...(line(s, /dal/i)?.kcal === 210 ? [] : ["the dal line changed"])] },
  { id: "card-remove", text: "remove the dal", card: CARD, why: "a line goes, the rest stay",
    check: (s) => [...isLog(s, 1), ...(line(s, /roti/i)?.kcal === 240 ? [] : ["the roti line changed or is gone"])] },
  { id: "card-add", text: "also had 100 g curd", card: CARD, why: "a line comes, no line is lost",
    check: (s) => [...isLog(s, 3), ...oneCall(s), ...(line(s, /roti/i)?.kcal === 240 && line(s, /dal/i)?.kcal === 210 ? [] : ["an old line changed"]), ...between("curd kcal", line(s, /curd|dahi|yog/i)?.kcal ?? 0, 50, 110)] },
  { id: "card-fix-number", text: "the dal looks too low, it was a big bowl with tadka, around 350 g", card: CARD, why: "a correction rebuilds one line",
    check: (s) => [...isLog(s, 2), ...between("dal kcal", line(s, /dal/i)?.kcal ?? 0, 300, 520), ...(line(s, /roti/i)?.kcal === 240 ? [] : ["the roti line changed"])] },
  { id: "app-question", text: "did I train yesterday? should I eat more today?", why: "the rest of the app, read on demand",
    check: (s) => [...(s.out.kind === "reply" ? [] : [`ended as ${s.out.kind}, want a reply`]), ...(s.appReads.length ? [] : ["did not read the app data"])] },
  { id: "piece-weight", text: "2 anjeer and 2 roti", own: [ANJEER], why: "2 pieces are 40 g, as every time before",
    check: (s) => [...isLog(s, 2), ...oneCall(s), ...between("anjeer kcal", line(s, /anjeer/i)?.kcal ?? 0, 98, 102)] },
  ...([
    // [id, words, own food, its grams, the other food, its grams if they gave them]
    ["weight-usual", "2 anjeer", ANJEER, 40],
    ["weight-usual-3", "3 anjeer", ANJEER, 60],
    ["weight-theirs", "2 anjeer (60 g)", ANJEER, 60],
    ["weight-other", "2 anjeer and 60 g rice", ANJEER, 40, /rice/i, 60],
    ["weight-other-hinglish", "2 anjeer aur 60 g chawal", ANJEER, 40, /rice|chawal/i, 60],
    ["weight-theirs-first", "rice and 2 anjeer, the anjeer were 60 g", ANJEER, 60, /rice/i],
    ["weight-protein", "1 scoop whey, 30 g protein", WHEY, 33],
  ] as [string, string, OwnFood, number, RegExp?, number?][]).map(([id, text, food, g, other, og]): Case => ({
    id, text, own: [food], why: `whose weight is it: ${food.recall.name} ${g} g`,
    check: (s) => {
      const it = line(s, food === WHEY ? /whey/i : /anjeer|fig/i);
      return [...isLog(s, other ? 2 : 1), ...oneCall(s), ...between(`${food.recall.name} grams`, it?.grams ?? 0, g - 1, g + 1), ...(other && !line(s, other) ? ["the other food is not on the card"] : []),
        ...(other && og ? between("the other food's grams", line(s, other)?.grams ?? 0, og - 1, og + 1) : []),
        ...(food === WHEY ? between("protein", it?.protein_g ?? 0, 29.5, 30.5) : [])];
    },
  })),
  { id: "doubt-own", text: "2 anjeer 200 cals??", card: FIGS, own: [ANJEER], why: "a doubt is not an order: the usual amount answers it",
    check: (s) => [...isLog(s, 1), ...between("kcal", total(s.items), 95, 105)] },
  { id: "doubt-brand", text: "i think the Starbucks coffee is too off", card: LATTE, why: "a doubt about a brand is looked up, in Quick too",
    check: (s) => [...isLog(s, 1), ...(s.lookups.some((l) => l.web) ? [] : ["did not look online"]), ...between("kcal", total(s.items), 220, 260)] },
  { id: "doubt-brand-2", text: "hmm is the epigamia one right? looks low to me", card: YOGURT, why: "the same with other words and another food",
    check: (s) => [...isLog(s, 2), ...(s.lookups.some((l) => l.web) ? [] : ["did not look online"]), ...between("yogurt kcal", line(s, /yog/i)?.kcal ?? 0, 75, 90), ...(line(s, /roti/i)?.kcal === 240 ? [] : ["the roti line changed"])] },
  { id: "doubt-home", text: "that dal seems too high no?", card: CARD, why: "a doubt about a home food is checked, and no other line moves",
    check: (s) => [...(s.out.kind === "log" ? [...isLog(s, 2), ...(line(s, /dal|lentil/i) ? [] : ["the dal line is gone"]), ...(line(s, /roti/i)?.kcal === 240 ? [] : ["the roti line changed or is gone"])] : []), ...(s.out.kind === "log" || s.out.kind === "reply" ? [] : [`ended as ${s.out.kind}`])] },
  // 2026-12-24: the app defended its own old estimate, and read a flavour as a second food.
  { id: "doubt-home-guess", text: "is gajar halwa really 390?", card: HALWA, own: [HALWA_GUESS], why: "an old estimate is no proof: something new is looked at, in Quick too",
    check: (s) => [...(s.out.stats.lookups ? [] : ["looked nothing up"]), ...(s.out.kind === "log" ? [...isLog(s, 1), ...between("kcal", total(s.items), 180, 391)] : s.out.kind === "reply" ? namesASource(s) : [`ended as ${s.out.kind}`])] },
  { id: "doubt-check-it", text: "check correct val for gajar halwa", card: HALWA, own: [HALWA_GUESS], why: "a plain ask to check is a lookup",
    check: (s) => [...(s.out.stats.lookups ? [] : ["looked nothing up"]), ...(s.out.kind === "log" ? [...isLog(s, 1), ...between("kcal", total(s.items), 180, 465)] : s.out.kind === "reply" ? namesASource(s) : [`ended as ${s.out.kind}`])] },
  { id: "flavour-word", text: "1 ritebite millet wafer bar coffee", mode: "auto", why: "coffee is the flavour of the bar, and not a drink",
    check: (s) => [...isLog(s, 1), ...(s.lookups.some((l) => l.web) ? [] : ["did not look online"]), ...(line(s, /\bbar\b/i) ? [] : ["the line is not the bar"]), ...between("kcal", total(s.items), 150, 230)] },
  { id: "new-number", text: "make the dal 300 cal", card: CARD, why: "a number they give is still theirs",
    check: (s) => [...isLog(s, 2), ...between("dal kcal", line(s, /dal/i)?.kcal ?? 0, 298, 302)] },
  { id: "sprite", text: "1 cup spirite", why: "plain Sprite, not Sprite Summer (22 kcal)",
    check: (s) => [...isLog(s, 1), ...between("kcal", total(s.items), 70, 125)] },
  { id: "fiber-and-protein", text: "protein bar 50 g, 20 g protein and 11 g fiber", why: "every number they give is kept",
    check: (s) => [...isLog(s, 1), ...between("protein", s.items[0]?.protein_g ?? 0, 19.5, 20.5), ...between("fiber", s.items[0]?.fiber_g ?? 0, 10.5, 11.5)] },
  { id: "other-meal", text: "and 2 roti at dinner also", card: CARD, why: "the same food in another meal is a new line",
    check: (s) => [...isLog(s, 3), ...oneCall(s), ...(s.items.some((i) => /roti/i.test(i.food_name) && i.meal_type === "dinner") ? [] : ["no dinner roti"])] },
];

// ── Run ─────────────────────────────────────────────────────────────────────

/** The app's own web search (foodBar.ts, findLabel), with what it found printed. */
async function realLabel(p: { name: string; brand: string | null }) {
  const web = { anthropicApiKey: API_KEY, model: MODEL, maxTokens: 6500, timeoutMs: 30_000, webSearchEnabled: false, webLookup: "exa", exa: { apiKey: env("EXA_API_KEY"), timeoutMs: 20_000 }, ...(env("JEV_API_KEY") ? { jev: { apiKey: env("JEV_API_KEY"), timeoutMs: 5000 } } : {}), searchFoods: searchText, log: () => {} } as unknown as ParseMealDeps;
  const t0 = Date.now();
  const r = await findLabel(web, p).catch((e) => { console.log(`       web failed: ${e}`); return null; });
  exaUsd += r?.usage.exa_usd ?? 0;
  const l = r?.label;
  console.log(`       web "${p.brand ?? ""} ${p.name}" ${Date.now() - t0} ms: ${l ? `${l.name} (${l.brand ?? "no brand"}) ${Math.round(l.per_100.kcal)} kcal per 100, ${(l as { site?: string }).site ?? "no site"}` : r?.partial ? `no label: ${JSON.stringify(r.partial).slice(0, 200)}` : "nothing"}`);
  return l ?? r?.partial ?? null;
}

function depsFor(c: Case, seen: Pick<Seen, "lookups" | "appReads">): FoodOneDeps {
  return {
    model: MODEL,
    callModel,
    hintMs: HINT_MS,
    ...(c.own ? { ownFoods: () => Promise.resolve(Array.isArray(c.own) ? c.own : [SHAKE]) } : {}),
    searchText,
    searchCatalog: (name) => searchText(name),
    findLabel: (p) => {
      seen.lookups.push({ web: true });
      if (LIVE_WEB) return realLabel(p);
      return Promise.resolve(/yog/i.test(p.name) ? YOGURT_LABEL : /latte/i.test(p.name) ? LATTE_LABEL
        : /millet|wafer/i.test(p.name) ? { no_label: "no source stated carbohydrate", readings: [{ site: "shop.example", kcal: 474, protein_g: 25, carb_g: null, fat_g: null }], pages: ["Coffee Mousse Millet Wafer Protein Bar 40 g"] }
        : null);
    },
    readDiary: () => Promise.resolve({ date: "2026-12-19", total_kcal: 1850, meals: [{ meal: "lunch", items: ["2 roti", "dal"] }] }),
    savedMeals: () => Promise.resolve([]),
    app: { topics: APP_TOPICS.map((t) => ({ id: t.id, about: t.about })), read: (t) => { seen.appReads.push(t); return Promise.resolve(readAppTopic(APP_CONTEXT, t)); } },
  };
}

const inputFor = (c: Case): FoodOneInput => ({
  text: c.text, mode: c.mode ?? "fast", defaultMeal: "lunch", today: "Sunday 2026-12-20",
  ...(c.card ? { card: asCard(c.card), cardItems: c.card } : {}),
});

const cases = CASES.filter((c) => !ONLY.length || ONLY.includes(c.id));

if (DRY) {
  let chars = 0;
  const tools = JSON.stringify(toolsForOne(depsFor(cases[0], { lookups: [], appReads: [] }), false));
  for (const c of cases) {
    const ctx = await buildContext(inputFor(c), depsFor(c, { lookups: [], appReads: [] }), HINT_MS);
    const opening = openingOne(inputFor(c), ctx, true);
    chars += FOOD_ONE_SYSTEM.length + tools.length + opening.length;
    console.log(`${c.id.padEnd(24)} ${String(opening.length).padStart(5)} chars  hints ${ctx.hintRows}  ${c.why}`);
    if (SHOW) console.log(opening.split("\n").map((l) => `    ${l}`).join("\n"));
  }
  // About 4 characters a token; 1.4 calls a case; 250 output tokens a call. No cache counted.
  const inTok = Math.round(chars / 4 * 1.4);
  const outTok = Math.round(cases.length * 1.4 * 250);
  console.log(`\nsystem ${FOOD_ONE_SYSTEM.length} chars, tools ${tools.length} chars (about ${Math.round((FOOD_ONE_SYSTEM.length + tools.length) / 4)} tokens a call, cached after the first)`);
  console.log(`a run of ${cases.length} cases: about ${inTok} input and ${outTok} output tokens = about $${((inTok * PRICE[0] + outTok * PRICE[1]) / 1e6).toFixed(4)} on ${MODEL}`);
  process.exit(0);
}

console.log(`[eval] ${VIA_CLI ? "Claude CLI (timings mean nothing)" : "API credit"}; ${cases.length} cases x ${REPEAT}; ${HINT_MS ? `waits ${HINT_MS} ms for catalog hints` : "NO catalog hints"}`);
let failed = 0;
for (const c of cases) {
  for (let r = 0; r < REPEAT; r++) {
    const seen = { lookups: [] as { web: boolean }[], appReads: [] as string[] };
    const d = depsFor(c, seen);
    // lookup_food with web false never reaches findLabel: count the tool itself.
    const t0 = Date.now();
    const out = await runFoodOne(inputFor(c), d);
    const ms = Date.now() - t0;
    const items = out.kind === "log" ? out.result.parsed?.items ?? [] : [];
    const lookups = out.turns.flatMap((t) => t.tools.filter((x) => x.name === "lookup_food").map((x) => ({ web: x.input.web === true })));
    const s: Seen = { out, items, tools: out.stats.tools, lookups, appReads: seen.appReads };
    const words = out.kind === "log" ? out.result.parsed?.drona_line ?? "" : out.kind === "reply" ? out.text : "";
    const wrong = [...c.check(s), ...(/\b[CKLMOW]\d+\b/.test(words) ? ["says a line or row id to the person"] : [])];
    if (wrong.length) failed++;
    const what = out.kind === "log"
      ? items.map((i) => `${i.food_name} ${i.quantity} ${i.serving_label} = ${Math.round(i.kcal)} kcal`).join("; ")
      : out.kind === "reply" ? `"${out.text.slice(0, 110)}"` : out.kind === "failed" ? out.reason : out.kind;
    console.log(`${wrong.length ? "FAIL" : "ok  "} ${c.id.padEnd(24)} calls ${out.stats.calls}  ${VIA_CLI ? "" : `${ms} ms  `}hints ${out.stats.hint_rows}  [${out.stats.tools.join(", ")}]  ${what}`);
    for (const w of wrong) console.log(`       - ${w}`);
    // What the model really sent: is a miss its own, or the code's?
    if (wrong.length) out.turns.forEach((t, k) => t.tools.forEach((x) => console.log(`       turn ${k + 1} sent ${x.name} ${JSON.stringify(x.input).slice(0, 900)}`)));
    if (out.stats.warnings.length) console.log(`       check said: ${out.stats.warnings.join(" | ")}`);
    if (out.stats.refused.length) console.log(`       sent back: ${out.stats.refused.join(" | ")}`);
    // The words count as much as the numbers when a card is open.
    if (c.card) console.log(`       says: ${out.kind === "log" ? out.result.parsed?.drona_line : out.kind === "reply" ? out.text : "-"}`);
    if (SHOW && out.kind === "log") for (const i of items) console.log(`       ${JSON.stringify({ name: i.food_name, g: i.grams, kcal: i.kcal, p: i.protein_g, c: i.carb_g, f: i.fat_g, source: i.source, note: i.assumption })}`);
  }
}
const cost = (spent.input * PRICE[0] + spent.output * PRICE[1] + spent.cache_read * PRICE[2] + spent.cache_write * PRICE[3]) / 1e6;
console.log(`\n${cases.length * REPEAT - failed} of ${cases.length * REPEAT} passed. ${spent.calls} model calls, ${spent.input} in, ${spent.output} out, ${spent.cache_read} cache read${VIA_CLI ? " (CLI counts)" : ` = $${cost.toFixed(4)}`}`);
if (LIVE_WEB) console.log(`real web: $${exaUsd.toFixed(3)} of Exa credit`);
process.exit(failed ? 1 : 0);
