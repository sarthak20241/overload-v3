// parse_meal eval harness (P0 quality gate).
//
// Drives the EXACT production pipeline (supabase/functions/ai-coach/
// parseMeal.ts) from Node against the real catalog: tier-1 search hits live
// Supabase (anon key, global rows only), tier-2 hits the live Open Food
// Facts API in DRY-RUN mode (no backfill writes), tier-3 web search is OFF
// unless EVAL_WEB_SEARCH=1, tier-4 estimates run as in prod.
//
// Run from the repo root:
//   ANTHROPIC_API_KEY=sk-ant-... npx tsx scripts/parse-meal-eval/run.ts
//   # optional: EVAL_WEB_SEARCH=1  ONLY=roti-dal,whey-scoop  MODEL=claude-haiku-4-5 (a control run; default is prod's model)
//
// Supabase URL/key come from env (EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY) or
// a .env.local in the cwd. Costs: ~40 Haiku calls per full run (well under
// $0.10); web search adds ~$0.01 per search when enabled.

import "./denoShim";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import {
  type CandidateFood,
  type ParseMealDeps,
  type ParseMealResult,
  runParseMeal,
} from "../../supabase/functions/ai-coach/parseMeal";
import { foodRegionForTimezone } from "../../supabase/functions/ai-coach/regionRules";
import { searchFatSecret } from "../../supabase/functions/ai-coach/fatsecret";
import { voyageRerank } from "../../supabase/functions/ai-coach/rerank";
import { CASES, type EvalCase } from "./cases";
import { THOROUGH_MATCH_CASES } from "./thoroughMatchCases";
import { BRANDED_OATS_CASES } from "./brandedOatsCases";
import { AUTO_CASES } from "./autoCases";
import { makeClaudeCliFetch } from "./claude-cli-fetch";

// ── Env ─────────────────────────────────────────────────────────────────────

function loadDotEnvLocal(): Record<string, string> {
  try {
    const out: Record<string, string> = {};
    for (const line of readFileSync(".env.local", "utf8").split("\n")) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
    return out;
  } catch {
    return {};
  }
}

const dotenv = loadDotEnvLocal();
const env = (k: string) => process.env[k] ?? dotenv[k] ?? "";

const SUPABASE_URL = env("EXPO_PUBLIC_SUPABASE_URL");
const SUPABASE_ANON_KEY = env("EXPO_PUBLIC_SUPABASE_ANON_KEY");
const ANTHROPIC_API_KEY = env("ANTHROPIC_API_KEY");
// Default mirrors PARSE_MEAL_MODEL in index.ts.
const MODEL = env("MODEL") || "claude-haiku-5-5";
const WEB_SEARCH = env("EVAL_WEB_SEARCH") === "1";
// Route model calls through the `claude -p` CLI (subscription) instead of the
// API. Correctness only - see claude-cli-fetch.ts for what it does not model.
const VIA_CLI = env("EVAL_VIA_CLI") === "1";
// Which corpus. "thorough-match" is the wrong-catalog-row set
// (thoroughMatchCases.ts), "branded-oats" the brand-not-in-catalog set
// (brandedOatsCases.ts); anything else is the main corpus.
const CASE_SET = env("CASE_SET") || "main";
// NO_SAVED_BRAND=1: memory cases run with no saved brands, as before 2026-10-31.
const NO_SAVED_BRAND = env("NO_SAVED_BRAND") === "1";
const ONLY = env("ONLY") ? new Set(env("ONLY").split(",").map((s: string) => s.trim())) : null;
// How many cases run at once. Default 1 keeps the historical serial behaviour
// (and the historical latency numbers, which are only comparable when nothing
// else is competing for the same API). Raise it for a quick correctness sweep:
// EVAL_CONCURRENCY=6 turns an ~11 minute run into ~2. Latency and token figures
// from a parallel run are still valid per case, but avg latency is not
// comparable to a serial baseline.
const CONCURRENCY = Math.max(1, Number(env("EVAL_CONCURRENCY") || "1") || 1);
// Hard spend cap for an API run, in dollars. The loop stops pulling new cases
// once the running bill reaches it, and the summary says how many never ran -
// a partial suite you can see the edge of beats an unbounded charge. Priced
// per model below; unknown models are priced as the most expensive one we
// list, so a typo cannot silently uncap the run. CLI runs bill no API credit,
// so the cap is ignored there.
const COST_CAP_USD = Number(env("EVAL_COST_CAP_USD") || "0") || 0;
/** USD per million tokens, [input, output]. */
const PRICES: Record<string, [number, number]> = {
  "claude-haiku-4-5": [1, 5],
  // Up to 100K-token prompts; $0.50 / $2.50 beyond, which parse_meal never reaches.
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-sonnet-5": [2, 10],
  "claude-opus-5": [5, 25],
};
const PRICE = PRICES[MODEL] ?? [5, 25];

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  console.error("Missing EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY (env or .env.local in cwd).");
  process.exit(1);
}
if (!ANTHROPIC_API_KEY && !VIA_CLI) {
  console.error("Missing ANTHROPIC_API_KEY. (Or set EVAL_VIA_CLI=1 to run the model through `claude -p`.)");
  process.exit(1);
}
if (VIA_CLI) {
  console.log("[eval] model calls routed through `claude -p` - latency and token counts are NOT comparable to an API run.");
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ── Deps: mirrors handleParseMealRequest's wiring, minus writes ─────────────

// Semantic fallback mirror (0080): same behavior as index.ts — embed the
// query and hit search_foods_semantic only when trigram returns nothing.
// Needs VOYAGE_API_KEY in env/.env.local; silently skipped without it.
const VOYAGE_API_KEY = env("VOYAGE_API_KEY");
// FatSecret (tier 2b). Absent creds = source silently off, same as production.
const FATSECRET_KEY = env("FATSECRET_CONSUMER_KEY");
const FATSECRET_SECRET = env("FATSECRET_CONSUMER_SECRET");
// Thorough's Jev row check (thoroughMatch.ts): THOROUGH_MATCH=shadow|on. Needs
// JEV_API_KEY; off without it, same as production.
const JEV_API_KEY = env("JEV_API_KEY");
// Same name as production's secret; THOROUGH_MATCH is the older spelling.
const THOROUGH_MATCH = (["shadow", "on"] as const)
  .find((m) => m === (env("THOROUGH_MATCH_MODE") || env("THOROUGH_MATCH"))) ?? "off";
// EVAL_BRAND_WEB=1: a Pro user, so a branded product with no row gets its
// label from the web. Through Exa, because the CLI cannot run Anthropic's
// server web_search tool. Spends Exa credit; nothing is written to the
// Precise cache (no preciseCachePut here).
const BRAND_WEB = env("EVAL_BRAND_WEB") === "1" && !!env("EXA_API_KEY") && THOROUGH_MATCH !== "off";
// EVAL_LIVE_SOURCES=1: Jev, Exa and the Precise cache, as production has them,
// for a Precise or Auto run. The service role only READS the cache here (one
// rpc), as food-box-eval/live.ts does; nothing is written back.
const LIVE_SOURCES = env("EVAL_LIVE_SOURCES") === "1";
const AUTO_MODE = env("AUTO_MODE") === "on";
const cacheClient = LIVE_SOURCES && env("SUPABASE_SERVICE_ROLE_KEY")
  ? createClient(SUPABASE_URL, env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } })
  : null;
async function embedQueryForEval(text: string): Promise<number[] | null> {
  if (!VOYAGE_API_KEY) return null;
  try {
    const res = await fetch("https://api.voyageai.com/v1/embeddings", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${VOYAGE_API_KEY}` },
      body: JSON.stringify({ input: [text], model: "voyage-3", input_type: "query" }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.data?.[0]?.embedding ?? null;
  } catch {
    return null;
  }
}

async function searchCatalogWithServings(query: string): Promise<CandidateFood[]> {
  // Mirrors prod (index.ts): trigram and semantic run concurrently and merge,
  // servings joined server-side (0083). Keep this in lockstep with prod or the
  // eval measures a different pipeline than ships.
  //
  // One search, because prod has one. A `lean` flag used to pick the LIKE-only
  // search_foods_fast_with_servings (0111) for Fast mode, and this harness once
  // ignored it and so scored a candidate list the app never saw. Fast makes no
  // catalog lookup at all since 2026-09-15, so that whole divergence is gone:
  // every caller that reaches here is Thorough or Precise, in both places.
  const parseServings = (raw: unknown): { label: string; grams: number; is_default: boolean }[] => {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((s) => {
      const o = s as Record<string, unknown>;
      const label = typeof o?.label === "string" ? o.label : "";
      const grams = Number(o?.grams);
      if (!label || !Number.isFinite(grams)) return [];
      return [{ label, grams, is_default: !!o.is_default }];
    });
  };
  const toCandidate = (r: Record<string, unknown>): CandidateFood => ({
    food_id: String(r.id),
    name: String(r.name),
    brand: r.brand ? String(r.brand) : null,
    base_unit: r.base_unit === "ml" ? ("ml" as const) : ("g" as const),
    kcal: Number(r.kcal ?? 0),
    protein_g: Number(r.protein_g ?? 0),
    carb_g: Number(r.carb_g ?? 0),
    fat_g: Number(r.fat_g ?? 0),
    fiber_g: r.fiber_g === null || r.fiber_g === undefined ? null : Number(r.fiber_g),
    servings: parseServings(r.servings),
    source: "catalog" as const,
  });
  const [trigram, semantic] = await Promise.all([
    supabase.rpc(
      "search_foods_ranked_with_servings",
      { q: query, lim: 8 },
    ).then(({ data, error }) => {
      if (error) console.error(`  trigram search error: ${error.message}`);
      return (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
    }),
    embedQueryForEval(query).then(async (vec) => {
      if (!vec) return [] as Array<Record<string, unknown>>;
      const { data, error } = await supabase.rpc("search_foods_semantic_with_servings", {
        p_query_embedding: JSON.stringify(vec),
        lim: 6,
      });
      if (error) console.error(`  semantic search error: ${error.message}`);
      return (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
    }),
  ]);
  const seen = new Set<string>();
  const merged: CandidateFood[] = [];
  for (const r of [...trigram, ...semantic]) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    merged.push(toCandidate(r));
    if (merged.length >= 8) break;
  }
  return merged;
}

let offLookups = 0;
// Plan step 6. EVAL_PRECISE=1 runs every first parse in Precise (the only mode
// region rules touch); FOOD_REGION_RULES=on turns them on, and EVAL_REGION
// (india | us | uk) is the time zone they read.
const EVAL_ZONES: Record<string, string> = { india: "Asia/Kolkata", us: "America/New_York", uk: "Europe/London" };
const EVAL_ZONE = EVAL_ZONES[env("EVAL_REGION") || "india"] ?? EVAL_ZONES.india;
const kcalErrors: number[] = [];
const deps: ParseMealDeps = {
  ...(env("FOOD_REGION_RULES") === "on" ? { foodRegion: async () => foodRegionForTimezone(EVAL_ZONE) } : {}),
  anthropicApiKey: ANTHROPIC_API_KEY,
  model: MODEL,
  ...(VIA_CLI ? { fetchFn: makeClaudeCliFetch(MODEL) } : {}),
  // Mirrors PARSE_MEAL_MAX_TOKENS in index.ts. Keep them equal or the eval
  // measures a decide call with a different budget than the one that ships,
  // which is exactly how a truncation bug hides from a green suite.
  maxTokens: 6500,
  timeoutMs: 30000,
  webSearchEnabled: WEB_SEARCH,

  searchFoods: searchCatalogWithServings,
  backfillOffFood: async () => {
    // DRY RUN: never write to prod from the eval. The model still receives
    // the OFF macros; the candidate just carries no food_id.
    offLookups++;
    return null;
  },
  // Mirror production: the eval is only a gate if it runs the same sources the
  // app runs. Both stay silent when their keys are absent, exactly as in prod.
  searchFatSecret: FATSECRET_KEY && FATSECRET_SECRET
    ? (q: string) =>
      searchFatSecret(q, {
        consumerKey: FATSECRET_KEY,
        consumerSecret: FATSECRET_SECRET,
        region: env("FATSECRET_REGION") || undefined,
      }, fetch)
    : undefined,
  rerankCandidates: VOYAGE_API_KEY
    ? (q: string, docs: string[]) => voyageRerank(VOYAGE_API_KEY, q, docs, fetch)
    : undefined,
  getFoodPer100: async (foodId) => {
    const { data } = await supabase
      .from("foods")
      .select("name, base_unit, kcal, protein_g, carb_g, fat_g, fiber_g")
      .eq("id", foodId)
      .maybeSingle();
    if (!data) return null;
    const row = data as Record<string, unknown>;
    return {
      name: String(row.name ?? ""),
      base_unit: String(row.base_unit ?? "g"),
      kcal: Number(row.kcal ?? 0),
      protein_g: Number(row.protein_g ?? 0),
      carb_g: Number(row.carb_g ?? 0),
      fat_g: Number(row.fat_g ?? 0),
      fiber_g: row.fiber_g === null || row.fiber_g === undefined ? null : Number(row.fiber_g),
    };
  },
  getFoodServings: async (foodId) => {
    const { data } = await supabase
      .from("food_servings")
      .select("label, grams, is_default")
      .eq("food_id", foodId)
      .order("seq", { ascending: true });
    return ((data ?? []) as Array<Record<string, unknown>>).map((s) => ({
      label: String(s.label),
      grams: Number(s.grams),
      is_default: !!s.is_default,
    }));
  },
  // Only with the row check on, so an "off" run stays the exact baseline.
  ...(THOROUGH_MATCH !== "off" && JEV_API_KEY ? { jev: { apiKey: JEV_API_KEY, timeoutMs: 5000 } } : {}),
  thoroughMatch: THOROUGH_MATCH !== "off" && JEV_API_KEY
    ? {
      mode: THOROUGH_MATCH,
      brandWeb: BRAND_WEB,
      sourcesOf: async (ids: string[]) => {
        const { data, error } = ids.length
          ? await supabase.from("foods").select("id, source").in("id", ids)
          : { data: [], error: null };
        // Thrown, as production does, so a failed lookup is "no_sources" and
        // keeps every row here too.
        if (error) throw new Error(error.message);
        return new Map(((data ?? []) as Array<{ id: string; source: string }>).map((r) => [String(r.id), String(r.source)]));
      },
    }
    : undefined,
  ...(BRAND_WEB ? { webLookup: "exa" as const, exa: { apiKey: env("EXA_API_KEY"), timeoutMs: 20_000 } } : {}),
  ...(LIVE_SOURCES && JEV_API_KEY ? { jev: { apiKey: JEV_API_KEY, timeoutMs: 5000 } } : {}),
  ...(LIVE_SOURCES && env("EXA_API_KEY") ? { webLookup: "exa" as const, exa: { apiKey: env("EXA_API_KEY"), timeoutMs: 20_000 } } : {}),
  ...(cacheClient
    ? { preciseCacheGet: async (key: string) => ((await cacheClient.rpc("precise_cache_get", { p_key: key }).maybeSingle()).data ?? null) as never }
    : {}),
  log: () => {},
};

// ── Scoring ─────────────────────────────────────────────────────────────────

interface CaseOutcome {
  id: string;
  pass: boolean;
  failures: string[];
  tiers: string[];
  ms: number;
  tokens: number;
  summary: string;
}

function scoreCase(c: EvalCase, result: ParseMealResult): string[] {
  const failures: string[] = [];
  const exp = c.expect;

  if (exp.declined) {
    if (!result.declined) failures.push("expected decline, but it logged");
    return failures;
  }
  if (result.declined) {
    failures.push(`expected a log, got decline: "${result.declined.message}"`);
    return failures;
  }
  if (c.expectCorrection !== undefined) {
    const got = result.parsed?.corrects_previous === true;
    if (got !== c.expectCorrection) {
      failures.push(`corrects_previous ${got} != ${c.expectCorrection}`);
    }
  }
  const items = result.parsed!.items;
  if (exp.minItems !== undefined && items.length < exp.minItems) {
    failures.push(`items ${items.length} < min ${exp.minItems}`);
  }
  if (exp.maxItems !== undefined && items.length > exp.maxItems) {
    failures.push(`items ${items.length} > max ${exp.maxItems}`);
  }
  if (exp.mealType && result.parsed!.meal_type !== exp.mealType) {
    failures.push(`meal_type ${result.parsed!.meal_type} != ${exp.mealType}`);
  }
  // The card's total. Per-item bounds cannot see a meal that is wrong as a
  // whole when every line is individually defensible, and a single absurd line
  // (one cup of butter) is easiest to catch where the user sees it: the sum.
  if (exp.totalKcalBetween) {
    const [lo, hi] = exp.totalKcalBetween;
    const total = items.reduce((a, i) => a + (Number(i.kcal) || 0), 0);
    if (total < lo || total > hi) {
      failures.push(`total kcal ${Math.round(total)} outside [${lo}, ${hi}]`);
    }
  }
  // Whole-result exclusions. Runs before the per-item checks so a nonsense
  // row is reported even when every named expectation is satisfied.
  for (const bad of exp.forbidNames ?? []) {
    const hit = items.find((i) => i.food_name.toLowerCase().includes(bad.toLowerCase()));
    if (hit) failures.push(`no item may contain "${bad}", but got "${hit.food_name}"`);
  }
  for (const ie of exp.items ?? []) {
    // nameIncludes plus optional nameIncludesAny alternates: a "roasted
    // edamame" line is equally correct as "Edamame..." or "Soybeans, mature
    // seeds, roasted..." — same food under two names.
    const needles = [ie.nameIncludes, ...(ie.nameIncludesAny ?? [])].map((n) => n.toLowerCase());
    const match = items.find((i) => needles.some((n) => i.food_name.toLowerCase().includes(n)));
    if (!match) {
      failures.push(`no item matching "${needles.join('|')}" (got: ${items.map((i) => i.food_name).join(" | ")})`);
      continue;
    }
    for (const bad of ie.nameExcludes ?? []) {
      if (match.food_name.toLowerCase().includes(bad.toLowerCase())) {
        failures.push(`"${ie.nameIncludes}" resolved to "${match.food_name}" which must not contain "${bad}"`);
      }
    }
    // A dish summed from its parts (step 5) is not a tier this eval grades.
    if (ie.tiers && (match.source === "recipe" || !ie.tiers.includes(match.source))) {
      failures.push(`"${ie.nameIncludes}" tier ${match.source} not in [${ie.tiers.join(",")}]`);
    }
    if (ie.gramsBetween) {
      const [lo, hi] = ie.gramsBetween;
      if (match.grams < lo || match.grams > hi) {
        failures.push(`"${ie.nameIncludes}" grams ${match.grams} outside [${lo}, ${hi}]`);
      }
    }
    if (ie.proteinBetween) {
      const [lo, hi] = ie.proteinBetween;
      if (match.protein_g < lo || match.protein_g > hi) {
        failures.push(`"${ie.nameIncludes}" protein ${match.protein_g} outside [${lo}, ${hi}]`);
      }
    }
    if (ie.kcalBetween) {
      const [lo, hi] = ie.kcalBetween;
      if (match.kcal < lo || match.kcal > hi) {
        failures.push(`"${ie.nameIncludes}" kcal ${match.kcal} outside [${lo}, ${hi}]`);
      }
    }
    if (ie.meal && (match as { meal_type?: string }).meal_type !== ie.meal) {
      failures.push(`"${ie.nameIncludes}" meal ${(match as { meal_type?: string }).meal_type ?? "unset"} != ${ie.meal}`);
    }
  }
  return failures;
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const corpus = CASE_SET === "thorough-match" ? THOROUGH_MATCH_CASES
    : CASE_SET === "branded-oats" ? BRANDED_OATS_CASES
    : CASE_SET === "auto" ? AUTO_CASES
    : CASES;
  const cases = corpus.filter((c) => !ONLY || ONLY.has(c.id))
    .filter((c) => !c.expect.needsWebSearch || WEB_SEARCH);
  console.log(
    `parse_meal eval: ${cases.length} cases (${CASE_SET}) | model=${MODEL} | web_search=${WEB_SEARCH ? "on" : "off"} | thorough_match=${THOROUGH_MATCH}${BRAND_WEB ? "+brand_web" : ""} | OFF backfill=DRY RUN\n`,
  );

  const outcomes: CaseOutcome[] = [];
  let totalTokens = 0;
  // Billed tokens, split. The single total could not be priced: input and
  // output differ 5x, so one number cannot say what a run costs.
  let inTokens = 0;
  let outTokens = 0;
  let skippedForCost = 0;
  const spent = () => (inTokens * PRICE[0] + outTokens * PRICE[1]) / 1_000_000;

  if (CONCURRENCY > 1) console.log(`running ${CONCURRENCY} cases at a time\n`);

  // One case, start to printed verdict. Pulled out of the loop so a worker pool
  // can drive it; the body is otherwise unchanged.
  const runOne = async (c: EvalCase): Promise<void> => {
    const started = Date.now();
    let lastSteps: import("../../supabase/functions/ai-coach/parseMeal").ParseStep[] | null = null;
    try {
      const baseInput = {
        localHour: c.hour ?? null,
        mealHint: null,
        // FAST_MODE=on runs every case through the no-decide fast path, so the
        // whole corpus doubles as fast's accuracy eval. Follow-ups carry
        // previousItems, so runParseMeal ignores the mode there by design.
        mode: (AUTO_MODE ? "auto" : env("FAST_MODE") === "on" ? "fast" : env("EVAL_PRECISE") === "1" ? "super" : null) as "fast" | "super" | "auto" | null,
        recentFoods: [],
        todayTotals: null,
        targets: { daily_calorie_target: 2400, protein_target_g: 140 },
      };
      // A case with saved foods runs with her memory, which also needs Jev.
      const caseDeps: ParseMealDeps = c.memory && JEV_API_KEY
        ? {
          ...deps,
          jev: deps.jev ?? { apiKey: JEV_API_KEY, timeoutMs: 5000 },
          userMemory: {
            load: async () => ({
              timeZone: "Asia/Kolkata",
              // A brand, when given, is the saved row's (user_food_cache.brand).
              entries: c.memory!.map(([food_name, grams, kcal, protein_g, carb_g, fat_g, brand]) => ({
                food_name, food_id: null, kcal, protein_g, carb_g, fat_g, fiber_g: null,
                ...(brand && !NO_SAVED_BRAND ? { brand, persistent: true } : {}),
                grams, quantity: grams, serving_unit: "g", source: "manual", logged_via: "ai", tier: "precise",
                logged_at: new Date(Date.now() - 86_400_000).toISOString(),
              })),
            }),
          },
        }
        : deps;
      if (c.memory && !JEV_API_KEY) throw new Error("memory case needs JEV_API_KEY");
      let result = await runParseMeal(caseDeps, { ...baseInput, text: c.text });
      lastSteps = result.steps;
      // Follow-up cases: replay the first parse as the meal on screen, then
      // score the follow-up — exactly what the client sends.
      if (c.followUp) {
        // EVERY field the client sends, not a convenient subset. This used to
        // carry five (id, name, quantity, serving_label, grams) while
        // lib/dietData.ts sends fourteen, and the missing ones are exactly the
        // ones a correction needs: PreviousItem's own comments say the macros
        // are carried "so an untouched line can be handed back EXACTLY as it
        // was", and meal_type "so a logged day does not collapse into one
        // section".
        //
        // So every correction case scored on macros or sections was measuring
        // the harness, not the pipeline: untouched lines came back 0 kcal and
        // all in one meal, and both were this omission rather than a product
        // bug. Found 2026-09-06 while chasing a real correction failure, and it
        // cost a wrong diagnosis on the way.
        //
        // Keep this in step with the `previous_items` payload in
        // lib/dietData.ts. A field added there and not here silently weakens
        // every follow-up case in this file.
        const prev = (result.parsed?.items ?? []).map((i) => ({
          food_id: i.food_id,
          food_name: i.food_name,
          quantity: i.quantity,
          serving_label: i.serving_label,
          grams: i.grams,
          kcal: i.kcal,
          protein_g: i.protein_g,
          carb_g: i.carb_g,
          fat_g: i.fat_g,
          fiber_g: i.fiber_g,
          source: i.source,
          assumption: i.assumption,
          confidence: i.confidence,
          meal_type: i.meal_type,
        }));
        result = await runParseMeal(caseDeps, {
          ...baseInput,
          text: c.followUp,
          previousText: c.text,
          previousItems: prev,
        });
        lastSteps = result.steps;
      }
      const failures = scoreCase(c, result);
      // kcal error: every item with a kcal range, against the range's middle.
      for (const exp of c.expect.items ?? []) {
        if (!exp.kcalBetween) continue;
        const mid = (exp.kcalBetween[0] + exp.kcalBetween[1]) / 2;
        const names = [exp.nameIncludes, ...(exp.nameIncludesAny ?? [])].map((n) => n.toLowerCase());
        const it = (result.parsed?.items ?? []).find((i) => names.some((n) => i.food_name.toLowerCase().includes(n)));
        if (it && mid > 0) kcalErrors.push(Math.abs(it.kcal - mid) / mid);
      }
      const tokens = result.usage.input_tokens + result.usage.output_tokens;
      totalTokens += tokens;
      inTokens += result.usage.input_tokens + (result.usage.cache_creation_input_tokens ?? 0) +
        (result.usage.cache_read_input_tokens ?? 0);
      outTokens += result.usage.output_tokens;
      const tiers = result.parsed ? [...new Set(result.parsed.items.map((i) => i.source))] : [];
      outcomes.push({
        id: c.id,
        pass: failures.length === 0,
        failures,
        tiers,
        ms: Date.now() - started,
        tokens,
        summary: result.parsed
          ? result.parsed.items
            .map((i) => `${i.food_name} ${i.grams}g ${i.kcal}kcal/${i.protein_g}p [${i.source}${i.numbers_tier ? `/${i.numbers_tier}` : ""}]`)
            .join("; ") + ` :: "${result.parsed.drona_line}"` + (result.usage.exa_usd ? ` exa=$${result.usage.exa_usd.toFixed(4)}` : "")
          : `DECLINED: ${result.declined?.message ?? ""}`,
      });
    } catch (e) {
      outcomes.push({
        id: c.id, pass: false, failures: [`threw: ${String(e).slice(0, 160)}`],
        tiers: [], ms: Date.now() - started, tokens: 0, summary: "",
      });
    }
    // THIS case's outcome, found by id. Reading outcomes[length - 1] worked
    // only while the loop was serial; with workers interleaving it would print
    // another case's verdict under this case's name.
    const last = outcomes.find((o) => o.id === c.id)!;
    console.log(`${last.pass ? "PASS" : "FAIL"}  ${c.id.padEnd(24)} ${last.ms}ms  [${last.tiers.join(",")}]`);
    // Steps print on a PASS too. DEBUG_STEPS is opt-in, and gating it on
    // failure meant a passing case could not be inspected at all - so a prompt
    // change could be "measured" by a green run without anyone seeing whether
    // the model had actually followed it. A case can pass for the wrong reason.
    if (env("DEBUG_STEPS") === "1" && lastSteps) {
      for (const st of lastSteps) {
        // The correction steps are here because a correction failure is the one
        // shape this harness could not explain: the trace said how many items
        // came out and nothing about which previous lines survived, so the
        // cause had to be guessed from reading code. extract_meal carries what
        // the model actually returned per line on a correction; the other two
        // say what was narrowed and what the no-drop guard let through.
        if (
          [
            "fast_fill",
            "auto_line",
            "precise_cache_hit",
            "search_foods",
            "extract_meal",
            "correction_scope",
            "correction_guard",
            "label_chain",
            "user_typed_weight",
            "fast_correction",
            "thorough_match",
            "thorough_brand_web",
            "user_memory",
            "saved_food_check",
            "exa_search",
            "web_relevance",
            "web_panels",
            "web_read",
            "web_fallback",
            "search_rewrite",
            "brand_check",
          ].includes(String(st.tool))
        ) {
          console.log(`      # ${st.tool} ${JSON.stringify(st.input)} -> ${JSON.stringify(st.result ?? null)}`);
        }
      }
    }
    if (!last.pass) for (const f of last.failures) console.log(`      - ${f}`);
    if (last.summary) console.log(`      ${last.summary}`);
    // Be gentle with the API and OFF.
    await new Promise((r) => setTimeout(r, 400));
  };

  // Bounded pool. Cases are independent - each runParseMeal call carries its own
  // state and the only shared things are append-only (outcomes, totalTokens,
  // offLookups), so N workers pulling from one queue is safe. Verdicts print as
  // they finish, so at CONCURRENCY > 1 the order is completion order, not corpus
  // order; every line carries its case id.
  const queue = [...cases];
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, queue.length) }, async () => {
      for (;;) {
        // Checked BEFORE the shift, so the cap stops work rather than merely
        // reporting it afterwards. Cases already in flight still finish.
        if (COST_CAP_USD > 0 && !VIA_CLI && spent() >= COST_CAP_USD) {
          skippedForCost += queue.length;
          queue.length = 0;
          return;
        }
        const next = queue.shift();
        if (!next) return;
        await runOne(next);
      }
    }),
  );

  const passed = outcomes.filter((o) => o.pass).length;
  const declineCases = cases.filter((c) => c.expect.declined).length;
  const tierCounts: Record<string, number> = {};
  for (const o of outcomes) for (const t of o.tiers) tierCounts[t] = (tierCounts[t] ?? 0) + 1;
  const avgMs = Math.round(outcomes.reduce((a, o) => a + o.ms, 0) / Math.max(outcomes.length, 1));

  console.log("\n──────── summary ────────");
  console.log(`passed:        ${passed}/${outcomes.length}  (${declineCases} decline cases)`);
  console.log(`tier mix:      ${JSON.stringify(tierCounts)}`);
  if (kcalErrors.length) {
    const e = [...kcalErrors].sort((a, b) => a - b);
    console.log(`kcal error:    median ${Math.round(e[Math.floor(e.length / 2)] * 100)}%, mean ${Math.round(e.reduce((a, b) => a + b, 0) / e.length * 100)}% over ${e.length} items (vs range middle)`);
  }
  console.log(`avg latency:   ${avgMs}ms`);
  console.log(`total tokens:  ${totalTokens} (in ${inTokens}, out ${outTokens})`);
  if (!VIA_CLI) {
    console.log(`est. cost:     $${spent().toFixed(4)} at ${MODEL} rates`);
    if (skippedForCost > 0) {
      console.log(`COST CAP HIT:  $${COST_CAP_USD} reached, ${skippedForCost} case(s) never ran`);
    }
  }
  console.log(`OFF lookups:   ${offLookups} (dry run, nothing written)`);
  const hardFails = outcomes.filter((o) => !o.pass);
  if (hardFails.length > 0) {
    console.log(`\nfailed cases: ${hardFails.map((o) => o.id).join(", ")}`);
  }
  process.exit(passed === outcomes.length ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
