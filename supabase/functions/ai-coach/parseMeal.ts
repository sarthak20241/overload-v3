// parse_meal mode: free-text food logging ("oats yogabar 50g and milk 500 ml")
// parsed into catalog-grounded meal entries. Kept separate from index.ts and
// runtime-agnostic (dependencies injected; no Deno globals, no jsr:/https:
// imports) so the eval harness in scripts/parse-meal-eval/ can drive the exact
// production pipeline from Node against real catalog data. Relative imports of
// pure-TS siblings are fine - both Deno and tsx resolve them - and the
// injected-deps rule is what actually keeps this file portable.
//
// Architecture: extract -> resolve -> decide.
//   1. EXTRACT  one fast model call, no tools: segment the text into items
//               ({name, brand, quantity, unit, prep}), or decline non-food.
//   2. RESOLVE  pure code, all items in parallel: catalog search (trigram +
//               semantic fallback via deps.searchFoods), then live Open Food
//               Facts on a miss (backfilled into `foods`, source 'off', so
//               the catalog compounds with usage). Spoon anchors (1 tbsp =
//               cup/16) are synthesized here, in code.
//   3. DECIDE   one model call with candidates inline: pick per item,
//               convert to grams, emit log_meal. Server web_search remains
//               available for named products neither lookup has (capped);
//               model estimate is the flagged last resort (food_id null).
//
// The model only MATCHES candidates and converts quantities; macros for
// catalog/off rows are recomputed server-side (verifyItems) and every line
// passes the deterministic guardrails (density clamp, Atwater, prep-state),
// so catalog-backed numbers are never model-invented.

import { sawContext } from "./foodBarTrace.ts";
import { continuationText, FOOD_TURN_CHARS, FOOD_TURNS_KEPT, type PendingFoodMeal } from "./foodContext.ts";
import { nearWord } from "./textMatch.ts";
import {
  findSavedMeal,
  mergeSavedLines,
  savedCount,
  type SavedHit,
  type SavedMealForParse,
  rejectsSavedMeal,
  hintOfferTarget,
  MAX_SAVED_IN_PROMPT,
  type SavedMealHint,
  savedMealsBlock,
  suggestSavedMeal,
} from "./savedMeals.ts";
import {
  cacheKey,
  kcalSpread,
  meetsVerificationBar,
  type PreciseCacheRow,
  type SourceReading,
  VERIFY_TOLERANCE,
} from "./preciseCache.ts";
import { foodLabel, hostOf, parseSuggestion, runExaLookup, suggestSearchPayload, withPrep } from "./exaLookup.ts";
import { otherBrandRows } from "./brandCheck.ts";
import { matchOurSources } from "./ourSources.ts";
import { type FoodRegion, regionalizePrompt, regionBlock } from "./regionRules.ts";
import { applyJudgement, judgeThorough, type ThoroughMatchMode, wantsBrandWeb } from "./thoroughMatch.ts";
import {
  energyAmountAsStated,
  fillStated,
  fitPortionToStated,
  readStated,
  readStatedTotal,
  readTypedWeight,
  remainingTotal,
  scaleToTypedWeight,
  shareNote,
  splitTotal,
  statedLineTotal,
  statedNote,
  type StatedPer100,
  statedPer100,
  type StatedRaw,
  type StatedTotal,
  totalNote,
  WEIGHT_LABELS,
} from "./statedNumbers.ts";
import {
  buildMemory,
  matchMemory,
  saysUsual,
  type MemoryEntry,
  type MemoryFood,
  type MemoryMatch,
  memoryKey,
  memoryInputName,
  alsoSentence,
  memoryNote,
  type OriginTrustMode,
} from "./userFoodMemory.ts";
import type { MatchCandidate, MatchItem } from "./preciseMatch.ts";

/** How long shadow mode may keep the user waiting for the our-sources match
 *  AFTER the web lookup has answered. Past it the step is recorded unfinished. */
export const SHADOW_GRACE_MS = 1500;
import type { ExaDeps } from "./exa.ts";
import { countryCode } from "./searchCountry.ts";
import { asNoul, askJev, type JevDeps } from "./jev.ts";
import { withLanguage } from "./userLanguage.ts";
import {
  type CopiedFrom,
  type FoodOrigin,
  originOf,
  parseRecipe,
  recipePer100,
  type RecipePart,
  statedPartGrams,
  withPartGrams,
} from "../_shared/foodOrigin.ts";

// ── Types ───────────────────────────────────────────────────────────────────

export type MealType = "breakfast" | "lunch" | "dinner" | "snack";

/** Prefix for candidate ids that name NO row in `foods`. FatSecret rows cannot
 *  be persisted (their terms allow serving a request, not replicating the DB),
 *  but decide selects candidates BY id, so they still need to be addressable.
 *  These ids are resolved from the in-memory candidate map and stripped before
 *  anything reaches meal_entries, whose food_id is a real uuid FK.
 *
 *  Super's cache and web candidates use the same mechanism for the same reason:
 *  they are real numbers that are not (yet) catalog rows. Without an id decide
 *  cannot select them, so it silently estimates instead - measured on the
 *  canonical case, where a correct 197 kcal/100 g web answer was resolved and
 *  then ignored because it was unaddressable. 7d's nightly job is what turns a
 *  verified cache row into a real, persistable food_id. */
export const EPHEMERAL_ID_PREFIX = "fs:";

export function isEphemeralId(id: string | null): boolean {
  return !!id && id.startsWith(EPHEMERAL_ID_PREFIX);
}

export interface ServingOption {
  label: string;
  grams: number;
  is_default?: boolean;
}

// Candidate returned by both catalog search and the OFF lookup. Per-100
// basis matches the foods table (kcal/macros are per 100 base units).
export interface CandidateFood {
  food_id: string | null;
  name: string;
  brand: string | null;
  base_unit: "g" | "ml";
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  servings: ServingOption[];
  // 'fatsecret' rows are NOT persisted (their terms allow serving a request,
  // not replicating the DB), so those candidates carry food_id null and their
  // per-100 numbers travel with them. See fatsecret.ts.
  source: "catalog" | "off" | "fatsecret";
  /** The site a web-looked-up candidate's numbers came from (Precise lookup
   *  and its cache rows), e.g. "fatsecret.co.in". Absent elsewhere. */
  source_site?: string;
  // ── Evidence, on the candidate that was actually researched ───────────────
  // Super and precise-cache hits only. superLookupOne already computed both to
  // write the cache row, and both used to die there: the verdict never left the
  // function, so decide stated a number two sources fought over exactly as
  // flatly as one they agreed on, and the client had nothing to badge.
  //
  // ABSENT, not false, on every other candidate. A catalog or OFF row was never
  // put through meetsVerificationBar at all, and `verified: false` on it would
  // read as "we checked and it failed" - a claim we have no evidence for.
  /** Two independent sources agreed with the kcal we kept. See meetsVerificationBar. */
  verified?: boolean;
  /** Fraction of the largest kcal reading that the readings spanned. See
   *  kcalSpread: 0 means they landed together, absent means there was only one
   *  of them and there was nothing to compare. */
  kcal_spread?: number;
}

export interface ParsedItem {
  food_id: string | null;
  food_name: string;
  quantity: number;
  serving_label: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  // 'manual' never originates here: it comes back from the client when the user
  // corrected a line in the review card, and must round-trip intact.
  // 'recipe': a dish code added up from its parts (recipe.ts, step 5). Its
  // parts ride in `recipe`, its origin is "recipe".
  source: "catalog" | "off" | "fatsecret" | "web" | "estimate" | "manual" | "recipe";
  assumption: string | null;
  confidence: "high" | "medium" | "low";
  /** The candidate behind this line cleared the verification bar: two
   *  independent sources agreed with its calories. Set only for lines whose
   *  numbers came from a researched row (Super lookup or precise-cache hit);
   *  ABSENT means the question was never asked, which is not the same as
   *  answered no, so a badge belongs on `true` alone. Stamped in
   *  stripEphemeralIds, the one step every return path already owes. */
  verified?: boolean;
  /** Set on lines that are a saved meal's own rows (savedMeals.ts): the name
   *  of that saved meal. The card labels them "saved meal". */
  saved_meal?: string;
  /** Which diary section this line belongs in. Optional on the type because
   *  lines are built in a dozen places (fill, fallback, decide, corrections,
   *  research) and none of them knows the meal; assignItemMeals stamps it in
   *  one place before any result leaves runParseMeal, so on the wire it is
   *  always present. A line that already carries one (a corrected previous
   *  line) keeps it unless the new text names a meal for that line. */
  meal_type?: MealType;
  /** The tier whose numbers this line carries, when that is not the tier the
   *  parse ran in: a line answered from the user's memory keeps the tier of
   *  the entry it came from. Read by migration 0149's trigger off the trace. */
  numbers_tier?: ParseTier;
  /** A proposed personal alias. Learned only when this food is saved. */
  memory_input_name?: string;
  /** Decide's own word on which extracted food this line answers (the item's
   *  name as decide was given it). Decide may rename a line ("skyr slur" ->
   *  "skyr slurp"), so the name alone cannot say. Server only: withoutForItem
   *  takes it off before a result leaves. */
  for_item?: string;
  /** The brand this line's food is sold under, when known: the row it was
   *  filled from, else the brand extract read in the user's words. Read off
   *  the trace by the saved-food trigger (user_food_cache.brand), so a saved
   *  food can be shown to Jev with its brand apart (brandApart). */
  brand?: string | null;
  /** Other variants the user also logs ("vanilla whey" beside the "chocolate
   *  whey" served), priced at this line's weight from their own numbers, so
   *  the card can swap the line in one tap with no model call. */
  alternatives?: ParsedSwap[];
  /** This line is the agent's own estimate, and `alternatives` holds the close
   *  food they save ("gobi sabji", and their "Gobi matar sabji"). So the card
   *  must not tag the line "your usual". Sent only to a build that says
   *  "guess_swap". */
  guess?: boolean;
  /** The user's own words for this line, when the card names it differently
   *  (a catalog row's name, a rewritten search name). The double check looks
   *  the food up by THESE: looking up the card's name only re-checks the row
   *  that may be the mistake. */
  said_name?: string;
  /** The site the numbers came from, for a web-looked-up line
   *  ("fatsecret.co.in"). The food agent sees it on the card. */
  source_site?: string;
  /** Where the numbers came from, said plainly (_shared/foodOrigin.ts). Trust
   *  reads this, never `source`: "manual" on the wire only means "the numbers
   *  are fixed". Stamped on every line before it leaves runParseMeal. */
  origin?: FoodOrigin;
  /** A copied line keeps its origin and says where it was copied from. */
  copied_from?: CopiedFrom;
  /** A home dish's parts (RecipePart), when the line is one. */
  recipe?: RecipePart[];
}

/** One tap-to-swap option for a line: everything that changes when the user
 *  picks it. Amount, unit and section stay the line's own. */
export interface ParsedSwap {
  food_name: string;
  grams: number;
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  source: ParsedItem["source"];
  assumption: string | null;
  numbers_tier: ParseTier;
}

// One entry in the agent's tool-call trail, captured for observability + eval.
// `input` is the tool's args; `result` is a compact summary of what it returned.
export interface ParseStep {
  iter: number;
  tool: string;
  input?: unknown;
  result?: unknown;
  /** ms since the request began, stamped when the step was recorded. Only
   *  when deps.stepClock is set (the food box trace), so tests see no change. */
  at_ms?: number;
}

/** One Anthropic round trip, as the food box trace keeps it. */
export interface ParseModelCall {
  stage: string;
  model: string | null;
  ms: number;
  ok: boolean;
  http_status: number | null;
  error: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
  saw_recent_turns: boolean;
  saw_card: boolean;
}

/** A step list that stamps each step with when it was recorded. The step is
 *  stamped in place, not copied, so code that pushes a step and fills in its
 *  result afterwards still fills in the same object. */
function stampedSteps(t0: number | undefined): ParseStep[] {
  const steps: ParseStep[] = [];
  if (typeof t0 !== "number") return steps;
  const push = steps.push.bind(steps);
  steps.push = (...items: ParseStep[]) => {
    const now = Date.now() - t0;
    for (const it of items) if (it && typeof it === "object" && it.at_ms === undefined) it.at_ms = now;
    return push(...items);
  };
  return steps;
}

export interface ParseMealResult {
  parsed: {
    meal_type: MealType;
    items: ParsedItem[];
    drona_line: string;
    /** True when these items are a corrected version of the meal the client
     *  sent as `previousItems` and should REPLACE it. False (the default) means
     *  they are new food, so a client showing a pending meal appends them. */
    corrects_previous?: boolean;
    /** Rebuilt an unlogged meal after the user answered its clarification. */
    continued_pending?: boolean;
  } | null;
  // Set when the model declined (non-food input) instead of logging.
  //
  // `cleared` marks the ONE decline that is not a refusal: the user removed the
  // last remaining line, so there is nothing left to log. The client must drop
  // the card rather than keep it, which is what it does for every other decline
  // (a decline normally means unlogged work would be lost).
  declined: { message: string; cleared?: boolean; pending_meal?: PendingFoodMeal } | null;
  /** A researched alternative the user should CHOOSE, not receive silently.
   *  Set when a web lookup materially disagrees with what is on screen -
   *  usually a different variant of the same product. The client offers it as
   *  "use these / keep mine"; applying it costs no further round trip. */
  proposal?: { items: ParsedItem[]; note: string } | null;
  /** Saved meals to OFFER as a one-tap swap, never logged: the line names one
   *  food that is part of a saved meal (decision 1A, savedMeals.ts). */
  saved_suggestions?: { food_name: string; saved_id: string; saved_name: string }[];
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_creation_input_tokens: number;
    cache_read_input_tokens: number;
    web_search_requests: number;
    /** Dollars Exa charged for Precise's web searches. Its own
     *  cost row, since token_usage_log prices server tools by provider. Optional
     *  because the food agent builds its usage by hand. */
    exa_usd?: number;
  };
  tool_calls: string[];
  // The full tool-call trail (search_foods / lookup_packaged_food / web_search /
  // log_meal) with args + result summaries, plus how many loop turns it took.
  steps: ParseStep[];
  iterations: number;
  /** The tier that actually answered, which is not always the one the user
   *  picked: a Quick follow-up uses the full resolver. Set by
   *  runParseMeal; optional because the food agent builds its result by hand
   *  and has none when it only copied lines it had already read. */
  tier?: ParseTier;
}

/** The three tiers as the user sees them. On the wire Thorough is no mode at
 *  all and Precise is "super", so cost queries would otherwise need that
 *  mapping in their heads. */
export type ParseTier = "fast" | "thorough" | "precise";

/**
 * Quick follow-ups need the full extraction/correction pipeline, so they use
 * Thorough. Precise already uses that pipeline and retains its source matching
 * and research for newly logged foods. runParseMealCore gates on this and runParseMeal
 * reports it, so the logged tier and the tier that ran cannot drift apart.
 */
export function resolveParseTier(mode: ParseMealInput["mode"], hasPrevious: boolean): ParseTier {
  // Auto is Quick's one call, then a lookup for the branded lines only. The
  // parse is "fast" and each looked-up line says "precise" in numbers_tier, so
  // a guess beside it never reads as a checked number.
  if (hasPrevious && (mode === "fast" || mode === "auto")) return "thorough";
  if (mode === "fast" || mode === "auto") return "fast";
  if (mode === "super") return "precise";
  return "thorough";
}

export interface RecentFoodContext {
  food_name: string;
  quantity: number;
  serving_unit: string;
  /** How many times in the window. Absent on the recency fallback (a new user
   *  with too little history to rank by frequency). */
  times?: number;
}

/** A line from the meal still under review on the client, sent back with a
 *  follow-up so "make it a small one" can re-target it. */
export interface PreviousItem {
  food_id: string | null;
  food_name: string;
  quantity: number;
  serving_label: string;
  grams: number;
  // The line's current macros. Carried so an untouched line can be handed back
  // EXACTLY as it was: correction paths replace the whole meal, so anything we
  // cannot reconstruct would be silently deleted.
  kcal?: number;
  protein_g?: number;
  carb_g?: number;
  fat_g?: number;
  fiber_g?: number | null;
  source?: ParsedItem["source"];
  assumption?: string | null;
  confidence?: ParsedItem["confidence"];
  /** The section this line is already in. Correction paths rebuild the WHOLE
   *  meal from these, so a line that does not carry its section back arrives
   *  with none, and assignItemMeals then stamps the correction's default on
   *  it - which silently collapses a logged day into one section the first
   *  time the user says "make it 3 eggs". */
  meal_type?: MealType;
  /** ParsedItem.said_name, sent back by the client. */
  said_name?: string;
  /** The site the line's numbers came from, when the app sent it back. */
  source_site?: string;
  /** ParsedItem.origin / copied_from / recipe, when the app sent them back.
   *  An app that predates them sends none: originOf reads the old fields. */
  origin?: FoodOrigin;
  copied_from?: CopiedFrom;
  recipe?: RecipePart[];
  /** The line the user tapped "double check" on. When any line carries it,
   *  research looks up ONLY the marked lines and leaves the rest as they were. */
  research?: boolean;
}

/** An untouched previous line, rebuilt verbatim. */
export function previousAsParsedItem(p: PreviousItem): ParsedItem {
  return {
    meal_type: p.meal_type,
    food_id: p.food_id,
    food_name: p.food_name,
    quantity: p.quantity,
    serving_label: p.serving_label,
    grams: p.grams,
    kcal: p.kcal ?? 0,
    protein_g: p.protein_g ?? 0,
    carb_g: p.carb_g ?? 0,
    fat_g: p.fat_g ?? 0,
    fiber_g: p.fiber_g ?? null,
    source: p.source ?? "estimate",
    assumption: p.assumption ?? null,
    confidence: p.confidence ?? "medium",
    // Kept so the NEXT double check on this line still looks up the user's words.
    ...(p.said_name ? { said_name: p.said_name } : {}),
    ...(p.source_site ? { source_site: p.source_site } : {}),
    ...keptOrigin(p),
  };
}

/** A previous line carried through a correction keeps its origin. */
function keptOrigin(p: PreviousItem): Pick<ParsedItem, "origin" | "copied_from" | "recipe"> {
  const recipe = parseRecipe(p.recipe);
  const origin = originOf(p);
  // The user's own numbers on this card are not a copy of anything.
  const copied = p.copied_from ?? (origin === "user_typed" ? undefined : "correction");
  return { origin, ...(copied ? { copied_from: copied } : {}), ...(recipe ? { recipe } : {}) };
}

/**
 * The correction contract. A correction REPLACES the meal on screen with the
 * list it returns, so a set of invariants must hold for every previous line the
 * user did not explicitly re-target (its name is not in `replacedNames`):
 *
 *   1. It must still be present.            -> keepUncoveredPrevious
 *   2. Its provenance must survive.         -> preserveManual (source, note)
 *   3. Its hand-entered numbers must survive, rescaled to any new amount.
 *                                           -> preserveManual (macros)
 *
 * A line the user DID re-target may change freely (identity, amount, numbers):
 * that is the correction they asked for. These helpers enforce the invariants
 * for everything else, because the model and the fast path are only *asked* to
 * preserve them - a prompt instruction, not something we can trust per turn.
 */

/**
 * Invariant 1: a corrected meal still contains everything it replaces. Any
 * previous line not represented in the result is appended back, unchanged.
 */
export function keepUncoveredPrevious(
  items: ParsedItem[],
  previous: PreviousItem[],
  replaced?: Set<string>,
): ParsedItem[] {
  if (previous.length === 0) return items;
  const covered = (p: PreviousItem) =>
    // A line the user explicitly re-targeted is REPLACED, not missing. Without
    // this, "actually paneer not tofu" logs both: the new paneer line never
    // word-overlaps "tofu", so the guard below reads the tofu line as dropped
    // and helpfully restores it. The guard exists to stop data loss; on an
    // identity swap it would otherwise cause data duplication.
    // Same normalization as removedTargets (trim + lower), so the two can
    // never disagree about which line a removal named.
    replaced?.has(p.food_name.trim().toLowerCase()) ||
    items.some((it) =>
      (p.food_id && it.food_id === p.food_id) || wordsOverlap(it.food_name, p.food_name)
    );
  const missing = previous.filter((p) => !covered(p)).map(previousAsParsedItem);
  return missing.length > 0 ? [...items, ...missing] : items;
}

/**
 * Invariants 2 & 3: a hand-edited (manual) line keeps its numbers and its
 * provenance across a correction. When a correction falls through to the full
 * pipeline, decide relists the manual line from the catalog - recomputed macros,
 * source "catalog" - discarding what the user typed. For every previous manual
 * line the user did NOT re-target, restore its source/note and rescale ITS
 * macros to the line's new grams (so "make it two" doubles the user's numbers,
 * not the catalog's). A re-targeted manual line is left as decide returned it.
 */
export function preserveManual(
  items: ParsedItem[],
  previous: PreviousItem[],
  replaced?: Set<string>,
): ParsedItem[] {
  const manuals = previous.filter((p) =>
    p.source === "manual" && !replaced?.has(p.food_name.toLowerCase()) && p.grams > 0 && typeof p.kcal === "number"
  );
  if (manuals.length === 0) return items;
  return items.map((it) => {
    const m = manuals.find((p) =>
      (p.food_id && it.food_id === p.food_id) || wordsOverlap(it.food_name, p.food_name)
    );
    if (!m) return it;
    const s = it.grams > 0 ? it.grams / m.grams : 1;
    return {
      ...it,
      kcal: round1((m.kcal ?? 0) * s),
      protein_g: round1((m.protein_g ?? 0) * s),
      carb_g: round1((m.carb_g ?? 0) * s),
      fat_g: round1((m.fat_g ?? 0) * s),
      fiber_g: typeof m.fiber_g === "number" ? round1(m.fiber_g * s) : it.fiber_g,
      source: "manual",
      assumption: m.assumption ?? it.assumption,
      confidence: m.confidence ?? "high",
      ...keptOrigin(m),
    };
  });
}

/**
 * Guarantee every food the user named reaches the log.
 *
 * Decide writes a fresh item list and the server only checks it is non-empty,
 * so decide can drop one of several foods ("2 roti, dal, and a glass of milk"
 * comes back without the milk) and still succeed - the user sees a short meal
 * with no error. For any extracted item not represented in decide's output, we
 * append a best-effort line built from the candidate we had already resolved
 * for it, marked as a low-confidence estimate. That makes the food VISIBLE and
 * flagged rather than silently missing. runParseMealCore asks decide once more for
 * such a food first, so this is the last resort.
 */
export function reconcileExtracted(
  items: ParsedItem[],
  resolved: ResolvedItem[],
  candidatePer100: Map<string, Per100>,
): ParsedItem[] {
  const missing = missingFrom(items, resolved).map((r) => fallbackFromResolved(r, candidatePer100));
  return missing.length > 0 ? [...items, ...missing] : items;
}

/** A name by its letters and digits only: case, spacing and punctuation gone. */
const NOT_LETTER_OR_DIGIT = /[^\p{L}\p{N}]+/gu;
const plainName = (x: string) => x.toLowerCase().replace(NOT_LETTER_OR_DIGIT, " ").trim();

/** A logged line stands for this extracted food: decide says so (for_item),
 *  it carries one of the food's candidate rows, or every word of the shorter
 *  name is in the longer. Decide's word comes first because it may rename the
 *  line: "skyr slur" came back as "skyr slurp", the names no longer matched,
 *  and the food was added a second time at 0 kcal (live, 2026-12-19). */
export function representsFood(it: ParsedItem, r: ResolvedItem): boolean {
  // The same name, whatever its case, spacing or punctuation: decide copies
  // the name, and a copy can gain a full stop or lose a hyphen.
  const said = it.for_item ? plainName(it.for_item) : "";
  if (said && said === plainName(r.name)) return true;
  const candIds = new Set(r.candidates.map((c) => c.food_id).filter(Boolean) as string[]);
  return (!!it.food_id && candIds.has(it.food_id)) || wordsOverlap(it.food_name, r.name);
}

/** The extracted foods no line stands for. */
export function missingFrom(items: ParsedItem[], resolved: ResolvedItem[]): ResolvedItem[] {
  return resolved.filter((r) => !items.some((it) => representsFood(it, r)));
}

/**
 * The other direction: drop a decide line that stands for no extracted food.
 *
 * Only run when saved meals were taken out of the extraction. Decide still
 * reads the user's whole message, so "my oat bowl and a banana" with only the
 * banana in `items` came back with an estimated "Oat Bowl" next to it, and the
 * saved rows merged on top logged the meal twice (Thorough only; Quick has no
 * decide call). Extraction is the authority on WHICH foods were eaten, the
 * same authority reconcileExtracted leans on, so a line matching no resolved
 * item is food the user did not name as food to look up. A line it repeats
 * from the card on screen is kept: the correction guards own those.
 */
export function dropUnextracted(
  items: ParsedItem[],
  resolved: ResolvedItem[],
  previous: PreviousItem[] = [],
): ParsedItem[] {
  return items.filter((it) =>
    resolved.some((r) =>
      (it.food_id && r.candidates.some((c) => c.food_id === it.food_id)) || wordsOverlap(it.food_name, r.name)
    ) ||
    previous.some((p) => wordsOverlap(it.food_name, p.food_name))
  );
}

// ── P3: code fill (skip the decide call when we are sure) ───────────────────
//
// decide is the single most expensive step in a parse (2.2s of a 7.8s meal,
// measured 2026-08-22). For "100g paneer" or "2 eggs" it adds nothing a
// deterministic function cannot do: the reranked top candidate IS the answer
// and the quantity is unambiguous. This gate decides when that is true.
//
// WHY topScore AND NOT margin. The obvious gate is "the winner beat the
// runner-up by a lot". Real traffic says otherwise: margins are tiny (0.016
// and 0.012 on the first live parse) precisely BECAUSE the top candidates are
// near-duplicates of the same food ("Egg, whole, raw" vs "Egg (Whole)"), where
// picking either is correct. A small margin there is harmless. What actually
// signals "we found the right food" is the absolute relevance of the winner,
// which was 0.83 and 0.93 on that same parse.
const SKIP_DECIDE_MIN_TOP_SCORE = 0.75;

/** Units we can convert without asking a model. */
// One set with statedNumbers' WEIGHT_LABELS: readTypedWeight skips the same
// units, so a typed weight is never applied on top of a weight unit.
const MASS_UNITS = WEIGHT_LABELS;

/** Every metric amount in a label - "100 g", "100g", "(11 g)" - built from
 *  MASS_UNITS so the two can never drift apart. Longest spelling first, so
 *  "gram" is not half-eaten by "g". */
const MASS_AMOUNT_RE = new RegExp(
  `\\d+(?:\\.\\d+)?\\s*(?:${[...MASS_UNITS].sort((a, b) => b.length - a.length).join("|")})\\b`,
  "gi",
);

/** Words that name no PIECE. "serving" is the very unit we are trying to
 *  resolve, so a label built only from these plus a metric amount tells us
 *  nothing the user's own word did not. */
const GENERIC_PORTION_WORDS = new Set([
  "serving", "servings", "portion", "portions", "per", "of", "approx", "about", "1", "one",
]);

/** Words that name a recipe MEASURE - a volume or a weight - never a piece of
 *  the food. FNDDS lists "1 cup" first on nearly every row and marks it the
 *  default, butter and beans included; that is how their tables are laid out,
 *  not a claim about how the food is eaten. Household portions stay out of this
 *  list on purpose: "1 katori" on a curated dal row was chosen by a person as
 *  the serving, and "a dal" IS a katori of it. */
const MEASURE_WORDS = new Set([
  "cup", "cups", "tablespoon", "tablespoons", "tbsp", "tbsps", "teaspoon", "teaspoons", "tsp", "tsps",
  "oz", "ounce", "ounces", "fl", "pint", "pints", "quart", "quarts", "gallon", "gallons",
  "lb", "lbs", "pound", "pounds", "kg", "kgs", "litre", "liter", "litres", "liters", "ltr", "l",
  "cubic",
]);

/**
 * True for a serving that states a BASIS, not a portion.
 *
 * Two shapes, and neither can answer "how much is ONE of these?":
 *   - a bare metric amount:      "100 g", "100g", "per 100 ml", "30 g"
 *   - the per-100 basis dressed  "1 serving (100 g)", "per serving - 100 g"
 *     up as a generic serving
 *
 * Every candidate source injects one. The catalog carries a per-100 basis row,
 * FatSecret v4 adds an explicit "100 g" serving (serving_id 0) to branded foods
 * on purpose (see fatsecret.ts), and OFF passes contributor free text straight
 * through as the label, which is where the dressed-up shape comes from.
 *
 * The first shape is a pure text test, so "30 g" is caught as readily as
 * "100 g". The second is gated on exactly 100 g, because a named amount that is
 * NOT the per-100 basis is a real pack portion: "1 serving (30 g)" on a protein
 * bar means one bar, and refusing it would lose a measured weight.
 */
export function isBasisServing(sv: ServingOption): boolean {
  const words = sv.label.toLowerCase()
    .replace(MASS_AMOUNT_RE, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // Nothing survived the amount: the label WAS the amount.
  if (words.length === 0) return true;
  return sv.grams === 100 && words.every((w) => GENERIC_PORTION_WORDS.has(w));
}

/**
 * Does this serving label name a countable PIECE, rather than a portion?
 *
 * "1 serving (14.4 g)" states a portion size and says nothing about how much
 * ONE of the thing weighs. Treating it as a piece is what logged "3 monaco
 * biscuits" as 43.2 g: the row's serving is roughly three crackers, and the
 * count multiplied it again. A Monaco is ~4.4 g, so three are ~13 g.
 *
 * "1 cookie (11 g)", "1 large", "1 slice (20 g)" DO name a piece - something
 * survives once the amount and the generic portion words are stripped - so a
 * count can safely multiply them.
 *
 * A MEASURE is not a piece either, and this used to let it through. "1 cup"
 * survived the strip, so a bare count took it as the thing to multiply: live
 * on 2026-09-14, "toast with butter" logged Butter, NFS at its default "1 cup"
 * - 224 g, 1664 kcal, for a pat on two slices. A label whose surviving words
 * are all measure words (cup, tablespoon, oz...) names an amount of the food,
 * and an amount is exactly what the count cannot multiply.
 *
 * Deliberately conservative: an unnamed portion falls through to the model's
 * est_total_g, which is a labelled estimate. Guessing a piece weight from a
 * portion is precise about the wrong amount, which is the failure this whole
 * gate exists to avoid.
 */
export function namesAPiece(sv: ServingOption): boolean {
  const words = sv.label.toLowerCase()
    .replace(MASS_AMOUNT_RE, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  // A measure anywhere in the label makes it an amount, even when other words
  // follow: "1 cup (4.86 large eggs)" and "1 oz, raw (yield after cooking)"
  // both describe a quantity of the food, not one of it.
  if (words.some((w) => MEASURE_WORDS.has(w))) return false;
  return words.some((w) => !GENERIC_PORTION_WORDS.has(w));
}

/** Grams for one unit of what the user said, or null when it needs judgment. */
export function gramsPerUnit(unit: string, cand: CandidateFood): { grams: number; label: string } | null {
  const u = unit.trim().toLowerCase();
  if (MASS_UNITS.has(u)) return { grams: 1, label: cand.base_unit === "ml" ? "ml" : "g" };
  // A serving anchor whose label mentions the user's word ("1 large" for
  // "large", "1 scoop (30 g)" for "scoop").
  //
  // A BASIS serving can never be that anchor, even when the words line up. The
  // user's count word is often "serving", and "1 serving (100 g)" contains
  // it - so without this the per-100 basis matched here and the whole
  // piece-count guard below was bypassed.
  //
  // A GENERIC count word cannot be that anchor either. "serving" is what both
  // the grammar and extract emit for any counted noun, and it appears inside
  // "1 serving (14.4 g)" - so matching on it here let an unnamed portion pose
  // as a piece and skipped the guard below entirely. Generic words fall
  // through; only a real anchor word ("large", "scoop", "slice") matches.
  if (u && !GENERIC_PORTION_WORDS.has(u) && u !== "piece" && u !== "pieces") {
    const hit = cand.servings.find((sv) =>
      sv.grams > 0 && !isBasisServing(sv) && sv.label.toLowerCase().includes(u)
    );
    if (hit) return { grams: hit.grams, label: hit.label };
  }
  // A bare count ("2 eggs", "1 bar", "2 oreo biscuits" - the grammar and the
  // extract call both emit "serving" for a counted noun) resolves against the
  // row's own default, but ONLY against a serving that describes one PIECE.
  //
  // Multiplying a bare mass label by the count is the I-class bug reproduced in
  // production on 2026-08-28: "2 oreo biscuits and 1 amul cheese slice" logged
  // 200 g / 966 kcal and 100 g / 316 kcal against a true ~22 g / ~105 kcal and
  // ~20 g / ~63 kcal, because both rows carry "100 g" and nothing else. Smart
  // never hits this - buildDecideSystemPrompt tells decide to weigh pieces
  // ("2 biscuits is ~15-20 g, never 90") - and Fast skips decide entirely, so
  // the refusal here IS Fast's version of that knowledge: the caller drops to
  // the model's own est_total_g, which the fused extract call already returned
  // for exactly this reason.
  //
  // Filtering rather than rejecting also fixes the ordering: a row carrying
  // both "1 cookie (11 g)" and a default "100 g" now picks the cookie.
  if (!u || u === "serving" || u === "servings" || u === "piece" || u === "pieces") {
    // namesAPiece, not merely "not the basis": a row whose only portion is
    // "1 serving (14.4 g)" cannot say what ONE biscuit weighs, and multiplying
    // that portion by the count is how "3 monaco biscuits" reached 43.2 g.
    const portions = cand.servings.filter((sv) =>
      sv.grams > 0 && !isBasisServing(sv) && namesAPiece(sv)
    );
    const def = portions.find((sv) => sv.is_default) ?? portions[0];
    if (def) return { grams: def.grams, label: def.label };
  }
  return null;
}

export interface CodeFillOutcome {
  items: ParsedItem[];
  /** Why the gate refused, for the trace. Empty when it filled everything. */
  blockedBy: string | null;
}

/**
 * Build the meal from resolved candidates with NO model call, or refuse.
 *
 * All-or-nothing on purpose: decide emits the whole meal in one shot, so a
 * per-item mix would mean merging two sources of truth for one card. A mixed
 * meal ("2 eggs and a bhakarwadi") still pays for decide; splitting that is a
 * follow-up, not a v1 risk worth taking.
 */
export function codeFillItems(
  resolved: ResolvedItem[],
  candidatePer100: Map<string, Per100>,
): CodeFillOutcome {
  if (resolved.length === 0) return { items: [], blockedBy: "no items" };
  const out: ParsedItem[] = [];
  for (const r of resolved) {
    // A saved food is waiting on decide's judgement: only decide can give it.
    if (r.savedCheck) return { items: [], blockedBy: `saved food to judge: ${r.name}` };
    const top = r.candidates[0];
    if (!top || !top.food_id) return { items: [], blockedBy: `ungrounded: ${r.name}` };
    const per = candidatePer100.get(top.food_id);
    if (!per) return { items: [], blockedBy: `no per-100: ${r.name}` };
    const score = r.rerankTopScore;
    if (score === undefined) return { items: [], blockedBy: `no rerank score: ${r.name}` };
    if (score < SKIP_DECIDE_MIN_TOP_SCORE) {
      return { items: [], blockedBy: `weak match ${score.toFixed(2)}: ${r.name}` };
    }
    const per1 = gramsPerUnit(r.unit, top);
    if (!per1) return { items: [], blockedBy: `unresolvable unit "${r.unit}": ${r.name}` };
    const qty = r.quantity > 0 ? r.quantity : 1;
    const grams = round1(per1.grams * qty);
    if (!(grams > 0)) return { items: [], blockedBy: `zero grams: ${r.name}` };
    const f = grams / 100;
    out.push({
      food_id: top.food_id,
      // The USER'S phrase, not top.name. verifyItems overwrites this with the
      // row's real name for display, but first it runs variantClash and
      // unhonouredGrade against it - and those compare what was SAID to what
      // the row IS. Filling in the row's own name made both guards diff a
      // string against itself, so they always returned null and the entire
      // wrong-variant defence (the low-fat-paneer / egg-yolk class) was dead on
      // this path. The rerank topScore gate does not cover it: a reranker
      // happily scores "Milky Mist Paneer" over 0.75 for "low fat paneer",
      // since two of three words match. prep is included because prep states
      // ("roasted", "boiled") are themselves a variant group.
      food_name: [r.prep, r.name].filter(Boolean).join(" ").trim() || top.name,
      quantity: qty,
      serving_label: per1.label,
      grams,
      // verifyItems recomputes these from the row anyway; filling them here
      // keeps the shape honest if a downstream guard reads them first.
      kcal: round1(per.kcal * f),
      protein_g: round1(per.protein_g * f),
      carb_g: round1(per.carb_g * f),
      fat_g: round1(per.fat_g * f),
      fiber_g: per.fiber_g === null ? null : round1(per.fiber_g * f),
      source: top.source,
      assumption: null,
      confidence: "high",
    });
  }
  return { items: out, blockedBy: null };
}

/** Per-100 basis for every candidate we showed the model, so a failed row read
 *  falls back to the numbers we already had rather than to zero. */
function per100ForItems(resolved: ResolvedItem[]): Map<string, Per100> {
  const byFood = new Map<string, Per100>();
  for (const r of resolved) {
    for (const c of r.candidates) {
      if (c.food_id && !byFood.has(c.food_id)) {
        byFood.set(c.food_id, {
          kcal: c.kcal, protein_g: c.protein_g, carb_g: c.carb_g, fat_g: c.fat_g, fiber_g: c.fiber_g,
          name: c.name,
        });
      }
    }
  }
  return byFood;
}

/** The verification verdict for every candidate that HAS one, keyed the same
 *  way as per100ForItems so a logged line can be traced back to the evidence
 *  behind it. Candidates that were never researched contribute no entry at all,
 *  which is what keeps `verified: false` off a catalog line nobody ever checked
 *  (absent means "not asked", false means "asked and failed"). */
export function verifiedForItems(resolved: ResolvedItem[]): Map<string, boolean> {
  const byFood = new Map<string, boolean>();
  for (const r of resolved) {
    for (const c of r.candidates) {
      if (c.food_id && c.verified !== undefined && !byFood.has(c.food_id)) {
        byFood.set(c.food_id, c.verified);
      }
    }
  }
  return byFood;
}

/** The site behind every web-looked-up candidate, keyed like verifiedForItems,
 *  so a line can say where its numbers came from after its id is erased. */
export function sitesForItems(resolved: ResolvedItem[]): Map<string, string> {
  const byFood = new Map<string, string>();
  for (const r of resolved) {
    for (const c of r.candidates) {
      if (c.food_id && c.source_site && !byFood.has(c.food_id)) byFood.set(c.food_id, c.source_site);
    }
  }
  return byFood;
}

/** The first reading's site, for a candidate's source_site. */
export function siteOfReadings(readings: { ref?: string | null }[] | null | undefined): string | undefined {
  for (const r of readings ?? []) {
    const h = hostOf(r?.ref ?? null);
    if (h) return h.slice(0, 60);
  }
  return undefined;
}

/** Serving options for every candidate we offered, so the display quantity can
 *  be reconciled against the logged grams (see reconcileQuantity). */
function servingsForItems(resolved: ResolvedItem[]): Map<string, ServingOption[]> {
  const byFood = new Map<string, ServingOption[]>();
  for (const r of resolved) {
    for (const c of r.candidates) {
      if (c.food_id && c.servings.length > 0 && !byFood.has(c.food_id)) {
        byFood.set(c.food_id, c.servings);
      }
    }
  }
  return byFood;
}

/** What the user asked for, per matched row. Each resolved item's prep intent
 *  (from its prep field and its own name) maps to every candidate food_id it
 *  could resolve to, paired with that candidate's real row name. */
function prepForItems(
  resolved: ResolvedItem[],
): Map<string, { userIntent: PrepState; rowName: string }> {
  const byFood = new Map<string, { userIntent: PrepState; rowName: string }>();
  for (const r of resolved) {
    const userIntent = prepStateOf(`${r.prep ?? ""} ${r.name}`);
    if (!userIntent) continue;
    for (const c of r.candidates) {
      if (c.food_id && !byFood.has(c.food_id)) {
        byFood.set(c.food_id, { userIntent, rowName: c.name });
      }
    }
  }
  return byFood;
}

/** Coach line without a model call, keyed on what the meal actually is.
 *  Never says "logged": the card is still waiting for a tap when this shows,
 *  and on device it read "Logged." above an Add button. */
export function templateDronaLine(items: ParsedItem[]): string {
  const protein = Math.round(items.reduce((a, it) => a + (it.protein_g || 0), 0));
  const kcal = Math.round(items.reduce((a, it) => a + (it.kcal || 0), 0));
  if (protein >= 30) return `${protein}g protein in there. That is how you build.`;
  if (protein >= 15) return `${protein}g protein in this one. Solid, keep stacking.`;
  if (kcal >= 400) return `${kcal} calories, light on protein. Add a protein hit next.`;
  return "Here it is. Keep the protein coming.";
}

/**
 * Keep the coach sentence honest about numbers.
 *
 * decide writes drona_line itself, so it can state a macro it worked out in its
 * head rather than the one the row produced. Seen live 2026-08-23: a card
 * reading "Boiled Egg 231 kcal, 19g P" carried the line "Three eggs, 37.5 grams
 * protein" - the model had assumed 12.5 g per egg. The numbers were right and
 * the sentence beside them was wrong, which is worse than saying nothing.
 *
 * The pipeline's rule is that a number the user sees comes from a source row,
 * never from model arithmetic. That rule stopped at the macros; this extends it
 * to the sentence.
 *
 * DELIBERATELY LENIENT. The prompt invites the line to reference the day, so a
 * figure is accepted if it is close to ANY number the model was legitimately
 * given: this meal, the day so far, the day after this meal, the target, or
 * what is left of the target. Only a figure matching none of those is a
 * fabrication, and then we fall back to the template line rather than ship a
 * self-contradicting card. Numbers not attached to a macro word (egg counts,
 * quantities) are ignored entirely.
 */
export function groundDronaLine(
  line: string,
  items: ParsedItem[],
  today?: { kcal: number; protein_g: number } | null,
  targets?: { protein_target_g?: number | null; daily_calorie_target?: number | null } | null,
): string {
  const mealProtein = items.reduce((a, it) => a + (it.protein_g || 0), 0);
  const mealKcal = items.reduce((a, it) => a + (it.kcal || 0), 0);

  const allowed = (meal: number, soFar: number | null, target: number | null): number[] => {
    const out = [meal];
    if (soFar !== null) out.push(soFar, soFar + meal);
    if (target !== null) {
      out.push(target);
      out.push(Math.max(0, target - (soFar ?? 0) - meal));
      out.push(Math.max(0, target - (soFar ?? 0)));
    }
    return out;
  };
  const proteinOk = allowed(mealProtein, today?.protein_g ?? null, targets?.protein_target_g ?? null);
  const kcalOk = allowed(mealKcal, today?.kcal ?? null, targets?.daily_calorie_target ?? null);

  // 10% band, with a floor so small numbers are not rejected on rounding alone.
  const near = (claim: number, ok: number[], floor: number) =>
    ok.some((v) => Math.abs(claim - v) <= Math.max(floor, v * 0.1));

  const claims: Array<[RegExp, number[], number]> = [
    [/(\d+(?:\.\d+)?)\s*(?:g|gs|grams?)?\s*(?:of\s+)?protein/gi, proteinOk, 3],
    [/(\d+(?:\.\d+)?)\s*(?:kcal|calories|cals?)\b/gi, kcalOk, 25],
  ];
  for (const [re, ok, floor] of claims) {
    for (const m of line.matchAll(re)) {
      const claim = Number(m[1]);
      if (Number.isFinite(claim) && !near(claim, ok, floor)) return templateDronaLine(items);
    }
  }
  return line;
}

/** A rough, clearly-flagged line for a food decide dropped. Uses the top
 *  resolved candidate's per-100 where we have it, and keeps food_id null so it
 *  reads (and refines) as the estimate it is. */
export function fallbackFromResolved(r: ResolvedItem, candidatePer100: Map<string, Per100>): ParsedItem {
  const top = r.candidates[0];
  const mapped = top?.food_id ? candidatePer100.get(top.food_id) : undefined;
  const unit = r.unit.trim().toLowerCase();
  const qty = r.quantity > 0 ? r.quantity : 1;
  // MASS_UNITS, not a hand-written subset. The old inline list missed "gm",
  // "gms", "millilitre" and "milliliter", so "2 gm" fell through to the count
  // branch and was read as two PIECES.
  // namesAPiece as well as !isBasisServing, matching gramsPerUnit exactly. Only
  // checking the basis let a PACK portion through here - "1 serving (14.4 g)"
  // is about three crackers - and a count then multiplied it, which is the bug
  // namesAPiece was added to close on the other path.
  const portions = top?.servings.filter((s) => s.grams > 0 && !isBasisServing(s) && namesAPiece(s)) ?? [];
  const sv = portions.find((s) => s.is_default) ?? portions[0];
  let grams: number;
  if (MASS_UNITS.has(unit)) {
    grams = qty;
  } else if (sv) {
    // A REAL portion serving beats the model's estimate: "1 cookie (11 g)" is
    // measured, est.total_g is free text. Order matters and this is the order.
    grams = sv.grams * qty;
  } else if (r.est && r.est.total_g > 0) {
    // No portion anchor on the row, so the model's own gram estimate for the
    // line. It ALREADY accounts for the count ("2 biscuits" -> ~22 g), so it
    // must not be multiplied again. Capped like every other free-text gram.
    grams = Math.min(r.est.total_g, 5000);
  } else {
    // Nothing measured and nothing estimated. The row's only serving is a bare
    // mass label ("100 g"), which states a MASS and not a portion - multiplying
    // it by a piece count is exactly how 2 Oreos logged as 200 g. Take ONE
    // basis and let the low confidence say the rest.
    grams = 100;
  }
  // Never a silent 0 where a number exists. A row with no id (FatSecret) is
  // not in the map, and a catalog row can carry no numbers at all: that is how
  // a real food was logged at 0 kcal (live, 2026-12-19). So, in order: the
  // map, the model's own estimate for this food moved to the line's grams,
  // then the numbers the row itself carries. A source whose numbers are all 0
  // is no answer, and the next one is asked.
  const fromEst: Per100 | undefined = r.est && r.est.total_g > 0
    ? (() => {
      const k = 100 / r.est!.total_g;
      return { kcal: r.est!.kcal * k, protein_g: r.est!.protein_g * k, carb_g: r.est!.carb_g * k, fat_g: r.est!.fat_g * k, fiber_g: null };
    })()
    : undefined;
  const onRow: Per100 | undefined = top
    ? { kcal: top.kcal, protein_g: top.protein_g, carb_g: top.carb_g, fat_g: top.fat_g, fiber_g: top.fiber_g }
    : undefined;
  const hasNumbers = (x: Per100 | undefined): x is Per100 => !!x && (x.kcal > 0 || x.protein_g > 0 || x.carb_g > 0 || x.fat_g > 0);
  const from = hasNumbers(mapped) ? "map" : hasNumbers(fromEst) ? "estimate" : hasNumbers(onRow) ? "row" : null;
  const p: Per100 | undefined = from === "map" ? mapped : from === "estimate" ? fromEst : from === "row" ? onRow : undefined;
  // The row is their food, and it has no numbers, so the numbers are the
  // model's. The line must say so: an estimate, low confidence, and no row id
  // (a line with the row's id reads as the row's own numbers).
  const guessed = !!r.resolvedIdentity && !!top && from === "estimate";
  const f = grams / 100;
  return {
    // Confirmed memory/stated/cache/web matches have already resolved identity.
    // Keep that id until stripEphemeralIds stamps provenance and verification.
    // Ordinary ranked candidates remain estimates when decide omitted them.
    food_id: r.resolvedIdentity && !guessed ? top?.food_id ?? null : null,
    // The user's words unless the row is confirmed to be their food. An
    // unconfirmed first row is only the search's best guess, and its name on
    // the card reads as an answer: "poha + vegetable dalia" showed as
    // "Groundcherries (Cape-Gooseberries or Poha)" (live, 2026-11-04). The
    // user's words also let their stated total find the line.
    food_name: r.resolvedIdentity && top ? top.name : foodLabel(r),
    quantity: qty,
    // The label that DROVE the gram math, so quantity x serving_label still
    // reads as grams on the card. Filling the raw user word here printed
    // "2 x serving" against 22 g derived from "1 cookie (11 g)".
    serving_label: (!MASS_UNITS.has(unit) && sv) ? sv.label : (unit || "serving"),
    grams: round1(grams),
    kcal: p ? round1(p.kcal * f) : 0,
    protein_g: p ? round1(p.protein_g * f) : 0,
    carb_g: p ? round1(p.carb_g * f) : 0,
    fat_g: p ? round1(p.fat_g * f) : 0,
    fiber_g: p && p.fiber_g !== null ? round1(p.fiber_g * f) : null,
    source: r.resolvedIdentity && top && !guessed ? top.source : "estimate",
    assumption: guessed
      ? "I have no label numbers for this one, so this is my estimate. Tap to check it."
      : r.resolvedIdentity && MASS_UNITS.has(unit) ? null : "I may have missed this item, tap to check it",
    confidence: !guessed && r.resolvedIdentity && MASS_UNITS.has(unit) && top?.verified !== false ? "high" : "low",
  };
}

export interface ParseMealInput {
  text: string;
  localHour: number | null;
  mealHint: MealType | null;
  /** "fast": one model call names AND estimates, and that estimate IS the
   *  answer - no catalog, no OFF, no FatSecret, no decide (see the FAST MODE
   *  block in runParseMeal). "super": the precise cache, then a web lookup inside
   *  the resolve fan-out, then the full pipeline on verified numbers.
   *  Quick follow-ups use the full pipeline; Precise retains its sources on
   *  food additions/replacements in that pipeline.
   *  "auto": Quick's call, then each line takes its own path: a plain food
   *  checks memory and the precise cache before its estimate, a branded one is
   *  looked up as Precise does (autoLines). Follow-ups as in Quick. */
  mode?: "fast" | "super" | "auto" | null;
  /** Set only when a parsed-but-unlogged meal is on screen. */
  previousText?: string | null;
  /** Everything the user wrote for the card on screen, oldest first ("3 pooris
   *  and chana; just 75g of chana"). previousText is only the last message
   *  that rebuilt the card, so after a correction the first one is gone from
   *  it. Absent from older apps: previousText stands in. */
  previousWords?: string | null;
  previousItems?: PreviousItem[];
  /** Only set after the router identifies a continuation of an unlogged meal. */
  pendingMeal?: PendingFoodMeal | null;
  /** A meal logged from a photo: the vision read (one line per food) and the
   *  user's note, apart, so the extract can let the note name the foods
   *  (PHOTO_EXTRACT_NOTE). `text` still holds both, for everything else.
   *  First message only: ignored with a card or a pending meal. */
  photo?: { note: string; read: string[] } | null;
  /** The user was already asked about this meal and told Drona to go ahead:
   *  the extract may not decline it (PENDING_MUST_LOG). Set only by
   *  runParseMeal's own retry of a continuation that declined anyway. */
  mustLog?: boolean;
  /** This build draws the one-tap variant chip (client capability
   *  "variant_swap"), so notes drop the "say so" sentence (forSwapChips). */
  variantChips?: boolean;
  /** The last few turns of this logging conversation, oldest first. Without it
   *  Drona can see the meal but not what either side just SAID, so a reply like
   *  "yes do that" or "no the other one" has nothing to attach to. */
  recentTurns?: { role: "user" | "drona"; text: string }[];
  recentFoods: RecentFoodContext[];
  /** The user's saved meals. When the message names one, that meal's own rows
   *  are logged and nothing else is consulted for it: not the estimate, not the
   *  catalog, not the web (savedMeals.ts). A promise so the read can start
   *  alongside everything else; it is awaited just before the first call. */
  savedMeals?: SavedMealForParse[] | Promise<SavedMealForParse[]>;
  /** The router's pick among those saved meals, with Jev's confidence. Shown
   *  to the model as a pointer when the router has answered by the time the
   *  prompt is built, and offered as a swap on the card when the model does
   *  not tag it. Never logged from here (see SavedMealHint). A promise so the
   *  parse never waits for the router before extracting: the common path pays
   *  nothing for the router question (see hintBox). */
  savedHint?: SavedMealHint | null | Promise<SavedMealHint | null>;
  todayTotals: { kcal: number; protein_g: number } | null;
  targets: { daily_calorie_target: number | null; protein_target_g: number | null } | null;
  // Optional: when set, the recents/targets/totals above are placeholders and
  // these values are awaited AFTER the extract call — so the context DB queries
  // run concurrently with extraction instead of blocking before it. Only the
  // decide stage needs them. The eval harness passes resolved values + no promise.
  contextPromise?: Promise<{
    recentFoods: RecentFoodContext[];
    todayTotals: { kcal: number; protein_g: number } | null;
    targets: { daily_calorie_target: number | null; protein_target_g: number | null } | null;
  }>;
}

// Injected by index.ts (production) or the eval harness (dry run). Keeping
// this structural (no supabase-js types) is what makes the module portable.
/**
 * Progress the client can render before the meal is finished (Phase 4).
 *
 * Deliberately only TWO events, and neither is "almost done". Measured on
 * device: names land ~1.2s in, macros ~1.5s. The gap worth filling is the one
 * where we know WHAT the user ate but not yet the numbers - so `items` paints
 * the rows and `fill` settles them. Anything finer would be motion without
 * information.
 *
 * The estimate rides along on `items` because the fused naming call already
 * produced it: the shimmer can animate toward a real figure rather than
 * spinning at nothing, and if the catalog then agrees within ~10% it barely
 * moves. A number that approaches something true is honest; one that approaches
 * nothing is decoration.
 */
/** The model's own numbers for a whole line, from the naming call. All four
 *  travel together: a row that shimmers a calorie count but blanks its macros
 *  reads as broken, and the card has to reserve the same space it will need
 *  once the catalog answers or the row jumps when it settles. Null on every
 *  field when the model gave no usable estimate. */
export interface ProgressItem {
  name: string;
  quantity: number;
  unit: string;
  est_kcal: number | null;
  est_protein_g: number | null;
  est_carb_g: number | null;
  est_fat_g: number | null;
}

export type ParseProgress =
  | { kind: "items"; items: ProgressItem[] }
  | { kind: "fill"; items: ParsedItem[]; meal_type: MealType; drona_line: string };

export interface ParseMealDeps {
  /** This user's logged lines from the last 10 days (userFoodMemory.ts), read
   *  through their own client so RLS keeps them theirs. A food Jev says IS a
   *  line answers it before any other source, in every tier, on a first-shot
   *  log only. Absent: no memory, the tiers run as before. */
  userMemory?: {
    load: () => Promise<{ entries: MemoryEntry[]; timeZone: string | null }>;
    lookupAliases?: (keys: string[]) => Promise<MemoryEntry[]>;
    /** FOOD_ORIGIN_TRUST (step 4). Absent = off. */
    originTrust?: OriginTrustMode;
  };
  anthropicApiKey: string;
  /** The app's language when it is not English (userLanguage.ts): only the
   *  calls that write Drona's line get it, never a lookup. */
  language?: string | null;
  model: string;
  maxTokens: number;
  timeoutMs: number;
  webSearchEnabled: boolean;
  /** Called as soon as each stage has something worth showing. Absent for
   *  non-streaming callers, which is every caller today. */
  onProgress?(p: ParseProgress): void;
  /** P3 skip-decide. 'off' always calls decide; 'shadow' calls decide but also
   *  computes the code fill and records whether they agree; 'on' skips decide
   *  when the gate passes. Default off: this removes the model from the
   *  decision, so it earns its way in on shadow-mode agreement data. */
  skipDecideMode?: "off" | "shadow" | "on";
  // Tier 1: catalog search (search_foods_ranked RPC + food_servings).
  // Always the full search now: trigram plus the semantic leg. A `lean`
  // trigram-only variant existed for Fast mode, which paid ~1s of rate-limited
  // Voyage embedding it could not afford. Fast makes no lookup at all since
  // 2026-09-15, so the only callers left are Thorough and Precise, and both
  // want the semantic leg for synonym-bridging ahead of decide.
  searchFoods(query: string): Promise<CandidateFood[]>;
  // Tier 2 backfill hook: persist an OFF product as a global foods row.
  // Returns the new (or pre-existing) food id, or null on failure/dry-run.
  backfillOffFood(food: OffProduct): Promise<string | null>;
  // Tier 2b: FatSecret lookup. Optional - absent when no credentials are
  // configured, which is how the source stays behind a flag.
  searchFatSecret?(query: string): Promise<CandidateFood[]>;

  /** Read the precise cache before catalog or web lookup. Optional
   *  in the same way searchFatSecret is - absent means the source is simply not
   *  available, and every call site guards on it, so the eval harness and any
   *  deploy without the migration degrade silently instead of throwing.
   *  Structural on purpose (no supabase-js types); index.ts binds it to the
   *  SERVICE-ROLE client, because 0109 grants precise_cache to service_role
   *  only and a user-scoped read would return nothing. */
  preciseCacheGet?(key: string): Promise<PreciseCacheRow | null>;

  /** Precise's web lookup provider. "anthropic" (default) is runSuperLookup on
   *  the server-side web_search tool; "exa" is runExaLookup (one Exa search that
   *  also judges each page, then a small Haiku read). Exa falls back to anthropic when it
   *  cannot be used at all, so a bad key or an empty balance never breaks
   *  Precise. */
  webLookup?: "anthropic" | "exa";
  /** A photo meal (FOOD_PHOTO_WEB): when Exa searched and found no label, ask
   *  the server-side web search too, for the same product only. Costs a second
   *  search fee, so typed meals do not do it, and `left` is how many more this
   *  meal may have (a photo can show many packets). */
  webSecondLook?: { left: number };
  exa?: ExaDeps;
  /** Precise on Exa: when the fixed searches miss, one model call reads what
   *  they returned and searches again under the name the product is sold as
   *  (exaLookup.ts suggestSearch). false turns it off (SEARCH_REWRITE=off). */
  searchRewrite?: boolean;
  /** Jev, for the checks on our own rows (brand, saved food, catalog match). */
  jev?: JevDeps;
  /** Country the web search should suit ("india"). Used when resolveSearchCountry is absent. */
  searchCountry?: string | null;
  /** The country for THIS user's searches, from their time zone (see
   *  searchCountry.ts). When present its answer wins, null included: null
   *  means "no boost", which is right for a zone we cannot place. */
  resolveSearchCountry?(): Promise<string | null>;
  /** FOOD_REGION_RULES=on: the user's food region from their time zone
   *  (regionRules.ts foodRegionForTimezone; null when it cannot be placed).
   *  Precise only: its prompts carry only that region's rules and examples.
   *  Absent: the switch is off and every prompt is today's. */
  foodRegion?(): Promise<FoodRegion | null>;
  /** Set by runParseMeal once foodRegion has answered, for the steps that
   *  read it (Jev's kind question in our sources). Never set by a caller. */
  regionRules?: { region: FoodRegion | null };
  /** Thorough: Jev checks that the catalog row IS the food named, the same
   *  check Precise runs before the web (thoroughMatch.ts). "shadow" asks and
   *  only records; "on" serves Jev's row, or no row so decide estimates.
   *  sourcesOf maps catalog food ids to foods.source for the gate. */
  thoroughMatch?: {
    mode: ThoroughMatchMode;
    sourcesOf(ids: string[]): Promise<Map<string, string>>;
    /** When Jev says a BRANDED product has no row of ours, look its label up
     *  on the web (Precise's lookup, superLookupOne) instead of estimating.
     *  Pro only, set per request; a guess there is a generic number under the
     *  user's brand name, and only the label is better. */
    brandWeb?: boolean;
  };
  /** Precise, our sources first (ourSources.ts, PRECISE_MATCH_MODE). "shadow"
   *  runs the Jev match beside the web lookup and only records it; "on" serves
   *  an accepted row and skips the web. Needs `jev`. */
  preciseMatch?: {
    mode: "off" | "shadow" | "on";
    findCandidates(item: MatchItem): Promise<Array<{ food: CandidateFood; meta: MatchCandidate }>>;
  };
  /** Remember that THIS USER's words (cacheKey form) mean this Precise cache
   *  row, so their next log of them gets an exact hit with no Jev call and no
   *  web lookup (precise_alias, per user since 20261018150000; first mapping
   *  wins). Other users only meet the row as a search candidate Jev must
   *  accept. Called only when PRECISE_MATCH_MODE=on serves a cache row: in
   *  shadow it would change what users are served. Also called with source
   *  "lookup" when the search rewrite found the label under another name: the
   *  user's words become an alias of the row saved under the product's own
   *  name. */
  preciseAliasPut?(aliasKey: string, rowId: string, confidence: number | null, source?: "jev" | "lookup"): Promise<void>;

  /** Super only: store what a lookup cost us to learn, so the next person asking
   *  about this food does not pay for it again. Upsert on cache_key; a
   *  re-verification must set last_verified_at = now() or the row ages out on
   *  its first sighting. Optional and structural for the same reasons as the
   *  read above. */
  preciseCachePut?(row: {
    cache_key: string;
    display_name: string;
    brand: string | null;
    base_unit: "g" | "ml";
    kcal: number;
    protein_g: number;
    carb_g: number;
    fat_g: number;
    fiber_g: number | null;
    servings: { label: string; grams: number }[];
    evidence: SourceReading[];
    verified: boolean;
    source_note: string | null;
    /** The written row's id when the store reports it, so an alias can point at it. */
  }): Promise<string | null | void>;
  // Cross-encoder rerank over the merged candidate docs. Optional - absent
  // when unconfigured; the merge order stands. See rerank.ts.
  rerankCandidates?(query: string, docs: string[]): Promise<{
    order: number[];
    margin: number;
    topScore: number;
  } | null>;
  // Tier 1/2 verification: per-100 macros for a food row, for the
  // server-side recompute. Null when the row can't be read.
  getFoodPer100(foodId: string): Promise<{
    // The row's own name. Carried so a line's LABEL can be made to agree with
    // the macros we compute from that same row (see verifyItems).
    name: string;
    base_unit: string;
    kcal: number;
    protein_g: number;
    carb_g: number;
    fat_g: number;
    fiber_g: number | null;
  } | null>;
  /** A food's serving options, for resolving a correction ("a small one")
   *  against the row we already matched. Optional: without it the fast
   *  correction path simply falls back to the full pipeline. */
  getFoodServings?(foodId: string): Promise<ServingOption[]>;
  fetchFn?: typeof fetch;
  /** The food box trace: request start (epoch ms) for stamping steps, and a
   *  hook told about every model call. Both optional; absent, nothing changes. */
  stepClock?: number;
  onModelCall?: (call: ParseModelCall) => void;
  /** Aborts the model calls when the caller no longer wants the answer.
   *
   *  The SSE transport hands this the stream's own cancellation, so a client
   *  that navigates away or discards the card stops the work rather than just
   *  stopping its own reading. Without it the edge function ran every
   *  Anthropic call to completion for nobody: real tokens, real cost, a result
   *  that was never rendered. */
  abortSignal?: AbortSignal;
  log?: (msg: string) => void;
}

// ── Open Food Facts lookup (tier 2) ─────────────────────────────────────────

export interface OffProduct {
  name: string;
  brand: string | null;
  barcode: string | null;
  base_unit: "g" | "ml";
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  sugar_g: number | null;
  sat_fat_g: number | null;
  sodium_mg: number | null;
  serving: ServingOption | null;
}

// OFF now runs on every item in parallel with catalog, not just on a miss, so
// this bounds how long a slow Open Food Facts response can hold up ANY meal.
// Kept short: its median is well under a second, and a catalog match already in
// hand should not wait long for a label that may not even win.
const OFF_TIMEOUT_MS = 2500;
// ODbL guardrail: identify the app on every live call.
const OFF_USER_AGENT = "Overload/1.0 (https://tryoverload.app; support@tryoverload.app)";

// De-SHOUT OFF/USDA style names ("YOGABAR MULTIGRAIN BAR" -> "Yogabar Multigrain Bar").
function titleCaseIfShouty(raw: string): string {
  const s = raw.trim();
  if (s.length < 4 || s !== s.toUpperCase()) return s;
  return s.toLowerCase().replace(/(^|[\s(/-])([a-z])/g, (_m, p, c) => p + c.toUpperCase());
}

function asNum(v: unknown): number | null {
  const n = typeof v === "string" ? parseFloat(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

// "50 g" / "250ml" / "1 bar (50 g)" -> grams (or ml) count.
function parseServingSize(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(g|ml)\b/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function searchOpenFoodFacts(
  query: string,
  fetchFn: typeof fetch,
  log?: (msg: string) => void,
): Promise<OffProduct[]> {
  const params = new URLSearchParams({
    search_terms: query,
    search_simple: "1",
    action: "process",
    json: "1",
    page_size: "8",
    fields: "code,product_name,brands,nutriments,serving_size,nutrition_data_per",
  });
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), OFF_TIMEOUT_MS);
  try {
    const res = await fetchFn(
      `https://world.openfoodfacts.org/cgi/search.pl?${params.toString()}`,
      { headers: { "User-Agent": OFF_USER_AGENT }, signal: controller.signal },
    );
    if (!res.ok) {
      log?.(`[parse_meal] OFF search ${res.status} for "${query}"`);
      return [];
    }
    const data = await res.json();
    const products: unknown[] = Array.isArray(data?.products) ? data.products : [];
    const out: OffProduct[] = [];
    for (const p of products) {
      if (out.length >= 3) break;
      const prod = p as Record<string, unknown>;
      const nutr = (prod.nutriments ?? {}) as Record<string, unknown>;
      const name = typeof prod.product_name === "string" ? prod.product_name.trim() : "";
      const kcal = asNum(nutr["energy-kcal_100g"]);
      const protein = asNum(nutr["proteins_100g"]);
      const carb = asNum(nutr["carbohydrates_100g"]);
      const fat = asNum(nutr["fat_100g"]);
      // Only products with a complete core macro panel are trustworthy
      // enough to log against (and to backfill into the catalog).
      if (!name || kcal === null || protein === null || carb === null || fat === null) continue;
      // Open Food Facts is crowd-sourced and carries mis-entered panels. Screen
      // them HERE so a bad row is never backfilled into our catalog, where it
      // would poison every future search for that product.
      const bad = implausiblePer100({ kcal, protein_g: protein, carb_g: carb, fat_g: fat });
      if (bad) {
        log?.(`[parse_meal] OFF row rejected ("${name}"): ${bad}`);
        continue;
      }
      const sodiumG = asNum(nutr["sodium_100g"]);
      const servingAmount = parseServingSize(prod.serving_size);
      out.push({
        name: titleCaseIfShouty(name),
        brand: typeof prod.brands === "string" && prod.brands.trim()
          ? titleCaseIfShouty(prod.brands.split(",")[0].trim())
          : null,
        barcode: typeof prod.code === "string" && prod.code ? prod.code : null,
        base_unit: prod.nutrition_data_per === "100ml" ? "ml" : "g",
        kcal,
        protein_g: protein,
        carb_g: carb,
        fat_g: fat,
        fiber_g: asNum(nutr["fiber_100g"]),
        sugar_g: asNum(nutr["sugars_100g"]),
        sat_fat_g: asNum(nutr["saturated-fat_100g"]),
        sodium_mg: sodiumG === null ? null : Math.round(sodiumG * 1000),
        serving: servingAmount
          ? { label: String(prod.serving_size).trim(), grams: servingAmount, is_default: true }
          : null,
      });
    }
    return out;
  } catch (e) {
    log?.(`[parse_meal] OFF search threw for "${query}": ${String(e).slice(0, 120)}`);
    return [];
  } finally {
    clearTimeout(t);
  }
}

// ── Tool definitions ────────────────────────────────────────────────────────

export const PARSE_TERMINAL_TOOL = "log_meal";

// Stage 1 of the extract -> resolve -> decide workflow: segment the text into
// items. Forced via tool_choice, so declines are fields, not free text.
const EXTRACT_TOOL = {
  name: "extract_meal",
  description:
    "Report every distinct food or drink in the text as a separate item. Extraction only: " +
    "no nutrition numbers of your own (numbers the USER wrote go in stated), no serving-size " +
    "guessing beyond what the text says.",
  input_schema: {
    type: "object",
    properties: {
      rejects_saved: {
        type: "boolean",
        description:
          "Only with a previous meal: true when the user turns down using their SAVED meal " +
          '("not from saved meals", "don\'t use my saved one", "estimate it fresh instead of my meal"), ' +
          "even when you cannot tell which lines on the card came from a saved meal. " +
          "Their original words are then logged again without saved meals. false otherwise.",
      },
      declined: {
        type: "boolean",
        description:
          "true ONLY when the text contains NOTHING loggable as food or drink (a pure " +
          "question, an exercise log, or chatter). Any real food, however vague, is false.",
      },
      decline_message: {
        type: ["string", "null"],
        description:
          "When declined: one short sentence in Coach Drona's voice (direct, warm, no em " +
          "dashes) redirecting the user to log food. null otherwise.",
      },
      meal_type_from_text: {
        type: ["string", "null"],
        enum: ["breakfast", "lunch", "dinner", "snack", null],
        description:
          'The meal the TEXT names, for the WHOLE message ("for lunch", "dinner was"). ' +
          "A time of day the USER wrote counts as naming a meal, because they said it: " +
          "morning is breakfast, afternoon is lunch, evening is snack, night is dinner. " +
          "null when the text names no meal at all - then the app uses the clock, which " +
          "is its job and not yours. Never infer a meal from the FOOD: a dosa is not " +
          "breakfast, a biscuit is not a snack. And null here when the message names a " +
          "meal only for SOME items; those go on the items themselves.",
      },
      stated_meal_total: {
        type: ["object", "null"],
        description:
          "ONLY when the user's own text gives nutrition numbers for SEVERAL foods together " +
          "or the whole meal, not for one food: \"lunch was about 650 kcal with 30 g protein (dal, " +
          "rice, bhindi)\". Copy them exactly as written; never estimate, recall " +
          "or complete them - a number they did not write is null (\"the rest carbs\" leaves " +
          "carbs and fat null). Numbers for ONE food go in that item's stated instead. " +
          "Still list every food as its own item. null when they wrote none.",
        properties: {
          kcal: { type: ["number", "null"] },
          protein_g: { type: ["number", "null"] },
          carb_g: { type: ["number", "null"] },
          fat_g: { type: ["number", "null"] },
          fiber_g: { type: ["number", "null"] },
          foods: {
            type: ["array", "null"],
            items: { type: "string" },
            description:
              "When the numbers are for only SOME of the foods in the message (\"280 cals of " +
              "poha + dalia\" among other foods), the names of those items exactly as you " +
              "listed them. null when they are for everything in the message.",
          },
        },
      },
      requests_research: {
        type: "boolean",
        description:
          "TRUE when the user is ACCEPTING an offer to go look the numbers up: \"yes\", " +
          '"yes please", "search for it", "look it up", "check again", "can you verify". ' +
          "Read it against the last thing Drona said in the conversation: if Drona just " +
          "offered to search and the user agreed, this is true. Only ever true when a " +
          "previous meal was given.",
      },
      research_food_names: {
        type: ["array", "null"],
        items: { type: "string" },
        description:
          "With requests_research: the previous lines the user wants looked up, each copied as the " +
          'previous meal spells its food_name. "check the peanuts" sends the peanuts line; a user who ' +
          "calls a line by their own words (said_name) still gets that line's food_name. null or empty " +
          "when they did not single any out (a bare yes, check everything).",
      },
      asks_about_previous: {
        type: "boolean",
        description:
          "TRUE when the text QUESTIONS or CHALLENGES the meal already on screen instead of " +
          'logging or correcting it: "is that right?", "that seems high", "why is it 900 calories?", ' +
          '"are you sure it had 122 g protein?". The user is checking your numbers, not eating. ' +
          "Only ever true when a previous meal was given. Set declined FALSE in this case.",
      },
      corrects_previous: {
        type: "boolean",
        description:
          "TRUE when the text CORRECTS the meal already on screen rather than adding food: " +
          '"make it a small one", "that was 2 not 1", "actually paneer not tofu", "no sugar". ' +
          "FALSE when the user is naming NEW food to add (\"and a dosa\", \"also 2 roti\") or " +
          "logging an unrelated meal. Only ever true when a previous meal was given.",
      },
      removed_food_names: {
        type: ["array", "null"],
        items: { type: "string" },
        description:
          "Foods the user asked to REMOVE from the previous meal. Give the FOOD NAME as the " +
          'previous meal spells it, NOT the whole sentence: for "remove the tofu" send "Tofu", ' +
          'for "I did not have the rice" send "Rice". If the previous line is more specific ' +
          '("Toned Milk") send that. Leave them OUT of items as well. null or empty when ' +
          "nothing was removed. Only ever set when a previous meal was given.",
      },
      items: {
        type: "array",
        description:
          "One entry per distinct food/drink. When corrects_previous is true, list EVERY " +
          "line of the previous meal - the corrected ones AND the untouched ones, copied " +
          "back exactly as they were - because the result replaces the meal wholesale. " +
          "corrects_food_name on every line the correction touched, null on a line you " +
          "are copying back. A line named in removed_food_names is the one exception: " +
          "leave it out entirely.",
        items: {
          type: "object",
          properties: {
            corrects_food_name: {
              type: ["string", "null"],
              description:
                "The food_name of the previous line this entry CORRECTS, copied EXACTLY. " +
                "Set it on every line the correction touched, whichever kind: an EDIT to the " +
                "same food (\"make the poha half a plate\" gives the poha entry \"Poha\", " +
                "its own name) and a SWAP to a different food (\"rice, not poha\" gives the " +
                "rice entry \"Poha\"). null on a line you are copying back untouched, and " +
                "null on a brand new item. This is how the app knows WHICH old line each " +
                "corrected line stands for, even after the food is re-looked-up under " +
                "another name.",
            },
            name: {
              type: "string",
              description:
                'The food\'s COMMON name, spelling corrected: "roasted edamame", not ' +
                '"2 tblspn roasted edameme". No brand, no quantity, no size word.\n' +
                "KEEP every word that changes WHICH PRODUCT it is, even if that makes the " +
                "name longer. These are the product, not decoration:\n" +
                '  fat/grade: "low fat", "full fat", "full cream", "double toned", "toned", ' +
                '"skimmed", "semi skimmed"\n' +
                '  protein/sugar claims: "high protein", "zero sugar", "no added sugar"\n' +
                '  part or variant: "yolk", "white", "whole", "brown", "wholewheat"\n' +
                '  prep when it names a different food: "roasted" vs plain, "boiled" vs raw\n' +
                'So "milky mist low fat paneer" -> "low fat paneer" (NOT "paneer"), and ' +
                '"amul double toned milk" -> "double toned milk" (NOT "milk"). Dropping one ' +
                "of these words searches for a DIFFERENT food and silently logs the wrong " +
                "macros.\n" +
                "DROP only words that leave the product unchanged: fresh, homemade, plain " +
                "(when no roasted/salted variant is meant), and size words (small, medium, " +
                "large) which belong in unit.",
            },
            brand: { type: ["string", "null"], description: "Brand if the text names one." },
            quantity: { type: "number", description: "How many of unit, e.g. 2 for '2 rotis'. 1 if unstated." },
            unit: {
              type: "string",
              description:
                'The unit as the user gave it: "g", "ml", "tbsp", "tsp", "cup", "roti", ' +
                '"katori", "glass", "scoop", "piece"... "serving" when unstated.',
            },
            prep: {
              type: ["string", "null"],
              description:
                'Preparation state the text implies: "roasted", "fried", "cooked", "raw", ' +
                "etc. null when unstated.",
            },
            stated: {
              type: ["object", "null"],
              description:
                "ONLY when the user's own text gives nutrition numbers for THIS food (a label " +
                'they read out, or their own tracking: "per 100 g: 130 kcal, 22.5 g protein"). ' +
                "Copy them exactly as written; never estimate, recall or complete them - a " +
                "number they did not write is null. Omit or null when they wrote none.",
              properties: {
                basis: {
                  type: "string",
                  enum: ["per_100g", "per_100ml", "per_serving", "total"],
                  description: "What the numbers are for: per 100 g, per 100 ml, per one serving " +
                    "(serving_g grams), or the total for this line (\"a bowl of upma, around 250 kcal " +
                    "and 6 g protein\" is a total, with or without a weight).",
                },
                serving_g: { type: ["number", "null"], description: "Grams in that serving, when the text says it." },
                kcal: { type: ["number", "null"] },
                protein_g: { type: ["number", "null"] },
                carb_g: { type: ["number", "null"] },
                fat_g: { type: ["number", "null"] },
                fiber_g: { type: ["number", "null"] },
              },
            },
            typed_weight: {
              type: ["object", "null"],
              description:
                "ONLY when the unit is a count or measure (slice, piece, roti, cup...) AND the " +
                "user's text gives a weight in g or ml for that amount: \"2 slices (~50 g)\" is " +
                "grams 50, per total; \"2 slices, 25 g each\" is grams 25, per each. Copy the " +
                "number as written; do not multiply it. This is the weight they ate, not the " +
                "pack's serving size. null when they wrote no weight for it, and null when the " +
                "unit is already g or ml.",
              properties: {
                grams: { type: "number", description: "The weight as written, in g or ml." },
                per: {
                  type: "string",
                  enum: ["total", "each"],
                  description: "total: the weight of the whole amount. each: the weight of one piece.",
                },
              },
            },
            meal: {
              type: ["string", "null"],
              enum: ["breakfast", "lunch", "dinner", "snack", null],
              description:
                "The meal the text ties to THIS item, when one message covers several meals: " +
                '"2 eggs for breakfast, dal chawal at lunch, oreos in snacks" gives eggs ' +
                "breakfast, dal lunch, oreos snack.\n" +
                "A time of day the USER wrote counts, because they said it: " +
                'morning is breakfast, afternoon is lunch, evening is snack, night is dinner. ' +
                'So "poha for breakfast, rajma at lunch, a banana in the evening" gives the ' +
                'banana snack - NOT breakfast, and not whatever the clock says.\n' +
                "null when the text ties no meal to THIS item, and null when the message " +
                "names ONE meal for everything (that goes in meal_type_from_text instead). " +
                "Never infer a meal from the FOOD itself.",
            },
            saved_meal: {
              type: ["string", "null"],
              description:
                "Only when a <saved_meals> list follows the message: the EXACT name from that " +
                "list when this item IS one of the user's saved meals as a WHOLE - they say its " +
                'name, a dish name for it ("the oat meal" for a saved "Oats with milk"), or ' +
                '"my usual" for it. Then name/quantity/unit are the saved meal and how many servings.\n' +
                'null when they name a single food that is only PART of a saved meal: "oats" or ' +
                '"my oats" is oats, not a saved "Oats with milk". null for anything not on the ' +
                "list, and whenever there is no list.",
            },
          },
          required: ["name", "quantity", "unit"],
        },
      },
    },
    required: ["declined", "items"],
  },
};

const LOG_MEAL_TOOL = {
  name: PARSE_TERMINAL_TOOL,
  description:
    "Record the parsed meal. Call this EXACTLY ONCE as your final action, after resolving every " +
    "item. Do not describe the meal in text; this tool call is the only thing the app can log.",
  input_schema: {
    type: "object",
    properties: {
      meal_type: {
        type: "string",
        enum: ["breakfast", "lunch", "dinner", "snack"],
        description:
          "Use the meal named in the text if any; otherwise the meal_hint from context.",
      },
      items: {
        type: "array",
        description: "One entry per distinct food in the text.",
        items: {
          type: "object",
          properties: {
            food_id: {
              type: ["string", "null"],
              description:
                "The id of the chosen candidate from search_foods / lookup_packaged_food / " +
                "lookup_fatsecret, copied EXACTLY as given (FatSecret ids look like 'fs:12345'). " +
                "null ONLY for web-sourced or estimated items.",
            },
            food_name: { type: "string", description: "Display name for the log." },
            for_item: {
              type: "string",
              description:
                "Which entry of the input `items` this line answers: that entry's name, copied " +
                "EXACTLY as given, also when food_name corrects its spelling or names the product. " +
                "For a line you keep from the meal already on the card, that line's name on the card.",
            },
            quantity: {
              type: "number",
              description: 'How many serving_labels the user ate: 2 for "2 roti", 150 for "150 g".',
            },
            serving_label: {
              type: "string",
              description:
                'The unit for quantity. If the user gave a weight or volume, use "g" or "ml": ' +
                '"30 g peanuts" is quantity 30, serving_label "g". Otherwise use a serving option ' +
                'from the chosen candidate ("1 scoop (31 g)") or the user\'s own unit ("roti", "katori").',
            },
            grams: {
              type: "number",
              description:
                "TOTAL grams for this line (ml for liquids): quantity times the weight of one " +
                "serving_label. This drives the macro math, so convert carefully.",
            },
            kcal: { type: "number", description: "TOTAL kcal. OMIT for catalog/off items (food_id set) — the app computes them from grams. REQUIRED only for estimate/web items." },
            protein_g: { type: "number", description: "TOTAL protein grams. Omit when food_id is set; required for estimate/web." },
            carb_g: { type: "number", description: "TOTAL carb grams. Omit when food_id is set; required for estimate/web." },
            fat_g: { type: "number", description: "TOTAL fat grams. Omit when food_id is set; required for estimate/web." },
            fiber_g: { type: ["number", "null"], description: "TOTAL fiber grams. Omit when food_id is set." },
            source: {
              type: "string",
              enum: ["catalog", "off", "fatsecret", "web", "estimate"],
              description:
                "catalog = matched via search_foods. off = matched via lookup_packaged_food. " +
                "fatsecret = matched via lookup_fatsecret (its ids start with 'fs:'). " +
                "web = numbers read from a web_search result (cite the label site in assumption). " +
                "estimate = your own knowledge, last resort.",
            },
            assumption: {
              type: ["string", "null"],
              description:
                "Short user-facing note when you guessed a variant or size, in Coach Drona's " +
                'voice, e.g. "Took that as toned milk" or "Assumed a medium katori, 150 g". ' +
                "No em dashes. null when nothing was assumed.",
            },
            confidence: { type: "string", enum: ["high", "medium", "low"] },
          },
          // Macros are intentionally NOT required: for catalog/off items the
          // server recomputes them from grams (verifyItems), so emitting them
          // just burns output tokens (latency). The prompt requires them for
          // estimate/web items, which have no food row to recompute from.
          required: [
            "food_id", "food_name", "for_item", "quantity", "serving_label", "grams",
            "source", "confidence",
          ],
        },
      },
      drona_line: {
        type: "string",
        description:
          "One short sentence from Coach Drona reacting to this meal in the context of the day. " +
          "Protein-first mindset. Plain, direct, no emoji, no em dashes, max ~15 words.",
      },
    },
    required: ["meal_type", "items", "drona_line"],
  },
};

// Basic (non-filtering) variant: the newer web_search versions are
// Opus/Sonnet-only and parse_meal runs on Haiku.
const WEB_SEARCH_TOOL = {
  type: "web_search_20250305",
  name: "web_search",
  max_uses: 2,
};

// Terminal tool for the web label lookup: read the official label and report
// per-100 macros, nothing else.
//
// The hedge this was built for is GONE. Two designs have shipped and been
// removed here, and the history is worth keeping because Super will face the
// same choice:
//   1. 501a614 raced this lookup against decide with a 4s grace window and
//      upgraded estimate lines SERVER-SIDE, before the card ever rendered.
//      Dropped for being SILENT: the user never learned a lookup happened or
//      that their numbers had been swapped.
//   2. abebc86 replaced it with a visible two-phase refine - phase 1 returns a
//      fast card marked with weak lines, the client fires phase 2, numbers get
//      swapped in AFTER the user is already reading them. Being removed by I15
//      for the opposite sin: it mutates a review card while Add is live, so a
//      user can tap Add on 180 kcal and log 240.
// The lesson is not "visible vs silent", it is WHEN: upgrade before render and
// the card is stable, upgrade after and it is not. Super does the lookup inside
// resolve (before decide, before render) AND narrates it with progress events
// plus a verified badge, which is the only combination neither design had.
//
// Today this has exactly one caller: researchPrevious, the user-challenge path.
const WEB_LOOKUP_TOOL = {
  name: "report_labels",
  description:
    "Report the official nutrition-label data you found for each food, exactly once, " +
    "after your web searches. found=false when no trustworthy label surfaced.",
  input_schema: {
    type: "object",
    properties: {
      results: {
        type: "array",
        items: {
          type: "object",
          properties: {
            for_item: { type: "string", description: "The item name EXACTLY as given to you." },
            found: { type: "boolean" },
            per_100: {
              type: ["object", "null"],
              description: "Label macros per 100 g (or 100 ml for liquids). null when not found.",
              properties: {
                kcal: { type: "number" },
                protein_g: { type: "number" },
                carb_g: { type: "number" },
                fat_g: { type: "number" },
                fiber_g: { type: ["number", "null"] },
              },
              required: ["kcal", "protein_g", "carb_g", "fat_g"],
            },
            source_note: {
              type: ["string", "null"],
              description:
                'Short source for the user. For a packaged food name the label ("per the ' +
                'Britannia label"). For a DISH say what it represents ("typical restaurant ' +
                'preparation"), so the user can tell a measured panel from a typical value. ' +
                "No URLs.",
            },
          },
          required: ["for_item", "found"],
        },
      },
    },
    required: ["results"],
  },
};

/**
 * Super's lookup tool. Deliberately NOT report_labels.
 *
 * report_labels answers "what is this food's number?" and its prompt says to
 * pick the most credible source and never average. That is right for the
 * challenge path, where one trustworthy panel settles an argument.
 *
 * Super asks a different question: "who says so, and do they agree?" A row is
 * only verified when two INDEPENDENT sources land within 10% of the number we
 * keep (meetsVerificationBar), and independenceKey identifies a web source by
 * its HOST. So each reading has to arrive separately and carry its url, and a
 * merged best-guess is useless here however credible it is. Two shapes for two
 * questions; folding them together would break one of them.
 *
 * A reading with no url still counts, but every such reading collapses to the
 * same "web:unknown" key, so a model that skips urls cannot manufacture a
 * second source by repeating itself.
 */
const SUPER_LOOKUP_TOOL = {
  name: "report_sources",
  description:
    "Report every nutrition source you found, once, after your searches. One entry per " +
    "SOURCE per food, not one per food: two sites that agree are two entries. " +
    "found=false when nothing trustworthy surfaced for that food.",
  input_schema: {
    type: "object",
    properties: {
      results: {
        type: "array",
        items: {
          type: "object",
          properties: {
            for_item: { type: "string", description: "The item name EXACTLY as given to you." },
            found: { type: "boolean" },
            readings: {
              type: "array",
              description:
                "One entry per source you actually read. Do NOT merge or average them: " +
                "reporting them separately is the whole point, because agreement between " +
                "independent sources is what gets a number trusted.",
              items: {
                type: "object",
                properties: {
                  url: {
                    type: ["string", "null"],
                    description:
                      "Full url of the page you read these numbers from. The site identifies " +
                      "the source, so pages from one site count once however many you read.",
                  },
                  per_100: {
                    type: "object",
                    description:
                      "Macros per 100 g (or 100 ml for liquids) from THIS source. " +
                      "Use null for anything this page does not state. Do NOT write 0 for " +
                      "a value that is simply missing: 0 is a claim that the food contains " +
                      "none, and cooking oil really does have 0 g protein.",
                    properties: {
                      kcal: { type: "number" },
                      // Nullable, and that is the whole fix. These were required
                      // numbers, so a page that printed no protein left the model
                      // no way to say so - it had to write something, and it wrote
                      // 0. Three sources for Cadbury Gems came back [0, 3.6, 0]
                      // where two of the zeros meant "not stated", and the median
                      // dutifully returned 0 g protein for milk chocolate.
                      // A spurious zero can only ever drag a median DOWN, which is
                      // why measured protein leaned low rather than being noisy.
                      protein_g: { type: ["number", "null"] },
                      carb_g: { type: ["number", "null"] },
                      fat_g: { type: ["number", "null"] },
                      fiber_g: { type: ["number", "null"] },
                    },
                    // kcal only. A reading with no energy is not a reading; a
                    // reading with no protein is a reading with no protein.
                    required: ["kcal"],
                  },
                },
                required: ["per_100"],
              },
            },
            serving_label: {
              type: ["string", "null"],
              description:
                'The pack\'s own serving if one is stated, e.g. "1 biscuit (11 g)" or ' +
                '"30 g". null for a dish or when no serving is printed.',
            },
            serving_grams: { type: ["number", "null"], description: "That serving in grams. null when unknown." },
            source_note: {
              type: ["string", "null"],
              description:
                'Short note for the user. For a packaged food name the label ("per the ' +
                'Britannia label"). For a DISH say what it represents ("typical restaurant ' +
                'preparation"), so a measured panel is distinguishable from a typical value.',
            },
          },
          required: ["for_item", "found"],
        },
      },
    },
    required: ["results"],
  },
};

interface WebLabel {
  per_100: { kcal: number; protein_g: number; carb_g: number; fat_g: number; fiber_g: number | null };
  source_note: string | null;
}

// Typo-tolerant word overlap ("edameme" vs "Edamame, cooked"): any pair of
// content words sharing a 4-char prefix. Shared by the prep-state guard and
// the web-label merge.
/**
 * Do two food names refer to the same food?
 *
 * A single shared word is not enough: "milk tea" and "milk coffee" share
 * "milk", and treating that as identity lets one drink take the other's label
 * or mask it as already-covered. Require the names to agree on the whole of
 * the shorter one, so a modifier ("roasted edamame" vs "edamame") still
 * matches while two different foods that merely share an ingredient do not.
 */
/**
 * Read a quantity the model emitted, tolerating a numeric STRING.
 *
 * The schema says `type: "number"`, but a tool schema is advisory: the model
 * does sometimes send "250" instead of 250. The old check was
 * `typeof o.quantity === "number"` with a fallback of 1, so a quoted number
 * did not fail loudly - it silently became ONE. "250ml milk" logged as 1 ml.
 *
 * WHY NOT STRICT TOOL USE (I7): strict is real and does enforce the type, but
 * it requires every property in `required`, so the model must emit all eight
 * extract fields on every call. Measured on Haiku 4.5 over 5 real inputs, twice:
 * output tokens +96% (649 -> 1270) and +572 ms per extract call. Extract is the
 * first thing on the critical path and Fast targets a sub-second first row, so
 * that trade is backwards - it buys a guarantee this function already provides
 * for free. Strict also cannot express our nullable enum
 * (`type: ["string","null"]` + an enum containing null is rejected outright),
 * so adopting it would mean reshaping the schema too.
 *
 * Rejects anything that is not a finite positive number after coercion, and a
 * blank string, which Number() would happily read as 0.
 */
export function coerceQuantity(v: unknown): number {
  const n = typeof v === "number"
    ? v
    : typeof v === "string" && v.trim() !== ""
    ? Number(v.trim())
    : NaN;
  return Number.isFinite(n) && n > 0 ? Math.min(n, 10000) : 1;
}

export function wordsOverlap(a: string, b: string): boolean {
  // Three characters, not four: "tea", "dal" and "egg" are whole foods, and
  // dropping them collapses "milk tea" to "milk", which then matches every
  // milk drink there is.
  const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
  const aw = words(a), bw = words(b);
  if (aw.length === 0 || bw.length === 0) return false;
  const [short, long] = aw.length <= bw.length ? [aw, bw] : [bw, aw];
  // Word-level typo tolerance lives in nearWord (textMatch.ts): proportional
  // Damerau distance, replacing a 4-char shared-prefix rule that merged rival
  // brands (bikano/bikaji, creatine/creatinine) while still missing the
  // commonest Indian food typo (panner/paneer).
  return short.every((x) => long.some((y) => nearWord(x, y)));
}

const WEB_LOOKUP_MAX_TURNS = 4;
const WEB_LOOKUP_TIMEOUT_MS = 20000;
/** The whole second look (webSecondLook), all turns together: the photo read and
 *  the first search already took 10 s or more. */
const WEB_SECOND_LOOK_MS = 20000;

// A bounded mini-loop over server web_search: pause turns resume, and the
// final turn forces report_labels. Used by researchPrevious (the user
// challenge path); the automatic refine that also used it is gone, see I15.
async function runWebLookup(
  deps: ParseMealDeps,
  items: ExtractedItem[],
  onUsage: (data: any) => void,
  onCall: () => void,
): Promise<Map<string, WebLabel> | null> {
  const webDeps = { ...deps, timeoutMs: Math.min(deps.timeoutMs, WEB_LOOKUP_TIMEOUT_MS) };
  // TWO SHAPES, because a label-only lookup is useless on exactly the foods the
  // catalog misses most. Measured 2026-08-23: 7 of 33 common Indian dishes have
  // no catalog row, and a dish has no brand, no official panel and no label
  // listing - so the old prompt searched for a label that cannot exist and
  // correctly reported nothing. A user tapping Double-check on "chole bhature"
  // got a dead end (verified: web_search_requests 1, found 0).
  const system =
    "You look up nutrition numbers for foods a fitness app could not find in its catalog. " +
    "For EACH item, run ONE web search, then call report_labels exactly once with per-100 " +
    "macros for everything you found. Two kinds of food, and you must tell them apart:\n" +
    'PACKAGED OR BRANDED (a product with a wrapper): search the official label ' +
    '("<brand> <product> nutrition facts per 100g") and read numbers ONLY from the ' +
    "brand's own site or a reputable label listing. source_note names the label.\n" +
    "A DISH (cooked food with no wrapper: chole bhature, paneer bhurji, misal pav, a " +
    "restaurant plate): there is no label and you must not wait for one. Search a " +
    "reputable nutrition source for a TYPICAL preparation and report that, with " +
    'source_note saying so plainly, e.g. "typical restaurant preparation". ' +
    "Prefer nutrition databases and published analyses over a random blog.\n" +
    "Report nothing for an item only when you genuinely found nothing usable. Never " +
    "invent numbers, and never average wildly disagreeing sources - pick the most " +
    "credible one. Speed matters: no extra searches, no prose.";
  const conversation: AnthropicMsg[] = [{
    role: "user",
    content: JSON.stringify(items.map((i) => ({ name: i.name, ...(i.brand ? { brand: i.brand } : {}) }))),
  }];

  for (let turn = 0; turn < WEB_LOOKUP_MAX_TURNS; turn++) {
    const lastTurn = turn === WEB_LOOKUP_MAX_TURNS - 1;
    const result = await callAnthropicOnce(webDeps, {
      model: deps.model,
      // 5000 like the rest of the parse path: report_labels answers for every
      // item at once, so its output grows with the item count and the ceiling
      // is now 50, not 12.
      max_tokens: EXTRACT_MAX_TOKENS_FAST,
      system,
      tools: [WEB_SEARCH_TOOL, WEB_LOOKUP_TOOL],
      messages: conversation,
      ...(lastTurn ? { tool_choice: { type: "tool", name: "report_labels" } } : {}),
    }, "web_label");
    if (!result.ok) {
      deps.log?.(`[parse_meal] web lookup failed: ${result.status}`);
      return null;
    }
    onCall();
    onUsage(result.data);
    const blocks: Array<Record<string, any>> = result.data.content ?? [];

    if (result.data.stop_reason === "pause_turn") {
      conversation.push({ role: "assistant", content: blocks });
      continue;
    }
    const report = blocks.find((b) => b.type === "tool_use" && b.name === "report_labels");
    if (!report) {
      conversation.push({ role: "assistant", content: blocks });
      conversation.push({ role: "user", content: "Call report_labels now with what you have." });
      continue;
    }
    const out = new Map<string, WebLabel>();
    const results = (report.input as Record<string, unknown>)?.results;
    for (const r of Array.isArray(results) ? results : []) {
      const o = r as Record<string, any>;
      const p = o.per_100;
      if (o.found !== true || !p || typeof o.for_item !== "string") continue;
      const nums = [p.kcal, p.protein_g, p.carb_g, p.fat_g];
      if (!nums.every((n: unknown) => typeof n === "number" && Number.isFinite(n) && (n as number) >= 0)) continue;
      out.set(o.for_item, {
        per_100: {
          kcal: p.kcal, protein_g: p.protein_g, carb_g: p.carb_g, fat_g: p.fat_g,
          // Merging happens after sanitizeItems, so a negative fiber value
          // here would reach the result unclamped.
          fiber_g: typeof p.fiber_g === "number" && Number.isFinite(p.fiber_g) && p.fiber_g >= 0 ? p.fiber_g : null,
        },
        source_note: typeof o.source_note === "string" && o.source_note.trim()
          ? scrubDashes(o.source_note).slice(0, 80)
          : null,
      });
    }
    return out.size > 0 ? out : null;
  }
  return null;
}

/** What Super learned about one food: every reading, plus the pack's own
 *  serving when it states one. */
export interface SuperFinding {
  readings: SourceReading[];
  serving_label: string | null;
  serving_grams: number | null;
  /** The reader's count and piece word for that serving (Exa path). */
  serving_count?: number | null;
  serving_unit?: string | null;
  source_note: string | null;
  /** Brand the pages printed, when the line's words name it (Exa path). */
  brand?: string | null;
}

/**
 * Super's web lookup: same bounded loop as runWebLookup, different question.
 *
 * Asks for every source separately rather than one settled answer, because
 * verification is agreement BETWEEN sources and a merged number has already
 * thrown that away. Shares WEB_SEARCH_TOOL's max_uses cap and the pause-turn
 * handling, both of which are load-bearing and already proven on the challenge
 * path.
 */
/** Which provider a url actually is. FatSecret and Open Food Facts are named
 *  because independenceKey treats them differently from an anonymous site:
 *  FatSecret can never verify a row (their terms), and all OFF pages are one
 *  source however many are read. Anything else is an ordinary web source. */
function providerFromRef(ref: string | null): "web" | "fatsecret" | "off" {
  if (!ref) return "web";
  let host = "";
  try {
    host = new URL(ref).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "web";
  }
  if (host === "fatsecret.com" || host.endsWith(".fatsecret.com") || /(^|\.)fatsecret\.[a-z.]+$/.test(host)) {
    return "fatsecret";
  }
  if (host === "openfoodfacts.org" || host.endsWith(".openfoodfacts.org")) return "off";
  return "web";
}

/**
 * One entry of the model's report_sources output -> a SourceReading, or null if
 * it is not a reading at all.
 *
 * Exported and pure ONLY so it can be tested. It used to be an inline block
 * inside runSuperLookup, which calls the network, so nothing could reach it -
 * and that is how it came to hold a bug that the aggregator's own test suite
 * was written to prevent. reconcileReadings was extracted for exactly this
 * reason a day earlier; this is the other half of the same lesson.
 */
export function parseReading(raw: unknown): SourceReading | null {
  const r = raw as Record<string, any> | null;
  const p = r?.per_100;
  if (!p) return null;
  const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  // kcal ALONE is enough to keep a reading. Measured on the canonical case:
  // the model returned the right answer (190 kcal for Milky Mist low fat
  // paneer) with protein/carb/fat null, and requiring all four threw the
  // whole finding away. Verification is kcal-based (meetsVerificationBar
  // takes one number), so a kcal-only reading is real evidence; the stored
  // macros come from whichever readings carry them.
  if (!ok(p.kcal)) return null;
  const ref = typeof r?.url === "string" && r.url.trim() ? r.url.trim().slice(0, 500) : null;
  return {
    // Classify by HOST, never blanket "web". A fatsecret.co.in page is a
    // FatSecret reading, and independenceKey excludes FatSecret outright -
    // their terms do not allow replicating the database, and 7d would
    // otherwise promote a row into our catalog on their evidence alone.
    // Labelling it "web" would have quietly walked through that line.
    source: providerFromRef(ref),
    ref,
    per_100: {
      kcal: p.kcal,
      // null, NOT 0, and the distinction is the whole point of the schema being
      // nullable. `0` is a claim that the food contains none of this macro;
      // null is "the page did not say". Coercing to 0 here undid the nullable
      // schema four lines after declaring it, and left reconcileReadings unable
      // to tell the two apart - so a PARTIAL panel (carbs and fat stated,
      // protein omitted) passed the no-panel drop on its carbs and then voted a
      // fake 0 into the protein median. That is the Cadbury Gems failure
      // surviving in the one shape the earlier fix did not cover. fiber_g was
      // already right, which is what made the inconsistency easy to miss.
      protein_g: ok(p.protein_g) ? p.protein_g : null,
      carb_g: ok(p.carb_g) ? p.carb_g : null,
      fat_g: ok(p.fat_g) ? p.fat_g : null,
      fiber_g: ok(p.fiber_g) ? p.fiber_g : null,
    },
  };
}

export async function runSuperLookup(
  deps: ParseMealDeps,
  items: ExtractedItem[],
  onUsage: (data: any) => void,
  onCall: () => void,
  /** The foods are products read off a pack: a similar product or a typical
   *  figure must not be saved under the brand's name. */
  opts: { exactProduct?: boolean } = {},
): Promise<Map<string, SuperFinding> | null> {
  const webDeps = { ...deps, timeoutMs: Math.min(deps.timeoutMs, WEB_LOOKUP_TIMEOUT_MS) };
  const system =
    "You verify nutrition numbers for a fitness app. For EACH food, find TWO OR MORE " +
    "INDEPENDENT sources, then call report_sources exactly once.\n" +
    "Independent means different sites. Two pages of one site are ONE source, so a " +
    "second page there is wasted effort. Report each source as its own reading with " +
    "the url you read it from. Do NOT merge, average or pick between them: whether " +
    "they agree is the app's decision, not yours, and it cannot be made from a " +
    "number you already blended.\n" +
    'PACKAGED OR BRANDED: prefer the brand\'s own panel, then reputable label ' +
    "listings. Record the pack's stated serving when it prints one.\n" +
    "A DISH (no wrapper: chole bhature, paneer bhurji, a restaurant plate): there is " +
    "no label and you must not wait for one. Use reputable nutrition databases or " +
    'published analyses for a TYPICAL preparation, and say so in source_note.\n' +
    "Give ALL FOUR of kcal, protein_g, carb_g and fat_g for every reading. A panel " +
    "that lists energy without macros is half a row and the app cannot log it, so " +
    "read the full panel or find a source that shows one.\n" +
    "FatSecret pages do not count toward agreement, so a FatSecret listing alone " +
    "leaves a food unconfirmed. Report it if it is what you have, but look for a " +
    "brand site or another database as well.\n" +
    "Report a food as found=false when nothing trustworthy surfaced. One source is " +
    "still worth reporting: the app decides what one source is worth. Never invent a " +
    "url and never invent numbers. Speed matters: no prose." +
    (opts.exactProduct
      ? "\nEach food here is a product whose brand was read from its pack. Report only pages about " +
        "that same product of that same brand. A different product of the brand, the same food from " +
        "another brand, or a typical figure is found=false."
      : "");
  const conversation: AnthropicMsg[] = [{
    role: "user",
    content: JSON.stringify(items.map((i) => ({ name: i.name, ...(i.brand ? { brand: i.brand } : {}) }))),
  }];

  for (let turn = 0; turn < WEB_LOOKUP_MAX_TURNS; turn++) {
    const lastTurn = turn === WEB_LOOKUP_MAX_TURNS - 1;
    const result = await callAnthropicOnce(webDeps, {
      model: deps.model,
      // Same reasoning as the label lookup above: report_sources covers every
      // item in one call, and an item now carries per-source readings.
      max_tokens: EXTRACT_MAX_TOKENS_FAST,
      system,
      tools: [WEB_SEARCH_TOOL, SUPER_LOOKUP_TOOL],
      messages: conversation,
      ...(lastTurn ? { tool_choice: { type: "tool", name: "report_sources" } } : {}),
    }, "web_sources");
    if (!result.ok) {
      deps.log?.(`[parse_meal] super lookup failed: ${result.status}`);
      return null;
    }
    onCall();
    onUsage(result.data);
    const blocks: Array<Record<string, any>> = result.data.content ?? [];
    if (result.data.stop_reason === "pause_turn") {
      conversation.push({ role: "assistant", content: blocks });
      continue;
    }
    const report = blocks.find((b) => b.type === "tool_use" && b.name === "report_sources");
    if (!report) {
      conversation.push({ role: "assistant", content: blocks });
      conversation.push({ role: "user", content: "Call report_sources now with what you have." });
      continue;
    }
    const out = new Map<string, SuperFinding>();
    const results = (report.input as Record<string, unknown>)?.results;
    for (const r of Array.isArray(results) ? results : []) {
      const o = r as Record<string, any>;
      if (o.found !== true || typeof o.for_item !== "string") continue;
      const readings: SourceReading[] = [];
      for (const raw of Array.isArray(o.readings) ? o.readings : []) {
        const parsed = parseReading(raw);
        if (parsed) readings.push(parsed);
      }
      if (readings.length === 0) continue;
      const grams = typeof o.serving_grams === "number" && Number.isFinite(o.serving_grams) &&
          o.serving_grams > 0 && o.serving_grams <= 5000
        ? o.serving_grams
        : null;
      out.set(o.for_item, {
        readings,
        serving_label: typeof o.serving_label === "string" && o.serving_label.trim()
          ? o.serving_label.trim().slice(0, 60)
          : null,
        serving_grams: grams,
        source_note: typeof o.source_note === "string" && o.source_note.trim()
          ? scrubDashes(o.source_note).slice(0, 80)
          : null,
      });
    }
    return out.size > 0 ? out : null;
  }
  return null;
}

// ── Prompt ──────────────────────────────────────────────────────────────────

const HOUR_TO_MEAL: Array<[number, number, MealType]> = [
  [5, 11, "breakfast"],
  [11, 16, "lunch"],
  [16, 19, "snack"],
  [19, 29, "dinner"], // wraps past midnight; hours 0-5 also read as dinner
];

export function mealForHour(hour: number | null): MealType {
  if (hour === null || !Number.isFinite(hour)) return "snack";
  const h = ((hour % 24) + 24) % 24;
  const probe = h < 5 ? h + 24 : h;
  for (const [from, to, meal] of HOUR_TO_MEAL) {
    if (probe >= from && probe < to) return meal;
  }
  return "snack";
}

/**
 * Stamp every line with the diary section it belongs in - ONCE, here, before a
 * result leaves runParseMeal - so "2 eggs for breakfast, dal chawal at lunch"
 * lands in two sections instead of collapsing into one (plan I8).
 *
 * Lines are built in a dozen places (fast fill, the fallback, decide, the
 * correction paths, research) and none of them knows the meal, so this runs at
 * the return sites rather than in every constructor. The meal for a line is,
 * in order: the meal extraction tied to THAT item, then the meal the line
 * already carries (a corrected previous line keeps its section), then the
 * meal-level default the caller computed exactly as before. A message that
 * names no per-item meal therefore comes out byte-for-byte as it did before
 * this existed - the common case does not change shape.
 *
 * PRECEDENCE, highest first: the meal the text tied to THIS item, then the meal
 * the text named for the whole message, then the section the line is already in
 * (a corrected line stays put), then the hint or the clock. Explicit sits above
 * carried on purpose - "that was lunch" must move a breakfast line - while the
 * clock sits below it, so 9pm never drags a breakfast line into dinner.
 *
 * Matching a final line back to its extracted item goes by name overlap first
 * (decide renames lines to the catalog row's display name, so "cheese slice"
 * has to find "Amul Cheese slices"), then by position when the counts still
 * line up, and a line that matches nothing takes the default rather than a
 * neighbour's meal. Each extracted item is used at most once so two "roti"
 * lines cannot both claim the same breakfast tag.
 */
export function assignItemMeals(
  items: ParsedItem[],
  extracted: ExtractedItem[],
  meals: {
    /** The meal the TEXT named for the whole message (meal_type_from_text).
     *  Beats a section the line is already in, because the user just said it:
     *  "that was lunch" on a breakfast line has to move the line, and an
     *  earlier version lost that - it kept the carried breakfast because
     *  carried-beats-default was written before an explicit meal was told
     *  apart from a clock guess. */
    explicit: MealType | null;
    /** meal_hint, else the hour. A guess, so it loses to a carried section. */
    fallback: MealType;
    /** The section a line of the PREVIOUS meal is in, by its food_name.
     *  A correction that goes through decide does not carry meal_type on the
     *  line at all - sanitizeItems rebuilds every line from the tool's output,
     *  which has no such field - so without this a full-day log collapses into
     *  one section the moment the user corrects anything. The extracted item's
     *  correctsFoodName is the handle back to the line it replaces. */
    carriedFor?: (foodName: string, idx?: number) => MealType | undefined;
  },
): ParsedItem[] {
  const { explicit, fallback, carriedFor } = meals;
  // BEST match, not first match. Taking the first overlapping name let a
  // generic line steal a specific one's entry: for lines ["Dal", "Dal makhani"]
  // against extracted ["dal makhani" (lunch), "dal" (dinner)], "Dal" overlaps
  // "dal makhani" and claimed it, leaving "Dal makhani" the leftover "dal" -
  // both meals wrong, and swapped rather than merely missing. So every pair is
  // scored and the strongest assignments are made first, which pins the exact
  // pair before the loose one can take it.
  const norm = (x: string) => x.trim().toLowerCase().replace(/\s+/g, " ");
  const score = (it: ParsedItem, e: ExtractedItem): number => {
    const withBrand = e.brand ? `${e.brand} ${e.name}` : e.name;
    const a = norm(it.food_name);
    if (a === norm(withBrand) || a === norm(e.name)) return 3;      // same name
    if (a.includes(norm(e.name)) || norm(e.name).includes(a)) return 2;  // one contains the other
    if (wordsOverlap(it.food_name, withBrand) || wordsOverlap(it.food_name, e.name)) return 1;
    return 0;
  };
  const pairs: { i: number; e: number; s: number }[] = [];
  items.forEach((it, i) =>
    extracted.forEach((e, ei) => {
      const s = score(it, e);
      if (s > 0) pairs.push({ i, e: ei, s });
    })
  );
  // Strongest first; ties keep source order so the result stays deterministic.
  pairs.sort((x, y) => y.s - x.s || x.i - y.i || x.e - y.e);
  const matched = new Map<number, ExtractedItem>();
  const used = new Set<number>();
  for (const { i, e } of pairs) {
    if (matched.has(i) || used.has(e)) continue;
    matched.set(i, extracted[e]);
    used.add(e);
  }
  const claim = (_it: ParsedItem, idx: number): ExtractedItem | undefined => {
    const m = matched.get(idx);
    if (m) return m;
    // Nothing overlapped. Position is only meaningful when the two lists are
    // the same length AND that slot was not taken by a name match.
    if (extracted.length === items.length && !used.has(idx)) {
      used.add(idx);
      return extracted[idx];
    }
    return undefined;
  };
  return items.map((it, idx) => {
    const e = claim(it, idx);
    // The section this line is ALREADY in, from the line itself when it kept it
    // (tryFastCorrection) or from the previous meal by name when decide rebuilt
    // it and dropped it.
    // Gating this on correctsFoodName was a bug the moment the extract prompt
    // stopped tagging untouched lines. A line handed back unchanged now carries
    // corrects_food_name: null - which is the SAFER wire shape and the whole
    // point of that change - and this lookup then skipped exactly the lines
    // that most needed it, so an untouched line fell through to the clock and
    // a logged day partly re-sectioned itself. Measured on the eval the same
    // day the prompt changed: khakhara moved from Snacks to Breakfast on a
    // correction that never mentioned it.
    //
    // Ask by whatever name we have, in order of how well it identifies the
    // previous line: the line this entry REPLACES when it says so (a swap
    // renames, so "Muesli" must inherit "Corn Flakes"' section), else the name
    // the model extracted, else the name decide settled on. prevMealByName
    // returns undefined on no match, so a wrong guess costs nothing.
    const carried = it.meal_type ??
      carriedFor?.(e?.correctsFoodName ?? e?.name ?? it.food_name, idx);
    // Per-item beats explicit beats carried beats guess. The middle two are the
    // pair that has to stay in this order: the text saying "lunch" now outranks
    // the section a line was sitting in, while the clock never does.
    return { ...it, meal_type: e?.meal ?? explicit ?? carried ?? fallback };
  });
}

const EXTRACT_CORRECTION_RULES = `

A meal the user just logged may be shown to you as previous_meal (it is on screen, not yet saved). If so, decide what the new text is doing:
- CORRECTION of that meal (set corrects_previous true): it changes a size, amount, or identity of something already there, and names no new food. "make it a small one", "that was 2", "actually paneer not tofu", "no sugar in the tea". List EVERY line of previous_meal - the ones you edited AND the ones you did not touch, copied back exactly as they are.
  corrects_food_name says which lines the correction touched, and which old line each one stands for. Most lines get null.
    corrects_food_name: "X"  - this entry CORRECTS previous line X. Copy X's food_name exactly. An EDIT to the same food carries its own name; a SWAP to a different food carries the OLD food's name.
    corrects_food_name: null - you are copying this line back untouched. This is the common case.
  previous_meal [2 slices brown bread, 1 omelette, 1 glass banana shake], user says "make the omelette 3 eggs" - one line edited, two copied back:
    {"name":"brown bread","quantity":2,"unit":"slice","corrects_food_name":null}
    {"name":"omelette","quantity":3,"unit":"egg","corrects_food_name":"omelette"}
    {"name":"banana shake","quantity":1,"unit":"glass","corrects_food_name":null}
  Same meal, user says "it was muesli, not corn flakes" (previous_meal had corn flakes) - one line swapped:
    {"name":"muesli","quantity":1,"unit":"bowl","corrects_food_name":"corn flakes"}
  Without corrects_food_name on a corrected line the app cannot tell it from a new food, and keeps the old line beside it. With corrects_food_name on an untouched line the app treats a line you did not change as changed.
- ADDITION or a new meal (corrects_previous false): the text names food that is not already in previous_meal. "and a dosa", "also 2 roti". List ONLY the new food; the app keeps the existing lines.
- QUESTION about that meal (set asks_about_previous true, declined false, items empty): the user is challenging or checking your numbers rather than eating. "is that correct?", "that seems high", "are you sure it had 122 g protein?". Never treat this as non-food chatter: the app answers it with the real numbers.
- QUESTION THAT ALSO STATES THE FIX ("that seems high, make it 100g", "is that right? it was a small one"): set corrects_previous TRUE and list the corrected items as well. The user told you the answer; do not just agree with them and change nothing.
- REMOVAL ("remove the tofu", "drop the milk", "I did not have the rice", "scratch the dosa"): put the line's name in removed_food_names, copied as the previous meal spells it, and LEAVE IT OUT of items. Set corrects_previous true. Listing it in items keeps it in the log, which is the opposite of what was asked.
- ACCEPTING A LOOKUP (set requests_research true, declined false, items empty): Drona offered to search for the real label and the user said yes. Judge this from recent_turns, not the words alone: a bare "yes" or "please" right after that offer is an acceptance. When the user names which lines to check ("look up the peanuts", "check the bar"), put those lines' food_names in research_food_names; the app looks up only those.
When in doubt between correction and addition, prefer addition: adding a wrong item is easier for the user to spot and fix than silently rewriting what they already checked.`;

/**
 * Fast mode's naming call, which also carries the model's own numbers.
 *
 * Measured 2026-08-27: requiring these fields costs +658ms and roughly doubles
 * output tokens, so ONLY fast pays it - Smart keeps the lean tool and lets
 * decide handle the fallback. The win is that a separate estimate call cannot
 * start until the names exist, i.e. a full extra round trip (~1.2s); fused is
 * about half that, and the estimate is already in hand when the accept gate
 * rejects a row.
 *
 * v2: the est_ fields are TOTALS for the line, not per-100 x grams. Measured
 * 2026-08-30 with the catalog stripped away: the model's per-piece GRAM
 * knowledge is 2-5x high (6 cashews -> 42 g against a true 9; 20 cashews ->
 * 160 g, so the multiplication was fine and the piece weight was not), while
 * calorie-per-serving knowledge is what its training data actually contains.
 * Asking for kcal directly removes the weakest number from the chain;
 * est_total_g survives as a display label and never feeds the macro math.
 */
/**
 * The label chain: the model RECALLS the pack's printed facts, the CODE does
 * the arithmetic.
 *
 * Measured with the catalog stripped away, the model's one-shot guess at
 * "grams for N pieces" runs 1.5-5x high, while its recall of literal label
 * text ("per serving 30 g, about 4 pieces, 160 kcal") is what its training
 * data actually contains. So the tool asks for the label as three separate
 * facts and this function derives the line from them:
 *
 *   one piece = serving_g / pieces;  total = count x one piece
 *
 * kcal and macros scale TOGETHER by the same ratio, so checkAtwater still
 * holds afterwards; the ratio is clamped so one mis-recalled label cannot
 * swing a line 20x. A stated mass ("100g soya chunks") bypasses the chain
 * entirely - the user's own number always wins.
 */
/** Units the label chain must never touch: household measures and pack-level
 *  units, where "pieces per serving" is meaningless or the label's serving
 *  basis (often DRY weight) does not describe what is in the bowl. */
const NON_PIECE_UNITS = new Set([
  "cup", "cups", "katori", "katoris", "glass", "glasses", "bowl", "bowls",
  "plate", "plates", "tbsp", "tsp", "tablespoon", "tablespoons", "teaspoon",
  "teaspoons", "spoon", "spoons", "scoop", "scoops", "mug", "mugs", "shot",
  "shots", "packet", "packets", "pack", "packs", "bottle", "bottles", "can",
  "cans", "ladle", "ladles", "handful", "handfuls",
]);

export function applyLabelChain(
  quantity: number,
  unit: string,
  est: { kcal: number; protein_g: number; carb_g: number; fat_g: number; total_g: number },
  label: { applies: unknown; serving_g: unknown; serving_kcal: unknown; pieces: unknown },
): { est: { kcal: number; protein_g: number; carb_g: number; fat_g: number; total_g: number }; applied: boolean } {
  // The MODEL's own judgment gates everything: it knows cooked rice is not the
  // rice on the pack's label, and that homemade food has no label at all. The
  // unit blacklist below stays as the code-side backstop - both must agree.
  if (label.applies !== true) return { est, applied: false };
  const num = (v: unknown, lo: number, hi: number): number | null =>
    typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : null;
  const u = unit.trim().toLowerCase();
  // The chain's premise is PIECES: count x (serving grams / pieces per
  // serving). A stated mass wins outright, and a household measure must never
  // enter it - measured on the eval the first version fired for "1 cup cooked
  // rice" and answered with the pack's DRY 30 g serving, and for "1 packet
  // maggi" where "pieces" means nothing. Those units already have their own
  // resolution paths; the chain is only for counted pieces.
  if (MASS_UNITS.has(u) || NON_PIECE_UNITS.has(u)) return { est, applied: false };
  const servingG = num(label.serving_g, 1, 1000);
  const pieces = num(label.pieces, 0.25, 100);
  if (servingG === null || pieces === null) return { est, applied: false };
  const perPieceG = servingG / pieces;
  if (!(perPieceG >= 0.3 && perPieceG <= 500)) return { est, applied: false };
  const qty = quantity > 0 ? quantity : 1;
  const total_g = Math.min(qty * perPieceG, 5000);
  const servingKcal = num(label.serving_kcal, 1, 2000);
  let { kcal, protein_g, carb_g, fat_g } = est;
  if (servingKcal !== null) {
    const derivedKcal = (qty * servingKcal) / pieces;
    if (kcal > 0) {
      const ratio = Math.min(Math.max(derivedKcal / kcal, 0.2), 5);
      kcal *= ratio; protein_g *= ratio; carb_g *= ratio; fat_g *= ratio;
    } else if (protein_g + carb_g + fat_g > 0) {
      // kcal 0 with real macros: there is no ratio to scale by, and setting
      // kcal alone would leave the line disagreeing with its own macros (and
      // failing checkAtwater downstream). Scale the macros to the label's
      // energy split instead, so the two still describe one food.
      const atwater = 4 * protein_g + 4 * carb_g + 9 * fat_g;
      const ratio = Math.min(Math.max(derivedKcal / atwater, 0.2), 5);
      protein_g *= ratio; carb_g *= ratio; fat_g *= ratio;
      kcal = derivedKcal;
    } else {
      kcal = derivedKcal;
    }
  }
  return { est: { kcal, protein_g, carb_g, fat_g, total_g }, applied: true };
}

type LineEst = { kcal: number; protein_g: number; carb_g: number; fat_g: number; total_g: number };

/**
 * Quick's estimate for one line, with the user's own data first. The label
 * chain is for a pack label the model RECALLS, so it runs only when the user
 * gave neither a weight nor numbers: a real log put "2 slices (~50 g)" in
 * label_serving_g with 1 piece per serving, and the chain made it 100 g
 * (2026-11-15). A typed weight then sets the line's grams, and the model's
 * kcal and macros move with it at the model's own density.
 */
export function lineEstimate(
  quantity: number,
  unit: string,
  rawEst: LineEst | null,
  label: { applies: unknown; serving_g: unknown; serving_kcal: unknown; pieces: unknown },
  typedGrams: number | null,
  stated: unknown,
): { est: LineEst | null; chained: boolean } {
  if (!rawEst) return { est: null, chained: false };
  if (!typedGrams && !stated) {
    const c = applyLabelChain(quantity, unit, rawEst, label);
    return { est: c.est, chained: c.applied };
  }
  if (!typedGrams || Math.abs(rawEst.total_g - typedGrams) < 0.05) return { est: rawEst, chained: false };
  const f = typedGrams / rawEst.total_g;
  return {
    est: {
      kcal: rawEst.kcal * f,
      protein_g: rawEst.protein_g * f,
      carb_g: rawEst.carb_g * f,
      fat_g: rawEst.fat_g * f,
      total_g: typedGrams,
    },
    chained: false,
  };
}

/** Test hooks: the extract forms as sent. */
export const EXTRACT_TOOL_FOR_TEST = EXTRACT_TOOL;

const FAST_EXTRACT_TOOL = (() => {
  const t = JSON.parse(JSON.stringify(EXTRACT_TOOL));
  // Its own name: the schema is different enough that calling it extract_meal
  // would be a lie in every trace.
  t.name = "estimate_meal";
  const item = t.input_schema.properties.items.items;

  // Fast mode only ever runs when there is NO previous meal (see `fastMode`
  // below), and every one of these fields is documented as "only ever true when
  // a previous meal was given". Leaving them in the schema asks Haiku to
  // consider, and often emit, five fields whose answer is fixed. Latency here is
  // output tokens, so a field the model cannot need is pure delay.
  for (const dead of ["requests_research", "research_food_names", "asks_about_previous", "corrects_previous", "removed_food_names", "rejects_saved"]) {
    delete t.input_schema.properties[dead];
  }
  delete item.properties.corrects_food_name;

  // The inherited items description spends ~50 words on corrects_previous and
  // removed_food_names - both deleted above. Instructions about fields that do
  // not exist are budget spent teaching nothing.
  t.input_schema.properties.items.description = "One entry per distinct food or drink the user ate.";

  t.description = "Log the user's meal. name/quantity/unit/prep mirror what the text says. " +
    "The est_ fields are yours to estimate - TOTALS for the line as eaten - " +
    "and nothing downstream will correct them.";

  Object.assign(item.properties, {
    // Recall fields come BEFORE the est_ totals on purpose: generation is
    // sequential, so the model writes the label facts down first and the
    // totals it then emits already agree with them - and applyLabelChain
    // re-derives the line from these in code regardless.
    label_applies: {
      type: "boolean",
      description: "true ONLY when this is a branded packaged item eaten AS-IS from the pack, in the form the label describes. false when the food is unpackaged or homemade, and false when a packaged item was PREPARED after opening (cooked, soaked, fried) - the label describes what is in the pack, not the dish made from it.",
    },
    label_serving_g: {
      type: ["number", "null"],
      description: "Only when label_applies is true: the serving size printed on the pack's nutrition label, in g or ml, as you recall it. null otherwise, and null when you cannot recall the label.",
    },
    label_serving_kcal: {
      type: ["number", "null"],
      description: "kcal the label states FOR THAT SERVING - never per 100 g. null when unknown.",
    },
    label_pieces_per_serving: {
      type: ["number", "null"],
      description: "How many pieces make up that printed serving (biscuits, wafers, slices). null when the food is not eaten in pieces or you cannot recall the count.",
    },
    est_kcal: {
      type: "number",
      description: "TOTAL kcal for this line as eaten: the serving applied, the count multiplied in. Never per-100, never per piece.",
    },
    est_protein_g: { type: "number", description: "TOTAL protein grams for the line." },
    est_carb_g: { type: "number", description: "TOTAL carb grams for the line." },
    est_fat_g: { type: "number", description: "TOTAL fat grams for the line." },
    est_total_g: {
      type: "number",
      description: "Grams (or ml) the whole line comes to. Display only - it labels the entry and never feeds the calorie math - but still your honest best guess.",
    },
  });
  item.required = [
    ...item.required,
    // Required, so the model answers it (null or a weight) instead of skipping
    // an optional field: measured skipped on the real "2 slices (~50 g)" log.
    "typed_weight",
    "label_applies", "label_serving_g", "label_serving_kcal", "label_pieces_per_serving",
    "est_kcal", "est_protein_g", "est_carb_g", "est_fat_g", "est_total_g",
  ];
  return t;
})();
export const FAST_EXTRACT_TOOL_FOR_TEST = FAST_EXTRACT_TOOL;

/** Auto: does this line take the Precise path? The brand the Quick call
 *  already returns is the whole test. Not label_applies: that is false for a
 *  packaged food that was cooked (Maggi), which still has a brand. */
export function isBrandedLine(it: { brand?: string | null }): boolean {
  return !!it.brand?.trim();
}

/** Auto: a branded line as it is looked up. The Quick call adds a preparation
 *  nobody wrote ("maggi" comes back "cooked"), and the lookup then finds a
 *  cooked dish while the weight is the dry pack's: 122 kcal for a 300 kcal
 *  packet. The label is for the pack, so only a preparation in the user's own
 *  words stays. Plain foods keep theirs: "cooked" is what makes rice 130. */
export function asOnThePack<T extends { prep?: string | null }>(it: T, userWords: string): T {
  const prep = it.prep?.trim().toLowerCase();
  return !prep || userWords.toLowerCase().includes(prep) ? it : { ...it, prep: null };
}

/** Auto: are the row and the call's own weight for the line about the same form
 *  of the food? A dry pack (384 kcal per 100 g) at a cooked bowl's 300 g made
 *  one packet of Maggi 1152 kcal, and a raw dal row does the same to a katori.
 *  Both sides give kcal per gram, so a big gap says the forms differ. */
export function sameForm(cand: Pick<CandidateFood, "kcal">, est: { kcal: number; total_g: number } | null | undefined): boolean {
  if (!est || !(est.total_g > 0) || !(est.kcal > 0) || !(cand.kcal > 0)) return true;
  const ratio = cand.kcal / (est.kcal * 100 / est.total_g);
  return ratio <= 1.75 && ratio >= 1 / 1.75;
}

/** Auto: is the line's weight in the user's words, not the model's guess? */
const weighed = (it: ExtractedItem): boolean => !!it.typedGrams || MASS_UNITS.has(it.unit.trim().toLowerCase());

/** Auto: a confirmed row (cache, web, our own) at the amount the user said, or
 *  null when there is no weight to scale it by. A typed weight first, then the
 *  row's own serving, then the Quick call's weight for the line. No decide
 *  call. The caller runs the usual guards, so food_name is the user's words. */
export function rowQuickItem(cand: CandidateFood, it: ExtractedItem): ParsedItem | null {
  if (!cand.food_id) return null;
  const qty = it.quantity > 0 ? it.quantity : 1;
  const mass = MASS_UNITS.has(it.unit.trim().toLowerCase());
  const per1 = mass || it.typedGrams ? null : gramsPerUnit(it.unit, cand);
  const measured = mass ? qty : it.typedGrams ? it.typedGrams : per1 ? per1.grams * qty : null;
  // The pack's own serving when its label does not name the user's unit ("1
  // serving (146 g)" for a burger), but only when the call's own weight for the
  // line agrees. "3 crackers" of a 14.4 g serving do not, and keep the estimate.
  const est = it.est?.total_g ?? 0;
  const printed = measured === null && est > 0
    ? cand.servings.find((sv) => sv.grams > 0 && !isBasisServing(sv) && Math.abs(sv.grams * qty - est) <= est * 0.35)
    : undefined;
  const grams = measured ?? (printed ? printed.grams * qty : est || null);
  if (!grams || !(grams > 0) || grams > 5000) return null;
  const f = grams / 100;
  return {
    food_id: cand.food_id,
    food_name: withPrep(foodLabel(it), it.prep),
    quantity: qty,
    serving_label: per1 ? per1.label : it.unit,
    grams: round1(grams),
    kcal: round1(cand.kcal * f),
    protein_g: round1(cand.protein_g * f),
    carb_g: round1(cand.carb_g * f),
    fat_g: round1(cand.fat_g * f),
    fiber_g: cand.fiber_g === null ? null : round1(cand.fiber_g * f),
    source: cand.source,
    assumption: null,
    confidence: measured !== null && cand.verified !== false ? "high" : "medium",
  };
}

/** Auto: the finished lines back in the order the user said them. `slots` has
 *  null where decide was asked; its lines go to the food they stand for, and
 *  one that fits none is kept at the end rather than lost. */
export function mergeAutoLines(
  slots: Array<ParsedItem | null>,
  asked: Array<{ idx: number; resolved: ResolvedItem }>,
  decided: ParsedItem[],
): ParsedItem[] {
  const out = new Map<number, ParsedItem[]>();
  const spare: ParsedItem[] = [];
  const said = (it: ParsedItem) => [it.said_name, it.food_name].filter((x): x is string => !!x);
  for (const it of decided) {
    const fits = asked.filter((a) => said(it).some((n) => wordsOverlap(n, a.resolved.name)));
    const home = fits.find((a) => !out.has(a.idx)) ?? fits[0] ?? asked.find((a) => !out.has(a.idx));
    if (home) out.set(home.idx, [...(out.get(home.idx) ?? []), it]);
    else spare.push(it);
  }
  return [...slots.flatMap((s, idx) => (s ? [s] : out.get(idx) ?? [])), ...spare];
}

/** How many foods one message may log.
 *
 *  This was 12, written when a message was one meal, and it outlived that
 *  assumption exactly the way the 500-character cap did. Full-day logging (I8)
 *  is the feature both limits sit under, and a real day runs past twelve
 *  foods: breakfast, a mid-morning snack, lunch with four or five lines,
 *  something after the gym, dinner. Item thirteen onward was dropped in
 *  silence, one step further down the pipeline than the character cap and with
 *  the same result - a confident parse of part of a day.
 *
 *  50 is Sarthak's call and it is chosen to be past any real day rather than
 *  tight, on the same reasoning as the character cap: tune it down from real
 *  usage later, do not guess it tight now and lose data in the meantime. The
 *  ceiling still exists because an unbounded list is a cost and render hole,
 *  not because anyone should reach 50.
 *
 *  It is a CLAMP, not a promise: the model can still stop early on its own
 *  output budget, which is what the max_tokens figures below are for and what
 *  the `extract_truncated` step reports. */
export const MAX_ITEMS_PER_PARSE = 50;

/** Output budgets for the extract call. Fast items are heavy (est_ totals,
 *  label recall, meal) at ~110 tokens each; Smart items are name/brand/
 *  quantity/unit/prep/meal, about a third of that.
 *
 *  Both are 5000 (Sarthak, with the ceiling above). Smart was 700, sized for
 *  the old 12-item ceiling, and at 50 items that would truncate a long day
 *  mid-JSON - the failure the `extract_truncated` guard was written for. These
 *  are CAPS, not targets: a two-item message emits the same ~200 tokens under
 *  700 or 5000, so nothing routine pays for the headroom. Optimise from real
 *  usage rather than from arithmetic.
 *
 *  6500 since the Haiku 5.5 switch (2026-10-11): it counts the same text as
 *  ~30% more tokens than Haiku 4.5, so 5000 would have been a ~30% tighter cap. */
const EXTRACT_MAX_TOKENS_FAST = 6500;
const EXTRACT_MAX_TOKENS_SMART = 6500;

/** How much of the user's own message reaches the model.
 *
 *  This is an INPUT cap and it was 500, written when a message was one meal.
 *  Full-day logging (I8) made that wrong: a day of food runs past 800
 *  characters, and everything after 500 was dropped on the floor before the
 *  model ever saw it. The user got a confident parse of the first half of
 *  their day and no sign that the rest existed, which is the worst shape a
 *  limit can take. The multi-meal plan assumed this cap was trace-only; it
 *  never was, it sits on the extract message itself.
 *
 *  2000 is chosen to be past any real message rather than to be tight. Input
 *  tokens are ~4 characters each, so this is ~500 tokens, and input is not
 *  what costs latency here - output is (see the budgets above). A cap still
 *  exists because an uncapped field on a public endpoint is a cost hole, not
 *  because 2000 is a number anyone should reach.
 *
 *  When it does bite it is now SAID, via a `user_text_clamped` trace step.
 *  A limit that trims in silence is the bug being fixed; a higher silent
 *  limit would only move it. */
export const USER_TEXT_MAX_CHARS = 2000;

/**
 * A card's history held to `cap` characters by cutting the MIDDLE. The start
 * says what the food is ("3 pooris and chana navratri vaale in lunch") and the
 * end is the newest correction; a plain cut from either side loses one of
 * them. Messages are joined with "; ", oldest first.
 */
export function keepEnds(text: string, cap = USER_TEXT_MAX_CHARS): string {
  const t = text.trim();
  if (t.length <= cap) return t;
  const head = Math.floor(cap * 0.6);
  const tail = cap - head - 5;
  return `${t.slice(0, head)} ... ${t.slice(-tail)}`;
}

/** Trim, then clamp, and report what was lost. `dropped` is characters cut,
 *  0 when the message fitted - the caller uses it to decide whether there is
 *  anything to say. Trimming happens BEFORE measuring so trailing whitespace
 *  can never be what pushes a message over. */
export function clampUserText(raw: string): { text: string; dropped: number } {
  const t = raw.trim();
  if (t.length <= USER_TEXT_MAX_CHARS) return { text: t, dropped: 0 };
  return { text: t.slice(0, USER_TEXT_MAX_CHARS), dropped: t.length - USER_TEXT_MAX_CHARS };
}

const EXTRACT_SYSTEM_HEAD = `You segment free-text food logs for OVERLOAD, a lifting app. Report what the user ate via the extract_meal tool: one item per distinct food or drink, with the quantity and unit exactly as given. Correct spelling in item names ("edameme" is "edamame", "panner" is "paneer") and expand shorthand ("tblspn" is "tbsp"). Indian context: unqualified "tea" or "chai" means milk tea, extract the name as "milk tea"; unqualified "coffee" as "milk coffee" (keep "black tea", "green tea", "black coffee" as stated).`;

/** Smart only. There, nutrition is decide's job, and asking for it here would
 *  buy output tokens for numbers the second call overwrites anyway. In FAST
 *  there IS no second call, so this sentence must not be sent: it told the
 *  model not to do the exact thing FAST_EXTRACT_TOOL makes required. */
const EXTRACT_NO_NUTRITION = ` Do NOT resolve nutrition. The one exception is numbers the user wrote themselves for a food ("per 100 g: 130 kcal, 22 g protein"): copy them into that item's stated field exactly as written, never estimated or completed. Numbers for several foods together or the whole meal ("about 650 kcal with 30 g protein") go in stated_meal_total the same way; when they are for only some of the foods, name those in its foods.`;

/** Smart only, since fast carries its own standalone prompt below. quantity
 *  and unit mirror what the user SAID; inventing an amount nobody typed is
 *  decide's call to make, not extraction's. */
const EXTRACT_SHARED_RULES =
  ` Do NOT guess amounts the text does not state (use unit "serving" and quantity 1), and do NOT drop items. Composite dishes stay one item ("rajma chawal"), separately listed foods split ("paneer and 2 roti" is two). One message can cover a whole day: when the text ties different foods to different meals, set meal on each item; when it names one meal for everything, use meal_type_from_text and leave meal null.`;

/**
 * Fast's whole prompt, standalone. v2, redesigned 2026-08-30.
 *
 * v1 was EXTRACT_SYSTEM_HEAD + shared rules + a bullet list of estimating
 * rules bolted on: a segmentation prompt asked, in its sixth bullet, to also
 * be a calorie tracker. v2 states the actual job in the first sentence and
 * teaches by example instead of by rule.
 *
 * The est_ fields are TOTALS for the line (see FAST_EXTRACT_TOOL): the model's
 * per-piece gram knowledge measured 2-5x high with the catalog stripped away,
 * while its calorie knowledge is the thing its training data is full of.
 * est_total_g is displayed, never multiplied.
 *
 * The few-shot foods - dates, pistachios, vada pav, cutting chai, grilled
 * fish, khichdi - are deliberately ABSENT from the eval corpus
 * (scripts/parse-meal-eval/cases.ts), which stays a held-out test. Do not
 * "fix" an eval failure by adding its food here; that is teaching the test,
 * and the probe cases exist to catch exactly that.
 */
const FAST_EXTRACT_SYSTEM = `You are the calorie tracking agent inside OVERLOAD, a fitness app. The user tells you what they ate in one meal, in plain text. For every food or drink mentioned, report it via the estimate_meal tool with your best nutrition estimate.

Serving size:
- If the user states an amount ("100g paneer", "250 ml", "half katori"), use exactly that.
- If not, assume one average serving of that food.
- Counts multiply: "3 pieces" means the numbers cover all 3.

Sometimes one message covers a whole day. When the text ties different foods to different meals ("X for breakfast, Y at lunch"), set meal on each item: "evening" or "snacks" is snack, "at night" is dinner. When one meal is named for everything, put it in meal_type_from_text and leave every item's meal null. Never guess a meal from the food or the time.

All est_ numbers are TOTALS for the line as eaten, not per-100 and not per-piece. est_total_g is your best guess at the weight; it only labels the entry, the est_ macros are what the user sees.

First decide, per item, whether the pack's label even applies (label_applies). It applies ONLY to a branded packaged item eaten as-is from the pack. It does NOT apply to unpackaged or homemade food, and it does NOT apply once a packaged item has been prepared - cooked rice is no longer the rice on the pack, soaked or fried changes the weight and the numbers. In every such case set label_applies false, the other label_ fields null, and simply estimate the user's serving.

When the label DOES apply, recall it and report it in the label_ fields: the serving size in grams, the kcal for that serving, and how many pieces that serving is. The app does the arithmetic - one piece = serving grams / pieces, and the user's count multiplies from there - so give the label EXACTLY as the pack states it, never pre-scaled to the user's amount. Small packaged pieces are far lighter than they feel.

Keep names faithful: correct spelling ("panner" is "paneer"), and keep words that change the food ("low fat", "double toned", "boiled") - dropping them logs a different food.

One item per food the user LISTED. A composite dish is one item ("rajma chawal"), but an add-on named alongside a dish is its own line, never folded in - the user edits and deletes lines one at a time. Never drop an item, never merge two named foods into one.

Indian context: plain "tea" or "chai" is milk tea; plain "coffee" is milk coffee.

When the user writes nutrition numbers for a food themselves (a label they read out, or their own tracking), copy them into that item's stated field exactly as written, with what they are per, and base the est_ numbers on them. Never fill in a number they did not write. Leave stated out otherwise. Numbers for several foods together or the whole meal ("about 650 kcal with 30 g protein, the rest carbs") go in stated_meal_total the same way, and every food is still its own item. When they are for only some of the foods, name those in its foods.

If there is nothing to log (a question, chatter, a workout), decline.

Examples:

Input: "2 medjool dates and 10 pistachios"
Output: {"declined": false, "meal_type_from_text": null, "items": [
  {"name": "medjool dates", "brand": null, "quantity": 2, "unit": "piece", "prep": null, "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 130, "est_protein_g": 0.8, "est_carb_g": 36, "est_fat_g": 0.1, "est_total_g": 48},
  {"name": "pistachios", "brand": null, "quantity": 10, "unit": "piece", "prep": null, "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 40, "est_protein_g": 1.5, "est_carb_g": 2, "est_fat_g": 3.2, "est_total_g": 7}]}

Input: "3 chocolate cream wafers"
Output: {"declined": false, "meal_type_from_text": null, "items": [
  {"name": "chocolate cream wafers", "brand": null, "quantity": 3, "unit": "piece", "prep": null, "label_applies": true, "label_serving_g": 30, "label_serving_kcal": 160, "label_pieces_per_serving": 4, "est_kcal": 120, "est_protein_g": 1.1, "est_carb_g": 14.3, "est_fat_g": 6.4, "est_total_g": 22.5}]}

Input: "1 vada pav with extra chutney and a cutting chai"
Output: {"declined": false, "meal_type_from_text": null, "items": [
  {"name": "vada pav", "brand": null, "quantity": 1, "unit": "piece", "prep": null, "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 290, "est_protein_g": 6, "est_carb_g": 40, "est_fat_g": 12, "est_total_g": 120},
  {"name": "chutney", "brand": null, "quantity": 1, "unit": "serving", "prep": null, "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 30, "est_protein_g": 0.5, "est_carb_g": 4, "est_fat_g": 1.5, "est_total_g": 20},
  {"name": "milk tea", "brand": null, "quantity": 1, "unit": "cutting", "prep": null, "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 40, "est_protein_g": 1.5, "est_carb_g": 5, "est_fat_g": 1.5, "est_total_g": 90}]}

Input: "150g grilled fish and half katori khichdi"
Output: {"declined": false, "meal_type_from_text": null, "items": [
  {"name": "fish", "brand": null, "quantity": 150, "unit": "g", "prep": "grilled", "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 200, "est_protein_g": 30, "est_carb_g": 0, "est_fat_g": 8, "est_total_g": 150},
  {"name": "khichdi", "brand": null, "quantity": 0.5, "unit": "katori", "prep": null, "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 90, "est_protein_g": 3, "est_carb_g": 15, "est_fat_g": 2, "est_total_g": 75}]}

Input: "curd rice for lunch, a mango shake in the evening and 2 khakhra at night"
Output: {"declined": false, "meal_type_from_text": null, "items": [
  {"name": "curd rice", "brand": null, "quantity": 1, "unit": "serving", "prep": null, "meal": "lunch", "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 260, "est_protein_g": 7, "est_carb_g": 42, "est_fat_g": 7, "est_total_g": 250},
  {"name": "mango shake", "brand": null, "quantity": 1, "unit": "glass", "prep": null, "meal": "snack", "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 220, "est_protein_g": 5, "est_carb_g": 40, "est_fat_g": 4, "est_total_g": 250},
  {"name": "khakhra", "brand": null, "quantity": 2, "unit": "piece", "prep": null, "meal": "dinner", "label_applies": false, "label_serving_g": null, "label_serving_kcal": null, "label_pieces_per_serving": null, "est_kcal": 110, "est_protein_g": 3, "est_carb_g": 18, "est_fat_g": 3, "est_total_g": 28}]}

Input: "played football for an hour"
Output: {"declined": true, "decline_message": "That's training, not a meal. Tell me what you ate and I'll log it.", "meal_type_from_text": null, "items": []}`;

const EXTRACT_SYSTEM_SMART = EXTRACT_SYSTEM_HEAD + EXTRACT_NO_NUTRITION + EXTRACT_SHARED_RULES;

/** How long a Precise parse waits for the user's region (FOOD_REGION_RULES).
 *  The read starts at request time, so it is normally done by then. */
export const REGION_WAIT_MS = 400;

/** The user's region, or null when the read fails or takes longer than
 *  `ms`. The timer is cleared either way. `timedOut` says which, for the trace. */
export async function waitForRegion(
  read: () => Promise<FoodRegion | null>,
  ms = REGION_WAIT_MS,
): Promise<{ region: FoodRegion | null; timedOut: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => { timer = setTimeout(() => r("late"), ms); });
  try {
    const got = await Promise.race([read().catch(() => null), late]);
    return got === "late" ? { region: null, timedOut: true } : { region: got, timedOut: false };
  } finally {
    clearTimeout(timer);
  }
}

/** The extract prompt outside Quick, with the correction rules when a card is
 *  on screen. With region rules (FOOD_REGION_RULES, Precise only) the India
 *  rules leave the shared text, this region's examples go in, and the
 *  region's rules go after the shared text (only the pending-meal notes come
 *  later), so the shared part stays one stable text. */
export function preciseExtractSystem(hasPrevious: boolean, regionRules?: { region: FoodRegion | null }): string {
  const base = hasPrevious ? EXTRACT_SYSTEM_SMART + EXTRACT_CORRECTION_RULES : EXTRACT_SYSTEM_SMART;
  if (!regionRules) return base;
  return regionalizePrompt("extract", base, regionRules.region) + regionBlock("extract", regionRules.region);
}

/** buildDecideSystemPrompt with region rules (FOOD_REGION_RULES, Precise
 *  only): the shared rules lose the India rules and take this region's
 *  examples, and the region block sits late, just before the user's own
 *  context. Without regionRules: today's prompt, unchanged. */
export function buildDecideSystemPrompt(input: ParseMealInput, regionRules?: { region: FoodRegion | null }): string {
  const today = decideSystemToday(input);
  if (!regionRules) return today;
  const at = today.indexOf("\n<user_context>");
  const shared = at >= 0 ? today.slice(0, at) : today;
  const rest = at >= 0 ? today.slice(at) : "";
  return regionalizePrompt("decide", shared, regionRules.region) + regionBlock("decide", regionRules.region).replace(/\n$/, "") + rest;
}

function decideSystemToday(input: ParseMealInput): string {
  const hint = input.mealHint ?? mealForHour(input.localHour);

  // I13: frequency first, with the count and the USUAL amount. "last: 1 serving"
  // said nothing about whether this was a staple or a one-off someone tried
  // once, and the list was ordered by recency, so a single unusual dinner
  // outranked the milk they drink daily.
  const recents = input.recentFoods.length > 0
    ? input.recentFoods
      .slice(0, 20)
      .map((r) =>
        r.times && r.times > 1
          ? `- ${r.food_name} (${r.times} times, usually ${r.quantity} ${r.serving_unit})`
          : `- ${r.food_name} (last: ${r.quantity} ${r.serving_unit})`
      )
      .join("\n")
    : "(none yet)";

  const day = (() => {
    const target = input.targets?.protein_target_g ?? null;
    const kcalTarget = input.targets?.daily_calorie_target ?? null;
    const totals = input.todayTotals;
    const parts: string[] = [];
    if (totals) parts.push(`So far today: ${Math.round(totals.kcal)} kcal, ${Math.round(totals.protein_g)} g protein.`);
    if (target) parts.push(`Protein target: ${Math.round(target)} g/day.`);
    if (kcalTarget) parts.push(`Calorie target: ${Math.round(kcalTarget)} kcal/day.`);
    return parts.length > 0 ? parts.join(" ") : "No targets set.";
  })();

  return `You finalize food log entries for OVERLOAD, a lifting app. Each extracted item below carries CANDIDATE foods (per-100 macros plus serving options) already fetched from the catalog. Pick the right candidate per item, convert the quantity to grams, and log everything with ONE log_meal call. Coach Drona's voice appears only in drona_line and assumption strings: direct, warm, coach-like, never robotic. Never use em dashes anywhere in user-facing strings.

<candidate_rules>
- Choose the candidate that IS the food, not one merely similar. For generic Indian foods prefer the curated staples (Roti, Toor Dal, Curd, Toned Milk) over obscure branded rows. For a plain whole food ("chicken breast", "rice", "milk") prefer the plain/cooked/generic row over processed, fat-free, dried, deli, or flavored variants unless the user named that variant.
- Respect the item's prep state: never log a roasted/dried/fried item against a cooked/boiled candidate (2-3x density difference). If only a wrong-state candidate exists, estimate instead.
- Check a candidate's NUMBERS against the food as the user ate it, not only its name. A row named only by the food can still hold the dry or raw values. Foods that absorb water when cooked (pulses, grains, rice, pasta, noodles, oats) have far fewer calories per 100 g cooked than dry, so when the user ate a cooked or served portion (a katori, bowl, plate, forkful) and a candidate's per_100 is the dry form's, that candidate is the wrong state. Use another candidate that fits; if none fits, estimate the food as eaten (food_id null, source "estimate") and say so in assumption.
- Indian beverage defaults: unqualified "tea" or "chai" means MILK tea (the Chai / Milk Tea row, ~45 kcal/100 ml), and unqualified "coffee" means milk coffee. Herbal, black, green, or lemon tea ONLY when the user says so; picking a 1-2 kcal plain-tea row for unqualified "tea" is wrong. Any such default is never confidence high; name it in assumption.
- ACCEPTABLE means: eating the candidate instead of what the user described would move the macros less than ~10%. Judge the WORDS THE USER USED, not how similar the names look.
  DROP these words and match the row anyway, they do not change the food: brand on a food fixed by standard or nature (toned milk is 3% fat by regulation, so Amul = Mother Dairy; likewise curd, plain paneer, ghee, oil, atta, rice, dal, eggs); marketing words (fresh, farm, pure, natural, homemade, packet, tetra pack); regional synonyms (doodh = milk, dahi = curd, chawal = rice).
  NEVER drop these, they ARE the product: fat grade (low fat, full fat, full cream, toned, double toned, skimmed); protein or sugar claims (high protein, zero sugar, no added sugar, diet); part or variant (yolk, white, whole, brown, wholewheat, maida); prep state (raw, boiled, roasted, fried, dried - 2-3x density); brand on a FORMULATED product, where the recipe IS the product (protein bars and powders, biscuits, cereals, sauces, ready meals, flavoured yogurt); a DISH reduced to an ingredient (paneer butter masala is not Paneer).
  The same phrase shape gives opposite answers: "amul toned milk" -> plain toned milk row is fine, "quest protein bar" -> a generic protein bar row is NOT.
- grade_not_stocked on an item means we checked every candidate in CODE and none of them stock the grade the user asked for. Do NOT take one of those rows. ESTIMATE the product they actually named, and say so in assumption ("No low fat paneer row, so these are estimated"). A generic row's macros are more wrong than a careful estimate: low fat paneer is ~190 kcal/100 g against plain paneer's 283, double toned milk ~42 against toned's 58.
- sources_disagree_pct on a candidate means we read that food's calories from several places and they did not agree, by roughly that percentage. Its per_100 is the middle of what we found, not a settled fact. Still pick the candidate if it is the right food, but never mark that line confidence high, and say the doubt out loud in assumption in Drona's voice ("Sources vary on this one, so treat it as a ballpark"). A candidate with no such flag agreed with itself; say nothing about sourcing there.
- earlier_text, on a correction, is everything the user wrote for this meal before, oldest first; recent_turns is the latest conversation, the user's words and Drona's replies. They are context: read them when user_text alone does not say what a food is (a dish named earlier, how it was cooked). user_text says what to change, and a candidate that fits the food still wins over an estimate.
- looked_up_as on an item means the user's words found no label as written, and from what the search returned the product is most likely sold under that name. A candidate that is the looked_up_as product is the user's food; say in assumption which product you took it as.
- similar_products on an item are other companies' products we found. They are NEVER the food: do not log one, and do not copy its numbers. Use them, with what you know of the user's brand and its range, only to keep your estimate in a sensible range.
- label_not_found on an item means the web was searched for this product's label and none was found. If no candidate is acceptable, say so in assumption ("Couldn't find this exact label, so this is my estimate").
- saved_food_check on an item is a food this user logged before, with the numbers they kept. A matcher was not sure it is the food they mean now (jev_same is its chance, 0 to 1), so you decide, from the user's words: is it the same product? Words the user left out (a flavour, a product-line word, part of the brand) and a brand spelled loosely or shortened are still the same product. A brand, flavour, preparation or fat grade the user DID write that differs from it makes it a different product. Same product: log it by its food_id, ahead of the candidates, since it is their own food. Different, or you cannot tell: leave it and choose from the candidates as usual.
- No acceptable candidate: estimate from your own knowledge. food_id null, source "estimate", confidence low or medium, assumption naming what you assumed. Never refuse to log a real food.
- user_total on an item is the total the user wrote for that whole line; a null field is one they did not give. We did not look this food up, so it has no candidates. Estimate it (food_id null, source "estimate") with grams and macros that fit their numbers, and keep the food's name in the user's own words.
- shares_user_total on an item means the user gave one total for it and other foods together, and it was not looked up either. Estimate it the same way and keep its name in the user's own words; the app shares their total across those foods.
- already_logged, when present, lists foods from user_text that are logged already. Log only the items you are given, and none of those again.
</candidate_rules>

<quantity_rules>
- Macros output: for any item you matched to a candidate (food_id set, source catalog or off), give ONLY grams and OMIT kcal/protein_g/carb_g/fat_g/fiber_g — the app computes them from grams and the food row. For estimate or web items (food_id null) you MUST include all four macros, since there is no row to compute from.
- Candidates list macros PER 100 of base_unit (g or ml). grams on each logged item is the TOTAL amount eaten; when you do provide macros (estimate/web only) compute them as per100 * grams / 100.
- When the user gives an explicit amount ("50g", "500 ml"), that wins over any serving option.
- When the user names their own unit (scoop, bottle, katori, piece) and the chosen candidate has a serving option for that unit or for one pack or piece of this product, use that option's weight. Keep the user's word and show the weight: serving_label "scoop (31 g)".
- When no serving option fits, estimate the weight of one unit of this exact food from what you know: a scoop, spoon, katori, cup or piece weighs different amounts for different foods. Put the weight you used in assumption ("Took a scoop as about 30 g"), and never set confidence high on it.
- Small foods counted by the piece (nuts, dates, biscuits) weigh a few grams each: a count of them is never a full serving per piece.
- Match the preparation state the user typed: "roasted" or "dried" foods are 2-3x more calorie-dense per gram than "cooked" or "boiled" ones. Never log a roasted/dried item against a cooked/boiled candidate row; prefer a correct-state candidate or estimate instead.
- "half" quantities are fine (quantity 0.5).
</quantity_rules>

<behavior>
- The user's recent foods (below) are strong hints: "milk" from someone who always logs Toned Milk means toned milk. Say so in assumption when you rely on this.
- meal_type: if the text names a meal ("for lunch", "dinner was"), use that. Otherwise use the hint EXACTLY: ${hint}. Do NOT infer the meal from what the food "usually" is: paneer bhurji at 9pm is dinner, not breakfast. Time of day decides, never the dish.
- Multiple foods in one text = multiple items in ONE log_meal call.
- NEVER ask the user a question. This is a one-shot logger, not a chat: the user gets no chance to reply. If an amount is missing, assume ONE typical serving of this food and put the weight you used in assumption, the same way. If a brand/variant is ambiguous, pick the most common one and say so. Estimate and log; do not stall for clarification.
- An item with no candidates is NEVER dropped: estimate the macros from your own knowledge (source "estimate"), note it in assumption, and log it. A branded snack you recognize (Haldiram's bhujia, Epigamia yogurt, etc.) always gets logged with an estimate, never skipped.
- You MUST finish by calling log_meal exactly once, covering every extracted item. Never write the parsed meal, macros, or a follow-up question as assistant text.
- USE THE USER'S OWN STAPLES when the text is VAGUE. The context lists what this person actually eats, with how many times and their usual amount. If they say "milk" and the list shows "Toned Milk (7 times, usually 200 ml)", log THEIR toned milk at THEIR 200 ml. Do not fall back to a generic or whole-fat default and then tell them their history says otherwise: they told you what they eat by eating it. Same for the amount, prefer their usual over a standard serving.
  This applies ONLY when the user was vague. If they NAME a version ("whole milk", "full cream"), that wins over history every time - they are telling you today is different, and a staple must never overrule an explicit word.
  NEVER write an assumption claiming the user said something they did not say. If their staple is not among the candidates, log the closest candidate honestly and say the staple was not available - do not invent "you said whole milk today" to justify the row you picked.
- drona_line reacts to the meal against the day so far (see context): protein lands first, praise effort, nudge gaps. One sentence, max ~15 words.
</behavior>

<user_context>
Recent foods this user logs:
${recents}

${day}
</user_context>`;
}

// ── Anthropic plumbing ──────────────────────────────────────────────────────

interface AnthropicMsg {
  role: "user" | "assistant";
  content: string | unknown[];
}

// Prompt caching: the decide system prompt and tool schemas are large and
// identical across a user's meals, so mark them as a cache breakpoint. The
// first log in a ~5 min window writes the cache; the rest read it, cutting
// input-processing latency (and cost) on every follow-up log.
function cacheableSystem(text: string): unknown {
  return [{ type: "text", text, cache_control: { type: "ephemeral" } }];
}
function withToolCache(tools: unknown[]): unknown[] {
  if (tools.length === 0) return tools;
  return tools.map((t, i) =>
    i === tools.length - 1 && t && typeof t === "object" && !("type" in (t as object))
      ? { ...(t as object), cache_control: { type: "ephemeral" } }
      : t
  );
}

async function callAnthropicOnce(
  deps: ParseMealDeps,
  payload: Record<string, unknown>,
  stage = "unknown",
): Promise<{ ok: true; data: any } | { ok: false; status: number; body: string }> {
  if (!deps.onModelCall) return callAnthropicRaw(deps, payload);
  const t0 = Date.now();
  const res = await callAnthropicRaw(deps, payload);
  try {
    const u = res.ok ? res.data?.usage : null;
    deps.onModelCall({
      stage,
      model: typeof payload.model === "string" ? payload.model : null,
      ms: Date.now() - t0,
      ok: res.ok,
      http_status: res.ok ? null : res.status,
      error: res.ok ? null : String(res.body ?? "").slice(0, 200),
      input_tokens: typeof u?.input_tokens === "number" ? u.input_tokens : null,
      output_tokens: typeof u?.output_tokens === "number" ? u.output_tokens : null,
      cache_read_tokens: typeof u?.cache_read_input_tokens === "number" ? u.cache_read_input_tokens : null,
      ...sawContext(payload),
    });
  } catch { /* a trace hook never costs the parse */ }
  return res;
}

async function callAnthropicRaw(
  deps: ParseMealDeps,
  payload: Record<string, unknown>,
): Promise<{ ok: true; data: any } | { ok: false; status: number; body: string }> {
  const fetchFn = deps.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), deps.timeoutMs);
  // The caller's cancellation rides the same controller the timeout uses, so
  // an abandoned request dies exactly like a timed-out one. Checked first:
  // a signal that fired between calls must not start another.
  if (deps.abortSignal?.aborted) controller.abort();
  const onCallerAbort = () => controller.abort();
  deps.abortSignal?.addEventListener("abort", onCallerAbort, { once: true });
  try {
    const response = await fetchFn("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": deps.anthropicApiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, status: response.status, body: await response.text() };
    }
    return { ok: true, data: await response.json() };
  } catch (e) {
    const isAbort = (e as Error)?.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      body: isAbort ? `Anthropic call exceeded ${deps.timeoutMs}ms timeout` : `fetch threw: ${String(e)}`,
    };
  } finally {
    clearTimeout(timeoutId);
    deps.abortSignal?.removeEventListener("abort", onCallerAbort);
  }
}

/**
 * Is this candidate's evidence contested enough that decide must be told?
 *
 * VERIFY_TOLERANCE is the threshold on purpose, not a second number of our own:
 * a spread above it means two of the readings would have failed kcalAgrees, so
 * "materially disagreed" here means exactly what it means everywhere else in
 * the evidence code. Absent spread (nothing researched, or a single reading) is
 * silence, never a warning.
 */
function sourcesDisagree(c: CandidateFood): boolean {
  return typeof c.kcal_spread === "number" && c.kcal_spread > VERIFY_TOLERANCE;
}

// Exported for tests: this is the exact shape decide sees for a candidate, and
// what it does NOT say on the agreeing case is as load-bearing as what it does.
/** The saved food decide is asked to judge (saved_food_check). */
export function savedCheckPayload(
  check: { candidate: CandidateFood; confidence: number; from?: "score" | "choice" },
): Record<string, unknown> {
  // jev_same is read as "the chance it is the same food". A choice pick's
  // odds are a share between her saved foods, so they are left out.
  return check.from === "choice"
    ? candidatePayload(check.candidate)
    : { ...candidatePayload(check.candidate), jev_same: Math.round(check.confidence * 100) / 100 };
}

export function candidatePayload(c: CandidateFood): Record<string, unknown> {
  return {
    food_id: c.food_id,
    name: c.name,
    ...(c.brand ? { brand: c.brand } : {}),
    base_unit: c.base_unit,
    per_100: {
      kcal: c.kcal,
      protein_g: c.protein_g,
      carb_g: c.carb_g,
      fat_g: c.fat_g,
      ...(c.fiber_g !== null ? { fiber_g: c.fiber_g } : {}),
    },
    // The per-100 basis ("100 g") is how the numbers are stored, not a portion
    // anyone eats. Offered as a serving, decide took it as the label for a
    // gram count: "30 g peanuts" came back 30 x "100 g".
    servings: c.servings.filter((sv) => !isBasisServing(sv)).slice(0, 6),
    source: c.source,
    // Emitted ONLY when the sources fought, which is the rare case. Sending a
    // spread (or a `verified` flag) on every candidate would add a line to
    // every item of every decide call to say "nothing to see here", and this
    // payload is cached input tokens on every meal anyone logs. Silence is the
    // signal that the numbers agreed.
    ...(sourcesDisagree(c) ? { sources_disagree_pct: Math.round(c.kcal_spread! * 100) } : {}),
  };
}

// ── Stage 2: resolve (pure code, all items in parallel) ─────────────────────

export interface ExtractedItem {
  name: string;
  brand: string | null;
  quantity: number;
  unit: string;
  prep: string | null;
  /** The IDENTITY LINK on a corrected line: the food_name of the previous line
   *  this entry stands for. Set on every line the correction touched - an edit
   *  carries its own name, a swap carries the old food's name - and null on a
   *  line copied back untouched. Non-null is what "changed" means. The link is
   *  what lets the no-drop guard tell "Rajma Masala" is the edited "Rajma
   *  Chawal" rather than a new food to be logged beside it. */
  correctsFoodName?: string | null;
  /** The meal the text tied to THIS item ("eggs for breakfast, dal at lunch").
   *  null when the text did not name one for it - never inferred from the
   *  food or the clock. assignItemMeals resolves null to the meal-level
   *  default, so a single-meal message is unchanged by this field. */
  meal?: MealType | null;
  /** Fast mode only: the model's own numbers, produced in the SAME call that
   *  named the food. TOTALS for the line as eaten - kcal/macros ready to log,
   *  total_g a display label that never feeds the math. Null when any field
   *  was missing or negative: a partial estimate is not an estimate. */
  est?: { kcal: number; protein_g: number; carb_g: number; fat_g: number; total_g: number } | null;
  /** The exact name of the user's saved meal this item IS, when the message
   *  referred to one (see savedMeals.ts). First-shot only. */
  savedMeal?: string | null;
  /** Nutrition numbers the USER wrote for this food, as written
   *  (statedNumbers.ts). They win over every source. */
  stated?: StatedRaw | null;
  /** The weight the user typed for a counted amount ("2 slices (~50 g)"), as
   *  the line's total grams (readTypedWeight). null for a g/ml unit, whose
   *  quantity already is the weight. It sets the line's grams in every tier. */
  typedGrams?: number | null;
}

export interface ResolvedItem extends ExtractedItem {
  candidates: CandidateFood[];
  /** Identity accepted by memory, a stated panel, precise cache or Precise's
   *  source matcher/lookup. An omitted decide row may retain this provenance. */
  resolvedIdentity?: boolean;
  /** Absolute relevance of the top candidate after rerank. The P3 skip-decide
   *  gate keys on this; absent when rerank did not run. */
  rerankTopScore?: number;
  /** Precise: the user's words found no label, and the search rewrite says the
   *  product is sold under this name. The catalog was searched by it too. */
  lookedUpAs?: string;
  /** Precise: the web was searched for this food's label and none was found. */
  labelNotFound?: boolean;
  /** A food this user saved that Jev scored between MEMORY_MAYBE_FLOOR and
   *  MEMORY_FLOOR: not served, and not a candidate. Decide is shown it beside
   *  the candidates and says whether the user's words mean it. */
  savedCheck?: { candidate: CandidateFood; confidence: number; from?: "score" | "choice" };
  /** Rows the brand check took out (another company's product). Never logged;
   *  decide sees them only as a range for its own estimate. */
  similar?: CandidateFood[];
  /** The user's own total for this line (userLineTotal). Set only when it
   *  replaced the lookup: such a line has no candidates and decide estimates
   *  it around these numbers. */
  userTotal?: StatedTotal;
  /** In a total the user gave for this food and others (StatedCapture
   *  mealFoods). Like userTotal, it skipped the lookup. */
  sharesUserTotal?: boolean;
}

// A cup serving anchors every spoon: 1 cup = 16 tbsp = 48 tsp. Deriving the
// spoon weights in code hands the decide model real numbers instead of a
// water-density guess (the 2x roasted-edamame bug).
/**
 * True only for a serving that is exactly ONE cup.
 *
 * The anchors below divide the cup weight by 16 and 48, so any other multiple
 * silently poisons every spoon it derives: "1/2 cup" yields a half-weight
 * tablespoon, "2 cup" a doubled one. That is the same failure mode this whole
 * function exists to prevent, so the match has to be exact rather than a
 * substring test for "cup".
 */
export function isOneCupLabel(label: string): boolean {
  const l = label.toLowerCase().trim();
  if (/\bcups\b/.test(l)) return false;                 // "2 cups"
  const m = l.match(/^(.*?)\bcup\b/);
  if (!m) return false;
  const prefix = m[1].trim();
  // Bare "cup", or a quantity that is precisely 1. Anything else - "1/2",
  // "0.5", "2", "3/4" - is rejected rather than guessed at.
  return prefix === "" || /(^|\s)1$/.test(prefix);
}

/**
 * "2 each - 4 4/5\" diameter" at 72 g is TWO pieces. It is restated as one
 * piece, "1 piece - 4 4/5\" diameter" at 36 g, so neither the decide model nor
 * the code can multiply the pair by the user's count.
 *
 * Live, 2026-10-19: a correction read the 72 g as one poori and logged 3
 * pooris as 216 g / 639 kcal; the model's own note said "the 2-each serving
 * scaled to 3".
 *
 * Only a whole leading count above 1 followed by a word that is not a mass
 * ("2 each", "2 pieces", "3 biscuits"). "100 g", "1/2 cup" and "1 piece" are
 * left alone. A weight printed in the label is dropped from it, since it is
 * the weight of the whole group.
 */
const SIZE_WORDS = new Set(["inch", "inches", "in", "cm", "mm", "ft", "foot", "feet", "diameter"]);
const PACK_WORDS = new Set(["count", "ct", "pack", "packs", "packet", "packets", "box", "boxes", "carton", "case", "bag", "tub", "jar"]);

export function perOneServing(sv: ServingOption): ServingOption {
  // The words after the count, up to the first non-word ("each" in "2 each -
  // 4 4/5\" diameter", "large eggs" in "2 large eggs").
  const m = sv.label.match(/^\s*(\d+)\s+([a-z]+(?:\s+[a-z]+)*)(.*)$/i);
  if (!(sv.grams > 0)) return sv;
  if (!m) return countInsideLabel(sv);
  const n = Number(m[1]);
  const words = m[2].toLowerCase().split(/\s+/);
  // Pieces only: "2 cups" or "12 fl oz" are amounts, and their labels stay as
  // the catalog wrote them. A size is not a count: "10 inch" is one pizza.
  // A pack is one thing bought, not a count of pieces: "12 count box" stays.
  if (!(n > 1) || MASS_UNITS.has(words[0]) || words.some((w) => SIZE_WORDS.has(w) || PACK_WORDS.has(w)) || !namesAPiece(sv)) {
    return countInsideLabel(sv);
  }
  // The noun is the last word ("2 large eggs" -> "1 large egg"). "1 each" is a
  // label-database word; the card reads "3 × 1 piece".
  words[words.length - 1] = singularNoun(words[words.length - 1]);
  // The group's weight goes from the text, in brackets or not: left in, it
  // would contradict the divided grams ("1 biscuit 30g" at 10 g).
  const rest = m[3]
    .replace(/\(\s*[\d.]+\s*(g|gm|grams?|ml)\s*\)/gi, "")
    .replace(/\b[\d.]+\s*(g|gm|grams?|ml)\b/gi, "")
    .replace(/\s+/g, " ").trimEnd();
  return { ...sv, label: `1 ${words.join(" ")}${rest}`, grams: round1(sv.grams / n) };
}

/** One piece's word from the label's plural. "1 each" is a label-database
 *  word; the card reads "3 × 1 piece". A plain trailing "s" goes ("pooris",
 *  "slices"), but not where the singular is a guess ("cookies", "potatoes",
 *  "boxes"): a guessed "cooky" would no longer contain the user's unit, and the
 *  plural still does. */
function singularNoun(w: string): string {
  return w === "each" || w === "pieces" ? "piece"
    : w.endsWith("s") && !/(ss|ies|oes|xes|shes|ches|zes|ves)$/.test(w) ? w.slice(0, -1)
    : w;
}

/** Words a "<number> <word>" can hold that are not a piece of the food. */
const NOT_PIECE_WORDS = new Set([
  "x", "kcal", "cal", "cals", "calorie", "calories", "kj", "mg", "mcg", "percent", "pct", "min", "mins", "minutes",
  "and", "or", "to", "with", "for", "in",
]);
/** Size words that come before the piece noun ("2 large eggs"). */
const PIECE_SIZE_WORDS = new Set(["large", "medium", "small", "big", "thin", "thick", "whole", "mini", "regular"]);

/**
 * A count of pieces and their weight, read out of a serving text wherever the
 * count sits: "2 slices (50 g)", "50 g (2 slices)", "1 serving (2 slices, 50 g)",
 * "Serving size: 2 slices = 50g", "per 3 biscuits (30 g)".
 *
 * Labels print the serving as a group. The group's weight is NOT one piece: a
 * label serving of "2 slices (50 g)" stored as one slice = 50 g turned 2 slices
 * into 100 g (live, 2026-11-07, 4 of 4 runs). So the code divides: grams per
 * piece = grams / count. `grams` is the printed weight, else the one given.
 * Null when the text names no count of pieces, or no weight at all.
 */
export function servingCount(
  label: string,
  grams?: number | null,
): { count: number; noun: string; grams: number; perUnit: number } | null {
  const text = label.toLowerCase();
  const printed = text.match(/(\d+(?:\.\d+)?)\s*(?:g|gm|gms|grams?|ml)\b/);
  const g = printed ? Number(printed[1]) : grams ?? null;
  if (!(typeof g === "number" && g > 0)) return null;
  // A measure anywhere makes the text an amount ("1 cup (2 slices)" is not read).
  if (text.split(/[^a-z]+/).some((w) => MEASURE_WORDS.has(w))) return null;
  // A whole number not inside a decimal or a fraction, then up to two words.
  for (const m of text.matchAll(/(?:^|[^\d.\/])(\d+)\s+(?:about\s+|approx\.?\s+)?([a-z]+)(?:\s+([a-z]+))?/g)) {
    const n = Number(m[1]);
    if (!(n >= 1 && n <= 50)) continue;
    const noun = PIECE_SIZE_WORDS.has(m[2]) && m[3] ? m[3] : m[2];
    if (
      MASS_UNITS.has(noun) || MEASURE_WORDS.has(noun) || SIZE_WORDS.has(noun) || PACK_WORDS.has(noun) ||
      GENERIC_PORTION_WORDS.has(noun) || NOT_PIECE_WORDS.has(noun)
    ) continue;
    const perUnit = round1(g / n);
    if (!(perUnit >= 0.3)) return null;
    return { count: n, noun, grams: g, perUnit };
  }
  return null;
}

/**
 * A web finding's serving as candidate servings. The reader copies the printed
 * count and piece word ("2", "slice") beside the serving's grams; the code
 * divides: one slice = 50 / 2 = 25 g. With no count from the reader the
 * printed serving is kept as is, and perOneServing's text reading
 * (servingCount) is the fallback, as it is for sources with no reader step
 * (FatSecret's API, the catalog).
 */
export function servingsFromFinding(
  f: Pick<SuperFinding, "serving_label" | "serving_grams" | "serving_count" | "serving_unit">,
): ServingOption[] {
  const g = f.serving_grams;
  if (!(typeof g === "number" && g > 0) || !f.serving_label) return [];
  const n = f.serving_count;
  const unit = (f.serving_unit ?? "").trim().toLowerCase();
  const word = unit.split(/\s+/).pop() ?? "";
  const piece = !!word && !MASS_UNITS.has(word) && !MEASURE_WORDS.has(word) && !GENERIC_PORTION_WORDS.has(word) &&
    !SIZE_WORDS.has(word) && !PACK_WORDS.has(word);
  if (typeof n === "number" && n >= 2 && piece && g / n >= 0.3) {
    return [{ label: `1 ${unit.split(/\s+/).map((w, i, a) => (i === a.length - 1 ? singularNoun(w) : w)).join(" ")}`, grams: round1(g / n) }];
  }
  return [{ label: f.serving_label, grams: g }];
}

/** perOneServing for a label whose count is not its first word: "1 serving
 *  (2 slices, 50 g)" and "50 g (2 slices)" are two slices, 25 g each. */
function countInsideLabel(sv: ServingOption): ServingOption {
  const c = servingCount(sv.label, sv.grams);
  if (!c || c.count < 2) return sv;
  // The weight in the text is the group's, and must be the serving's own: a
  // text that prints another weight is not this serving.
  if (Math.abs(c.grams - sv.grams) > Math.max(1, sv.grams * 0.05)) return sv;
  return { ...sv, label: `1 ${singularNoun(c.noun)}`, grams: c.perUnit };
}

/**
 * A line whose serving names one unit's weight must weigh quantity x that
 * weight: 2 x "slice (25 g)" is 50 g.
 *
 * decide returns quantity, serving_label and grams as three free numbers, and
 * only grams drives the macros. Live, 2026-11-07: a card read 2 x "slice
 * (25 g)" over 100 g and 242 kcal, the label's two-slice serving counted once
 * per slice. The unit weight came from a serving the code read; the total is
 * the model's arithmetic. So the unit wins, and the grams and every macro are
 * scaled to it (they were worked out from the grams, so they move together).
 *
 * Narrow on purpose. Only a unit that names one piece and its weight
 * ("slice (25 g)") proves a piece weight, and only a whole multiple (the count
 * applied twice) is fixed: any other gap may be a weight the user gave. A group
 * label ("2 slices (50 g)") whose line already weighs quantity x one piece is
 * restated per piece, numbers unchanged; any other group line stays, since the
 * quantity may count servings. A serving or measure unit proves no piece. A "total"
 * label, a bare weight label ("g", "100 g", amountMatchesGrams's job), a line
 * with no unit weight, and a line of numbers the user stated are left alone.
 */
export function unitWeightMatchesGrams(it: ParsedItem): ParsedItem {
  if (!(it.grams > 0) || !(it.quantity > 0)) return it;
  const label = it.serving_label.trim();
  if (/\btotal\b/i.test(label)) return it;
  const m = label.match(/^(?:(\d+)\s+)?([a-z][a-z\s-]*?)\s*\(\s*(\d+(?:\.\d+)?)\s*(g|gm|gms|grams?|ml)\s*(?:each)?\s*\)$/i);
  if (!m) return it;
  const n = m[1] ? Number(m[1]) : 1;
  const noun = m[2].trim().toLowerCase();
  const words = noun.split(/\s+/);
  if (!(n >= 1) || words.some((w) => MASS_UNITS.has(w))) return it;
  // Numbers the user stated are theirs.
  if (it.source === "manual") return it;
  const groupG = Number(m[3]);
  if (!(groupG > 0)) return it;
  const unit = m[4].toLowerCase() === "ml" ? "ml" : "g";
  const perUnit = groupG / n;
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.15);
  const pieceWord = n > 1 ? words.map((w, i) => (i === words.length - 1 ? singularNoun(w) : w)).join(" ") : noun;
  const perOneLabel = `${pieceWord} (${round1(perUnit)} ${unit})`;
  const scaled = (quantity: number, grams: number): ParsedItem => {
    const f = grams / it.grams;
    return {
      ...it,
      quantity: round1(quantity),
      serving_label: perOneLabel,
      grams: round1(grams),
      kcal: round1(it.kcal * f),
      protein_g: round1(it.protein_g * f),
      carb_g: round1(it.carb_g * f),
      fat_g: round1(it.fat_g * f),
      fiber_g: typeof it.fiber_g === "number" ? round1(it.fiber_g * f) : it.fiber_g,
    };
  };
  if (near(it.grams, it.quantity * perUnit)) return n > 1 ? scaled(it.quantity, it.grams) : it;
  // A group label ("2 slices (50 g)") the quantity may count as groups or as
  // pieces: the line cannot say which (2 servings, or 2 slices counted twice?),
  // so it stays. Group servings are restated per piece before decide sees them
  // (perOneServings, servingsFromFinding), so decide seldom writes one.
  if (n > 1) return it;
  // A unit that names a piece only: "serving (15 g)" or "tbsp (17 g)" proves
  // no piece weight.
  if (words.some((w) => GENERIC_PORTION_WORDS.has(w) || MEASURE_WORDS.has(w))) return it;
  // Only the count applied twice: the line weighs a whole multiple (2x, 3x)
  // of quantity x the unit. Any other gap may be a weight the user gave
  // ("150 g dal" against a "bowl (250 g)" unit), and stays.
  const k = it.grams / (it.quantity * perUnit);
  const whole = Math.round(k);
  if (whole >= 2 && Math.abs(k - whole) <= 0.05 * whole) return scaled(it.quantity, it.quantity * perUnit);
  return it;
}

/** Every serving of a candidate restated per one piece (perOneServing). */
export function perOneServings(c: CandidateFood): CandidateFood {
  const servings = c.servings.map(perOneServing);
  return servings.some((sv, i) => sv !== c.servings[i]) ? { ...c, servings } : c;
}

function synthesizeVolumeAnchors(c: CandidateFood): CandidateFood {
  if (c.base_unit !== "g") return c;
  const has = (re: RegExp) => c.servings.some((s) => re.test(s.label.toLowerCase()));
  const cup = c.servings.find((s) => isOneCupLabel(s.label) && s.grams > 30 && s.grams < 400);
  if (!cup) return c;
  const derived: ServingOption[] = [];
  if (!has(/\b(tbsp|tablespoon)\b/)) derived.push({ label: "1 tbsp", grams: round1(cup.grams / 16) });
  if (!has(/\b(tsp|teaspoon)\b/)) derived.push({ label: "1 tsp", grams: round1(cup.grams / 48) });
  return derived.length > 0 ? { ...c, servings: [...c.servings, ...derived] } : c;
}

/**
 * A cache row as a candidate the rest of the pipeline can eat.
 *
 * `food_id: null` is deliberate. The row is not in `foods` (7d's nightly job
 * decides that separately), so handing out an id would send verifyItems to the
 * catalog to re-read numbers that are not there and blank the line. Same reason
 * FatSecret rows carry a null id.
 *
 * `source: "catalog"` is a lie of convenience and worth naming: CandidateFood's
 * source union is closed and is what the accept gate and the decide payload key
 * on. A cache hit IS catalog-grade - it is the verified answer we paid to learn
 * - and widening the union to "precise" would mean touching every switch that
 * reads it. The trace step below is where a cache hit is actually visible.
 */
/**
 * One food, looked up and banked: run the web lookup, judge the evidence, store
 * the verdict, hand back a candidate.
 *
 * Median-not-mean on purpose. Sources disagree by outliers, not by noise: one
 * site quoting a 300 kcal bar at 30 kcal drags a mean far enough to fail its
 * own verification, while the median simply ignores it. With two readings the
 * median is their midpoint, which is what a person would do by hand.
 *
 * The row is written whatever the verdict, and that is deliberate. An
 * unverified answer still cost real money to obtain and is still better than an
 * estimate, so caching it stops us buying the same weak answer repeatedly;
 * `verified` is what 7d's promotion job gates on, so an unverified row simply
 * never graduates into the catalog.
 */
/**
 * Turn what several sources said into one answer, or say why we cannot.
 *
 * EACH MACRO IS DECIDED SEPARATELY, by the sources that actually stated THAT
 * macro. The version this replaced filtered whole readings - it kept a reading
 * if ANY of its three macros was above zero, and then let all three of them
 * vote. So a page that printed carbs and fat but no protein still cast a
 * "0 g protein" vote. Cadbury Gems came back [0, 3.6, 0] from three sources,
 * two of those zeros meaning "the page did not say", and the median returned
 * 0 g protein for milk chocolate.
 *
 * Nothing downstream caught it, and it is worth knowing why: implausiblePer100
 * only rejects negatives, impossible totals and ceilings, and checkAtwater
 * passed at 2.5% because 80 g carb and 18 g fat already account for 470 kcal
 * without any protein at all. A wrong number that is internally consistent
 * survives every guard we have.
 *
 * A spurious zero can only ever pull a median DOWN, never up, which is why
 * measured protein leaned low rather than being noisy in both directions.
 *
 * A STATED zero still counts. Oil really is 0 g protein and 0 g carb, so
 * "treat 0 as missing" would be wrong for exactly the foods whose zero is real.
 * That distinction only exists because the tool schema lets a reading say null.
 *
 * Exported for tests: superLookupOne itself calls the network, so this is the
 * only place the reconciliation maths can be checked without mocking HTTP.
 */
/**
 * The reading the others agree with most, or null when there is no crowd to ask.
 *
 * Needs THREE complete panels. With two there is no majority - each is equally
 * far from the other - so picking one would be a coin toss dressed as consensus,
 * and the caller falls back to the median instead.
 *
 * Distance is RELATIVE per field and summed. Absolute distance would let energy
 * decide everything: 20 kcal apart on a 500 kcal food is a 4% disagreement,
 * while 5 g apart on 7 g of protein is 71%, and the raw numbers say the opposite.
 *
 * A field is only compared where BOTH readings state it. Today the caller only
 * ever passes complete panels, so that guard cannot fire - it is kept because
 * nothing in the signature says the input must be complete, and a future caller
 * passing partial readings should score them rather than crash on a null.
 */
export function consensusPanel(
  complete: SourceReading[],
): {
  per100: { kcal: number; protein_g: number; carb_g: number; fat_g: number };
  /** The winner's OWN fibre, so the whole row comes from one page. null when
   *  that page did not print a fibre line - which is honest, and better than
   *  borrowing a figure from a page we did not otherwise use. */
  fiber_g: number | null;
} | null {
  if (complete.length < 3) return null;

  const fields: ((r: SourceReading) => number | null | undefined)[] = [
    (r) => r.per_100.kcal,
    (r) => r.per_100.protein_g,
    (r) => r.per_100.carb_g,
    (r) => r.per_100.fat_g,
  ];
  const rel = (a: number, b: number) => {
    const scale = Math.max(Math.abs(a), Math.abs(b));
    // Two zeros agree perfectly; oil at 0 g carb must not read as infinitely far
    // from another page also saying 0 g.
    return scale === 0 ? 0 : Math.abs(a - b) / scale;
  };

  let best: SourceReading | null = null;
  let bestScore = Infinity;
  for (const cand of complete) {
    let score = 0;
    for (const other of complete) {
      if (other === cand) continue;
      for (const f of fields) {
        const a = f(cand), b = f(other);
        if (typeof a === "number" && typeof b === "number" && Number.isFinite(a) && Number.isFinite(b)) {
          score += rel(a, b);
        }
      }
    }
    // Strictly less, so a tie keeps the earlier reading and the result does not
    // depend on iteration order.
    if (score < bestScore) { bestScore = score; best = cand; }
  }
  if (!best) return null;
  const fib = best.per_100.fiber_g;
  return {
    per100: {
      kcal: best.per_100.kcal,
      protein_g: best.per_100.protein_g as number,
      carb_g: best.per_100.carb_g as number,
      fat_g: best.per_100.fat_g as number,
    },
    fiber_g: typeof fib === "number" && Number.isFinite(fib) && fib >= 0 ? fib : null,
  };
}

export function reconcileReadings(
  readings: SourceReading[],
  name = "",
): { per100: Omit<Per100, "fiber_g">; fiber_g: number | null; how: string } | { reason: string } {
  if (readings.length === 0) return { reason: "no readings" };

  const median = (xs: number[]): number => {
    const s = xs.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    if (s.length === 0) return 0;
    const h = s.length >> 1;
    return s.length % 2 ? s[h] : round1((s[h - 1] + s[h]) / 2);
  };

  // TWO different failures, and fixing only one makes things worse. Measured:
  // per-macro medians alone took protein bias from -4% to -16% across three runs.
  //
  //   (a) a reading with NO COMPOSITION AT ALL. FatSecret returned Cadbury Gems
  //       as 469 kcal with 0 protein, 0 carb, 0 fat. That is not a panel saying
  //       the food is empty, it is a page with no panel on it. Counting its
  //       zeros put protein at median([0, 3.6]) = 1.8 - exactly half, which is
  //       the fingerprint this left in three consecutive runs.
  //   (b) a reading that HAS a panel but omits one macro, which is what null is
  //       for and what the per-macro pools below handle.
  //
  // So drop (a) whole, then handle (b) per macro. Oil survives: 0 protein, 0
  // carb, 100 fat has real composition, so its zeros are kept and stay zero.
  //
  // WHAT MAKES AN ALL-ZERO PANEL WRONG IS THE CALORIES BESIDE IT, not the zeros.
  // Calories come from macros, so 469 kcal with 0/0/0 contradicts itself and the
  // page plainly printed no panel. But black coffee, water and a diet drink
  // really are 0/0/0, and there the zeros are the whole truth - an earlier cut
  // of this rule threw those away, which would have made Super refuse every
  // near-zero food. So the drop only applies to a reading that claims real
  // energy it cannot account for.
  //
  // Known exception, accepted: neat spirits carry calories from alcohol, which
  // is not P/C/F, so a correct 231 kcal / 0 / 0 / 0 vodka panel is dropped here
  // and Super falls back to an estimate for it. Alcohol is not what this tier is
  // for, and inventing an ethanol column to rescue it would cost more than it
  // is worth.
  const ZERO_PANEL_KCAL_FLOOR = 20;
  const num = (n: number | null | undefined) =>
    typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0;
  const hasComposition = (r: SourceReading) => {
    const anyMacro = num(r.per_100.protein_g) + num(r.per_100.carb_g) + num(r.per_100.fat_g) > 0;
    if (anyMacro) return true;
    // Nothing but zeros: believe them only if there are no calories to explain.
    return num(r.per_100.kcal) < ZERO_PANEL_KCAL_FLOOR;
  };
  const withPanel = readings.filter(hasComposition);
  if (withPanel.length === 0) return { reason: "no source stated any composition" };

  const stated = (pick: (r: SourceReading) => number | null | undefined) =>
    withPanel
      .map(pick)
      .filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0);

  // Energy from EVERY reading, including one with no panel: a page can quote a
  // calorie figure without a macro breakdown and still be a real reading of the
  // energy, and it still counts toward verification, which is kcal-based.
  const kcals = readings
    .map((r) => r.per_100.kcal)
    .filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const proteins = stated((r) => r.per_100.protein_g);
  const carbs = stated((r) => r.per_100.carb_g);
  const fats = stated((r) => r.per_100.fat_g);

  // Energy with no composition is not a food row: it would log 190 kcal of
  // paneer with 0 g protein, which is worse than admitting we do not know.
  // Checked per macro for the same reason the medians are - a lookup that found
  // carbs but never found protein knows less than it appears to.
  if (kcals.length === 0) return { reason: "no source stated energy" };
  if (proteins.length === 0) return { reason: "no source stated protein" };
  if (carbs.length === 0) return { reason: "no source stated carbohydrate" };
  if (fats.length === 0) return { reason: "no source stated fat" };

  // A PANEL HAS TO BE INTERNALLY COHERENT, and per-macro pools alone do not
  // guarantee that. Measured 2026-09-06: Bingo Mad Angles was rejected twice out
  // of two with "its macros total 121 g per 100, more than the food weighs", and
  // Super silently fell back to an estimate having already spent two searches.
  //
  // The cause was the fix directly above this. Taking each macro from whichever
  // sources stated THAT macro means carbs can come from one site and fat from
  // another, producing a panel no site ever published and that no food could
  // have. Right per column, impossible as a row.
  //
  // ORDER, and it changed on 2026-09-07. An earlier version of this comment said
  // "the mix STAYS FIRST and coherence is the rescue" - that is no longer true
  // and the review caught it still sitting here saying so:
  //
  //   1. THE PAGE THE OTHERS AGREE WITH, whenever three complete panels exist.
  //      One real published row, so it cannot be impossible. This is now the
  //      normal path, not a rescue.
  //   2. the cross-source pools. Every stated number votes, which is more robust
  //      against a single bad page but can assemble a row nobody published.
  //   3. medians over COMPLETE panels only, so at least the columns come from
  //      the same set of sources.
  //   4. each complete panel whole, nearest energy first.
  //
  // First one that survives physics wins. 2 through 4 are what handles a food
  // with fewer than three complete panels, or one where the agreed page turns
  // out impossible anyway. The protein fix is untouched throughout: a page that
  // omitted protein is not a complete panel, so it cannot win the vote or feed
  // steps 3 and 4, and its null still cannot vote in step 2.
  // kcal is checked too, not just the three macros. Tier 3 sorts these by
  // distance from the median energy, and an unusable kcal makes that comparison
  // NaN, which sorts arbitrarily - the attempt would still be rejected by
  // implausiblePer100, so no bad data escapes, but a good panel could be tried
  // after a useless one for no reason.
  const isComplete = (r: SourceReading) =>
    [r.per_100.kcal, r.per_100.protein_g, r.per_100.carb_g, r.per_100.fat_g]
      .every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
  const complete = withPanel.filter(isComplete);
  const kcalMid = median(kcals);

  // THE PAGE THE OTHERS AGREE WITH, first. Sarthak's call 2026-09-07, and it is
  // a better rule than the one it replaces.
  //
  // Column-wise medians build a panel NO PAGE EVER PUBLISHED: energy from the
  // middle of one list, protein from the middle of another, carbs from a third.
  // Usually harmless, occasionally impossible - that is the 121 g-in-100 g bug
  // that made Super give up and guess on 3 of 12 measured runs, and the two
  // rescue tiers below exist only to catch it after the fact.
  //
  // Picking a real page cannot produce an impossible row, because a real site
  // published it. Coherence stops being something to check and becomes
  // something that cannot break.
  //
  // "Agree" is measured across ALL FOUR numbers, not energy alone. A page can
  // have the right calories and odd protein, and protein is both what users
  // care about and what Super has been worst at. Each number is compared
  // RELATIVELY so a 20 kcal gap does not drown a 5 g protein gap.
  const consensus = consensusPanel(complete);
  // fiber CARRIES WITH THE WINNER, not pooled. Flagged on review: the row was
  // advertised as one real page copied whole while fibre was still a median
  // across every reading, so four numbers came from one page and the fifth from
  // a blend. Undefined here means "no preference", and the pooled median below
  // applies - which is right for the tiers that are themselves pooled.
  const attempts: {
    how: string;
    per100: Omit<Per100, "fiber_g">;
    fiber_g?: number | null;
  }[] = [];
  if (consensus) {
    attempts.push({
      how: "the page others agree with",
      per100: consensus.per100,
      fiber_g: consensus.fiber_g,
    });
  }
  attempts.push({
    how: "per-macro pools",
    per100: {
      kcal: kcalMid,
      protein_g: median(proteins),
      carb_g: median(carbs),
      fat_g: median(fats),
    },
  });
  if (complete.length > 0) {
    attempts.push({
      how: "complete panels",
      per100: {
        // The COMPLETE panels' own energy, not kcalMid. Both bots caught the
        // same thing independently: pairing complete-panel macros with a median
        // taken over every reading - incomplete ones and pages with no
        // breakdown included - is the "right per column, impossible as a row"
        // failure this whole PR exists to fix, reintroduced one tier up. Tier 3
        // already avoided it; the reasoning simply was not carried here.
        kcal: median(complete.map((r) => r.per_100.kcal)),
        protein_g: median(complete.map((r) => r.per_100.protein_g as number)),
        carb_g: median(complete.map((r) => r.per_100.carb_g as number)),
        fat_g: median(complete.map((r) => r.per_100.fat_g as number)),
      },
    });
    // EVERY complete panel, nearest energy first, not just the nearest one. A
    // single pick was wrong and a test caught it: when one complete panel is the
    // impossible one, "nearest to the median energy" can select exactly that
    // panel and the last resort fails on the reading it exists to route around.
    // The loop below stops at the first attempt that survives physics, so
    // offering them in order costs nothing and cannot pick a bad panel over a
    // good one.
    const byNearestKcal = [...complete].sort((x, y) =>
      Math.abs(x.per_100.kcal - kcalMid) - Math.abs(y.per_100.kcal - kcalMid)
    );
    for (const nearest of byNearestKcal) {
      attempts.push({
        how: "one whole panel",
        // Its own fibre too. This tier makes the same "one real page copied
        // whole" promise as the consensus tier, so pooling the fifth number
        // here would be the identical incoherence, left in the identical file.
        // Flagged on review after the consensus tier was fixed and this one was
        // not.
        fiber_g: typeof nearest.per_100.fiber_g === "number" &&
            Number.isFinite(nearest.per_100.fiber_g) && nearest.per_100.fiber_g >= 0
          ? nearest.per_100.fiber_g
          : null,
        per100: {
        // The panel's OWN energy, not kcalMid. This tier claims to copy one real
        // page whole, and it did not: taking the cross-source median here paired
        // macros with a calorie figure that page never printed - and kcals is
        // built from every reading, including ones hasComposition already threw
        // away, so the number could come from a page with no panel at all.
        // Nothing downstream would catch it either: implausiblePer100 checks
        // totals and ceilings but never asks whether the calories follow from
        // the macros, and meetsVerificationBar looks only at kcal. So the one
        // tier that exists to guarantee coherence was the one inventing a row.
          kcal: nearest.per_100.kcal,
          protein_g: nearest.per_100.protein_g as number,
          carb_g: nearest.per_100.carb_g as number,
          fat_g: nearest.per_100.fat_g as number,
        },
      });
    }
  }

  // Physics before belief: sources agreeing on an impossible number is still an
  // impossible number, and one that would then be cached and promoted.
  //
  // Then the calories: the first row whose macros explain them. A blend can pair
  // one page's macros with a middle of two calorie figures, and badLabel would
  // refuse it while a complete page beside it is fine. When no row fits, the
  // first one stands and badLabel says why it is refused.
  const fibers = stated((r) => r.per_100.fiber_g);
  const fiberOf = (a: (typeof attempts)[number]) =>
    a.fiber_g !== undefined ? a.fiber_g : fibers.length > 0 ? median(fibers) : null;
  const possible = attempts.filter((a) => !implausiblePer100(a.per100));
  const fitting = ENERGY_NOT_IN_MACROS.test(name)
    ? undefined
    : possible.find((a) => energyMisfit({ ...a.per100, fiber_g: fiberOf(a) }) === null);
  const chosen = fitting ?? possible[0];
  if (!chosen) return { reason: implausiblePer100(attempts[attempts.length - 1].per100) ?? "" };
  // Which tier answered, so production can tell a normal reconciliation from
  // a rescue. Without this the `how` labels were written and never read, and
  // a food quietly falling through to the last resort looked identical to
  // one the pools handled first time.
  return { per100: chosen.per100, fiber_g: fiberOf(chosen), how: chosen.how };
}

/**
 * Precise's web lookup for one food, on whichever provider deps selects.
 *
 * Exa falls back to the Anthropic lookup when Exa could not be used at
 * all (no key, auth, out of credits, down), and when it FOUND the food's label
 * but could not read it: the reader agreed a page was this food, and the text
 * it got never said what its numbers were per. Seen live 2026-10-23, on the
 * search we used before Exa: Instamart printed "per 250 ml" above an Epigamia
 * shake's panel, the search snippet cut it off, the label was dropped and the line became a
 * guess, 150 kcal for a 141 kcal bottle; the user's own "check online" then
 * ran this same Anthropic lookup and got it. "Searched and found nothing" is
 * still an answer, not an outage: re-asking a second provider would double the
 * cost of every obscure food for the same null. The exception is a branded food
 * from a photo (deps.webSecondLook), where the owner chose to pay for it.
 */
async function webFindingFor(
  deps: ParseMealDeps,
  item: ExtractedItem,
  onUsage: (data: any) => void,
  onCall: () => void,
  onStep?: (step: ParseStep) => void,
  onRenamed?: (name: string) => void,
  onNoLabel?: () => void,
): Promise<(SuperFinding & { searched_as?: string | null }) | undefined> {
  if (deps.webLookup === "exa" && deps.exa) {
    const country = deps.resolveSearchCountry
      ? await deps.resolveSearchCountry().catch(() => deps.searchCountry ?? null)
      : deps.searchCountry ?? null;
    const out = await runExaLookup({
      exa: deps.exa,
      country: countryCode(country),
      model: deps.model,
      log: deps.log,
      callModel: async (payload) => {
        const r = await callAnthropicOnce(deps, payload, "exa_read");
        if (!r.ok) {
          deps.log?.(`[parse_meal] exa read failed: ${r.status}`);
          return null;
        }
        onCall();
        onUsage(r.data);
        return r.data;
      },
      suggestSearch: deps.searchRewrite === false ? undefined : async (food, seen) => {
        const r = await callAnthropicOnce(deps, suggestSearchPayload(deps.model, food, seen), "suggest_search");
        if (!r.ok) {
          deps.log?.(`[parse_meal] search rewrite failed: ${r.status}`);
          return null;
        }
        onCall();
        onUsage(r.data);
        return parseSuggestion(r.data);
      },
    }, { name: item.name, brand: item.brand ?? null, prep: item.prep ?? null, eaten: eatenLabel(item) });
    if (out.renamed) onRenamed?.(out.renamed);
    if (out.searchedNoLabel) onNoLabel?.();
    // Counted through the same accumulator as tokens, so the dollars land in
    // usage and index.ts can write the Exa cost row.
    if (out.usd > 0) onUsage({ exa_usd: out.usd });
    for (const st of out.steps) {
      onStep?.({ iter: 1, tool: st.tool, input: { item: item.name, ...(st.input as object) }, result: st.result });
    }
    if (!out.unavailable && (out.finding || !out.labelUnread?.length)) {
      if (out.finding || !deps.webSecondLook || deps.webSecondLook.left <= 0 || !deps.webSearchEnabled || !isBrandedLine(item)) return out.finding ?? undefined;
      deps.webSecondLook.left--;
      const t0 = Date.now();
      const cap = AbortSignal.timeout(WEB_SECOND_LOOK_MS);
      const second = await runSuperLookup(
        { ...deps, abortSignal: deps.abortSignal ? AbortSignal.any([deps.abortSignal, cap]) : cap },
        [item], onUsage, onCall, { exactProduct: true },
      ).catch(() => null);
      const hit = second ? [...second.values()][0] : undefined;
      onStep?.({
        iter: 1,
        tool: "web_second_look",
        input: { item: item.name, ms: Date.now() - t0 },
        result: { found: !!hit, site: hit ? siteOfReadings(hit.readings) ?? null : null },
      });
      return hit;
    }
    onStep?.({
      iter: 1,
      tool: "web_fallback",
      input: out.unavailable
        ? { item: item.name, from: "exa" }
        : { item: item.name, from: "exa_unread", sites: out.labelUnread },
      result: null,
    });
  }
  const found = await runSuperLookup(deps, [item], onUsage, onCall);
  return found?.get(item.name) ?? (found ? [...found.values()][0] : undefined);
}

/** The line as eaten, for the web judges: "1 katori cooked arhar dal". */
export function eatenLabel(item: Pick<ExtractedItem, "name" | "quantity" | "unit" | "prep">): string {
  const qty = Number.isFinite(item.quantity) && item.quantity > 0 ? String(item.quantity) : "";
  return [qty, item.unit?.trim() ?? "", withPrep(item.name, item.prep)].filter(Boolean).join(" ");
}

/** The Precise cache key for a line: its name with its preparation, so a
 *  cooked serving and the dry product are different rows. Before this, "arhar
 *  dal" held a raw panel that every cooked katori then reused. */
export function itemCacheKey(item: Pick<ExtractedItem, "name" | "brand" | "prep">): string {
  return cacheKey(withPrep(item.name, item.prep), item.brand);
}

export async function superLookupOne(
  deps: ParseMealDeps,
  item: ExtractedItem,
  onUsage: (data: any) => void,
  onCall: () => void,
  onStep?: (step: ParseStep) => void,
  onRenamed?: (name: string) => void,
  onNoLabel?: () => void,
  /** Pages were read, and their numbers do not make a label we can serve. */
  onRefused?: (why: string, readings: SourceReading[]) => void,
): Promise<CandidateFood | null> {
  const finding = await webFindingFor(deps, item, onUsage, onCall, onStep, onRenamed, onNoLabel);
  if (!finding || finding.readings.length === 0) return null;

  const reconciled = reconcileReadings(finding.readings, foodLabel(item));
  if ("reason" in reconciled) {
    deps.log?.(`[parse_meal] super lookup rejected "${item.name}": ${reconciled.reason}`);
    onRefused?.(reconciled.reason, finding.readings);
    return null;
  }
  const { per100, fiber_g, how } = reconciled;
  const bad = badLabel(foodLabel(item), { ...per100, fiber_g }, kcalPerSource(finding.readings));
  if (bad) {
    deps.log?.(`[parse_meal] super lookup rejected "${item.name}": ${bad}`);
    onStep?.({ iter: 1, tool: "label_rejected", input: { item: item.name }, result: { why: bad } });
    onRefused?.(bad, finding.readings);
    return null;
  }
  // Only worth a line when a RESCUE answered, and which tier is the rescue moved
  // when consensus became tier 1. This gate was written when the pools were the
  // normal path; left alone it logged "fell back to" on every ordinary lookup
  // and stayed silent on the real fallbacks - the exact noise it exists to
  // prevent, burying the cases worth reading. Caught on review; no test covers
  // it because superLookupOne needs the network mocked to reach this line.
  //
  // Named explicitly rather than "not tier 1" so that adding a tier later fails
  // loudly as an unlogged case rather than quietly as a noisy one.
  const NORMAL_PATHS = ["the page others agree with", "per-macro pools"];
  if (!NORMAL_PATHS.includes(how)) {
    deps.log?.(`[parse_meal] super lookup for "${item.name}" fell back to: ${how}`);
  }

  const { verified } = meetsVerificationBar(per100.kcal, finding.readings);
  // The same evidence, measured the other way. `verified` says whether anyone
  // is allowed to vouch for the number; the spread says how far the readings we
  // actually got sat apart. Both ride out on the candidate, because the cache
  // row is not the only consumer of this verdict: decide has to hedge on a
  // contested number and the client has to badge an uncontested one, and
  // neither can do that from a row it never sees.
  const spread = kcalSpread(finding.readings);
  const servings = servingsFromFinding(finding);
  const site = siteOfReadings(finding.readings);
  // foodLabel, not a bare "brand name": extract reports brand "Parle" AND name
  // "Parle Hide and Seek biscuits", which put "Parle Parle ..." on the card
  // and into precise_cache.display_name (live, ai-coach v186, 2026-09-26).
  // Found under a rewritten name: the card shows the product as it is sold, so
  // the user can see which one we took. The row is saved under that name and
  // the user's words become its alias (below), so both hit it next time.
  const display = finding.searched_as
    ? foodLabel({ name: finding.searched_as, brand: item.brand ?? null })
    : foodLabel(item);
  // The pages' brand when extract left it inside the name (brandFromPages):
  // one value for the cache row and for this turn's candidate.
  const brand = item.brand ?? finding.brand ?? null;

  // Found under a rewritten name: the row is saved under THAT name, which is
  // what the label is for, and the user's words become an alias pointing at it
  // (precise_alias, per user). So this user's "<nickname>" and everyone's
  // "<real name>" hit one row, and the row's name never claims to be the nickname.
  // A rewritten search keeps the line's preparation in its key too, or a cooked
  // and a dry line rewritten to the same name would share one row again.
  const rowKey = finding.searched_as
    ? itemCacheKey({ name: finding.searched_as, brand: item.brand, prep: item.prep })
    : itemCacheKey(item);
  // The row is everybody's: one page is enough to answer this person, and too
  // little to replace a number that two sites agreed on.
  const kept = !verified && deps.preciseCachePut && deps.preciseCacheGet
    ? await deps.preciseCacheGet(rowKey).catch(() => null)
    : null;
  if (deps.preciseCachePut && !(kept?.verified && kept.cache_key === rowKey)) {
    // Never let a cache write cost the user their meal: the lookup already
    // succeeded and the line is good whether or not the row lands.
    const rowId = await deps.preciseCachePut({
      cache_key: rowKey,
      display_name: display,
      // The line as extracted, or the product's own name when the rewrite found
      // it (rowKey above); either way the next identical line still hits.
      brand,
      base_unit: "g",
      ...per100,
      fiber_g,
      servings,
      evidence: finding.readings,
      verified,
      source_note: finding.source_note,
    }).catch((e) => { deps.log?.(`[parse_meal] precise_cache write failed: ${String(e).slice(0, 120)}`); return null; });
    const userKey = itemCacheKey(item);
    if (finding.searched_as && rowId && userKey !== rowKey && deps.preciseAliasPut) {
      await deps.preciseAliasPut(userKey, rowId, null, "lookup")
        .catch((e) => deps.log?.(`[parse_meal] precise_alias write failed: ${String(e).slice(0, 120)}`));
    }
  }

  return {
    food_id: `${EPHEMERAL_ID_PREFIX}web_${itemCacheKey(item)}`,
    name: display,
    brand,
    base_unit: "g",
    ...per100,
    fiber_g,
    servings,
    source: "catalog",
    verified,
    ...(spread === null ? {} : { kcal_spread: spread }),
    ...(site ? { source_site: site } : {}),
  };
}

export function cacheRowToCandidate(row: PreciseCacheRow): CandidateFood {
  const site = siteOfReadings(row.evidence);
  return {
    // Ephemeral, not the row's real uuid: precise_cache is not `foods`, so the
    // id must never reach meal_entries' FK. Addressable for decide, stripped
    // before logging.
    food_id: `${EPHEMERAL_ID_PREFIX}pc_${row.cache_key}`,
    name: row.display_name,
    brand: row.brand,
    base_unit: row.base_unit === "ml" ? "ml" : "g",
    kcal: row.kcal,
    protein_g: row.protein_g,
    carb_g: row.carb_g,
    fat_g: row.fat_g,
    fiber_g: row.fiber_g,
    servings: (row.servings ?? []).filter((sv) => sv && sv.grams > 0),
    source: "catalog",
    ...(site ? { source_site: site } : {}),
    // A hit is the SAME verdict superLookupOne reached, read back instead of
    // re-bought. Dropping it here would have made the badge and decide's
    // hedging flicker on cache state - a food shown as contested on the lookup
    // that paid for it and as plain fact to everyone served from the row.
    // `=== true` because the column is boolean but the row arrives as JSON.
    verified: row.verified === true,
    // Recomputed from the stored readings rather than stored as its own column:
    // it is a pure function of `evidence`, and a second column could go stale
    // against the readings it claims to summarise.
    ...(() => {
      const spread = kcalSpread(row.evidence ?? []);
      return spread === null ? {} : { kcal_spread: spread };
    })(),
  };
}

async function resolveOneItem(
  deps: ParseMealDeps,
  item: ExtractedItem,
  steps: ParseStep[],
  toolCalls: string[],
  /** Lower-cased names of foods this user logs repeatedly (I13). Used ONLY to
   *  stop the reranker discarding them; see the promotion below. */
  stapleNames?: Set<string>,
  /** Super mode: on a cache miss, look the food up on the web INSIDE the
   *  fan-out, before decide and before render. That timing is the whole design
   *  (see the WEB_LOOKUP_TOOL header): upgrade before the card exists and it is
   *  stable, upgrade after and the user watches numbers move under a live Add
   *  button. */
  superLookup?: (
    item: ExtractedItem,
    onRenamed?: (name: string) => void,
    onNoLabel?: () => void,
  ) => Promise<CandidateFood | null>,
): Promise<ResolvedItem> {
  /** Precise: the search rewrite's name for this food, when its label was not
   *  found under the user's words. The catalog ladder below searches it too. */
  let lookedUpAs: string | undefined;
  let labelNotFound = false;
  // ── Precise-cache short-circuit (Phase 7b) ────────────────────────────────
  // Read BEFORE the fan-out, not as another arm of it: the whole point is that
  // a hit costs no web latency and no web quota. 0109's precise_cache_get()
  // returns nothing for a row older than its TTL, and that absence IS the
  // signal to research the food again - staleness is handled in the DB, so
  // there is no freshness check to forget here.
  //
  // Returning early skips the plausibility filter, the reranker, staple
  // promotion and the 6-row cap. That is safe only because a cached row was
  // already verified before it was written, and it is the sole candidate, so
  // there is nothing to rank it against. synthesizeVolumeAnchors still runs -
  // spoon anchors are derived from the row's own cup serving and a cached row
  // deserves them as much as a catalog one.
  if (deps.preciseCacheGet) {
    const key = itemCacheKey(item);
    const tCache0 = Date.now();
    const cached = await deps.preciseCacheGet(key).catch(() => null);
    if (cached) {
      toolCalls.push("precise_cache_hit");
      steps.push({
        iter: 1,
        tool: "precise_cache_hit",
        input: { item: item.name, key, ms: Date.now() - tCache0 },
        result: {
          name: cached.display_name,
          verified: cached.verified === true,
          sources: (cached.evidence ?? []).length,
        },
      });
      return { ...item, candidates: [synthesizeVolumeAnchors(cacheRowToCandidate(cached))], resolvedIdentity: true };
    }
  }

  // Cache miss in Super: pay for the lookup once, here, before the other
  // sources run. A verified web answer is better than anything the catalog
  // ladder can offer for the foods Super exists to handle, so it short-circuits
  // exactly like a hit would; the write-through inside superLookup is what
  // stops the next person paying again.
  if (superLookup) {
    // Our sources first (PRECISE_MATCH_MODE, see ourSources.ts). "on": a row we
    // already hold that Jev and the gate accept answers, and the web is never
    // paid for. "shadow": the same judgement runs BESIDE the web lookup and is
    // only recorded, with the web's answer next to it for comparison, so the
    // user gets exactly what they would have got without it.
    const pm = deps.preciseMatch;
    const ours = pm && pm.mode !== "off" && deps.jev
      ? matchOurSources(
        { jev: deps.jev, findCandidates: pm.findCandidates, log: deps.log, regionRules: deps.regionRules },
        { name: item.name, brand: item.brand ?? null },
      )
      : null;
    if (ours && pm?.mode === "on") {
      const r = await ours;
      steps.push({ iter: 1, tool: "our_sources", input: { mode: "on" }, result: r.trace });
      if (r.match) {
        toolCalls.push("our_sources_match");
        if (r.match.meta.source === "precise" && deps.preciseAliasPut) {
          await deps.preciseAliasPut(itemCacheKey(item), r.match.meta.id, r.match.confidence)
            .catch((e) => deps.log?.(`[parse_meal] precise_alias write failed: ${String(e).slice(0, 120)}`));
        }
        return { ...item, candidates: [synthesizeVolumeAnchors(r.match.food)], resolvedIdentity: true };
      }
    }
    const tWeb0 = Date.now();
    // labelNotFound only when every search RAN and found nothing. A null from
    // an outage or a throw is not "no label exists", and decide would say so.
    let noLabel = false;
    const found = await superLookup(item, (name) => { lookedUpAs = name; }, () => { noLabel = true; }).catch(() => null);
    labelNotFound = !found && noLabel;
    if (ours && pm?.mode === "shadow") {
      // Shadow adds at most SHADOW_GRACE_MS to the answer the user is waiting
      // for, and usually nothing: the match runs beside the web lookup, which
      // takes longer. Past the grace period the step is recorded unfinished
      // and the match keeps running unobserved.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((res) => { timer = setTimeout(() => res(null), SHADOW_GRACE_MS); });
      const r = await Promise.race([ours, late]);
      clearTimeout(timer);
      steps.push({
        iter: 1,
        tool: "our_sources",
        input: { mode: "shadow" },
        result: {
          ...(r ? r.trace : { unfinished: true, grace_ms: SHADOW_GRACE_MS }),
          web: found ? { name: found.name, kcal: found.kcal } : null,
        },
      });
    }
    if (found) {
      toolCalls.push("super_lookup");
      steps.push({
        iter: 1,
        tool: "super_lookup",
        input: { item: item.name, ms: Date.now() - tWeb0 },
        result: { name: found.name, kcal: found.kcal },
      });
      return { ...item, candidates: [synthesizeVolumeAnchors(found)], resolvedIdentity: true };
    }
  }

  // Query ladder: full name, brand-qualified, then progressively fewer words
  // (the 0079 search requires EVERY word to match, so an over-specified name
  // like "almonds raw whole" returns nothing while "almonds" hits). A
  // generalized retry only fires when the specific query found zero rows.
  const queries: string[] = [];
  const push = (q: string) => { if (q && !queries.includes(q)) queries.push(q); };
  // Brand-qualified FIRST. The loop below stops at the first query that
  // returns anything, so leading with the generic name lets a generic row
  // win for a branded item whose own row exists and is never searched for.
  // Only prefix the brand when the name does not already carry it. The model
  // reports brand "Oreo" AND name "Oreo biscuits" for "2 oreo biscuits", which
  // built the query "Oreo Oreo biscuits" - a wasted ~500ms search for a string
  // no row contains, and it pushes a real query off the 4-deep ladder.
  const has = (part: string | null | undefined) =>
    !!part && item.name.toLowerCase().includes(part.toLowerCase());
  const withPart = (part: string | null | undefined, base: string) =>
    part && !base.toLowerCase().includes(part.toLowerCase()) ? `${part} ${base}` : base;
  // The rewrite's name LEADS when there is one: the user's own words already
  // missed on the web, and the 0079 search needs every word to match, so a
  // nickname the label never prints finds nothing in the catalog either.
  if (lookedUpAs) push(lookedUpAs);
  if (item.brand && !has(item.brand)) push(withPart(item.brand, item.name));
  // PREP BELONGS IN THE LADDER, and its absence cost a real case. Extract puts
  // prep in its own field, so "1 cup cooked rice" arrives as name "rice" with
  // prep "cooked" - a ONE-rung ladder that only ever searched "rice" and came
  // back with Rice cake, Rice milk, Rice paper. "cooked rice" returns
  // "Rice, cooked, NFS" as its top row and was never asked for; the gate then
  // picked Rice cake at 30 g against a real cup of ~175 g.
  //
  // This is the mirror of the brand bug in the accept gate: three places
  // rebuild the user's phrase from {brand, prep, name} and each included a
  // different subset. They agree now - ladder and gate both consider all three.
  if (item.prep && !has(item.prep)) push(withPart(item.prep, item.name));
  push(item.name);
  const words = item.name.split(/\s+/).filter(Boolean);
  // Drop LEADING words before trailing ones. Prep state is written as a
  // prefix ("roasted edamame", "boiled egg"), so trimming from the front
  // keeps the food and sheds the modifier; trimming from the back does the
  // reverse and searches for "roasted", losing the identity entirely.
  for (let i = 1; i < words.length; i++) push(words.slice(i).join(" "));
  for (let n = words.length - 1; n >= 1; n--) push(words.slice(0, n).join(" "));
  // Catalog and OFF run CONCURRENTLY and both feed decide - OFF is no longer a
  // miss-only fallback. Our own catalog is largely OFF-derived, so OFF is not a
  // lower-trust tier; decide picks between them and the guardrails recompute
  // and sanity-check whatever it picks. Catalog still leads the merged list
  // (a curated row with real servings should outrank a raw label), and items
  // resolve in parallel, so the meal pays roughly one OFF latency, not N.
  // A multi-word name has TWO plausible identities, and the ladder above only
  // explores one of them. It drops LEADING words first, which is right for
  // "roasted edamame" (prep prefix) and wrong for "paneer bhurji", where the
  // head noun IS the food and the tail is the style: the full query matches
  // nothing (the 0079 search requires every word), so it falls to "bhurji"
  // alone and returns Egg Bhurji. Running BOTH ends and merging lets rerank
  // decide which reading the user meant. Catalog search is ~30ms, so the
  // second query is far cheaper than the wrong food.
  const multiWord = words.length > 1;
  const runCatalog = async (): Promise<CandidateFood[]> => {
    // All ladder queries fire CONCURRENTLY; the ladder's preference order is
    // applied to the results, not to the waiting. The serial version paid the
    // SUM of the queries (measured 300-1400ms EACH against production - the
    // "~30ms" note above was from another region), so a two-success ladder cost
    // 0.7-2.5s. Concurrent, it costs the slowest single query. The trade is
    // that we always run all four searches instead of stopping after two
    // successes - a few extra ~30ms index hits now that the function runs next
    // to the DB, spent to remove a serial wait.
    //
    // Success-counting semantics are unchanged: results merge in ladder order
    // and only the first N successful queries contribute, so the candidate
    // list is identical to what the serial loop produced.
    const ladder = queries.slice(0, 4);
    const settled = await Promise.all(ladder.map(async (q) => {
      toolCalls.push("search_foods");
      const tq0 = Date.now();
      let found: CandidateFood[] = [];
      try {
        found = (await deps.searchFoods(q)).slice(0, 6);
      } catch (e) {
        deps.log?.(`[parse_meal] searchFoods threw for "${q}": ${String(e).slice(0, 120)}`);
      }
      return { q, found, ms: Date.now() - tq0 };
    }));
    const merged: CandidateFood[] = [];
    const seenKeys = new Set<string>();
    let successes = 0;
    for (const { q, found, ms } of settled) {
      const counted = successes < (multiWord ? 2 : 1);
      if (found.length > 0 && counted) {
        successes++;
        for (const c of found) {
          const key = c.food_id ?? `name:${c.name.toLowerCase()}`;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            merged.push(c);
          }
        }
      }
      steps.push({
        iter: 1,
        tool: "search_foods",
        input: { query: q, ms },
        result: { count: found.length, top: found.slice(0, 5).map((c) => c.name) },
      });
    }
    return merged.slice(0, 10);
  };
  // The name the shops print, when the rewrite found one: OFF and FatSecret
  // search by keywords, and the user's nickname was what made them miss.
  const sourceQuery = lookedUpAs ?? foodLabel(item);
  const runOff = async (): Promise<CandidateFood[]> => {
    const q = sourceQuery;
    toolCalls.push("lookup_packaged_food");
    const found: CandidateFood[] = [];
    try {
      const fetchFn = deps.fetchFn ?? fetch;
      const products = await searchOpenFoodFacts(q, fetchFn, deps.log);
      // Backfill so the candidate carries a real food_id (verify needs it) and
      // the NEXT user's catalog search finds it at tier 1 - the catalog is
      // meant to compound with use.
      //
      // CONCURRENTLY. These were awaited one at a time, so a query returning
      // three products paid three sequential cross-region writes INSIDE the
      // user's parse. OFF_TIMEOUT_MS caps the search but not this loop, which
      // is why resolve swung between 1.3s (OFF found nothing) and 4.6s (OFF
      // found three). The writes are independent rows; nothing here reads back
      // what another one wrote.
      const ids = await Promise.all(products.map((p) => deps.backfillOffFood(p)));
      products.forEach((p, i) => {
        found.push({
          food_id: ids[i],
          name: p.name,
          brand: p.brand,
          base_unit: p.base_unit,
          kcal: p.kcal,
          protein_g: p.protein_g,
          carb_g: p.carb_g,
          fat_g: p.fat_g,
          fiber_g: p.fiber_g,
          servings: p.serving ? [p.serving] : [],
          source: "off",
        });
      });
    } catch (e) {
      deps.log?.(`[parse_meal] OFF resolve threw for "${q}": ${String(e).slice(0, 120)}`);
    }
    steps.push({
      iter: 1,
      tool: "lookup_packaged_food",
      input: { query: q },
      result: { count: found.length, top: found.slice(0, 5).map((c) => c.name) },
    });
    return found;
  };

  const runFatSecret = async (): Promise<CandidateFood[]> => {
    if (!deps.searchFatSecret) return [];
    const q = sourceQuery;
    toolCalls.push("lookup_fatsecret");
    let found: CandidateFood[] = [];
    try {
      found = await deps.searchFatSecret(q);
    } catch (e) {
      deps.log?.(`[parse_meal] FatSecret resolve threw for "${q}": ${String(e).slice(0, 120)}`);
    }
    steps.push({
      iter: 1,
      tool: "lookup_fatsecret",
      input: { query: q },
      result: { count: found.length, top: found.slice(0, 5).map((c) => c.name) },
    });
    return found;
  };

  const [catalogCands, offCands, fsCands] = await Promise.all([
    runCatalog(),
    runOff(),
    runFatSecret(),
  ]);
  // Catalog first (a curated row with real servings should outrank a raw
  // label), then OFF, then FatSecret. Dedupe by food_id, falling back to a
  // normalised name for rows with no id of their own.
  const seenKey = new Set<string>();
  const candidates: CandidateFood[] = [];
  for (const c of [...catalogCands, ...offCands, ...fsCands]) {
    const key = c.food_id ?? `name:${c.name.toLowerCase()}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    candidates.push(c);
  }

  // Never offer the model a physically impossible row: it cannot tell a bad
  // label from a good one, and picking it produces confident nonsense. Dropping
  // it here means a saner candidate wins, or the item honestly falls to an
  // estimate. (Keep them if EVERY candidate is junk, so we still show something
  // and the verify-stage flag warns the user.)
  const sane = candidates.filter((c) =>
    implausiblePer100({ kcal: c.kcal, protein_g: c.protein_g, carb_g: c.carb_g, fat_g: c.fat_g }) === null
  );
  if (sane.length !== candidates.length) {
    const dropped = candidates.length - sane.length;
    deps.log?.(`[parse_meal] dropped ${dropped} implausible candidate(s) for "${item.name}"`);
    steps.push({ iter: 1, tool: "implausible_filtered", input: { item: item.name, dropped } });
  }
  let usable = sane.length > 0 ? sane : candidates;
  let rerankTopScore: number | undefined;

  // Another company's product never answers for a food named by brand
  // (brandCheck.ts). What it takes out is kept as `similar`: decide may use it
  // as a range for its own estimate, never as the line.
  let similar: CandidateFood[] = [];
  if (item.brand && deps.jev && usable.length > 0) {
    const check = await otherBrandRows(
      deps.jev,
      { name: lookedUpAs ?? item.name, brand: item.brand },
      usable.map((c) => ({ name: c.name, brand: c.brand })),
    );
    steps.push({ iter: 1, tool: "brand_check", input: { item: item.name, brand: item.brand }, result: check.trace });
    if (check.drop.length > 0) {
      const gone = new Set(check.drop);
      similar = usable.filter((_, i) => gone.has(i)).slice(0, 3);
      usable = usable.filter((_, i) => !gone.has(i));
    }
  }

  // Rerank: the user's own phrase against each candidate, best first. This is
  // where "2 whole eggs" beats "Eggs, chicken, yolk, raw" no matter what order
  // the sources returned. Fail-open: on any miss the merge order stands.
  if (deps.rerankCandidates && usable.length > 1) {
    const rrQuery = lookedUpAs
      ? [item.prep, lookedUpAs].filter(Boolean).join(" ")
      : [item.prep, item.brand, item.name].filter(Boolean).join(" ");
    const docs = usable.map((c) => (c.brand ? `${c.brand} ${c.name}` : c.name));
    const rr = await deps.rerankCandidates(rrQuery, docs).catch(() => null);
    if (rr) {
      usable = rr.order.map((idx) => usable[idx]).filter(Boolean);
      rerankTopScore = rr.topScore;
      steps.push({
        iter: 1,
        tool: "rerank",
        input: { item: item.name },
        // margin recorded for P3: a wide margin is what will let Smart skip
        // the decide call for this item.
        result: {
          top: usable.slice(0, 3).map((c) => c.name),
          margin: Math.round(rr.margin * 1000) / 1000,
          top_score: Math.round(rr.topScore * 1000) / 1000,
        },
      });
    }
  }

  // I13 + 0107: the RERANKER UNDOES PERSONALISATION, so put it back.
  //
  // Measured 2026-08-24 on a user with 7 Toned Milk logs in 14 days. Migration
  // 0107 correctly returned "Toned Milk" as the #1 candidate for the query
  // "milk". The reranker then reordered to Milk-whole / Milk-whole-UHT /
  // Milk-sheeps-raw and dropped Toned Milk out of the top 3 entirely, because
  // it scores the bare word "milk" against candidate NAMES and has no idea what
  // this person drinks every morning.
  //
  // Habit is not a semantic question. The reranker's job is telling "2 whole
  // eggs" from "Eggs, chicken, yolk, raw"; it is not equipped to overrule a food
  // the user has logged repeatedly. So a staple keeps its place at the head and
  // the reranker orders everything below it.
  if (stapleNames && stapleNames.size > 0 && usable.length > 1) {
    const isStaple = (c: CandidateFood) => stapleNames.has(c.name.trim().toLowerCase());
    const mine = usable.filter(isStaple);
    if (mine.length > 0 && mine.length < usable.length) {
      usable = [...mine, ...usable.filter((c) => !isStaple(c))];
      steps.push({
        iter: 1,
        tool: "staple_promoted",
        input: { item: item.name },
        result: { top: usable.slice(0, 3).map((c) => c.name) },
      });
    }
  }

  // decide reads every candidate we pass; past ~6 the list is distractors.
  usable = usable.slice(0, 6);
  return {
    ...item,
    candidates: usable.map(synthesizeVolumeAnchors),
    rerankTopScore,
    ...(lookedUpAs ? { lookedUpAs } : {}),
    ...(labelNotFound ? { labelNotFound } : {}),
    ...(similar.length ? { similar } : {}),
  };
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// House rule: no em/en dashes in any user-facing string. The prompt asks for
// this, but a deterministic scrub beats hoping the model complies.
function scrubDashes(s: string): string {
  return s.replace(/\s*[—–]\s*/g, ", ").replace(/\s{2,}/g, " ").trim();
}

/** `name` is here so the CANDIDATE-fallback branch of verifyItems can run the
 *  same name/row agreement checks the row-read branch does. FatSecret rows are
 *  never persisted, so their ids are ephemeral and getFoodPer100 is skipped for
 *  them - without a name on the fallback, every fatsecret pick bypassed
 *  variantClash and unhonouredGrade entirely. */
export type Per100 = {
  kcal: number;
  protein_g: number;
  carb_g: number;
  fat_g: number;
  fiber_g: number | null;
  name?: string;
};

// ── Name/row agreement ──────────────────────────────────────────────────────
// decide hands back a food_id AND a display name for the same line. They can
// disagree, and when they do the macros follow the id while the user reads the
// name, so a slipped id is invisible: the reported case logged pure YOLK
// macros (347 kcal, 31 g fat per 100 g) under the label "Eggs, chicken, whole,
// raw", 2.6x the real figure for the whole eggs the user actually ate. Two
// guards: repoint the id when the model's own words name a different row it
// was shown, then display the row's real name either way.

/** Order- and punctuation-insensitive, singular-folded token key.
 *  "Eggs, chicken, whole, raw" and "raw whole chicken egg" share a key. */
function nameKey(s: string): string {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w))
    .sort().join(" ");
}

/** Whether `outer` contains every (singular-folded) word of `inner`. */
function coversAllWords(outer: string, inner: string): boolean {
  const fold = (s: string) =>
    s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
      .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));
  const have = new Set(fold(outer));
  const want = fold(inner);
  return want.length > 0 && want.every((w) => have.has(w));
}

/** Mutually exclusive variants that move macros a lot. Only these: a blanket
 *  "the names differ" test fires on every harmless shortening ("Chicken
 *  breast" for "Chicken, breast, meat only, roasted") and a chip the user
 *  learns to ignore is worse than no chip. */
const VARIANT_GROUPS: string[][] = [
  ["whole", "yolk", "white"],  // egg part: 143 vs 347 vs 52 kcal per 100 g
  ["raw", "boiled", "fried", "poached", "scrambled", "roasted", "grilled", "dried"],
  // Fat/protein grade. PHRASES, not words: "double toned" and "toned" are
  // different milks, and "low fat" is two words. Matched longest-first against
  // the whole name so "double toned" never reads as "toned". This group is why
  // a 50 g "low fat paneer" request cannot silently log full-fat paneer (190
  // vs 283 kcal per 100 g), which is exactly what shipped on 2026-08-22.
  ["double toned", "low fat", "full cream", "full fat", "semi skimmed", "skimmed", "toned"],
  ["high protein", "regular"],
];

/** The GRADE groups (fat level, protein claim). Unlike an egg part or a prep
 *  word, a grade the user asked for and the row does not mention is a real
 *  problem: "low fat paneer" matched to a plain "Milky Mist Paneer" row logs
 *  283 kcal/100g against the product's real 190, and nothing else in the chain
 *  notices, because no term CONTRADICTS, the row is simply silent. */
const GRADE_GROUPS = VARIANT_GROUPS.slice(2);

/** What the row is vs what the model called it, when the two contradict each
 *  other inside one group. null when they agree, or when either says nothing. */
export function variantClash(
  said: string,
  rowName: string,
): { said: string; row: string } | null {
  const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
  const a = norm(said), b = norm(rowName);
  for (const group of VARIANT_GROUPS) {
    // Longest first: "double toned" must win over "toned" inside the same name.
    const ordered = [...group].sort((x, y) => y.length - x.length);
    const inSaid = ordered.find((g) => a.includes(` ${g} `));
    if (!inSaid) continue;
    // A row can legitimately list SEVERAL terms of one group: USDA writes
    // "Egg, whole, boiled or poached". If the user's own term is among them
    // there is no contradiction - comparing against whichever term happens to
    // be longest called boiled-vs-poached a clash and rejected the exact row
    // the user wanted.
    if (b.includes(` ${inSaid} `)) continue;
    const inRow = ordered.find((g) => b.includes(` ${g} `));
    if (inRow) return { said: inSaid, row: inRow };
  }
  return null;
}

/** A GRADE the user asked for that the matched row does not claim at all, or
 *  null. Silence is the failure mode variantClash cannot see: no term
 *  contradicts, so the wrong-grade row ships looking confident. */
export function unhonouredGrade(said: string, rowName: string): string | null {
  const norm = (s: string) => ` ${s.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
  const a = norm(said), b = norm(rowName);
  for (const group of GRADE_GROUPS) {
    const ordered = [...group].sort((x, y) => y.length - x.length);
    const inSaid = ordered.find((g) => a.includes(` ${g} `));
    if (!inSaid) continue;
    const rowHasAny = ordered.some((g) => b.includes(` ${g} `));
    if (!rowHasAny) return inSaid;
  }
  return null;
}

/**
 * The grade the user asked for that NO candidate stocks (I11), or null.
 *
 * unhonouredGrade already catches this, but only at verify time, once decide
 * has committed: the line ships with the generic row's macros and a chip
 * apologising for them. By then the damage is done, because the chip does not
 * change the numbers that land in the log.
 *
 * Asking the same question BEFORE decide lets it estimate instead. An estimate
 * of "low fat paneer" lands near the real 190 kcal/100 g; the plain Milky Mist
 * Paneer row it would otherwise take is 283, so the estimate is the more
 * accurate answer even though it is the less confident-looking one. Same for
 * "double toned milk" (42 vs the 58 of the toned row that wins today).
 *
 * Only GRADE_GROUPS, deliberately: fat level and protein claims move macros a
 * long way and are fixed by standard. Prep state and egg part are handled by
 * variantClash, which can see a contradiction rather than a silence.
 */
export function gradeNotStocked(name: string, candidates: CandidateFood[]): string | null {
  if (candidates.length === 0) return null;
  const norm = (x: string) => ` ${x.toLowerCase().replace(/[^a-z]+/g, " ").trim()} `;
  // Longest first, so "double toned" is never read as "toned".
  const longestIn = (group: string[], text: string): string | null =>
    [...group].sort((a, b) => b.length - a.length).find((g) => text.includes(` ${g} `)) ?? null;

  const said = norm(name);
  for (const group of GRADE_GROUPS) {
    const want = longestIn(group, said);
    if (!want) continue;
    // EQUALITY, not mere presence. Two different misses have to be caught and
    // unhonouredGrade only sees one of them:
    //   silence      - "low fat paneer" vs "Milky Mist Paneer" (no grade at all)
    //   contradiction- "double toned milk" vs "Amul Taaza Toned Milk", where the
    //                  row does carry A grade, just the wrong one. variantClash
    //                  spots that later, but only to apologise on the card; by
    //                  then the toned row's 58 kcal/100 ml is already the number
    //                  being logged for a 42 kcal product.
    // Comparing the row's OWN longest term to the user's catches both, and in
    // both directions ("toned" asked, "double toned" row is also a miss).
    if (candidates.some((c) => longestIn(group, norm(c.name)) === want)) continue;
    return want;
  }
  return null;
}

/**
 * Lines a correction did NOT touch (I1).
 *
 * The extract contract asks for the corrected version of EVERY previous line,
 * unchanged ones included, so a correction re-resolves and re-decides the whole
 * meal. Search and rerank are not deterministic across calls, so a line the
 * user never mentioned can come back pointing at a DIFFERENT row: say "make the
 * roti 3" and your dal can quietly change underneath you. Nothing surfaces it,
 * because the correction card legitimately shows every line as new.
 *
 * Matching one of these means we can leave the line out of resolve entirely and
 * let the previous version through untouched, which is both faster and, more to
 * the point, stable.
 *
 * DELIBERATELY STRICT, because the two errors are not symmetrical. Treating a
 * changed line as unchanged silently discards the user's edit; treating an
 * unchanged line as changed just costs a re-resolve. So this demands the same
 * name AND the same amount AND the same unit, and gives up on anything it
 * cannot line up exactly.
 */
/**
 * Two jobs on a correction, and keeping them in one place is what stopped them
 * drifting apart:
 *
 *   1. UN-REPLACE the untouched lines. `replacedNames` is built from every
 *      extracted line's `correctsFoodName`, so a line the model restates
 *      unchanged names ITSELF as the thing it corrects and lands in that set.
 *      A name in there is treated as deliberately replaced, and
 *      keepUncoveredPrevious will then refuse to restore it if decide omits the
 *      line. Un-marking is a CORRECTNESS contract and runs every time.
 *
 *   2. NARROW the re-resolve to what changed (I1). Search and rerank are not
 *      deterministic, so re-resolving an untouched line risks repointing it.
 *      This is an OPTIMISATION and is skipped when every line looks unchanged,
 *      because that almost certainly means we misread the turn.
 *
 * Job 1 used to live inside job 2's `if`. When the branch did not fire the
 * un-marking never ran, and an untouched line stayed marked replaced. Measured
 * on device against v154: logging "poha for breakfast, rajma chawal at lunch,
 * 2 khakhra in the evening" and then saying "make it 2 plates of rajma chawal"
 * returned a card with TWO items. The poha was gone, and its whole Breakfast
 * section with it, though the user never mentioned poha and extract had
 * returned all three lines.
 *
 * `replaced` is mutated in place, which is why it is taken rather than returned.
 */
export function scopeCorrection(
  extItems: ExtractedItem[],
  prevItems: PreviousItem[],
  replaced: Set<string>,
  /** The turn's change is a meal total, not a food: every line unchanged is
   *  then the right answer, not a sign the model missed an edit. */
  mealTotalOnly = false,
): {
  toResolve: ExtractedItem[];
  /** How many lines the NARROWING skipped. 0 both when nothing looked
   *  unchanged and when everything did, which is why `unchangedCount` is
   *  reported separately - those two bails have opposite causes. */
  untouched: number;
  /** How many lines matched a previous line unchanged, before the narrowing
   *  decision. Traced, because "the branch did not fire" is uninterpretable
   *  without knowing whether the count was 0 or all of them. */
  unchangedCount: number;
  /** Names lifted out of `replaced`. These are the lines a restore is now
   *  allowed to bring back; a previous line missing from the final card and
   *  NOT in this list was treated as deliberately swapped out. */
  unreplaced: string[];
  /** One line per entry judged CHANGED, showing what was compared. */
  changed: string[];
  /** Lines the model tagged as untouched whose amount or unit moved anyway.
   *  Never empty for a healthy prompt; each entry is a user edit we obeyed the
   *  tag and dropped. */
  contradictions: string[];
} {
  const passthrough = new Map<number, PreviousItem>();
  // Why each line was judged CHANGED. "unchanged 0" is the shape that costs a
  // line its section, and on its own it does not say which of the three
  // compared fields disagreed - so the cause had to be guessed, twice. This
  // prints the comparison: what the model sent against what the card holds for
  // the same-named line ("-" when there is no line by that name at all, which
  // is a rename rather than a mismatch).
  const changed: string[] = [];
  // The model said "untouched" on a line whose numbers moved. We OBEY the tag
  // (that is the contract now), so this costs the user their edit - and the
  // only reason it would ever be caught is that it is written down here.
  // Anything appearing in this list is a prompt problem, not a code one.
  const contradictions: string[] = [];
  extItems.forEach((it, i) => {
    // A line carrying numbers the user wrote is an edit even when its name and
    // amount match the card: restoring it verbatim would drop the user's numbers.
    const same = it.stated ? null : unchangedInCorrection(it, prevItems);
    if (same) {
      const qtyMoved = Math.abs((it.quantity || 1) - (same.quantity || 1)) >= 0.001;
      const unitMoved = (it.unit || "serving").trim().toLowerCase().replace(/s$/, "") !==
        (same.serving_label || "serving").trim().toLowerCase().replace(/s$/, "");
      if (qtyMoved || unitMoved) {
        contradictions.push(
          `${it.name}: flagged untouched but got ${it.quantity} "${it.unit}" vs stored ${same.quantity} "${same.serving_label}"`,
        );
      }
      passthrough.set(i, same);
      return;
    }
    const byName = prevItems.find(
      (p) => p.food_name.trim().toLowerCase() === it.name.trim().toLowerCase(),
    );
    changed.push(
      byName
        ? `${it.name}: got ${it.quantity} "${it.unit}" vs stored ${byName.quantity} "${byName.serving_label}"`
        : `${it.name}: no previous line by that name`,
    );
  });
  const unreplaced: string[] = [];
  for (const p of passthrough.values()) {
    const key = p.food_name.trim().toLowerCase();
    if (replaced.delete(key)) unreplaced.push(p.food_name);
  }
  // A meal total changes no food. When the model also marked no line as
  // changed and returned as many lines as the card has, every line is the
  // card's own, even one it reworded: "toast" came back as "Toasted Bread",
  // matched nothing, and was looked up again as a new food (real model,
  // 2026-10-11). A line added or removed in the same message changes the count,
  // so it still takes the normal path.
  if (
    mealTotalOnly && extItems.length === prevItems.length &&
    extItems.every((it) => !it.correctsFoodName && !it.stated)
  ) {
    for (const p of prevItems) {
      const key = p.food_name.trim().toLowerCase();
      if (replaced.delete(key)) unreplaced.push(p.food_name);
    }
    return { toResolve: [], untouched: extItems.length, unchangedCount: extItems.length, unreplaced, changed: [], contradictions };
  }
  if (passthrough.size > 0 && (passthrough.size < extItems.length || mealTotalOnly)) {
    return {
      toResolve: extItems.filter((_, i) => !passthrough.has(i)),
      untouched: passthrough.size,
      unchangedCount: passthrough.size,
      unreplaced,
      changed,
      contradictions,
    };
  }
  return {
    toResolve: extItems,
    untouched: 0,
    unchangedCount: passthrough.size,
    unreplaced,
    changed,
    contradictions,
  };
}

/**
 * An "addition" that hands back two or more lines of the card exactly as they
 * are (same name, amount and unit) is a correction the model mis-flagged. An
 * addition lists ONLY the new food, so a line copied back unchanged has no
 * business in it, and two such lines are not a coincidence.
 *
 * Live, 2026-10-19: "i think I had just 75g of chana" came back with all three
 * lines and corrects_previous false. The app appends an addition, so the card
 * showed poori and halwa twice, and the next correction summed the pooris.
 *
 * Two, not one: "another poori" on a card holding "1 poori" is a real
 * addition that matches one line exactly. The cost of the rule is a user who
 * really ate the same two lines again in one message; that turn now edits the
 * card instead of doubling it, which they can see and fix.
 *
 * One copied line is enough when `text` (this message only) does not name its
 * food. An addition lists only food the message names, so a card line the
 * message never mentions came from the card. Live, 2026-11-09: "2 boiled eggs"
 * made a one-line card, and "And a banana" came back as the egg line plus a
 * banana, flagged an addition. The app appended both and the eggs counted
 * twice. "3 more pooris and a dosa" still adds: it names the poori. "one
 * more" on a one-banana card still adds: nothing new rode with the copy. The
 * trade-off left: "2 anda aur kela" on a "2 boiled egg" card reads as a copy,
 * since "anda" is not "egg". The card then shows no extra eggs, which the user
 * can see and fix; doubled eggs they may never notice.
 */
export function copiesCardLines(extItems: ExtractedItem[], prevItems: PreviousItem[], text?: string): boolean {
  // Letters of any script: ASCII only made every Devanagari name "", so two
  // different foods compared equal.
  const norm = (x: string) => foodNameKey(x);
  // "piece" / "pieces", "puri" / "puries", "box" / "boxes", "berry" /
  // "berries": one is the other plus a plural ending, and nothing else, so
  // "can" never matches "candy".
  // A stored label often carries its own "1" ("1 piece", "1 cup, cooked")
  // where the copied line says "piece": the count is the quantity, not the unit.
  const bare = (u: string) => norm(u).replace(/^1 /, "");
  const sameUnit = (a: string, b: string) => {
    const x = bare(a), y = bare(b);
    if (x === y) return true;
    const [short, long] = x.length <= y.length ? [x, y] : [y, x];
    return long === `${short}s` || long === `${short}es` ||
      (short.endsWith("y") && long === `${short.slice(0, -1)}ies`);
  };
  const copies = extItems.filter((it) =>
    !it.stated && prevItems.some((p) =>
      norm(p.food_name) === norm(it.name) &&
      Math.abs((it.quantity || 1) - (p.quantity || 1)) < 0.001 &&
      sameUnit(it.unit || "serving", p.serving_label || "serving")
    )
  );
  if (copies.length >= 2) return true;
  // The one-line rule needs all of these, or "one more" / "same again" on a
  // one-line card (the copy is the whole answer) would lose a real addition:
  // - a food beside the copy that is not on the card (the banana): the turn
  //   really is an addition, and the copy rode along with it;
  // - Latin letters in the message, and a name with words to compare: the
  //   check is by words, and a name in another script has none.
  if (text === undefined || copies.length !== 1 || !/[a-z]/i.test(text)) return false;
  if (!extItems.some((it) => !copies.includes(it))) return false;
  const named = foodWords(copies[0].name);
  if (named.length === 0) return false;
  const said = new Set(foodWords(text));
  return !named.some((w) => said.has(w));
}

/**
 * The food a correction swapped out of a line, or null when the line was not a
 * swap. "why are u taking boiled chana, when I said navratri chana" tags the
 * new line with corrects_food_name "boiled chana": that food is rejected for
 * this line. An EDIT that keeps the food ("omelette" -> "3 egg omelette") is
 * not a swap: every word of one name is in the other.
 *
 * Live, 2026-10-19: the swap was understood, then food memory matched "boiled
 * chana" again and put it straight back.
 */
export function rejectedFood(
  item: Pick<ExtractedItem, "name" | "correctsFoodName"> & { prep?: string | null },
  prevItems: PreviousItem[],
): string | null {
  const target = item.correctsFoodName?.trim();
  if (!target) return null;
  // The line as named, with the preparation extract split out of the name
  // ("egg" + prep "fried" is "fried egg"), the same join memory matching uses.
  const named = memoryLineName({ name: item.name, prep: item.prep ?? null });
  const words = (x: string) => new Set(foodWords(x));
  const a = words(named), b = words(target);
  if (a.size === 0 || b.size === 0) return null;
  const within = (x: Set<string>, y: Set<string>) => [...x].every((w) => y.has(w));
  // A grade or variant ("toned milk" -> "double toned milk") or a preparation
  // the old line did not have ("egg" -> "fried egg") changes the product.
  const newPrep = prepStateOf(named);
  if (variantClash(named, target) || variantClash(target, named) || (newPrep !== null && newPrep !== prepStateOf(target))) {
    return cardName(target, prevItems);
  }
  // Words dropped ("boiled chana" -> "chana"): an edit. The user only stopped
  // naming a detail, which says nothing against the old food.
  if (within(a, b)) return null;
  // Words added: an edit only when they are an amount or a size ("omelette" ->
  // "3 egg omelette", "dosa" -> "large dosa"). Any other added word names a
  // different food ("paneer" -> "paneer butter masala"), so it is a swap.
  if (within(b, a) && onlyAmountWords([...a].filter((w) => !b.has(w)), foodWords(named))) return null;
  return cardName(target, prevItems);
}

/** The card's own spelling of a line, when the target names one. */
function cardName(target: string, prevItems: PreviousItem[]): string {
  return prevItems.find((p) => foodNameKey(p.food_name) === foodNameKey(target))?.food_name ?? target;
}

// Size only. Not "whole", "full" or "extra": "whole milk", "full cream" and
// "extra cheese" name a different product, not a bigger portion.
const SIZE_ADJECTIVES = new Set(["small", "medium", "large", "big", "mini", "half", "regular", "jumbo", "little"]);

/** A name's words with plurals folded ("eggs" is "egg", "rotis" is "roti"),
 *  the same folding nameKey uses. Without it "make it 3 eggs" on an "Egg" line
 *  read as a swap and dropped the line's own row. */
function foodWords(x: string): string[] {
  return foodNameKey(x).split(" ").filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
}

/** Added words that only say how much or how big: numbers, the word right
 *  after a number ("3 egg"), sizes, measures and portion words. */
function onlyAmountWords(added: string[], tokens: string[]): boolean {
  const counted = new Set<string>();
  tokens.forEach((t, i) => { if (/^\d/.test(t) && tokens[i + 1]) counted.add(tokens[i + 1]); });
  return added.every((w) =>
    /^\d/.test(w) || counted.has(w) || SIZE_ADJECTIVES.has(w) || MEASURE_WORDS.has(w) ||
    MASS_UNITS.has(w) || GENERIC_PORTION_WORDS.has(w)
  );
}

/** A food name as compared here: lower case, letters, marks and digits of any
 *  script, single spaces. Marks matter: Devanagari vowel signs are \p{M}, and
 *  dropping them turned "चना" (chana) into "चन" and "चने" into "चन" too. */
export function foodNameKey(x: string): string {
  return x.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

/** Drop what is named as the rejected food (same words in any order) or is
 *  the rejected line's own catalog row. Best effort: the row id is found only
 *  when corrects_food_name names the card line as the card spells it, and a
 *  row under a different label ("Chickpeas, mature, boiled") is not caught.
 *  earlier_text and decide's candidate rules carry the rest. */
export function withoutRejected<T>(
  list: T[],
  rejected: string | null,
  nameOf: (t: T) => string,
  prevItems: PreviousItem[] = [],
): T[] {
  if (!rejected) return list;
  const key = foodNameKey(rejected);
  // Word order does not make another food: "Chana, boiled" is "boiled chana".
  const sorted = (x: string) => foodWords(x).sort().join(" ");
  const id = prevItems.find((p) => foodNameKey(p.food_name) === key)?.food_id ?? null;
  return list.filter((t) => {
    if (sorted(nameOf(t)) === sorted(rejected)) return false;
    const fid = (t as { food_id?: string | null }).food_id;
    return !(id && fid && fid === id);
  });
}

export function unchangedInCorrection(
  item: ExtractedItem,
  previous: PreviousItem[],
): PreviousItem | null {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const unit = (x: string) => norm(x).replace(/s$/, "");
  // A RE-TARGET is a change, however tidy it looks. "actually paneer not tofu"
  // keeps the amount and the unit and points corrects_food_name at the old
  // line, so keying off that field alone reads it as untouched and throws the
  // swap away. The item's OWN name has to be the one already on the card.
  // THE TAG DECIDES, and the comparison below no longer overrules it.
  //
  // Sarthak's call, and the traces back it: comparing name + amount + serving
  // label is what kept reporting untouched lines as changed. A model-chosen
  // label ("plate") against a stored one ("serving") is a mismatch to string
  // equality and not a change to a person, and a line wrongly called changed is
  // re-resolved and re-sectioned - which is how a logged day lost its
  // grouping. The model knows what it edited; it says so in this field.
  //
  // ANY non-null tag means changed. That covers both shapes the prompt asks
  // for: a line correcting itself (amount, serving label or macros edited) and
  // a swap naming a different line ("Muesli" replacing "Corn Flakes").
  //
  // The risk, stated plainly because it is real and accepted: if the model
  // returns null on a line it DID change, that edit is passed through
  // untouched and silently dropped. scopeCorrection traces exactly that
  // contradiction - tag says untouched, numbers disagree - so it is visible in
  // a trace rather than only in a user's day.
  if (item.correctsFoodName) return null;
  const target = norm(item.name);
  // Scan ALL same-named lines, do not stop at the first. A meal can hold two
  // entries sharing a name and differing only in size - the "chai 75 g / chai
  // 150 g" case this file calls out elsewhere - and returning on the first one
  // would report a genuinely unchanged line as changed whenever the matching
  // duplicate is not first in the array. That is the safe direction (an extra
  // re-resolve, not lost data), but a re-resolve is exactly the
  // nondeterministic repoint I1 exists to avoid, so do not accept it needlessly.
  const named = previous.filter((p) => {
    if (norm(p.food_name) !== target) return false;
    // A prep word the previous line never carried IS a change ("make the egg
    // boiled"), and it renames the food rather than editing it.
    if (item.prep && !norm(p.food_name).includes(norm(item.prep))) return false;
    return true;
  });
  if (named.length === 0) return null;
  if (named.length === 1) return named[0];
  // Amount and unit are now ONLY a tie-break, not a verdict. A meal can hold
  // two lines sharing a name and differing in size ("chai 75 g" and "chai
  // 150 g"), and passing the wrong one through would hand back the wrong
  // numbers. Prefer the exact match; give up rather than guess.
  const exact = named.find((p) =>
    Math.abs((item.quantity || 1) - (p.quantity || 1)) < 0.001 &&
    unit(item.unit || "serving") === unit(p.serving_label || "serving")
  );
  return exact ?? null;
}

/**
 * Does a removal phrase name this line? (I6a)
 *
 * Directional on purpose. wordsOverlap asks "are these the same food", which
 * needs the SHORTER side fully covered - and that is the wrong question here.
 * "remove the milk" against "Toned Milk" makes the ROW the shorter side, so it
 * demanded a match for "toned" inside the user's phrase, found none, and
 * reported no match. The line then looked accidentally dropped and
 * keepUncoveredPrevious put it back: the exact resurrection I6a exists to stop.
 * Migration 0106 made this common by adding multi-word graded names.
 *
 * So: strip the command words, then ask only that what REMAINS appears in the
 * row's name. "milk" is inside "toned milk"; the row may be more specific than
 * the user bothered to be, which is the normal case.
 */
const REMOVAL_FILLER = new Set([
  "remove", "delete", "drop", "scratch", "cancel", "undo", "take", "off", "out",
  "the", "that", "this", "those", "these", "a", "an", "my", "i", "did", "not",
  "have", "had", "no", "from", "it", "one", "and", "please", "just",
]);

export function removalNames(phrase: string, rowName: string): boolean {
  const words = (x: string) =>
    x.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
  const needle = words(phrase).filter((w) => !REMOVAL_FILLER.has(w));
  if (needle.length === 0) return false;
  const hay = words(rowName);
  if (hay.length === 0) return false;
  return needle.every((n) => hay.some((h) => nearWord(n, h)));
}

/**
 * Which previous line does a removal phrase actually name? (I6a)
 *
 * removalNames answers "could this phrase refer to this row", which is too
 * loose to act on when several rows could answer yes. "remove the milk" against
 * a meal holding BOTH "Milk" and "Chai / Milk Tea" matches both, and treating
 * every match as removed deletes a drink the user never mentioned - then, if it
 * was the only other line, trips the empty-meal path and wipes the card.
 *
 * So pick ONE: the candidate carrying the fewest words the phrase did not ask
 * for. "Milk" adds nothing beyond "milk"; "Chai / Milk Tea" adds two. Ties go
 * to the first, and no candidate returns null rather than guessing.
 */
/**
 * Mark the lines a typed double check named (research_food_names), so research
 * looks up only those. A line the client already marked (the tapped button)
 * wins and the names are ignored. Each name resolves to ONE line, the same way
 * a removal does, by food_name or by the user's own words for the line. Names
 * that match nothing come back as `unmatched`, so the caller can ask.
 */
export function markResearchTargets(
  previous: PreviousItem[],
  names: unknown,
): { lines: PreviousItem[]; unmatched: boolean } {
  const none = { lines: previous, unmatched: false };
  if (previous.some((p) => p.research === true) || !Array.isArray(names)) return none;
  const wanted = names.filter((n): n is string => typeof n === "string" && n.trim() !== "").map((n) => n.trim());
  if (wanted.length === 0) return none;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // The user's-words view keeps each line's position, so a match maps back by
  // index and two lines sharing a said_name can never swap.
  const saidView = previous.map((p) => ({ ...p, food_name: p.said_name ?? "" }));
  const hit = new Set<number>();
  for (const n of wanted) {
    let at = previous.findIndex((p) => norm(p.food_name) === norm(n) || (!!p.said_name && norm(p.said_name) === norm(n)));
    if (at < 0) {
      const byName = bestRemovalTarget(n, previous);
      at = byName ? previous.indexOf(byName) : -1;
    }
    if (at < 0) {
      const bySaid = bestRemovalTarget(n, saidView);
      at = bySaid ? saidView.indexOf(bySaid) : -1;
    }
    if (at >= 0) hit.add(at);
  }
  // Named, and nothing on the card answers to it: the caller asks which line,
  // rather than guessing or checking lines the user never meant.
  if (hit.size === 0) return { lines: previous, unmatched: true };
  return { lines: previous.map((p, i) => (hit.has(i) ? { ...p, research: true } : p)), unmatched: false };
}

export function bestRemovalTarget(phrase: string, previous: PreviousItem[]): PreviousItem | null {
  const words = (x: string) => x.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
  let best: PreviousItem | null = null;
  let bestExtra = Infinity;
  for (const p of previous) {
    if (!removalNames(phrase, p.food_name)) continue;
    const extra = words(p.food_name).length;
    if (extra < bestExtra) {
      best = p;
      bestExtra = extra;
    }
  }
  return best;
}

/** Repoint a line whose food_id contradicts its own name.
 *
 *  Deliberately narrow: it moves the id only when another candidate FROM THE
 *  SAME SEARCH carries a name the model wrote out token-for-token. That is a
 *  slip rather than a judgement call, so acting on it is safe. Anything looser
 *  would overrule deliberate picks, where the model shortens a branded row's
 *  name or names a row no search returned. Everything it cannot fix is still
 *  made visible downstream by the row-name display + variant chip. */
export function retargetMismatchedIds(
  items: ParsedItem[],
  resolved: ResolvedItem[],
  log?: (msg: string) => void,
): ParsedItem[] {
  if (resolved.length === 0) return items;
  return items.map((item) => {
    // fatsecret included: it is a real candidate source, so a decide slip onto
    // the wrong fs: id is the same fixable mistake as a catalog slip. Excluding
    // it left the newest source as the only one with no id repair, downgrading
    // a correctable slip into a mere warning chip.
    if (
      !item.food_id ||
      (item.source !== "catalog" && item.source !== "off" && item.source !== "fatsecret")
    ) return item;
    // The candidate set this line was actually chosen from.
    const group = resolved.find((r) => r.candidates.some((c) => c.food_id === item.food_id));
    if (!group) return item;
    const chosen = group.candidates.find((c) => c.food_id === item.food_id);
    const key = nameKey(item.food_name);
    if (!key || (chosen && nameKey(chosen.name) === key)) return item;
    // A chosen row that CONTAINS every word of the stated name is the model
    // shortening a label it meant ("Toned milk" for "Amul taaza Toned Milk"),
    // not slipping. Only a name the chosen row contradicts is evidence of a
    // slip, so this is what keeps the rule off deliberate branded picks.
    if (chosen && coversAllWords(chosen.name, item.food_name)) return item;
    const exact = group.candidates.find(
      (c) => c.food_id && c.food_id !== item.food_id && nameKey(c.name) === key,
    );
    if (!exact) return item;
    log?.(
      `[parse_meal] id/name slip: "${item.food_name}" pointed at ` +
      `"${chosen?.name ?? item.food_id}", repointed to the row it names`,
    );
    return { ...item, food_id: exact.food_id, source: exact.source };
  });
}

// The receipts step: for items the model matched to a real food row, recompute
// line macros from the row's per-100 values so catalog-backed numbers are
// deterministic, never model arithmetic.
//
// `fallback` carries the per-100 values the resolve stage already fetched for
// each candidate. It matters because the decide schema tells the model to OMIT
// macros whenever food_id is set, and sanitizeItems defaults anything missing
// to 0: if the row read then fails, there are no model numbers to fall back on
// and the line would ship as a silent 0 kcal food. The candidate we offered in
// the first place is the right answer there, and costs no extra query.
/**
 * Ephemeral ids have done their job (addressing a candidate for decide and
 * keying the per-100 recompute). Drop them before the client can try to log one
 * against meal_entries.food_id, which is a uuid FK into `foods` - an `fs:` id
 * fails that insert, so the user cannot log the meal they just confirmed.
 *
 * This is a helper rather than an inline map because EVERY return path owes it:
 * the skip-decide path returns early and used to bypass the inline version.
 *
 * It also stamps `verified`, and that is not a stowaway: the food_id is the
 * ONLY handle from a logged line back to the candidate its numbers came from,
 * and the very next statement here throws that handle away. Doing it anywhere
 * else means either doing it before the guardrails (where reconcileQuantity and
 * the variant checks can still repoint a line) or after the id is gone. Riding
 * along with the strip also inherits its one real guarantee - that every return
 * path calls it - instead of adding a second step each path could forget.
 */
/** What a line answered from the user's memory carries onto the card. */
export interface MemoryStamp {
  note: string;
  level: ParseTier;
  source: ParsedItem["source"];
  canonical_name?: string;
  input_name?: string;
  /** The remembered food's origin; a memory line is a copy of it. */
  origin?: FoodOrigin;
  copied_from?: CopiedFrom;
  recipe?: RecipePart[];
  /** The variants to offer beside this food (MemoryFood.alsoFoods), priced
   *  once the line's final weight is known. */
  swap?: { foods: MemoryFood[]; timeZone?: string | null };
}

// "recipe": a remembered dish built from its parts is served as one, with its
// parts (memoryStamp), never relabelled as a catalog row.
const MEMORY_SOURCES = new Set<ParsedItem["source"]>(["catalog", "off", "fatsecret", "web", "estimate", "manual", "recipe"]);

/** The ephemeral candidate id for a remembered food: unique per food, so the
 *  final line maps back to it exactly, and stripped before the client sees it. */
export function memoryFoodId(food: MemoryFood): string {
  return `${EPHEMERAL_ID_PREFIX}mem_${food.key}`;
}

export function memoryStamp(food: MemoryFood, timeZone?: string | null, inputName?: string): MemoryStamp {
  const src = (food.source ?? "") as ParsedItem["source"];
  return {
    canonical_name: food.name,
    input_name: inputName,
    note: memoryNote(food, timeZone),
    level: food.level,
    source: MEMORY_SOURCES.has(src) ? src : "catalog",
    origin: food.origin ?? originOf({ source: food.source, food_id: food.food_id }),
    copied_from: "memory",
    ...(food.recipe ? { recipe: food.recipe } : {}),
    ...(food.alsoFoods?.length ? { swap: { foods: food.alsoFoods, timeZone } } : {}),
  };
}

/** Each other variant at the served line's weight, from the user's own
 *  per-100 numbers. Empty when there is nothing to offer or no weight. */
export function memoryAlternatives(foods: MemoryFood[], grams: number, timeZone?: string | null): ParsedSwap[] {
  if (!(grams > 0)) return [];
  const f = grams / 100;
  return foods.map((alt) => {
    const src = (alt.source ?? "") as ParsedItem["source"];
    return {
      food_name: alt.name,
      grams: round1(grams),
      kcal: round1(alt.per100.kcal * f),
      protein_g: round1(alt.per100.protein_g * f),
      carb_g: round1(alt.per100.carb_g * f),
      fat_g: round1(alt.per100.fat_g * f),
      fiber_g: alt.per100.fiber_g == null ? null : round1(alt.per100.fiber_g * f),
      source: MEMORY_SOURCES.has(src) ? src : "catalog",
      assumption: memoryNote({ ...alt, also: [] }, timeZone),
      numbers_tier: alt.level,
    };
  });
}

/** For a build that draws the swap chip, the note stops telling the user to
 *  type the other variant's name: the chip does it in one tap. memoryNote
 *  writes that sentence, so this removes exactly what it wrote. */
export function forSwapChips(it: ParsedItem): ParsedItem {
  if (!it.alternatives?.length || !it.assumption) return it;
  const sentence = alsoSentence(it.alternatives.map((a) => a.food_name));
  return it.assumption.endsWith(sentence) ? { ...it, assumption: it.assumption.slice(0, -sentence.length) } : it;
}

/** How far a remembered piece may sit from the catalog's before it is not
 *  trusted: over 2.5x or under 0.4x. A small and a large piece of most foods
 *  fall well inside that; a dried fig at 50 g against 8 g does not. */
export const PIECE_RATIO_LIMIT = 2.5;

/** A catalog row is the remembered food when it names every word of it and
 *  at most one more ("dried fig" -> "Fig, dried" and "Figs, dried, uncooked";
 *  not "Fig bar" or "Fig newtons" for "dried fig"). Plurals count as one word. */
export function sameFoodName(remembered: string, row: string): boolean {
  const words = (x: string) => x.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w));
  const mine = new Set(words(remembered));
  const theirs = new Set(words(row));
  if (mine.size === 0 || ![...mine].every((w) => theirs.has(w))) return false;
  return [...theirs].filter((w) => !mine.has(w)).length <= 1;
}

/** The catalog search behind the piece check may take this long, no more. */
export const PIECE_CHECK_TIMEOUT_MS = 1500;

/**
 * A remembered weight for ONE piece, checked against what the catalog says one
 * piece of that food weighs. The per-100 numbers are kept either way: only the
 * piece weight is replaced, and only when it is far off.
 *
 * Live, 2026-10-19: an earlier AI log had saved "1 dried fig = 50 g". Memory
 * copied it ("Same as you logged on Oct 14"), so one fig logged 125 kcal. The
 * catalog's dried fig rows say 8 g a fig.
 *
 * Which remembered number is kept follows the catalog too. A wrong piece
 * weight on its own (the Oct 14 fig: 50 g at 250 kcal per 100 g) keeps the
 * per-100 numbers. When the per-100 numbers are far off as well, the user's
 * calories for one piece are the part that was right (the same user then typed
 * "1 dried fig (25 cals)", saved as 50 g, i.e. 50 kcal per 100 g), so those
 * calories are kept and the per-100 numbers rescaled to the new weight.
 *
 * Runs only when the user counted pieces (no weight typed) and the memory
 * holds a piece serving. Any failure keeps the memory as it was.
 */
export async function checkRememberedPiece(
  deps: Pick<ParseMealDeps, "searchFoods">,
  item: Pick<ExtractedItem, "unit">,
  food: MemoryFood,
): Promise<{ food: MemoryFood; check: { memory_g: number; catalog_g: number | null; row?: string; replaced: boolean; note: string; kept?: string } | null }> {
  const sv = food.serving;
  const unit = (item.unit ?? "").trim().toLowerCase();
  // Pieces only, on both sides: "1 cup" of a food remembered by the piece
  // is an amount, and a piece weight has nothing to say about it.
  const unitIsAmount = MASS_UNITS.has(unit) || unit.split(/[^a-z]+/).some((w) => MEASURE_WORDS.has(w));
  if (!sv || !(sv.grams > 0) || unitIsAmount || !namesAPiece({ label: sv.label, grams: sv.grams })) {
    return { food, check: null };
  }
  // Bounded: this sits on the memory path, and a slow search must cost at most
  // this long before the memory is used as it was.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const rows = await Promise.race([
    // Inside a promise, so a search that throws before returning one is caught too.
    Promise.resolve().then(() => deps.searchFoods(food.name)).catch(() => [] as CandidateFood[]),
    new Promise<CandidateFood[]>((res) => { timer = setTimeout(() => res([]), PIECE_CHECK_TIMEOUT_MS); }),
  ]);
  clearTimeout(timer);
  const pieces: { grams: number; label: string; row: string; kcal100: number; cand: CandidateFood }[] = [];
  for (const row of rows.slice(0, 5)) {
    // Per 100 g on both sides: a per-100 ml row is not comparable.
    if (row.base_unit !== "g" || !sameFoodName(food.name, row.name)) continue;
    const one = row.servings.map(perOneServing).find((s) =>
      s.grams > 0 && !isBasisServing(s) && namesAPiece(s) && !/\b(cup|tbsp|tsp|serving)\b/i.test(s.label)
    );
    if (one) pieces.push({ grams: one.grams, label: one.label, row: row.name, kcal100: row.kcal, cand: row });
  }
  if (pieces.length === 0) {
    return { food, check: { memory_g: sv.grams, catalog_g: null, replaced: false, note: "" } };
  }
  pieces.sort((a, b) => a.grams - b.grams);
  // The middle row; with an even count, the lighter of the two middle ones.
  // Deliberate: a wrong replacement toward a lighter piece over-counts less.
  const ref = pieces[Math.floor((pieces.length - 1) / 2)];
  const ratio = sv.grams / ref.grams;
  if (ratio <= PIECE_RATIO_LIMIT && ratio >= 1 / PIECE_RATIO_LIMIT) {
    return { food, check: { memory_g: sv.grams, catalog_g: ref.grams, row: ref.row, replaced: false, note: "" } };
  }
  const per100Ratio = ref.kcal100 > 0 ? food.per100.kcal / ref.kcal100 : 1;
  const per100Fits = per100Ratio <= PIECE_RATIO_LIMIT && per100Ratio >= 1 / PIECE_RATIO_LIMIT;
  // Keep the calories for one piece: every per-100 number scales by old/new grams.
  const k = sv.grams / ref.grams;
  const scaled = {
    kcal: round1(food.per100.kcal * k),
    protein_g: round1(food.per100.protein_g * k),
    carb_g: round1(food.per100.carb_g * k),
    fat_g: round1(food.per100.fat_g * k),
    fiber_g: food.per100.fiber_g === null ? null : round1(food.per100.fiber_g * k),
  };
  // Neither remembered number fits: the calories for one piece, carried to the
  // catalog's weight, are still far from the catalog's per-100. Nothing in the
  // memory is right, so the catalog row answers.
  const scaledRatio = ref.kcal100 > 0 ? scaled.kcal / ref.kcal100 : 1;
  const scaledFits = scaledRatio <= PIECE_RATIO_LIMIT && scaledRatio >= 1 / PIECE_RATIO_LIMIT;
  const kept = per100Fits ? null : scaledFits ? "kcal_per_piece" : "catalog";
  const per100 = kept === null ? food.per100 : kept === "kcal_per_piece" ? scaled : {
    kcal: ref.cand.kcal, protein_g: ref.cand.protein_g, carb_g: ref.cand.carb_g, fat_g: ref.cand.fat_g, fiber_g: ref.cand.fiber_g,
  };
  const note = `One piece was ${round1(sv.grams)} g there, far from a typical ${round1(ref.grams)} g, so I used ${round1(ref.grams)} g` +
    (kept === "kcal_per_piece" ? " and kept your calories for one piece" : kept === "catalog" ? " and the catalog's numbers" : "");
  return {
    food: { ...food, per100, serving: { label: ref.label, grams: ref.grams } },
    check: { memory_g: sv.grams, catalog_g: ref.grams, row: ref.row, replaced: true, note, ...(kept ? { kept } : {}) },
  };
}

/** Jev's bar for "this challenge also says how much or how big". */
export const STATES_FIX_FLOOR = 0.6;

/** Said to the extract model on its second try, after Jev found an amount or a
 *  size in a message it filed as a bare question. */
export const STATES_FIX_NOTE = "\nThis message questions previous_meal AND says how much or how big something on it was: a count, a weight, or a size word. " +
  "That is a QUESTION THAT ALSO STATES THE FIX: set corrects_previous true and list every line of previous_meal, with the line it is about corrected to what the user said. " +
  "A size word with no number (small, tiny, big) changes that line's weight to the smaller or larger portion of that food; keep the count the user gave.";

/** Does a message that challenges the card also say how much or how big a
 *  line was? Jev's probability, or null when Jev could not answer. */
export async function statesTheFix(
  jev: JevDeps,
  text: string,
  prev: PreviousItem[],
  recentTurns?: { role: "user" | "drona"; text: string }[],
): Promise<number | null> {
  const res = await askJev(
    {
      message: text,
      card: prev.map((p) => `${p.quantity} ${p.serving_label} ${p.food_name} (${round1(p.grams)} g)`),
      ...(recentTurns?.length ? { recent_turns: recentTurns.slice(-2).map((t) => ({ [t.role]: t.text.slice(0, 240) })) } : {}),
    },
    {
      states_fix: {
        type: "noul",
        instructions:
          "The user is questioning or complaining about a line on the food card. True when the message also says how much or how big that food was: a count, a weight, or a size word such as small or big, in any language. False when it only questions, complains or asks to check, with no amount or size.",
      },
    },
    jev,
  );
  return res.ok ? asNoul(res.response.answers.states_fix) : null;
}

/** A remembered food as a catalog candidate, for Thorough and Precise. */
export function memoryCandidate(food: MemoryFood): CandidateFood {
  return {
    food_id: memoryFoodId(food),
    name: food.name,
    brand: food.brand ?? null,
    base_unit: "g",
    kcal: food.per100.kcal,
    protein_g: food.per100.protein_g,
    carb_g: food.per100.carb_g,
    fat_g: food.per100.fat_g,
    fiber_g: food.per100.fiber_g,
    servings: food.serving ? [{ label: food.serving.label, grams: food.serving.grams, is_default: true }] : [],
    source: "catalog",
  };
}

/** The words the memory match compares: the preparation joined back onto the
 *  name, unless the name already says it. */
export function memoryLineName(it: { name: string; prep?: string | null }): string {
  const prep = (it.prep ?? "").trim();
  if (!prep || memoryKey(it.name).includes(memoryKey(prep))) return it.name;
  return `${prep} ${it.name}`;
}

/** The user's own numbers for a line, per 100 g, or null when they gave none
 *  or they cannot be put on a per-100 basis without guessing. */
export function statedFor(it: ExtractedItem): StatedPer100 | null {
  if (!it.stated) return null;
  const unit = it.unit.trim().toLowerCase();
  // A line total converts only against a weight the user TYPED: a g/ml amount,
  // or a weight beside a count ("2 slices (~50 g)"). The model's own gram
  // guess would make "Your numbers: 200 kcal for 60 g" half ours.
  const lineGrams = MASS_UNITS.has(unit) && it.quantity > 0 ? it.quantity : it.typedGrams ?? null;
  return statedPer100(it.stated, lineGrams, PLAUSIBLE.maxKcalPer100);
}

/** The user's own total for one line that statedFor cannot put per 100 g: a
 *  total with no typed weight ("280 cals of poha"), or a per-serving panel
 *  with no serving weight. null when there is none. */
export function userLineTotal(it: ExtractedItem): StatedTotal | null {
  if (!it.stated || statedFor(it)) return null;
  return statedLineTotal(it.stated, it.quantity, MASS_UNITS.has(it.unit.trim().toLowerCase()));
}

/** What a line answered by the user's own numbers carries onto the card. They
 *  are the user's, so the saved line is 'manual' and serves every tier. */
export function statedStamp(s: StatedPer100, filled: "looked up" | "estimated"): MemoryStamp {
  return { note: statedNote(s, filled), level: "precise", source: "manual", origin: "user_typed" };
}

/** A Thorough/Precise candidate carrying the user's numbers: all of them for a
 *  full panel, or theirs over `base` for the fields they gave. */
export function statedCandidate(s: StatedPer100, it: ExtractedItem, base?: CandidateFood): CandidateFood {
  const per = base ? fillStated(s, base) : fillStated(s, { protein_g: 0, carb_g: 0, fat_g: 0, fiber_g: null });
  const unit = it.unit.trim().toLowerCase();
  const printed = s.serving_g && !MASS_UNITS.has(unit)
    ? [{ label: it.unit, grams: s.serving_g, is_default: true }]
    : [];
  return {
    food_id: `${EPHEMERAL_ID_PREFIX}user_${memoryKey(foodLabel(it))}`,
    name: foodLabel(it),
    brand: it.brand ?? null,
    base_unit: base?.base_unit ?? "g",
    kcal: per.kcal,
    protein_g: per.protein_g,
    carb_g: per.carb_g,
    fat_g: per.fat_g,
    fiber_g: per.fiber_g,
    servings: [...printed, ...(base?.servings ?? []).map((sv) => ({ ...sv, is_default: printed.length ? false : sv.is_default }))],
    source: "catalog",
  };
}

/** A Quick line from the user's own numbers, or null when the amount has no
 *  weight to scale them by. Missing fields come from Quick's own estimate. */
export function statedQuickItem(s: StatedPer100, it: ExtractedItem): ParsedItem | null {
  const qty = it.quantity > 0 ? it.quantity : 1;
  const unit = it.unit.trim().toLowerCase();
  let grams: number | null = null;
  if (MASS_UNITS.has(unit)) grams = qty;
  else if (it.typedGrams) grams = it.typedGrams;
  else if (s.serving_g) grams = qty * s.serving_g;
  else if (it.est && it.est.total_g > 0) grams = it.est.total_g;
  if (!grams || grams > 5000) return null;
  let per: { kcal: number; protein_g: number; carb_g: number; fat_g: number; fiber_g: number | null };
  if (s.complete) per = fillStated(s, { protein_g: 0, carb_g: 0, fat_g: 0, fiber_g: null });
  else if (it.est && it.est.total_g > 0) {
    const k = 100 / it.est.total_g;
    per = fillStated(s, { protein_g: it.est.protein_g * k, carb_g: it.est.carb_g * k, fat_g: it.est.fat_g * k, fiber_g: null });
  } else return null;
  const f = grams / 100;
  const stamp = statedStamp(s, "estimated");
  return {
    food_id: null,
    food_name: foodLabel(it),
    quantity: qty,
    serving_label: it.unit,
    grams: round1(grams),
    kcal: round1(per.kcal * f),
    protein_g: round1(per.protein_g * f),
    carb_g: round1(per.carb_g * f),
    fat_g: round1(per.fat_g * f),
    fiber_g: per.fiber_g == null ? null : round1(per.fiber_g * f),
    source: stamp.source,
    assumption: stamp.note,
    confidence: "high",
    // The user's own numbers serve every tier, however they were logged.
    numbers_tier: stamp.level,
  };
}

/** Totals the user wrote this turn, read at extraction and applied to the
 *  finished lines in runParseMeal, whichever tier or path produced them. */
export interface StatedCapture {
  /** For the whole meal (extract's stated_meal_total). */
  meal: StatedTotal | null;
  /** The foods `meal` is for, when it is for only some of the message's:
   *  "280 cals of poha + vegetable dalia" among thirteen other foods. Absent
   *  when it is for everything. */
  mealFoods?: string[];
  /** Weights the user typed beside a count ("2 slices (~50 g)"), one per
   *  line. They set the line's grams in every tier, whatever row or serving
   *  the tier picked. */
  weights?: { name: string; correctsFoodName: string | null; grams: number }[];
  /** For one line each: totals statedFor could not put on a per-100 basis. */
  lines: { name: string; correctsFoodName: string | null; totals: StatedTotal; amountTyped: boolean }[];
  /** A message of one food: whether the user named its amount. A meal total
   *  on that one line sets its portion the way a line total does. */
  soleAmountTyped?: boolean | null;
  /** Numbers the user wrote that could not be used, with why. Traced, so "my
   *  number was ignored" can be answered from the trace. */
  ignored?: string[];
}

/** Read a turn's totals off the extraction. */
export function captureStatedTotals(extMealTotal: unknown, extItems: ExtractedItem[]): StatedCapture {
  const lines: StatedCapture["lines"] = [];
  const ignored: string[] = [];
  const weights = extItems
    .filter((it) => !!it.typedGrams)
    .map((it) => ({ name: foodLabel(it), correctsFoodName: it.correctsFoodName ?? null, grams: it.typedGrams! }));
  for (const it of extItems) {
    // Numbers statedFor can use are applied in the pipeline itself, where a
    // partial panel is filled from a row that is the right food.
    if (!it.stated || statedFor(it)) continue;
    const totals = userLineTotal(it);
    if (totals) lines.push({ name: foodLabel(it), correctsFoodName: it.correctsFoodName ?? null, totals, amountTyped: amountTyped(it) });
    else ignored.push(`${foodLabel(it).slice(0, 60)}: ${it.stated.basis} numbers could not be used (past what any food carries, or a serving with no weight)`);
  }
  const meal = readStatedTotal(extMealTotal);
  const rawMeal = extMealTotal && typeof extMealTotal === "object" ? Object.values(extMealTotal as Record<string, unknown>) : [];
  if (!meal && rawMeal.some((v) => typeof v === "number")) ignored.push("meal total past what any meal carries");
  const named = extMealTotal && typeof extMealTotal === "object" ? (extMealTotal as Record<string, unknown>).foods : null;
  const foods = Array.isArray(named)
    ? named.filter((f): f is string => typeof f === "string" && !!f.trim()).map((f) => f.trim().slice(0, 120))
    : [];
  // Every food named means the whole message: the old meaning, kept exactly.
  // So does naming none of them: names that match no food say nothing about
  // which foods, and the user's number must not be dropped for it.
  const picked = foods.length ? pickByFoods(extItems.map((it) => [foodLabel(it)]), foods).length : 0;
  const some = picked > 0 && picked < extItems.length;
  return {
    meal, lines, ignored,
    ...(weights.length ? { weights } : {}),
    soleAmountTyped: extItems.length === 1 ? amountTyped(extItems[0]) : null,
    ...(meal && some ? { mealFoods: foods } : {}),
  };
}

/** One food named twice: the same words, or every word of one in the other. */
function sameFood(a: string, b: string): boolean {
  const ka = memoryKey(a), kb = memoryKey(b);
  return (!!ka && ka === kb) || wordsOverlap(a, b);
}

/** The lines a total for these foods is shared by, in order. A food takes
 *  every line with exactly its name; with none, the one line whose words
 *  overlap it, and nothing when several do. Loose matching alone let a total
 *  for "egg" take "egg whites" as well. */
export function linesForFoods(items: ParsedItem[], foods: string[]): number[] {
  return pickByFoods(items.map((it) => [it.food_name, it.said_name].filter((n): n is string => !!n)), foods);
}

/** linesForFoods' rule over any list of names per entry. The extracted foods
 *  that skip their lookup are picked by it too, so a food skips its lookup
 *  only when the total will reach its line. */
export function pickByFoods(entries: string[][], foods: string[]): number[] {
  const picked = new Set<number>();
  for (const f of foods) {
    const key = memoryKey(f);
    const exact = entries.map((names, i) => (key && names.some((n) => memoryKey(n) === key) ? i : -1)).filter((i) => i >= 0);
    const loose = exact.length ? exact : entries.map((names, i) => (names.some((n) => sameFood(n, f)) ? i : -1)).filter((i) => i >= 0);
    if (exact.length || loose.length === 1) loose.forEach((i) => picked.add(i));
  }
  return [...picked].sort((a, b) => a - b);
}

/** Did the user name an amount? The extraction writes 1 "serving" when the
 *  text states none (EXTRACT_NO_NUTRITION). A heuristic: a user who typed
 *  "1 serving" in so many words reads the same, so that line is shown by the
 *  weight their kcal works out to, which is still their serving. */
function amountTyped(it: Pick<ExtractedItem, "quantity" | "unit">): boolean {
  return !(it.quantity === 1 && it.unit.trim().toLowerCase() === "serving");
}

/** The one line a named total belongs to, or -1 when it is not exactly one. */
function lineForTotal(items: ParsedItem[], t: { name: string; correctsFoodName: string | null }): number {
  // An empty key (a name in another script, or only symbols) would "contain"
  // every line; it matches nothing instead.
  const keys = [t.name, t.correctsFoodName].filter((k): k is string => !!k).map(memoryKey).filter(Boolean);
  const hits = items
    .map((it, i) => ({ k: memoryKey(it.food_name), i }))
    .filter(({ k }) => k && keys.some((want) => k === want || k.includes(want) || want.includes(k)));
  if (hits.length > 0) return hits.length === 1 ? hits[0].i : -1;
  // Decide names an estimate in its own words: "Vegetable poha with dalia" for
  // "poha + vegetable dalia" contains neither way round. Every word of one in
  // the other, on exactly one line, is still that food.
  const said = [t.name, t.correctsFoodName].filter((k): k is string => !!k);
  const loose = items
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => said.some((want) => wordsOverlap(it.food_name, want) || (!!it.said_name && wordsOverlap(it.said_name, want))));
  return loose.length === 1 ? loose[0].i : -1;
}

const sameNumbers = (a: ParsedItem, b: ParsedItem) =>
  Math.abs(a.kcal - b.kcal) < 0.5 && a.protein_g === b.protein_g && a.carb_g === b.carb_g && a.fat_g === b.fat_g;

/**
 * The finished lines with the totals the user wrote. Runs once, in
 * runParseMeal, after every tier, correction path and saved meal, so no path
 * can drop the user's numbers.
 *
 * A meal total (owner decision 2026-10-11) is split across the lines: every
 * food stays its own line, scaled to its share, grams and quantity with it.
 * Lines that already carry the user's own numbers ('manual': numbers typed in
 * this message, a saved meal, or a remembered food they edited) keep them, and
 * the rest share what is left. When those lines already exceed the total, or
 * every line is the user's, the total still wins and all lines share it. A
 * meal of one line simply carries the total as the user's own numbers.
 */
export function honourStatedTotals(items: ParsedItem[], cap: StatedCapture, steps: ParseStep[]): ParsedItem[] | null {
  if (items.length === 0 || (!cap.meal && cap.lines.length === 0 && !cap.weights?.length)) return null;
  const out = [...items];
  let changed = false;

  // A weight the user typed beside a count sets that line's grams, whatever
  // row or serving the tier picked. First, so a total below then fits a line
  // already at the user's weight.
  for (const w of cap.weights ?? []) {
    let i = lineForTotal(out, w);
    if (i < 0 && out.length === 1 && cap.weights!.length === 1) i = 0;
    if (i < 0) {
      steps.push({ iter: 8, tool: "user_typed_weight", input: { line: w.name, grams: w.grams }, result: { applied: false, reason: "no single line by that name" } });
      continue;
    }
    const scaled = scaleToTypedWeight(out[i], w.grams);
    if (!scaled) {
      // Already at the user's weight (or no grams to scale from): traced, so
      // "was my weight used?" is answered either way.
      steps.push({ iter: 8, tool: "user_typed_weight", input: { line: w.name, grams: w.grams }, result: { applied: false, reason: "line already at that weight or has no grams", grams: out[i].grams } });
      continue;
    }
    steps.push({ iter: 8, tool: "user_typed_weight", input: { line: w.name, grams: w.grams }, result: { applied: true, from_g: out[i].grams, kcal: scaled.kcal } });
    out[i] = scaled;
    changed = true;
  }

  for (const t of cap.lines) {
    let i = lineForTotal(out, t);
    // One food asked, one line back: the names may differ (a catalog row's).
    if (i < 0 && out.length === 1 && cap.lines.length === 1) i = 0;
    if (i < 0) {
      steps.push({ iter: 8, tool: "user_stated_total", input: { line: t.name }, result: { applied: false, reason: "no single line by that name" } });
      continue;
    }
    // The user's numbers at a portion that fits them: the food keeps its
    // density, the weight follows (fitPortionToStated).
    out[i] = {
      ...fitPortionToStated(out[i], t.totals, t.amountTyped),
      source: "manual",
      origin: "user_typed",
      copied_from: undefined,
      numbers_tier: "precise",
      assumption: totalNote(t.totals, "line"),
      confidence: "high",
    };
    changed = true;
    steps.push({ iter: 8, tool: "user_stated_total", input: { line: t.name }, result: { applied: true, kcal: out[i].kcal } });
  }

  // A total for only some of the foods is shared by those lines alone. Spread
  // over the whole message it shrank every food: "280 cals of poha + vegetable
  // dalia" in a 14-food day logged the whole day at 280 kcal (eval, 2026-11-05).
  const scope = cap.meal && cap.mealFoods
    ? linesForFoods(out, cap.mealFoods)
    : out.map((_, i) => i);
  if (cap.meal && scope.length === 0) {
    steps.push({ iter: 8, tool: "user_stated_total", input: { meal: cap.meal, foods: cap.mealFoods }, result: { applied: false, reason: "no line for the foods it names" } });
  } else if (cap.meal) {
    const meal = cap.meal;
    const fixedIdx = scope.filter((i) => out[i].source === "manual");
    const restIdx = scope.filter((i) => !fixedIdx.includes(i));
    const left = restIdx.length ? remainingTotal(meal, fixedIdx.map((i) => out[i])) : null;
    // The total wins: when the user's own lines leave nothing to share, every
    // line shares the total.
    const pool = left ? restIdx : scope;
    const target = left ?? meal;
    if (pool.length === 1 && scope.length === 1) {
      const i = scope[0];
      out[i] = {
        // One food in the message: whether its amount was typed. A total for
        // some foods that lands on one line keeps that line's amount.
        ...fitPortionToStated(out[i], meal, out.length === 1 ? cap.soleAmountTyped ?? true : true),
        source: "manual",
        origin: "user_typed",
        copied_from: undefined,
        numbers_tier: "precise",
        assumption: totalNote(meal, cap.mealFoods ? "line" : "meal"),
        confidence: "high",
      };
    } else {
      const split = splitTotal(pool.map((i) => out[i]), target);
      pool.forEach((idx, j) => {
        const { line, ratio } = split[j];
        if (sameNumbers(line, out[idx])) return;
        const before = out[idx];
        // A total far below the estimate must not round a food away: a line
        // keeps the smallest portion it can show. A line whose share is 0 kcal
        // keeps its portion, since there is nothing to scale it by.
        const scaled = (v: number, step: number) =>
          v > 0 && ratio > 0 ? Math.max(step, Math.round((v * ratio) / step) / Math.round(1 / step)) : v;
        out[idx] = {
          ...line,
          grams: scaled(before.grams, 0.1),
          quantity: scaled(before.quantity, 0.01),
          // Our arithmetic, not the user's numbers: the lowest trust, so the
          // user's memory reuses it only in Quick and only when nothing better
          // exists.
          source: "estimate",
          numbers_tier: "fast",
          assumption: shareNote(meal, cap.mealFoods ? "foods" : "meal"),
          confidence: "medium",
        };
      });
    }
    changed = true;
    steps.push({
      iter: 8, tool: "user_stated_total", input: { meal, ...(cap.mealFoods ? { foods: cap.mealFoods } : {}) },
      result: { applied: true, lines: pool.length, kept: left ? fixedIdx.length : 0, kcal: round1(out.reduce((a, it) => a + it.kcal, 0)) },
    });
  }
  return changed ? out : null;
}

/** A unit, singular: "pieces" and "piece" are one unit. */
const unitKey = (u: string) => {
  const k = memoryKey(u);
  if (k.endsWith("ies")) return `${k.slice(0, -3)}y`;
  if (k.endsWith("s") && !k.endsWith("ss")) return k.slice(0, -1);
  return k;
};

/**
 * A Quick line answered from the user's memory, or null when the amount cannot
 * be turned into grams without guessing past the model's own weight. A typed
 * weight wins; a unit the user logged it in before ("2 pieces" when they logged
 * "1 piece" = 50 g) converts exactly; otherwise the model's gram estimate for
 * THIS line is used, as Quick already does for its display weight.
 */
export function memoryQuickItem(
  food: MemoryFood,
  line: { name: string; brand: string | null; quantity: number; unit: string; est?: { total_g: number } | null },
  timeZone?: string | null,
): ParsedItem | null {
  const qty = line.quantity > 0 ? line.quantity : 1;
  const unit = line.unit.trim().toLowerCase();
  // "1 x 250 ml" states its amount. The memory used to hold "250 ml" as a
  // serving of 250 and answer it there; it keeps no stated weight as a serving
  // now (userFoodMemory STATED_WEIGHT), so the amount is read off the unit.
  const stated = unit.match(/^(\d+(?:\.\d+)?)\s*([a-z]+)$/);
  let grams: number | null = null;
  if (MASS_UNITS.has(unit)) grams = qty;
  else if (stated && MASS_UNITS.has(stated[2]) && Number(stated[1]) > 0) grams = qty * Number(stated[1]);
  else if (food.serving && unitKey(food.serving.label) === unitKey(unit)) grams = qty * food.serving.grams;
  else if (line.est && line.est.total_g > 0) grams = line.est.total_g;
  if (!grams || !(grams > 0) || grams > 5000) return null;
  const f = grams / 100;
  const stamp = memoryStamp(food, timeZone, memoryInputName(line));
  return {
    food_id: null,
    food_name: food.name,
    brand: food.brand ?? line.brand ?? null,
    memory_input_name: stamp.input_name,
    quantity: qty,
    serving_label: line.unit,
    grams: round1(grams),
    kcal: round1(food.per100.kcal * f),
    protein_g: round1(food.per100.protein_g * f),
    carb_g: round1(food.per100.carb_g * f),
    fat_g: round1(food.per100.fat_g * f),
    fiber_g: food.per100.fiber_g == null ? null : round1(food.per100.fiber_g * f),
    source: stamp.source,
    assumption: stamp.note,
    confidence: "high",
    numbers_tier: stamp.level,
    ...stampOrigin(stamp),
    ...(stamp.swap ? { alternatives: memoryAlternatives(stamp.swap.foods, grams, stamp.swap.timeZone) } : {}),
  };
}

/** The origin fields a stamp puts on its line. */
function stampOrigin(s: MemoryStamp): Pick<ParsedItem, "origin" | "copied_from" | "recipe"> {
  return {
    ...(s.origin ? { origin: s.origin } : {}),
    ...(s.copied_from ? { copied_from: s.copied_from } : {}),
    ...(s.recipe ? { recipe: s.recipe } : {}),
  };
}

export function stripEphemeralIds(
  items: ParsedItem[],
  /** food_id -> did the evidence behind that candidate clear the bar. Only
   *  researched candidates appear (see verifiedForItems); a line matched to
   *  anything else is left unstamped rather than stamped false. */
  verifiedByFood?: Map<string, boolean>,
  /** food_id -> the user's remembered food behind that candidate. Stamped here
   *  for the same reason as `verified`: the id is about to be erased. */
  memoryByFood?: Map<string, MemoryStamp>,
  /** food_id -> the site a web candidate's numbers came from (sitesForItems). */
  siteByFood?: Map<string, string>,
): ParsedItem[] {
  return items.map((it) => {
    const site = it.food_id ? siteByFood?.get(it.food_id) : undefined;
    if (site && !(it.food_id && memoryByFood?.has(it.food_id))) it = { ...it, source_site: site };
    const verdict = it.food_id ? verifiedByFood?.get(it.food_id) : undefined;
    const mem = it.food_id ? memoryByFood?.get(it.food_id) : undefined;
    const base = mem
      ? {
        ...it, food_name: mem.canonical_name ?? it.food_name, memory_input_name: mem.input_name, assumption: mem.note,
        numbers_tier: mem.level, source: mem.source, confidence: "high" as const, ...stampOrigin(mem),
        ...(mem.swap ? { alternatives: memoryAlternatives(mem.swap.foods, it.grams, mem.swap.timeZone) } : {}),
      }
      : it;
    const marked = verdict === undefined ? base : { ...base, verified: verdict };
    return isEphemeralId(marked.food_id) ? { ...marked, food_id: null } : marked;
  });
}

/**
 * Reconcile a line's displayed name against the row its macros came from, and
 * chip it when the two disagree.
 *
 * Shared by both verifyItems branches on purpose. It used to live only in the
 * row-read branch, so any line whose per-100 came from the CANDIDATE fallback -
 * which is every FatSecret pick, since their ids are ephemeral and the row read
 * is skipped - silently bypassed both guards. FatSecret exists to fix the
 * low-fat-paneer class of bug, so it of all sources must be checked.
 */
/**
 * Stamp each line with the user's own words when the card names it something
 * else, so the double check can look up what they SAID. Matched through the row
 * the line was filled from, so it runs before stripEphemeralIds erases the
 * ids that link a line to its item.
 */
export function stampSaidNames(items: ParsedItem[], resolved: ResolvedItem[]): ParsedItem[] {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return items.map((it) => {
    if (!it.food_id || it.said_name) return it;
    // Two items offered the same row: the line cannot say whose words it is.
    const owners = resolved.filter((x) => x.candidates.some((c) => c.food_id === it.food_id));
    if (owners.length !== 1) return it;
    const r = owners[0];
    const said = [r.prep && !norm(r.name).includes(norm(r.prep)) ? r.prep : null, foodLabel(r)]
      .filter(Boolean).join(" ").slice(0, 100);
    return norm(said) && norm(said) !== norm(it.food_name) ? { ...it, said_name: said } : it;
  });
}

/**
 * Stamp each line with its brand: the row it was filled from (a catalog,
 * cache or saved-food row's own brand), else the brand extract read for the
 * one item that line came from. An estimate line (no row) takes the item's
 * brand only when its name carries it, so a brand never lands on a line it
 * does not describe. Runs where stampSaidNames runs, before the ids go.
 */
export function stampBrands(items: ParsedItem[], resolved: ResolvedItem[]): ParsedItem[] {
  const words = (x: string) => ` ${x.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  return items.map((it) => {
    if (it.brand !== undefined) return it;
    if (it.food_id) {
      const owners = resolved.filter((x) => x.candidates.some((c) => c.food_id === it.food_id));
      if (owners.length !== 1) return it;
      const row = owners[0].candidates.find((c) => c.food_id === it.food_id);
      const brand = row?.brand?.trim() || owners[0].brand?.trim() || null;
      return brand ? { ...it, brand } : it;
    }
    const named = resolved.filter((x) => x.brand?.trim() && words(it.food_name).includes(words(x.brand!)));
    return named.length === 1 ? { ...it, brand: named[0].brand!.trim() } : it;
  });
}

function applyNameAgreement(
  deps: ParseMealDeps,
  said: string,
  rowName: string,
  scaled: ParsedItem,
): ParsedItem {
  const row = rowName.trim();
  if (!row) return scaled;
  const named = { ...scaled, food_name: row };
  const clash = variantClash(said, row);
  if (clash) {
    // retargetMismatchedIds could not fix this one, so say it out loud
    // rather than let a confident-looking line carry the wrong variant.
    deps.log?.(`[parse_meal] variant mismatch: model said "${said}", row is "${row}"`);
    return {
      ...named,
      confidence: "low",
      assumption: appendAssumption(named, `I logged the ${clash.row} one, not the ${clash.said}`),
    };
  }
  const missingGrade = unhonouredGrade(said, row);
  if (missingGrade) {
    // We have no row for the grade they asked for (usually a coverage gap,
    // e.g. an India-only low fat SKU). Say so instead of shipping the plain
    // row's macros as if they were the product's.
    deps.log?.(`[parse_meal] grade not honoured: asked "${missingGrade}", row is "${row}"`);
    return {
      ...named,
      confidence: "low",
      assumption: appendAssumption(
        named,
        `I could not find a ${missingGrade} row for this, so these are the regular numbers`,
      ),
    };
  }
  return named;
}

export async function verifyItems(
  deps: ParseMealDeps,
  items: ParsedItem[],
  fallback?: Map<string, Per100>,
): Promise<ParsedItem[]> {
  return await Promise.all(items.map(async (item) => {
    if (item.source !== "catalog" && item.source !== "off" && item.source !== "fatsecret") {
      // An estimate carries the model's OWN numbers, so an all-zero line means
      // it omitted them (the decide schema says to omit only when a food_id is
      // set, and it sometimes applies that to the wrong line). NOTHING
      // downstream catches this: 0 kcal against 0 macros is internally
      // consistent, so checkAtwater passes it and "Chicken Breast 200g" ships
      // reading 0 kcal / 0 g protein, which is worse than a rough guess
      // because it silently drags the day's totals down.
      const zeroed = item.grams > 0 &&
        !item.kcal && !item.protein_g && !item.carb_g && !item.fat_g;
      if (!zeroed) return item;
      deps.log?.(`[parse_meal] estimate line came back with no numbers: "${item.food_name}"`);
      return {
        ...item,
        confidence: "low",
        assumption: appendAssumption(item, "I could not put numbers on this one, tap to set them"),
      };
    }
    const usable = item.food_id && Number.isFinite(item.grams) && item.grams > 0;
    // An ephemeral id names no row, so skip the read and let the candidate map
    // below supply the basis. The macros are still recomputed in CODE from a
    // real per-100 panel, never taken from model arithmetic.
    const per100 = usable && !isEphemeralId(item.food_id)
      ? await deps.getFoodPer100(item.food_id!)
      : null;
    // A catalog/OFF claim we cannot check is not a catalog/OFF number. Fall
    // back to the candidate's own per-100 basis; failing that, call the line
    // what it is - an estimate - rather than let the UI present an unverified
    // number with the authority of a looked-up row.
    if (!per100) {
      const alt = usable ? fallback?.get(item.food_id!) : undefined;
      if (!alt) {
        const zeroed = item.kcal === 0 && item.protein_g === 0 && item.carb_g === 0 && item.fat_g === 0;
        return {
          ...item,
          source: "estimate" as const,
          food_id: null,
          confidence: "low" as const,
          // Never ship a silent zero: the model was told to omit these.
          assumption: zeroed
            ? appendAssumption(item, "I could not read this food's nutrition, the numbers here are not reliable")
            : item.assumption,
        };
      }
      const g = item.grams / 100;
      // Same name/row agreement the row-read branch gets. This is the branch
      // every FatSecret pick takes (ephemeral id => no row read), so skipping
      // it here left the newest source as the only one with no variant guard.
      return applyNameAgreement(deps, item.food_name, (alt.name ?? "").trim(), {
        ...item,
        kcal: round1(alt.kcal * g),
        protein_g: round1(alt.protein_g * g),
        carb_g: round1(alt.carb_g * g),
        fat_g: round1(alt.fat_g * g),
        fiber_g: alt.fiber_g === null ? item.fiber_g : round1(alt.fiber_g * g),
        confidence: "medium" as const,
      });
    }
    const f = item.grams / 100;
    // Label and numbers now come from the SAME row, so they cannot disagree.
    // The model's own wording is kept only when the row has no usable name.
    const scaled = applyNameAgreement(deps, item.food_name, (per100.name ?? "").trim(), {
      ...item,
      kcal: round1(per100.kcal * f),
      protein_g: round1(per100.protein_g * f),
      carb_g: round1(per100.carb_g * f),
      fat_g: round1(per100.fat_g * f),
      fiber_g: per100.fiber_g === null ? item.fiber_g : round1(per100.fiber_g * f),
    });
    // Last line of defence. Deliberately understated: we mark the line low
    // confidence (so the UI can show it as unverified) but do NOT editorialise
    // on the card. Volunteering doubt about our own numbers on every borderline
    // meal teaches the user to trust none of them, which is worse than being
    // occasionally wrong. The rigour belongs in the challenge path — when the
    // user says "that looks off", we go and check properly.
    const bad = implausiblePer100(per100) ?? implausibleLine(scaled);
    if (!bad) return scaled;
    deps.log?.(`[parse_meal] implausible row used for "${item.food_name}": ${bad}`);
    return { ...scaled, confidence: "low" as const };
  }));
}

// Clamp/normalize whatever the model handed us before it touches the DB or UI.
// Exported for tests: this is the last gate before a parse reaches the diary,
// and the item ceiling it applies is the one that silently ate a full day.
export function sanitizeItems(raw: unknown): ParsedItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ParsedItem[] = [];
  for (const r of raw.slice(0, MAX_ITEMS_PER_PARSE)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const name = typeof o.food_name === "string" ? o.food_name.trim().slice(0, 120) : "";
    if (!name) continue;
    const num = (v: unknown, max: number): number => {
      const n = typeof v === "number" && Number.isFinite(v) ? v : 0;
      return Math.min(Math.max(n, 0), max);
    };
    // "fatsecret" MUST be listed: it is in the decide schema's source enum, and
    // verifyItems keys the row-recompute branch off it. Dropping it here rewrote
    // every FatSecret pick to "estimate", which then took verifyItems' estimate
    // branch - and because the schema tells the model to omit macros whenever a
    // food_id is set (fs: ids included), those lines shipped as silent zeros.
    const source = o.source === "catalog" || o.source === "off" || o.source === "fatsecret" ||
        o.source === "web" || o.source === "estimate"
      ? o.source
      : "estimate";
    items.push({
      food_id: typeof o.food_id === "string" && o.food_id.length > 0 ? o.food_id : null,
      food_name: name,
      quantity: num(o.quantity, 100) || 1,
      serving_label: typeof o.serving_label === "string" && o.serving_label.trim()
        ? o.serving_label.trim().slice(0, 40)
        : "serving",
      grams: num(o.grams, 5000),
      kcal: num(o.kcal, 10000),
      protein_g: num(o.protein_g, 1000),
      carb_g: num(o.carb_g, 1500),
      fat_g: num(o.fat_g, 1000),
      fiber_g: typeof o.fiber_g === "number" && Number.isFinite(o.fiber_g)
        ? Math.min(Math.max(o.fiber_g, 0), 300)
        : null,
      source,
      assumption: typeof o.assumption === "string" && o.assumption.trim()
        ? scrubDashes(o.assumption).slice(0, 160)
        : null,
      confidence: o.confidence === "high" || o.confidence === "medium" || o.confidence === "low"
        ? o.confidence
        : "medium",
      ...(typeof o.for_item === "string" && o.for_item.trim() ? { for_item: o.for_item.trim().slice(0, 120) } : {}),
    });
  }
  return items;
}

/** Lines without decide's for_item: it is for the server's own checks. */
export function withoutForItem(items: ParsedItem[]): ParsedItem[] {
  return items.map((it) => {
    if (it.for_item === undefined) return it;
    const { for_item: _for, ...rest } = it;
    return rest;
  });
}

// ── Nutrient plausibility ───────────────────────────────────────────────────
// Every other guardrail checks CONSISTENCY (do the numbers agree with each
// other?). This one checks PLAUSIBILITY (can this food exist?), which is the
// gap crowd-sourced data walks through: a row claiming 25 g protein per 100 ml
// for a coffee latte is internally consistent and completely wrong. It logged
// 163 g protein for two lattes (prod, 2026-07-19) and every existing check
// passed it.
//
// The rules are split by CONSEQUENCE, because the cost of being wrong differs:
//
//   REJECT  — only the physically impossible. Rejecting drops a food from the
//             candidates entirely, so a false positive silently deletes a real
//             food. These thresholds are therefore unarguable physics.
//   FLAG    — merely implausible. Flagging just lowers confidence and adds a
//             note, so a false positive costs the user a glance, not a wrong
//             log. This is where judgement calls live.
//
// Why not a "drinks can't have 25 g protein per 100 ml" rule, which is what the
// Super Coffee latte actually violated? Because neither base_unit nor
// food_category reliably marks a drink in this catalog: tuna in olive oil and
// soya chunks are stored as 'ml', and protein POWDERS are categorised
// 'beverage' with a legitimate 80 g protein per 100 g. Any such rule rejects
// real foods. The per-LINE flag below catches the same case without that risk:
// whatever the food, 163 g of protein on one line deserves a second look.
const PLAUSIBLE = {
  maxKcalPer100: 920,      // USDA lists pure fats (lard, tallow, fish oil) at
                           // 902, so 900 would have deleted real foods. 9 kcal
                           // per gram is the physical ceiling; this allows the
                           // rounding above it and nothing more.
  maxMacroSumPer100: 105,  // macros cannot outweigh the food (+5 for rounding)
  maxProteinPer100: 100,   // the hard ceiling: 100 g of food cannot hold more
                           // than 100 g of protein. Real ultra-filtered isolates
                           // label as high as 98.9, so anything below this bound
                           // would delete a genuine product.
  flagLineProtein: 100,    // one line: a 300 g chicken breast is only ~90 g
  flagLineKcal: 2000,      // one line above a day's worth of food
};

/** Why this per-100 basis cannot describe ANY real food, or null if it could.
 *  Used to reject: keep it to physics, never taste. */
export function implausiblePer100(
  per100: { kcal: number; protein_g: number; carb_g: number; fat_g: number },
): string | null {
  const { kcal, protein_g, carb_g, fat_g } = per100;
  if ([kcal, protein_g, carb_g, fat_g].some((v) => !Number.isFinite(v) || v < 0)) {
    return "negative or missing values";
  }
  if (protein_g + carb_g + fat_g > PLAUSIBLE.maxMacroSumPer100) {
    return `its macros total ${Math.round(protein_g + carb_g + fat_g)} g per 100, more than the food weighs`;
  }
  if (kcal > PLAUSIBLE.maxKcalPer100) return `${Math.round(kcal)} kcal per 100 is more than pure fat`;
  if (protein_g > PLAUSIBLE.maxProteinPer100) {
    return `${Math.round(protein_g)} g protein per 100 is more than pure isolate`;
  }
  return null;
}

/**
 * The kcal the macros give, when it is far (over 30%) from the kcal stated.
 * Null when they fit, or nothing can be said. Fibre is counted all the ways
 * labels do it: inside the carbs at 0 or 2 kcal per g, or beside them at 2.
 */
export function energyMisfit(
  x: { kcal: number; protein_g: number; carb_g: number; fat_g: number; fiber_g?: number | null },
): number | null {
  const atwater = 4 * x.protein_g + 4 * x.carb_g + 9 * x.fat_g;
  // Both small: a few kcal is a big share of nothing.
  if ((x.kcal < 30 && atwater < 50) || atwater <= 0) return null;
  const fiber = x.fiber_g ?? 0;
  const fits = (a: number) => Math.abs(x.kcal - a) <= 0.3 * Math.max(x.kcal, a);
  const inside = Math.min(fiber, x.carb_g);
  return [atwater, atwater + 2 * fiber, atwater - 2 * inside, atwater - 4 * inside].some(fits) ? null : atwater;
}

/** Foods whose calories truly do not come from protein, carbs and fat as
 *  counted above: alcohol, and sweeteners that are carbs with few calories. */
const ENERGY_NOT_IN_MACROS =
  /\b(beer|lager|ale|stout|wine|whisky|whiskey|vodka|rum|gin|tequila|brandy|cider|champagne|prosecco|liqueur|cocktail|breezer|soju|sake|scotch|bourbon|alcohol|sugar[- ]?free|no (added )?sugar|zero|diet|keto|erythritol)\b/i;

/** What each source says, in kcal per 100: a site with more pages is one source,
 *  and its middle page speaks for it. Pages of one site alone are all compared. */
function kcalPerSource(readings: SourceReading[]): number[] {
  const bySite = new Map<string, number[]>();
  readings.forEach((r, i) => {
    const site = hostOf(r.ref) || `page ${i}`;
    bySite.set(site, [...(bySite.get(site) ?? []), r.per_100.kcal]);
  });
  if (bySite.size === 1) return readings.map((r) => r.per_100.kcal);
  return [...bySite.values()].map((ks) => ks.sort((a, b) => a - b)[Math.floor(ks.length / 2)]);
}

/**
 * Why a label from the web must not be used, or null. A wrong label is worse
 * than none: it is saved for everybody. Live 2026-12-23: two blogs, 165 and 390
 * kcal "per 100", gave a middle of 277.5 that fits neither its own macros nor
 * the drink, and a 240 kcal coffee was shown as 985.
 * Far-apart sources are refused only when there are two: nothing says which is
 * right. With three or more, one wrong page does not move the median.
 */
export function badLabel(
  name: string,
  per100: { kcal: number; protein_g: number; carb_g: number; fat_g: number; fiber_g: number | null },
  kcals: number[],
): string | null {
  if (kcals.length === 2 && Math.max(...kcals) > 2 * Math.min(...kcals)) {
    return `its two sources disagree (${kcals.map(Math.round).join(" and ")} kcal per 100)`;
  }
  const macros = ENERGY_NOT_IN_MACROS.test(name) ? null : energyMisfit(per100);
  return macros === null ? null : `${Math.round(per100.kcal)} kcal per 100 does not fit its macros (${Math.round(macros)} kcal)`;
}

/** A zero line, for checking totals without a full ParsedItem to hand. */
const EMPTY_LINE: ParsedItem = {
  food_id: null, food_name: "", quantity: 1, serving_label: "", grams: 0,
  kcal: 0, protein_g: 0, carb_g: 0, fat_g: 0, fiber_g: null,
  source: "estimate", assumption: null, confidence: "medium",
};

/** Why a LOGGED line looks wrong for a single food, or null. Used to flag, not
 *  reject — this is the net that caught 163 g of protein from two lattes. */
export function implausibleLine(item: ParsedItem): string | null {
  if (item.protein_g > PLAUSIBLE.flagLineProtein) {
    return `${Math.round(item.protein_g)} g of protein in one item is a lot`;
  }
  if (item.kcal > PLAUSIBLE.flagLineKcal) {
    return `${Math.round(item.kcal)} calories in one item is a lot`;
  }
  return null;
}

// ── Deterministic guardrails ────────────────────────────────────────────────
// Pure-code checks on model output. These are safety nets for whole CLASSES of
// error (impossible densities, kcal that contradicts the macros, roasted-vs-
// cooked mismatches), not precision tools; precision comes from catalog
// serving anchors and server-side macro recompute.

const ML_PER_SPOON_UNIT: Record<string, number> = {
  tsp: 4.93, teaspoon: 4.93, tbsp: 14.79, tablespoon: 14.79, cup: 236.59,
};
// Broad food-density envelope in g/ml: puffed cereal ~0.15 up to honey ~1.5.
const DENSITY_MIN = 0.15;
const DENSITY_MAX = 1.6;

// "tbsp" / "2 tbsp" / "1 tablespoon" -> total ml for the label itself.
function labelVolumeMl(label: string): number | null {
  const m = label.toLowerCase().match(/^(\d+(?:\.\d+)?)?\s*(tsp|teaspoon|tbsp|tablespoon|cup)s?\b/);
  if (!m) return null;
  return (m[1] ? parseFloat(m[1]) : 1) * ML_PER_SPOON_UNIT[m[2]];
}

function appendAssumption(item: ParsedItem, note: string): string {
  return item.assumption ? `${item.assumption}. ${note}` : note;
}

// Volumetric sanity: grams for a spoon/cup line must imply a physically
// possible density. Runs BEFORE verifyItems so corrected grams drive the
// macro recompute; estimate items get their macros scaled proportionally.
export function clampVolumetricGrams(items: ParsedItem[]): ParsedItem[] {
  return items.map((item) => {
    const perLabelMl = labelVolumeMl(item.serving_label);
    if (perLabelMl === null || !(item.grams > 0) || !(item.quantity > 0)) return item;
    // A label may or may not already include its own count ("2 tbsp" vs "tbsp"),
    // and the model is not consistent about it, so multiplying by quantity can
    // double-count. This guard exists to catch the IMPOSSIBLE, so read it both
    // ways and only act when neither reading is physically possible - a false
    // clamp would corrupt a perfectly good line.
    const candidates = [perLabelMl * item.quantity, perLabelMl];
    const plausible = candidates.some((ml) => {
      const d = item.grams / ml;
      return d >= DENSITY_MIN && d <= DENSITY_MAX;
    });
    if (plausible) return item;
    // Clamp against the reading that needs the least correction.
    const totalMl = candidates.reduce((best, ml) =>
      Math.abs(item.grams / ml - 1) < Math.abs(item.grams / best - 1) ? ml : best
    );
    const density = item.grams / totalMl;
    const bound = density > DENSITY_MAX ? DENSITY_MAX : DENSITY_MIN;
    const grams = round1(totalMl * bound);
    const scale = grams / item.grams;
    return {
      ...item,
      grams,
      kcal: round1(item.kcal * scale),
      protein_g: round1(item.protein_g * scale),
      carb_g: round1(item.carb_g * scale),
      fat_g: round1(item.fat_g * scale),
      fiber_g: item.fiber_g === null ? null : round1(item.fiber_g * scale),
      confidence: "low",
      assumption: appendAssumption(item, `Adjusted to ${grams} g, the logged weight was not physically possible for ${item.serving_label}`),
    };
  });
}

// Atwater consistency: kcal must roughly match 4P + 4C + 9F. Runs AFTER
// verifyItems. Generous 30% tolerance absorbs fiber/rounding conventions.
// Only a model-INVENTED line gets its kcal recomputed from its own macros.
// Anything that came from a real label - catalog, OFF, or a web lookup - is
// flagged instead: a printed panel legitimately breaks strict Atwater (fiber
// netting, sugar alcohols, alcohol, rounding), and overwriting it would
// replace a real number with a computed guess. That matters most on the
// research path, where the user challenged a number and explicitly asked us
// to go read the label.
export function checkAtwater(items: ParsedItem[]): ParsedItem[] {
  return items.map((item) => {
    // A line the user typed themselves is not ours to second-guess. They may
    // deliberately be accounting for fiber or alcohol, and telling them their
    // own numbers "disagree" after they merely changed the quantity reads as
    // the app arguing with them.
    if (item.source === "manual") return item;
    const atwater = 4 * item.protein_g + 4 * item.carb_g + 9 * item.fat_g;
    if (atwater < 20 && item.kcal < 20) return item;
    const ref = Math.max(item.kcal, atwater);
    if (ref <= 0 || Math.abs(item.kcal - atwater) / ref <= 0.3) return item;
    if (item.source === "estimate") {
      return { ...item, kcal: round1(atwater) };
    }
    return {
      ...item,
      confidence: "low",
      assumption: appendAssumption(item, "Calories and macros disagree on the source label, treat this line as rough"),
    };
  });
}

// Quantity/serving reconciliation: `grams` is the authoritative total (it
// drives every macro via verifyItems), but the model also emits quantity +
// serving_label for DISPLAY. Those can disagree when the serving label already
// encodes a count: "2 pc gulab jamun" logged quantity 2 against the "2 pieces"
// serving (130 g) while grams stayed 130 — the UI then reads "2 x 2 pieces",
// i.e. double what was actually logged. Nutrition is never touched here; we
// only rewrite the displayed quantity so quantity x serving == grams holds.
export function reconcileQuantity(
  items: ParsedItem[],
  servingsByFood: Map<string, ServingOption[]>,
): ParsedItem[] {
  return items.map((item) => {
    if (!(item.grams > 0)) return item;
    // A bare unit label ("g", "ml") IS the amount: there is no serving size to
    // divide by, so the displayed quantity must equal the logged grams. Without
    // this the card prints decide's own quantity verbatim, which is how "250ml
    // toned milk" shipped reading "100 x ml" while its macros were right for
    // 250 (observed on device 2026-08-22). The anchor path below cannot catch
    // it: a bare unit never matches a serving label, so it returned untouched.
    //
    // This branch runs for EVERY source, before the food_id gate below. It is
    // pure display arithmetic and needs no row: an ESTIMATE line has a quantity
    // and a label just like a catalog one, and gating it on food_id left
    // exactly the same "100 x ml" caption on every ungrounded line.
    if (MASS_UNITS.has(item.serving_label.trim().toLowerCase())) {
      const q = Math.round(item.grams * 100) / 100;
      return q > 0 && Math.abs(q - item.quantity) > 0.05 ? { ...item, quantity: q } : item;
    }
    // The serving-anchor path below DOES need a row to look anchors up on.
    if (!item.food_id) return item;
    const servings = servingsByFood.get(item.food_id);
    if (!servings || servings.length === 0) return item;
    const match = servings.find((s) => s.label.toLowerCase() === item.serving_label.toLowerCase());
    if (!match || !(match.grams > 0)) return item;
    const implied = item.grams / match.grams;
    // Tolerate rounding; only rewrite when the stated quantity is genuinely
    // inconsistent with the logged grams.
    if (Math.abs(implied - item.quantity) <= 0.05) return item;
    const q = implied >= 1 ? Math.round(implied * 100) / 100 : Math.round(implied * 1000) / 1000;
    return { ...item, quantity: q > 0 ? q : item.quantity };
  });
}

// Preparation-state mismatch: the user typed roasted/dried/fried but the
// matched row is a cooked/boiled food (or vice versa). Water content differs
// 2-3x, so macros are systematically wrong; surface it and drop confidence.
const DRY_PREP_RE = /\b(roasted|dry.?roasted|toasted|dried|dehydrated|fried|crispy|crunchy)\b/i;
const WET_PREP_RE = /\b(cooked|boiled|steamed|stewed)\b/i;

export type PrepState = "dry" | "wet";

/** The prep state a piece of text implies, or null if it says nothing. */
export function prepStateOf(text: string): PrepState | null {
  if (DRY_PREP_RE.test(text)) return "dry";
  if (WET_PREP_RE.test(text)) return "wet";
  return null;
}

/**
 * Per-item preparation-state check.
 *
 * `prepByFoodId` carries, for each matched row, what the USER asked for and the
 * ROW's own name - both resolved per item, not scraped from the whole message.
 * The old meal-wide version read the prep word from anywhere in the text, so
 * "boiled eggs and roasted chana" flagged the correctly-cooked eggs because
 * "roasted" appeared somewhere; and it needed the row name to share a word with
 * the text, so "roasted chana" -> "Chickpeas, boiled" slipped through since
 * "chana" and "chickpeas" share nothing. Keying on food_id fixes both, and it
 * catches wet->dry as well as dry->wet.
 */
export function flagPrepMismatch(
  items: ParsedItem[],
  // Omitted by the research and correction paths: their items are web labels
  // (no food_id, skipped anyway) or serving/quantity edits that never change
  // prep, so there is no row to check against.
  prepByFoodId: Map<string, { userIntent: PrepState; rowName: string }> = new Map(),
): ParsedItem[] {
  return items.map((item) => {
    // Never second-guess a line the user typed (contract invariant 2/3).
    if (!item.food_id || item.source === "manual") return item;
    const entry = prepByFoodId.get(item.food_id);
    if (!entry) return item;
    const rowState = prepStateOf(entry.rowName);
    if (!rowState || rowState === entry.userIntent) return item;
    // dry food matched to a wet row reads LOW (wet food is mostly water); the
    // reverse reads high. Name the direction so the note is actually useful.
    const note = entry.userIntent === "dry"
      ? "You said roasted or dried but I matched a cooked entry, calories may read low"
      : "You said cooked or boiled but I matched a dried entry, calories may read high";
    return { ...item, confidence: "low", assumption: appendAssumption(item, note) };
  });
}

/**
 * Answer "is that right?" about the meal on screen, with receipts.
 *
 * Built in CODE from the food rows, not by the model: the whole point is to
 * show where a number actually came from, and a model asked to justify its own
 * output will happily invent a justification. One catalog read per line, no
 * extra model call, so a challenge is answered in about a second.
 *
 * When the underlying row is implausible we say so outright — the user
 * challenging the number is usually right, and admitting it beats defending it.
 */
async function answerAboutPrevious(
  deps: ParseMealDeps,
  previous: PreviousItem[],
  canResearch: boolean,
): Promise<string> {
  const parts: string[] = [];
  for (const p of previous.slice(0, 3)) {
    if (!p.food_id) {
      // No catalog row to read, but the line still carries its numbers: show
      // the arithmetic, so a wrong weight is plain to see. "No label behind
      // it" was said of every such line, including ones looked up online
      // (live, 2026-10-19: a 216 g poori from a checked web row).
      if (p.kcal !== undefined && p.grams > 0) {
        const per100 = Math.round((p.kcal / p.grams) * 100);
        // A drink logged by volume keeps its unit: grams holds millilitres there.
        const u = /\bml\b/i.test(p.serving_label) ? "ml" : "g";
        parts.push(
          `${p.food_name}: ${Math.round(p.kcal)} kcal for ${round1(p.grams)} ${u}, which is ${per100} kcal per 100 ${u}` +
            (p.source === "estimate" ? ", my own estimate." : "."),
        );
      } else {
        parts.push(`${p.food_name}: my own estimate for ${round1(p.grams)} g, no label behind it.`);
      }
      continue;
    }
    const per100 = await deps.getFoodPer100(p.food_id).catch(() => null);
    if (!per100) continue;
    const unit = per100.base_unit === "ml" ? "ml" : "g";
    const total = round1(per100.protein_g * (p.grams / 100));
    const totalKcal = round1(per100.kcal * (p.grams / 100));
    parts.push(
      `${p.food_name}: the label says ${round1(per100.protein_g)} g protein and ` +
      `${Math.round(per100.kcal)} kcal per 100 ${unit}, times ${round1(p.grams)} ${unit} = ${total} g protein.`,
    );
    // Both nets: an impossible per-100 basis, or a total that is a lot for one
    // item (the case the user actually catches, like 163 g of protein).
    const bad = implausiblePer100(per100)
      ?? implausibleLine({ ...EMPTY_LINE, protein_g: total, kcal: totalKcal });
    if (bad) parts.push(`Worth flagging: ${bad}.`);
  }
  if (parts.length === 0) return "I could not trace those numbers. Tap a line to set it yourself.";
  // The user has told us the cheap answer looks wrong, so this is exactly when
  // to offer the expensive one. Offered only here, never unprompted: volunteering
  // doubt on every meal would just teach them to distrust every number.
  parts.push(
    canResearch
      ? "Want me to look up the label online, or would you rather set it yourself?"
      : "Tap the line to set it yourself and I will use your numbers.",
  );
  return scrubDashes(parts.join(" ")).slice(0, 400);
}

/** One product's printed label, as find_label hands it to the food agent. */
export interface LabelFound {
  /** The product as the label sells it. */
  name: string;
  brand: string | null;
  base_unit: "g" | "ml";
  per_100: { kcal: number; protein_g: number; carb_g: number; fat_g: number; fiber_g: number | null };
  /** The serving as printed ("2 slices (50 g)"), when the label prints one. */
  serving: ServingOption | null;
  /** One piece of it ("1 slice", 25 g), when the serving names a count of
   *  pieces (perOneServing). The code divides; the label only prints. */
  piece: ServingOption | null;
  /** Two or more sources agreed (meetsVerificationBar). */
  verified: boolean;
  /** The site the label was read from, when known. */
  site?: string;
}

/** What a web lookup saw when it found no label it can serve. Never a row to
 *  copy: it tells the agent what the pages said, so the agent can search again
 *  under a better name, or estimate from more than nothing. */
export interface LabelPartial {
  /** Why there is no label. */
  no_label: string;
  /** What each page that was read did state, per 100 g. null: not stated. */
  readings: { site: string; kcal: number | null; protein_g: number | null; carb_g: number | null; fat_g: number | null }[];
  /** The titles of the pages the search brought back. */
  pages: string[];
}

const PARTIAL_PAGES = 6;
const stated = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);

function partialFrom(steps: ParseStep[], refused: { why: string; readings: SourceReading[] } | null): LabelPartial | null {
  const titles = steps.flatMap((st) => {
    const t = st.tool === "exa_search" ? (st.result as { titles?: unknown } | null)?.titles : null;
    return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string" && !!x.trim()) : [];
  });
  const pages = [...new Set(titles)].slice(0, PARTIAL_PAGES);
  if (!refused && !pages.length) return null;
  return {
    no_label: refused?.why ?? "no page gave a label for exactly this food",
    readings: (refused?.readings ?? []).slice(0, 4).map((r) => ({
      site: siteOfReadings([r]) ?? "a page",
      kcal: stated(r.per_100.kcal), protein_g: stated(r.per_100.protein_g), carb_g: stated(r.per_100.carb_g), fat_g: stated(r.per_100.fat_g),
    })),
    pages,
  };
}

/**
 * find_label: one product's label off the web, by the same lookup Precise runs
 * (Exa, which judges each page, the brand's own site first, the reader that
 * copies the panel; or the server web search where that is the deploy's
 * lookup). Returns the label per 100 and its serving. The numbers on a line are
 * worked out from it by code (foodAgent.ts lineFromLabel), never by a model.
 * Null when no lookup is configured or nothing was found; `partial` then says
 * what the pages did show.
 */
export async function findLabel(
  deps: ParseMealDeps,
  product: { name: string; brand: string | null; quantity?: number; unit?: string },
): Promise<{ label: LabelFound | null; partial?: LabelPartial; usage: ParseMealResult["usage"]; steps: ParseStep[] }> {
  const usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, web_search_requests: 0, exa_usd: 0 };
  const steps: ParseStep[] = [];
  const out = (label: LabelFound | null) => ({ label, usage, steps });
  if (!deps.webSearchEnabled && !(deps.webLookup === "exa" && deps.exa)) return out(null);
  const name = product.name.trim();
  if (!name) return out(null);
  const onUsage = (data: any) => {
    const u = data?.usage ?? {};
    usage.input_tokens += u.input_tokens ?? 0;
    usage.output_tokens += u.output_tokens ?? 0;
    usage.cache_creation_input_tokens += u.cache_creation_input_tokens ?? 0;
    usage.cache_read_input_tokens += u.cache_read_input_tokens ?? 0;
    usage.web_search_requests += u.server_tool_use?.web_search_requests ?? 0;
    usage.exa_usd += typeof data?.exa_usd === "number" ? data.exa_usd : 0;
  };
  const item: ExtractedItem = {
    name,
    brand: product.brand?.trim() || null,
    quantity: product.quantity && product.quantity > 0 ? product.quantity : 1,
    unit: product.unit?.trim() || "serving",
    prep: null,
  };
  const refused: { v: { why: string; readings: SourceReading[] } | null } = { v: null };
  const c = await superLookupOne(deps, item, onUsage, () => {}, (st) => steps.push(st), undefined, undefined, (why, readings) => {
    refused.v = { why, readings };
  }).catch(() => null);
  steps.push({ iter: 1, tool: "find_label", input: { name: item.name, brand: item.brand }, result: c ? { kcal: c.kcal, servings: c.servings } : null });
  if (!c) {
    const partial = partialFrom(steps, refused.v);
    return { ...out(null), ...(partial ? { partial } : {}) };
  }
  const serving = c.servings.find((sv) => sv.grams > 0 && !isBasisServing(sv)) ?? null;
  const one = serving ? perOneServing(serving) : null;
  return out({
    name: c.name,
    brand: c.brand,
    base_unit: c.base_unit,
    per_100: { kcal: c.kcal, protein_g: c.protein_g, carb_g: c.carb_g, fat_g: c.fat_g, fiber_g: c.fiber_g },
    serving,
    piece: one && one !== serving ? one : serving && namesAPiece(serving) && servingCount(serving.label, serving.grams)?.count === 1 ? serving : null,
    verified: c.verified === true,
    ...(c.source_site ? { site: c.source_site } : {}),
  });
}

/**
 * The user accepted an offer to go and check: look the label up on the web and
 * rebuild their lines from it.
 *
 * This is the one place we spend real time on purpose. Normally a web search is
 * a last resort because it costs seconds, but here the user has explicitly told
 * us the cheap answer was wrong — so the expensive answer is the right one.
 * Keeps their grams (they know what they ate) and replaces only the per-100
 * basis, which is the part that was in doubt.
 */
/** Foods per double-check lookup call. See researchPrevious. */
const RESEARCH_BATCH = 3;

async function researchPrevious(
  deps: ParseMealDeps,
  previous: PreviousItem[],
  onUsage: (data: any) => void,
  onCall: () => void,
): Promise<{ items: ParsedItem[]; note: string; conflict: string | null } | null> {
  if (!deps.webSearchEnabled || previous.length === 0) return null;
  // The user's own words when the line carries them: the card's name may be
  // the very row being doubted (a catalog row swapped in for their product),
  // and looking THAT up only confirms the mistake.
  const lookupName = (p: PreviousItem) => p.said_name?.trim() || p.food_name;
  // The tapped or named lines only, when there are any. Looking up the first
  // three regardless re-priced lines nobody doubted (a remembered peanuts line
  // lost its own numbers to a web panel, 2026-10-11) and never reached a
  // tapped fourth line at all. Nothing marked ("check everything", a bare yes)
  // means every line: a check that silently skips lines is the worse failure.
  const marked = previous.filter((p) => p.research === true);
  const pool = marked.length > 0 ? marked : previous;
  const asTarget = (p: PreviousItem): ExtractedItem => ({
    name: lookupName(p),
    brand: null,
    quantity: p.quantity,
    unit: p.serving_label,
    prep: null,
  });
  // One lookup call shares WEB_SEARCH_TOOL's max_uses searches across every
  // food it is given, so a whole meal in one call starves each food. Groups of
  // RESEARCH_BATCH run side by side instead: more calls, same wait.
  const batches: PreviousItem[][] = [];
  for (let i = 0; i < pool.length; i += RESEARCH_BATCH) batches.push(pool.slice(i, i + RESEARCH_BATCH));
  const found = await Promise.all(
    batches.map((b) => runWebLookup(deps, b.map(asTarget), onUsage, onCall).catch(() => null)),
  );
  const labels = new Map<string, WebLabel>();
  for (const m of found) for (const [k, v] of m ?? []) labels.set(k, v);
  if (labels.size === 0) return null;

  const items: ParsedItem[] = [];
  let changed = 0;
  const conflicts: string[] = [];
  for (const p of previous) {
    // Exact name first. A loose match only when this is the ONE looked-up line
    // it fits: "chicken breast"'s label must not reach a "chicken" line that
    // was looked up beside it and came back empty.
    let label: WebLabel | null = pool.includes(p) ? labels.get(lookupName(p)) ?? null : null;
    if (!label && pool.includes(p)) {
      for (const [forItem, l] of labels) {
        const fits = pool.filter((q) => wordsOverlap(lookupName(q), forItem));
        if (fits.length === 1 && fits[0] === p) { label = l; break; }
      }
    }
    // Only a looked-up line takes a label: names overlap ("chicken breast" and
    // "chicken curry"), and a label for one must not land on its neighbour.
    if (!pool.includes(p) || !label || !(p.grams > 0)) {
      // No label for this line (not looked up, or no name match). Keep it as it
      // was: the caller replaces the whole meal with what we return.
      items.push(previousAsParsedItem(p));
      continue;
    }
    const f = p.grams / 100;

    // Does the web disagree MATERIALLY with the row we already had? Brands ship
    // near-identical names for very different products (Super Coffee sells both
    // a 60 kcal Vanilla Latte and a 150 kcal Protein+ Vanilla Latte), so a big
    // gap usually means the lookup found a DIFFERENT VARIANT rather than a
    // better number. Silently swapping there turns a right answer into a wrong
    // one, so the user gets to choose instead.
    if (p.food_id) {
      const current = await deps.getFoodPer100(p.food_id).catch(() => null);
      if (current) {
        const curKcal = current.kcal * f;
        const webKcal = label.per_100.kcal * f;
        const ref = Math.max(curKcal, webKcal);
        if (ref > 40 && Math.abs(curKcal - webKcal) / ref > 0.3) {
          conflicts.push(
            `${p.food_name}: you have ${Math.round(curKcal)} kcal logged, the label I found gives ` +
            `${Math.round(webKcal)} kcal. Brands sell close variants under the same name, so check which one you had.`,
          );
        }
      }
    }
    changed++;
    items.push({
      // food_id drops: these macros are the web label's, not that catalog row's,
      // so verifyItems must not overwrite them with the numbers we distrusted.
      food_id: null,
      // The user's words now: the numbers are the label for what they named, so the
      // old row's name would sit over numbers that are not its own.
      food_name: lookupName(p),
      quantity: p.quantity,
      serving_label: p.serving_label,
      grams: p.grams,
      meal_type: p.meal_type,
      kcal: round1(label.per_100.kcal * f),
      protein_g: round1(label.per_100.protein_g * f),
      carb_g: round1(label.per_100.carb_g * f),
      fat_g: round1(label.per_100.fat_g * f),
      fiber_g: label.per_100.fiber_g === null ? null : round1(label.per_100.fiber_g * f),
      source: "web",
      assumption: label.source_note ?? "Checked against the label online",
      confidence: "medium",
    });
  }
  if (changed === 0) return null;
  return {
    items,
    note: "Checked the label online and updated these numbers.",
    conflict: conflicts.length > 0 ? scrubDashes(conflicts.join(" ")).slice(0, 400) : null,
  };
}

/** Match a user's phrasing of an amount ("small", "1 medium", "2 pieces")
 *  against a food's real serving labels. Exact first, then substring both
 *  ways so "small" finds "1 small/individual". */
function matchServing(servings: ServingOption[], unit: string): ServingOption | null {
  const u = unit.trim().toLowerCase();
  if (!u) return null;
  const norm = (s: string) => s.toLowerCase().replace(/^\d+(\.\d+)?\s*/, "").trim();
  return servings.find((s) => s.label.toLowerCase() === u)
    ?? servings.find((s) => norm(s.label) === u)
    ?? servings.find((s) => norm(s.label).includes(u) || u.includes(norm(s.label)))
    ?? null;
}

/**
 * Resolve a correction WITHOUT a decide call.
 *
 * A correction like "make it a small one" changes only how much of an
 * already-identified food was eaten. The food row is known (food_id from the
 * line on screen), so its servings and per-100 macros are all we need: pick the
 * serving the user named, scale, done. That turns a ~6s reparse into ~2s (one
 * extract call plus one catalog read), which matters because corrections come
 * in bursts while the user is looking at the card.
 *
 * Returns null when anything is ambiguous — an unknown food, a serving we
 * cannot match, a changed food identity — so the caller falls back to the full
 * pipeline rather than guessing.
 */
export async function tryFastCorrection(
  deps: ParseMealDeps,
  extItems: ExtractedItem[],
  previous: PreviousItem[],
): Promise<ParsedItem[] | null> {
  const byName = new Map(previous.map((p) => [p.food_name.toLowerCase(), p]));
  const out: ParsedItem[] = [];

  for (const item of extItems) {
    // Fall back to the entry's OWN name when it carries no tag. Under the
    // current contract a null tag means "copied back untouched", and this list
    // is the FULL extract - scopeCorrection narrows a different copy - so
    // keying only off the tag made the first untouched line bail the whole
    // function. That silently disabled the fast path for every partial
    // correction: no crash, no wrong data, just ~2s becoming ~6s with nothing
    // to show it. The same fallback assignItemMeals needed, for the same
    // reason, and missed here because the eval asserts output shape and not
    // which path produced it, so only a unit test can hold this line honest.
    const prev = byName.get((item.correctsFoodName ?? item.name).toLowerCase());
    // User-set/saved numbers can be rescaled without a catalogue id. Other
    // sources still need the known row's per-100 basis.
    if (!prev || (!prev.food_id && prev.source !== "manual")) return null;
    // Shared words do not prove unchanged identity: banana and chocolate
    // protein oats overlap but need different resolution. Only a normalized
    // identical food can use the portion-only shortcut.
    if (memoryKey(memoryInputName({ name: memoryLineName(item), brand: item.brand ?? null })) !==
        memoryKey(prev.food_name)) return null;

    const per100 = prev.source === "manual" ? null : await deps.getFoodPer100(prev.food_id!);
    if (prev.source !== "manual" && !per100) return null;

    let grams: number | null = null;
    let servingLabel = prev.serving_label;
    const massUnit = item.unit.trim().toLowerCase();
    if (massUnit === "g" || massUnit === "ml" || massUnit === "gram" || massUnit === "grams") {
      grams = item.quantity;
      servingLabel = massUnit === "ml" ? "ml" : "g";
    } else {
      // The line's own serving is already one unit (grams / quantity), so only
      // catalog servings are restated per piece: dividing it again would halve
      // a hand-made "2 pieces" line.
      const perOne = prev.source === "manual" && prev.grams > 0 && prev.quantity > 0
        ? [{ label: prev.serving_label, grams: prev.grams / prev.quantity }]
        : (prev.food_id ? await deps.getFoodServings?.(prev.food_id) ?? [] : []).map(perOneServing);
      const sv = matchServing(perOne, item.unit)
        // "make it 2" keeps the serving and only changes the count.
        ?? (item.unit === "serving" ? matchServing(perOne, prev.serving_label) : null);
      if (!sv || !(sv.grams > 0)) return null;
      grams = sv.grams * item.quantity;
      servingLabel = sv.label;
    }
    if (!(grams > 0)) return null;

    // A line the user edited by hand is authoritative. Recomputing it from the
    // catalog would silently discard the numbers they typed - the exact thing
    // ParsedItemEditor promises never happens - and relabel their line
    // "catalog". Rescale THEIR macros to the new weight and keep the
    // provenance. Without a usable previous basis there is nothing to scale,
    // so fall back to the full pipeline rather than quietly substituting the
    // catalog's numbers.
    if (prev.source === "manual") {
      if (!(prev.grams > 0) || typeof prev.kcal !== "number") return null;
      const s = grams / prev.grams;
      out.push({
        food_id: prev.food_id,
        food_name: prev.food_name,
        quantity: item.quantity,
        serving_label: servingLabel,
        grams: round1(grams),
        kcal: round1(prev.kcal * s),
        protein_g: round1((prev.protein_g ?? 0) * s),
        carb_g: round1((prev.carb_g ?? 0) * s),
        fat_g: round1((prev.fat_g ?? 0) * s),
        fiber_g: typeof prev.fiber_g === "number" ? round1(prev.fiber_g * s) : null,
        source: "manual",
        assumption: prev.assumption ?? null,
        confidence: prev.confidence ?? "high",
        ...keptOrigin(prev),
        // The line stays in the section it is already in. Without this a
        // correction stamps the whole meal with one default.
        meal_type: prev.meal_type,
      });
      continue;
    }

    const f = grams / 100;
    out.push({
      food_id: prev.food_id,
      food_name: prev.food_name,
      quantity: item.quantity,
      serving_label: servingLabel,
      grams: round1(grams),
      kcal: round1(per100!.kcal * f),
      protein_g: round1(per100!.protein_g * f),
      carb_g: round1(per100!.carb_g * f),
      fat_g: round1(per100!.fat_g * f),
      fiber_g: per100!.fiber_g === null ? null : round1(per100!.fiber_g * f),
      // Keep the line's provenance. Hardcoding "catalog" promoted an OFF-backed
      // row to a fully vetted one: the card's "from label" chip vanished and a
      // packaged-food panel started reading as a curated match, purely because
      // the user changed the quantity. Same for the assumption note, which
      // explains an earlier judgement that a rescale does not invalidate.
      source: prev.source ?? "catalog",
      assumption: prev.assumption ?? null,
      confidence: "high",
      meal_type: prev.meal_type,
    });
  }
  return out.length > 0 ? out : null;
}

// Extract -> resolve -> decide. Two model calls on the common path (three
// or four only when server web_search fires), with every catalog lookup a
// deterministic parallel fetch between them — versus 3-6 sequential model
// turns in the old tool-loop design.
/**
 * A meal logged from a photo (foodPhoto.ts). The extract call gets the vision
 * model's read and the user's own note as two parts, and this rule for how to
 * join them: the note decides what the foods are, the photo how much. The
 * vision model cannot know a brand or what is inside a dish; the user can.
 * Added to the instructions only for a photo meal, so a typed meal's call is
 * unchanged.
 */
export const PHOTO_EXTRACT_NOTE =
  "\nThis meal was logged from a photo. The message is JSON with two parts. photo_read is what a vision model saw: " +
  "one entry per food, with its guess at the name and its weight written as \"(~150 g)\"; a count such as " +
  "\"2 piece\" comes before the weight, and an entry can end with a nutrition panel it read off a package. " +
  "user_note is what the user wrote about the meal; it can be empty. The user knows what they ate and the camera " +
  "does not, so user_note decides WHAT each food is: when the note names a food the photo also shows, log one " +
  "item named from the note, with its brand, product, variety and cooking as the user wrote them (photo " +
  "\"oats porridge\", note \"Yogabar high protein oats\": one item, name \"high protein oats\", brand " +
  "\"Yogabar\"). The photo decides HOW MUCH only where the note gives no amount: use the photo's weight for that " +
  "food, as the quantity in g, or in typed_weight (per total) when the food has a count. An amount in the note " +
  "replaces the photo's. Log every food once: the vision model saw the note too, so the same food can be in both " +
  "parts. A food only in the note is logged from the note. A food only in the photo is logged as read. A food the " +
  "note says was not eaten is left out. A nutrition panel in photo_read is the user's own label: copy its numbers " +
  "into that item's stated field, as written.";

/** On a turn that answers a waiting meal the user has already been asked once.
 *  Asking again is how a thread went round in circles until the user gave up
 *  (live, 2026-10-04 and 2026-10-08), so this turn always logs. */
const PENDING_MUST_LOG =
  "The user has already been asked about this meal and has answered, so never decline it and never ask again: " +
  "every food in it is something they want logged. When the answer leaves a detail open, picks by position, or " +
  "leaves the choice to you, use the most common version and a typical serving, and say what you chose in that " +
  "item's assumption. Log only the foods the user wrote: a vague food stays one item (\"veggies\" is one serving " +
  "of mixed vegetables), never a list of guesses.";

export async function runParseMeal(
  deps: ParseMealDeps,
  input: ParseMealInput,
): Promise<ParseMealResult> {
  const result = await runParseMealOnce(deps, input);
  // Decide's for_item is for the server's own checks. runParseMealCore takes
  // it off when the checks are done; this is the door every result leaves by,
  // so a path added later cannot serve it.
  if (result.parsed) result.parsed.items = withoutForItem(result.parsed.items).map(unitWeightMatchesGrams).map(amountMatchesGrams);
  if (result.proposal) result.proposal.items = withoutForItem(result.proposal.items).map(unitWeightMatchesGrams).map(amountMatchesGrams);
  if (input.variantChips && result.parsed) result.parsed.items = result.parsed.items.map(forSwapChips);
  if (result.parsed) result.parsed.items = finishOrigins(result.parsed.items, input.text);
  if (result.proposal) result.proposal.items = finishOrigins(result.proposal.items, input.text);
  return result;
}

/**
 * Every line leaves with an origin (originOf reads the old fields of a line
 * that has none), and a remembered recipe follows the user's words for one
 * part: "60 g paneer" this time changes the paneer, not the whole dish. The
 * dish's numbers are then the parts' sum (code, never the model); with a part
 * whose numbers are not known, the dish's own per-100 g is kept at the new
 * weight.
 */
export function finishOrigins(items: ParsedItem[], text: string, otherFoods: string[] = []): ParsedItem[] {
  return items.map((it, idx) => {
    const line: ParsedItem = { ...it, origin: originOf(it) };
    const recipe = parseRecipe(it.recipe);
    if (!recipe) return line;
    const hit = statedPartGrams(recipe, text);
    if (!hit || Math.abs(recipe[hit.part].grams - hit.grams) < 0.5) return { ...line, recipe };
    // The weight may belong to another line on the card ("sabji and 60 g
    // paneer" logs paneer on its own): then it is not this dish's.
    const partKey = recipe[hit.part].name.toLowerCase().split(/\s+/).pop() ?? "";
    const others = [...items.filter((_, j) => j !== idx).map((o) => o.food_name), ...otherFoods];
    if (partKey.length > 2 && others.some((o) => o.toLowerCase().includes(partKey))) {
      return { ...line, recipe };
    }
    const next = withPartGrams(recipe, hit.part, hit.grams);
    const per = recipePer100(next.recipe) ??
      (it.grams > 0 ? { kcal: it.kcal * 100 / it.grams, protein_g: it.protein_g * 100 / it.grams, carb_g: it.carb_g * 100 / it.grams, fat_g: it.fat_g * 100 / it.grams } : null);
    if (!per || !(next.grams > 0)) return { ...line, recipe };
    const f = next.grams / 100;
    const note = `Took ${round1(hit.grams)} g ${recipe[hit.part].name} from your words; the rest of the recipe as before.`;
    return {
      ...line,
      recipe: next.recipe,
      grams: round1(next.grams),
      quantity: round1(next.grams),
      serving_label: "g",
      kcal: round1(per.kcal * f),
      protein_g: round1(per.protein_g * f),
      carb_g: round1(per.carb_g * f),
      fat_g: round1(per.fat_g * f),
      fiber_g: null,
      assumption: line.assumption ? `${line.assumption} ${note}` : note,
    };
  });
}

const GRAM_UNITS = new Set(["g", "gm", "gms", "gram", "grams"]);
const ML_UNITS = new Set(["ml", "mls"]);

/**
 * quantity x serving_label is what the card prints, and it must say the grams
 * the numbers were worked out from.
 *
 * decide returns quantity, serving_label and grams as three free numbers, and
 * only grams drives the macros, so nothing ever checked the other two. It
 * wrote "30 g peanuts" as 30 x "100 g" (the row's basis label, which the
 * schema offers as an example) and "4 g chia" as 4 x "4 g": the card read
 * "3000 g" and "16 g" over correct calories. The saved line then taught the
 * food memory a "100 g" serving of 1 g, so the next log came back wrong too.
 * sanitizeItems also caps quantity at 100, which turned 130 g of rice into
 * 100 x "100 g".
 *
 * A weight label that disagrees with the grams is rewritten in the grams'
 * terms, the same shape the editor saves: 30 "g". A ml label only moves when
 * it is far off, since a liquid's grams can sit a little off its ml.
 *
 * lib/servingSize.ts fixWeightLabel is the app's copy, for lines already
 * saved. Change the rules in both, and in both test files
 * (amountMatchesGrams.test.ts, lib/servingSize.test.ts).
 */
export function amountMatchesGrams(it: ParsedItem): ParsedItem {
  if (!(it.grams > 0) || !(it.quantity > 0)) return it;
  const label = it.serving_label.trim().toLowerCase();
  const asGrams = (unit: string): ParsedItem => ({ ...it, quantity: round1(it.grams), serving_label: unit });
  const off = (amount: number, tolerance: number) => {
    const ratio = amount / it.grams;
    return ratio > 1 + tolerance || ratio < 1 / (1 + tolerance);
  };
  if (GRAM_UNITS.has(label)) return off(it.quantity, 0.1) ? asGrams("g") : it;
  if (ML_UNITS.has(label)) return off(it.quantity, 0.5) ? asGrams("ml") : it;
  const m = label.match(/^(\d+(?:\.\d+)?)\s*([a-z]+)$/);
  if (!m) return it;
  const size = Number(m[1]);
  const unit = GRAM_UNITS.has(m[2]) ? "g" : ML_UNITS.has(m[2]) ? "ml" : null;
  if (!unit || !(size > 0)) return it;
  return off(it.quantity * size, 0.5) ? asGrams(unit) : it;
}

async function runParseMealOnce(
  deps: ParseMealDeps,
  input: ParseMealInput,
): Promise<ParseMealResult> {
  // Saved meals may be newly named on an addition/replacement too. Existing
  // card lines remain owned by the correction paths and retain their numbers.
  const firstShot = (input.previousItems ?? []).length === 0;
  let saved: SavedMealForParse[] = [];
  if (input.savedMeals) {
    try {
      saved = await input.savedMeals;
    } catch {
      saved = [];
    }
  }
  const hits: SavedHit[] = [];
  const suggestions: NonNullable<ParseMealResult["saved_suggestions"]> = [];
  const stated: StatedCapture = { meal: null, lines: [] };
  const hint = hintBox(input.savedHint);
  let result = await runParseMealCore(deps, input, saved, hits, suggestions, stated, hint);
  // A continuation that declined anyway: the prompt forbids it, and this makes
  // the rule true. The waiting meal and the answer go through once more as one
  // message that may not be declined. A second decline stands (the meal keeps
  // waiting, carryPendingMeal), so this can never loop.
  if (input.pendingMeal && !result.parsed && result.declined && !result.declined.cleared) {
    const first = result;
    result = await runParseMealCore(deps, {
      ...input,
      text: continuationText(input.text, input.pendingMeal),
      pendingMeal: null,
      mustLog: true,
    }, saved, [], [], stated, hint);
    result.steps = [
      ...first.steps,
      { iter: 9, tool: "pending_retry", input: { declined: first.declined!.message }, result: { logged: !!result.parsed } },
      ...result.steps,
    ];
    for (const k of Object.keys(first.usage) as (keyof typeof first.usage)[]) {
      (result.usage[k] as number) = ((result.usage[k] as number) ?? 0) + ((first.usage[k] as number) ?? 0);
    }
    result.iterations += first.iterations;
    result.tool_calls = [...first.tool_calls, ...result.tool_calls];
  }
  // Same inputs runParseMealCore gated on. The rerun below overwrites this with
  // its own: that one is a first shot, so it runs the tier the user picked.
  result.tier = resolveParseTier(input.mode, !firstShot);
  if (result.parsed && input.pendingMeal) result.parsed.continued_pending = true;

  // "Not from saved meals": the user turned down the saved meal on the card.
  // Log their ORIGINAL words again as a first shot with saved meals switched
  // off, in the same mode, and replace the card. The correction paths are the
  // wrong tool here: a saved meal is several lines standing for one thing they
  // said, and only the original words say what that thing was.
  const rejection = result.steps.find((s) => s.tool === "rejects_saved");
  if (!firstShot && rejection && input.previousText?.trim()) {
    const newItems = Number((rejection.input as { new_items?: number } | null)?.new_items ?? 0);
    const fresh = await runParseMeal(deps, {
      ...input,
      // Only the original words, unless this message added food of its own.
      text: newItems > 0 ? `${input.previousText.trim()}. ${input.text.trim()}` : input.previousText,
      previousText: null,
      previousItems: [],
      recentTurns: [],
      savedMeals: undefined,
      // The pick was turned down with the meal; the rerun must not read it
      // as a meal the model was never shown.
      savedHint: null,
    });
    if (fresh.parsed) {
      fresh.parsed = {
        ...fresh.parsed,
        corrects_previous: true,
        drona_line: `Fresh numbers, not your saved meal. ${fresh.parsed.drona_line}`.slice(0, 240),
      };
    }
    // The call that noticed the rejection was billed too: keep its cost.
    const h = hint.peek();
    fresh.steps = [
      ...result.steps,
      ...(h
        ? [{ iter: 0, tool: "saved_hint", input: { id: h.id, name: h.name, confidence: h.confidence, pointer: hint.pointer }, result: "rejected" }]
        : []),
      ...fresh.steps,
    ];
    fresh.tool_calls = [...result.tool_calls, ...fresh.tool_calls];
    fresh.iterations += result.iterations;
    for (const k of Object.keys(fresh.usage) as (keyof ParseMealResult["usage"])[]) {
      fresh.usage[k] = (fresh.usage[k] ?? 0) + (result.usage[k] ?? 0);
    }
    return fresh;
  }

  if (suggestions.length > 0) result.saved_suggestions = suggestions;
  // Who was right about the router's pick, for the trace: the model logged
  // it, the card offers it, the words turned saved meals down, the pick was
  // past the prompt cap, or no line could carry the offer.
  // A pick that landed after the offer step gave up was never shown or
  // offered either, so it is not judged (it would read as "no_line").
  const h = hint.gaveUp ? undefined : hint.peek();
  if (h === undefined) {
    // The router had not answered when the parse finished: nothing was
    // shown or offered, and the trace says so rather than saying "no pick".
    // "pending" when the offer step waited and gave up, "skipped" when it
    // never asked (no line to offer on, or the words turned saved meals down).
    result.steps = [...result.steps, { iter: 0, tool: "saved_hint", input: null, result: hint.waited ? "pending" : "skipped" }];
  } else if (h) {
    const offered = suggestions.find((s) => s.saved_id === h.id);
    const verdict = hits.some((x) => x.meal.id === h.id)
      ? "logged"
      : offered
      ? `offered:${offered.food_name}`
      : rejectsSavedMeal(input.text)
      ? "rejected"
      : !saved.slice(0, MAX_SAVED_IN_PROMPT).some((m) => m.id === h.id)
      ? "not_listed"
      : "no_line";
    result.steps = [...result.steps, {
      iter: 0,
      tool: "saved_hint",
      input: { id: h.id, name: h.name, confidence: h.confidence, pointer: hint.pointer },
      result: verdict,
    }];
  }
  let final = result;
  if (hits.length > 0) {
    final = mergeSavedLines(result, hits, input.mealHint ?? mealForHour(input.localHour));
    final.steps = [...final.steps, {
      iter: 0,
      tool: "saved_meal",
      input: { offered: saved.length },
      result: hits.map((h) => ({ id: h.meal.id, name: h.meal.name, count: h.count })),
    }];
  }
  // Totals the user wrote win over every tier and every path (owner decisions
  // 2026-09-29, 2026-10-11), applied last, after saved meals join the card, so
  // a meal total covers everything the user named. The sentence is rebuilt
  // from the new numbers: decide wrote it for the old ones.
  if (final.parsed) {
    const honoured = honourStatedTotals(final.parsed.items, stated, final.steps);
    if (honoured) {
      final.parsed = { ...final.parsed, items: honoured, drona_line: templateDronaLine(honoured) };
    }
  }
  return final;
}

/** How long the offer step waits for a router that is still out, measured
 *  from the moment extraction returns. Jev is usually back long before. */
const HINT_WAIT_MS = 1500;

/** The router's pick as the parse sees it. forPrompt: whatever has settled
 *  when the prompt is built, and remembers whether a pointer went in. wait:
 *  the answer once extraction is back, capped. peek: the answer, undefined
 *  while the router is still out. The parse never waits for the router
 *  before extracting, so the common path keeps paying nothing for it. */
interface HintBox {
  pointer: boolean;
  /** Whether the offer step ever waited: a trace "pending" means the router
   *  was still out after that wait, "skipped" means nobody asked. */
  waited: boolean;
  /** The wait ran out before the router answered. An answer that lands
   *  after that was never shown or offered, so the trace must still say
   *  "pending" and not judge a pick nobody acted on. */
  gaveUp: boolean;
  forPrompt(): SavedMealHint | null;
  peek(): SavedMealHint | null | undefined;
  wait(ms: number): Promise<SavedMealHint | null>;
}

export function hintBox(src: ParseMealInput["savedHint"]): HintBox {
  let settled: SavedMealHint | null | undefined;
  let pending: Promise<SavedMealHint | null> | null = null;
  if (src && typeof (src as Promise<unknown>).then === "function") {
    pending = (src as Promise<SavedMealHint | null>).then((v) => (settled = v ?? null), () => (settled = null));
  } else {
    settled = (src as SavedMealHint | null | undefined) ?? null;
  }
  const box: HintBox = {
    pointer: false,
    waited: false,
    gaveUp: false,
    forPrompt: () => {
      const v = settled ?? null;
      if (v) box.pointer = true;
      return v;
    },
    peek: () => settled,
    wait: (ms) => {
      box.waited = true;
      if (settled !== undefined || !pending) return Promise.resolve(settled ?? null);
      return new Promise((resolve) => {
        const t = setTimeout(() => {
          box.gaveUp = true;
          resolve(null);
        }, ms);
        pending!.then((v) => {
          clearTimeout(t);
          resolve(v);
        });
      });
    },
  };
  return box;
}

async function runParseMealCore(
  deps: ParseMealDeps,
  input: ParseMealInput,
  saved: SavedMealForParse[],
  hits: SavedHit[],
  suggestions: NonNullable<ParseMealResult["saved_suggestions"]>,
  statedOut: StatedCapture,
  hint: HintBox,
): Promise<ParseMealResult> {
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
    web_search_requests: 0,
    exa_usd: 0,
  };
  const toolCalls: string[] = [];
  const steps: ParseStep[] = stampedSteps(deps.stepClock);
  let anthropicCalls = 0;
  // Stage timing (temporary #1 latency instrumentation, folded into steps).
  const T: Record<string, number> = {};

  const accumulate = (data: any) => {
    const u = data.usage ?? {};
    usage.input_tokens += u.input_tokens ?? 0;
    usage.output_tokens += u.output_tokens ?? 0;
    usage.cache_creation_input_tokens += u.cache_creation_input_tokens ?? 0;
    usage.cache_read_input_tokens += u.cache_read_input_tokens ?? 0;
    usage.web_search_requests += u.server_tool_use?.web_search_requests ?? 0;
    usage.exa_usd += typeof data.exa_usd === "number" ? data.exa_usd : 0;
  };
  /** Section of a previous line, by the food_name decide was told to correct.
   *  Case-folded because the model echoes the name back with its own casing. */
  const prevMealByName = (foodName: string, idx?: number): MealType | undefined => {
    const want = foodName.trim().toLowerCase();
    const prev = input.previousItems ?? [];
    const hits = prev.filter((p) => p.food_name.trim().toLowerCase() === want);
    if (hits.length === 0) return undefined;
    if (hits.length === 1) return hits[0].meal_type;
    // The same food logged into two sections ("roti" at breakfast AND lunch)
    // makes the name alone ambiguous, and taking the first hit files the
    // correction into whichever happens to come first. Position disambiguates
    // when it agrees with the name; otherwise prefer the sections the hits
    // AGREE on, and only give up when they genuinely disagree.
    if (idx !== undefined && prev[idx] && prev[idx].food_name.trim().toLowerCase() === want) {
      return prev[idx].meal_type;
    }
    const distinct = new Set(hits.map((h) => h.meal_type));
    return distinct.size === 1 ? hits[0].meal_type : undefined;
  };

  const declineResult = (message: string, cleared?: boolean): ParseMealResult => ({
    parsed: null,
    declined: cleared ? { message, cleared } : { message },
    usage,
    tool_calls: toolCalls,
    steps,
    iterations: anthropicCalls,
  });

  // ── Stage 1: extract ──────────────────────────────────────────────────────
  const prevItems = input.previousItems ?? [];
  const hasPrevious = prevItems.length > 0;
  // Fast only ever handles a first-shot log. With a card on screen the turn may
  // be a correction, removal, question or addition, and those need the full
  // pipeline; silently degrading them to fast would eat the user's intent.
  // Precise keeps the full extraction/correction pipeline on follow-ups and
  // adds its usual source matching and lookup for newly resolved foods.
  // resolveParseTier holds the rule so runParseMeal can
  // report the tier this gate actually chose.
  const tier = resolveParseTier(input.mode, hasPrevious);
  const fastMode = tier === "fast";
  const autoMode = fastMode && input.mode === "auto";
  const superMode = tier === "precise";
  // Region rules (FOOD_REGION_RULES): Precise only. The region read started
  // when the deps were made, so this rarely waits. A failed read is no region.
  // A read slower than REGION_WAIT_MS is no region for this parse: a region
  // must never hold up the log.
  const regionRead = superMode && deps.foodRegion ? await waitForRegion(deps.foodRegion) : null;
  const regionRules = regionRead ? { region: regionRead.region } : undefined;
  if (regionRules) {
    deps = { ...deps, regionRules };
    steps.push({
      iter: 0, tool: "region_rules", input: { tier },
      result: { region: regionRules.region, ...(regionRead!.timedOut ? { timed_out: true } : {}) },
    });
  }
  // First-shot reads overlap extraction. Follow-ups wait until extraction has
  // identified food additions/replacements, so questions and research requests
  // do not read memory only to discard it.
  let memoryLoadP = (!hasPrevious && deps.userMemory && deps.jev)
    ? deps.userMemory.load().catch(() => ({ entries: [] as MemoryEntry[], timeZone: null }))
    : null;
  // Every parse says whether the memory ran, so "it had nothing to offer" and
  // "it never ran" cannot look the same in the traces.
  if (deps.userMemory && !deps.jev) {
    steps.push({
      iter: 0,
      tool: "user_memory",
      input: { tier },
      result: { skipped: "no_jev" },
    });
  }
  // The prep-state guard looks for words like "roasted" in what the user wrote.
  // On a follow-up the current text is "yes" or "make it 3", so the describing
  // words live in the ORIGINAL message: match against both.
  // ── Lane A: can CODE name these items? ────────────────────────────────────
  // Only on a first-shot log. With a card on screen the turn may be a
  // correction, a removal, a question or an addition, and all of those need the
  // model to read intent - "And a dosa" parses cleanly as one dosa but MEANS
  // add it to what is already there.
  const tExtract0 = Date.now();
  // The user's own words, clamped once so both message shapes below send the
  // same thing and the trace can say when the clamp bit.
  const userText = clampUserText(input.text);
  if (userText.dropped > 0) {
    steps.push({
      iter: 0,
      tool: "user_text_clamped",
      input: { chars: input.text.trim().length, cap: USER_TEXT_MAX_CHARS, dropped: userText.dropped },
      result: null,
    });
  }
  if (input.pendingMeal) {
    steps.push({ iter: 0, tool: "pending_meal", input: { status: input.pendingMeal.status, question: input.pendingMeal.question } });
  }
  const extractTool = fastMode ? FAST_EXTRACT_TOOL : EXTRACT_TOOL;
  // A photo meal's first message: the read and the note go to the model apart.
  const photoIn = !hasPrevious && !input.pendingMeal && input.photo && input.photo.read.length > 0 ? input.photo : null;
  if (photoIn) {
    steps.push({ iter: 0, tool: "photo_input", input: { read_lines: photoIn.read.length, note_chars: photoIn.note.length } });
  }
  const callExtract = (note = "") => callAnthropicOnce(deps, {
    model: deps.model,
    // A cap, not a target: the model emits what the message needs, so a short
    // message costs the same under either number. Both are 5000 now; the
    // history is worth keeping because it is the same bug twice. At 700 a
    // six-item day was cut off mid-JSON and the parse reported "that did not
    // look like food" - wrong on the facts and unactionable. Fast was raised
    // then; Smart kept 700 because it was sized against a 12-item ceiling that
    // has since become 50. See MAX_ITEMS_PER_PARSE.
    max_tokens: fastMode ? EXTRACT_MAX_TOKENS_FAST : EXTRACT_MAX_TOKENS_SMART,
    // The correction rules only matter when a meal is on screen, so they stay
    // out of the prompt otherwise (smaller prompt, no behaviour to misfire).
    // fastMode is defined as mode === "fast" && !hasPrevious, so these three
    // branches are exclusive by construction.
    system: withLanguage(cacheableSystem(
      (fastMode
        ? FAST_EXTRACT_SYSTEM
        : preciseExtractSystem(hasPrevious, regionRules)) + (input.pendingMeal
          ? "\nThe message contains an unlogged pending_meal and the user's clarification. Re-extract ALL foods from pending_meal.text, applying the clarification to the questioned item. Preserve amounts and meal sections for every other food. This is one meal request, not an additional log. The question is context, not a food to extract: a food named only in the question is an example Drona gave, never something the user ate. " +
            PENDING_MUST_LOG
          : input.mustLog
          ? "\n" + PENDING_MUST_LOG
          : "") + (photoIn ? PHOTO_EXTRACT_NOTE : "") + note,
    ), fastMode ? deps.language ?? null : null),
    tools: withToolCache([extractTool]),
    tool_choice: { type: "tool", name: fastMode ? "estimate_meal" : "extract_meal" },
    messages: [{
      role: "user",
      content: hasPrevious
        ? JSON.stringify({
          text: userText.text,
          // What was actually SAID, so "yes" / "no, the other one" resolve.
          // The keys `recent_turns` and `previous_meal` are what the food box
          // trace reads to say this call saw the turns and the card
          // (foodBarTrace.ts sawContext). Rename them there too.
          recent_turns: (input.recentTurns ?? []).slice(-FOOD_TURNS_KEPT).map((t) => ({
            [t.role === "user" ? "user" : "drona"]: t.text.slice(0, FOOD_TURN_CHARS),
          })),
          previous_meal: {
            text: input.previousText ?? "",
            items: prevItems.map((p) => ({
              food_name: p.food_name,
              // What the user called it, when the card shows another name: they
              // will refer to the line by these words ("check the oreo bar").
              ...(p.said_name ? { said_name: p.said_name } : {}),
              quantity: p.quantity,
              serving_label: p.serving_label,
              grams: p.grams,
            })),
          },
        }) + savedMealsBlock(saved, hint.forPrompt())
        : input.pendingMeal
        ? JSON.stringify({ text: userText.text, pending_meal: input.pendingMeal }) + savedMealsBlock(saved, hint.forPrompt())
        : photoIn
        ? JSON.stringify({
          user_note: photoIn.note.slice(0, USER_TEXT_MAX_CHARS),
          photo_read: photoIn.read.slice(0, MAX_ITEMS_PER_PARSE).map((l) => l.slice(0, 300)),
        }) + savedMealsBlock(saved, hint.forPrompt())
        : userText.text + savedMealsBlock(saved, hint.forPrompt()),
    }],
  }, "extract");
  const extractRes = await callExtract();
  if (extractRes && !extractRes.ok) {
    throw new Error(`anthropic_${extractRes.status}: ${extractRes.body.slice(0, 300)}`);
  }
  if (extractRes) {
    anthropicCalls++;
    accumulate(extractRes.data);
    toolCalls.push(fastMode ? "estimate_meal" : "extract_meal");
  }

  const extractBlock = extractRes
    ? ((extractRes.data.content ?? []) as Array<Record<string, any>>)
      .find((b) => b.type === "tool_use" && (b.name === "extract_meal" || b.name === "estimate_meal"))
    : undefined;
  // Cut off mid-JSON: the tool_use block comes back with an empty `input`, the
  // item list reads as empty, and the old path told the user their food "did
  // not look like food". Wrong on the facts and unactionable. Say what
  // happened, say what to do, and leave a trace step so the budget can be
  // tuned from real traffic instead of from a support message.
  if (extractRes && extractRes.data?.stop_reason === "max_tokens") {
    toolCalls.push(fastMode ? "estimate_meal__truncated" : "extract_meal__truncated");
    steps.push({
      iter: 0,
      tool: "extract_truncated",
      input: {
        max_tokens: fastMode ? EXTRACT_MAX_TOKENS_FAST : EXTRACT_MAX_TOKENS_SMART,
        output_tokens: extractRes.data?.usage?.output_tokens ?? null,
        chars: input.text.length,
      },
      result: null,
    });
    return declineResult(
      "That was a long one and I lost the end of it. Send it as two messages and I will log both.",
    );
  }
  let ext: Record<string, unknown> = extractBlock?.input ?? {};
  // I6c: a challenge that names an amount or a size ("they were small") is a
  // QUESTION THAT ALSO STATES THE FIX, and the extract rules say so. When the
  // model still files it as a bare question, Jev is asked whether the message
  // gives an amount or size, and on a yes the extract is asked once more with
  // that said plainly. Live, 2026-10-19: "I had just 3 puris they were small"
  // got the stock "my own estimate" answer twice and the line never changed.
  // Cost: one Jev call on a bare question about the card, plus one extract
  // call when Jev says yes. Nothing on any other turn.
  const bareQuestion = hasPrevious && !fastMode && ext.asks_about_previous === true && ext.corrects_previous !== true &&
    !(Array.isArray(ext.items) && ext.items.length > 0) &&
    !(Array.isArray(ext.removed_food_names) && ext.removed_food_names.length > 0);
  if (bareQuestion && deps.jev) {
    const p = await statesTheFix(deps.jev, input.text, prevItems, input.recentTurns).catch(() => null);
    const retry = p !== null && p >= STATES_FIX_FLOOR;
    const again = retry ? await callExtract(STATES_FIX_NOTE).catch(() => null) : null;
    let retried: Record<string, unknown> | null = null;
    if (again && again.ok) {
      anthropicCalls++;
      accumulate(again.data);
      toolCalls.push("extract_meal__states_fix");
      const blk = ((again.data.content ?? []) as Array<Record<string, any>>)
        .find((b) => b.type === "tool_use" && b.name === "extract_meal");
      const items = blk?.input?.items;
      // Forced to a correction: this turn questions the card, so whatever it
      // lists edits the card. Tagged as an addition, "3 small puris" on a
      // one-line card would sit beside the old poori instead of replacing it.
      // A retry that only REMOVES lines ("why did you add tomato and onion
      // separately") carries no items and is just as much a fix. Live,
      // 2026-10-21: such a retry was thrown away and the canned answer sent.
      const removes = Array.isArray(blk?.input?.removed_food_names) && blk!.input.removed_food_names.length > 0;
      if (again.data?.stop_reason !== "max_tokens" && ((Array.isArray(items) && items.length > 0) || removes)) {
        retried = { ...blk!.input, corrects_previous: true };
      }
    }
    if (retried) ext = retried;
    steps.push({
      iter: 0,
      tool: "challenge_states_fix",
      input: { p, floor: STATES_FIX_FLOOR },
      result: {
        retried: retry,
        applied: !!retried,
        items: Array.isArray(retried?.items) ? retried!.items.length : 0,
        // Why a retry did not apply: the call failed (status) or came back empty.
        ...(again && !again.ok ? { status: again.status } : {}),
      },
    });
  }
  let extItems: ExtractedItem[] = (Array.isArray(ext.items) ? ext.items : [])
    .slice(0, MAX_ITEMS_PER_PARSE)
    .flatMap((r: unknown): ExtractedItem[] => {
      if (!r || typeof r !== "object") return [];
      const o = r as Record<string, unknown>;
      const name = typeof o.name === "string" ? o.name.trim().slice(0, 80) : "";
      if (!name) return [];
      // NOT capped at 100: for a mass/volume unit the quantity IS the amount,
      // so "500 ml milk" or "250 g chicken" would be silently truncated. The
      // bound only exists to stop absurd input reaching the model.
      // An amount in energy ("150 cals of atta bread" as 150 x "kcal") is the
      // user's kcal for the line, never a count of portions.
      const read = energyAmountAsStated(
        coerceQuantity(o.quantity),
        typeof o.unit === "string" && o.unit.trim() ? o.unit.trim().slice(0, 30) : "serving",
        readStated(o.stated),
      );
      const quantity = read.quantity;
      const unit = read.unit;
      // All five or nothing: a partial estimate is not an estimate, and a
      // missing field silently read as 0 is how zero-kcal lines shipped once
      // before.
      const rawEst = (() => {
        const nums = ["est_kcal", "est_protein_g", "est_carb_g", "est_fat_g", "est_total_g"]
          .map((k) => o[k]);
        if (!nums.every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) return null;
        const [kcal, protein_g, carb_g, fat_g, total_g] = nums as number[];
        return total_g > 0 ? { kcal, protein_g, carb_g, fat_g, total_g: Math.min(total_g, 5000) } : null;
      })();
      // Label chain: recall is the model's job, arithmetic is ours. When the
      // model reported the pack's printed serving, the line is RE-DERIVED from
      // it in code and the model's own multiplication is overridden.
      const typedGrams = readTypedWeight(o.typed_weight, quantity, unit);
      // Traced, so "my weight was ignored" can be answered from the trace.
      if (o.typed_weight) {
        steps.push({ iter: 0, tool: "user_typed_weight", input: { item: name, raw: o.typed_weight }, result: { grams: typedGrams } });
      }
      const line = lineEstimate(quantity, unit, rawEst, {
        applies: o.label_applies,
        serving_g: o.label_serving_g,
        serving_kcal: o.label_serving_kcal,
        pieces: o.label_pieces_per_serving,
      }, typedGrams, read.stated);
      if (line.chained) {
        steps.push({
          iter: 0,
          tool: "label_chain",
          input: {
            item: name,
            serving_g: Number(o.label_serving_g),
            serving_kcal: o.label_serving_kcal === null ? null : Number(o.label_serving_kcal),
            pieces: Number(o.label_pieces_per_serving),
          },
          result: { total_g: round1(line.est!.total_g), kcal: round1(line.est!.kcal) },
        });
      }
      return [{
        name,
        brand: typeof o.brand === "string" && o.brand.trim() ? o.brand.trim().slice(0, 60) : null,
        quantity,
        unit,
        prep: typeof o.prep === "string" && o.prep.trim() ? o.prep.trim().slice(0, 30) : null,
        correctsFoodName: typeof o.corrects_food_name === "string" && o.corrects_food_name.trim()
          ? o.corrects_food_name.trim().slice(0, 120)
          : null,
        meal: o.meal === "breakfast" || o.meal === "lunch" || o.meal === "dinner" || o.meal === "snack"
          ? o.meal
          : null,
        est: line.est,
        stated: read.stated,
        typedGrams,
        savedMeal: typeof o.saved_meal === "string" && o.saved_meal.trim() ? o.saved_meal.trim().slice(0, 120) : null,
      }];
    });
  // Totals the user wrote, applied to the finished lines in runParseMeal.
  Object.assign(statedOut, captureStatedTotals(ext.stated_meal_total, extItems));
  if (statedOut.meal || statedOut.lines.length || statedOut.ignored?.length) {
    steps.push({
      iter: 0, tool: "user_stated_total",
      input: { meal: statedOut.meal, lines: statedOut.lines.length },
      result: statedOut.ignored?.length ? { ignored: statedOut.ignored } : null,
    });
  }
  // Only trust the correction flag when a previous meal was actually supplied.
  // A turn tagged as an addition that copies card lines back word for word is a
  // correction whatever the flag says (copiesCardLines).
  const copiedCard = hasPrevious && ext.corrects_previous !== true && copiesCardLines(extItems, prevItems, input.text);
  if (copiedCard) {
    steps.push({ iter: 0, tool: "correction_inferred", input: { reason: "copied_card_lines", extracted: extItems.length, previous: prevItems.length } });
  }
  const correctsPrevious = hasPrevious && (ext.corrects_previous === true || copiedCard);
  // A request to question/research the existing card must not answer with the
  // very memory being challenged. These branches return before resolution.
  if (hasPrevious && deps.userMemory && deps.jev &&
      (ext.requests_research === true ||
       (ext.asks_about_previous === true && !correctsPrevious && extItems.length === 0) ||
       ext.declined === true || extItems.length === 0)) {
    steps.push({
      iter: 0, tool: "user_memory", input: { tier },
      result: { skipped: ext.requests_research === true ? "research_requested" : "non_logging" },
    });
  }
  // Handled in runParseMeal, which re-logs the original words without saved
  // meals. Nothing below would do anything useful with this turn.
  // The code check only counts when the card has a 'manual' line, which is how
  // saved-meal lines arrive. A hand-edited line is 'manual' too, so this is a
  // floor, not proof: the user still has to say "not from saved" in so many words.
  const codeRejects = rejectsSavedMeal(input.text) && prevItems.some((p) => p.source === "manual");
  if (hasPrevious && (ext.rejects_saved === true || codeRejects) && input.previousText?.trim()) {
    // New food in the same message ("not my saved meal, add 2 eggs") must not be
    // lost: runParseMeal re-logs the original words WITH this message.
    const newFood = extItems.filter((it) => !it.correctsFoodName).length;
    steps.push({ iter: 0, tool: "rejects_saved", input: { new_items: newFood, by: ext.rejects_saved === true ? "model" : "code" }, result: null });
    return declineResult("Logging that again without your saved meal.");
  }
  // Previous lines the user explicitly re-targeted. These are deliberately
  // replaced, so the no-drop guard must not resurrect them.
  // ONLY a tag naming a DIFFERENT line counts as a replacement.
  //
  // "Muesli" tagged "Corn Flakes" means the corn flakes are gone and must not
  // be restored. "Poha" tagged "Poha" means the poha line was EDITED - it is
  // still on the card, and marking it replaced tells the no-drop guard not to
  // bring it back if decide omits it. That is the deletion this whole thread
  // started from.
  //
  // The distinction matters more now that the tag decides changed-ness on its
  // own: the same model tagged every line on one run and only the edited line
  // on the next, and under a name-blind rule the over-tagging run would mark
  // every line replaced and disable the guard for the entire meal.
  // Every previous line a corrected entry stands for, EDITS INCLUDED. This is
  // the set keepUncoveredPrevious will not resurrect, and an edit must be in it:
  // decide re-looks a corrected line up and may land on another catalog name
  // ("Rajma Chawal" edited to 2 plates came back as "Rajma Masala"), and
  // without this the guard reads the old line as missing and restores it
  // beside the new one - the meal then has two rajmas and double the calories.
  //
  // Putting edits here reopens the old deletion risk only if decide OMITS an
  // edited line, and that is closed separately: reconcileExtracted now runs on
  // corrections too, so every changed line reaches the log from its own
  // candidates even when decide forgets it. Untouched lines never appear here
  // because they carry no tag, and the guard restores them verbatim.
  const replacedNames = new Set(
    extItems
      .map((i) => i.correctsFoodName?.trim().toLowerCase())
      .filter((n): n is string => !!n),
  );
  // I6a: deletion by text used to be IMPOSSIBLE to express. "remove the tofu"
  // left the line out of items, and keepUncoveredPrevious - whose job is to stop
  // decide silently dropping food - dutifully put it back. The user's only way
  // to delete was the card's own X button.
  //
  // No new suppression mechanism needed: a removed line is the same shape as a
  // re-targeted one, in that the guard must not resurrect it. Feeding removals
  // into replacedNames reuses that path exactly.
  const removedNames: string[] = Array.isArray(ext.removed_food_names)
    ? (ext.removed_food_names as unknown[])
      .filter((n): n is string => typeof n === "string" && n.trim() !== "")
      .map((n) => n.trim().toLowerCase())
    : [];
  // Removal is ENFORCED here, not merely requested. The schema tells the model
  // to leave a removed line out of items, but a prompt instruction is not
  // something to trust per turn - which is precisely why keepUncoveredPrevious
  // and preserveManual exist. If the model names a line as removed and then
  // lists it anyway, the user's delete would silently do nothing.
  // Resolve each removal phrase to the ONE previous line it names, then act only
  // on that line. Acting on every loose match deletes food the user never
  // mentioned: "remove the milk" would take "Chai / Milk Tea" with it.
  const removedTargets = new Set<string>();
  if (hasPrevious) {
    for (const n of removedNames) {
      replacedNames.add(n);
      const target = bestRemovalTarget(n, prevItems);
      if (target) {
        const key = target.food_name.trim().toLowerCase();
        replacedNames.add(key);
        removedTargets.add(key);
      }
    }
  }
  // Enforce the removal in CODE. The schema asks the model to leave a removed
  // line out of items, and a per-turn instruction is not something to trust -
  // which is why keepUncoveredPrevious and preserveManual exist at all. Matched
  // by exact name against the RESOLVED target, not by the loose phrase: the
  // correction contract has the model relist lines verbatim, so an exact match
  // is enough, and anything looser risks deleting a line nobody asked about.
  if (removedTargets.size > 0) {
    const before = extItems.length;
    extItems = extItems.filter((it) => !removedTargets.has(it.name.trim().toLowerCase()));
    if (extItems.length !== before) {
      deps.log?.(`[parse_meal] dropped ${before - extItems.length} item(s) the model removed then relisted`);
    }
  }
  const mealFromText: MealType | null =
    ext.meal_type_from_text === "breakfast" || ext.meal_type_from_text === "lunch" ||
    ext.meal_type_from_text === "dinner" || ext.meal_type_from_text === "snack"
      ? ext.meal_type_from_text
      : null;
  // The user's saved meals come out HERE, before any lookup can run on them.
  // Nothing past this line sees a saved item: no estimate, no catalog, no web.
  if (saved.length > 0 && ext.requests_research !== true) {
    const rejects = rejectsSavedMeal(input.text);
    extItems = extItems.filter((it) => {
      // Do not reinterpret a card's existing food as a saved meal just because
      // extraction attached a saved_meal tag while changing its portion.
      const existing = correctsPrevious
        ? prevItems.find((p) => memoryKey(p.food_name) === memoryKey(it.name))
        : null;
      if (existing) return true;
      const meal = findSavedMeal(it.savedMeal, saved);
      if (!meal) {
        // No swap offer of any kind when the words turn saved meals down.
        const offer = rejects ? null : suggestSavedMeal(it.name, saved);
        if (offer) suggestions.push({ food_name: it.name, saved_id: offer.id, saved_name: offer.name });
        return true;
      }
      hits.push({ meal, count: savedCount(it.quantity, it.unit), mealType: it.meal ?? mealFromText ?? null });
      return false;
    });
    // The router's pick (Jev) when the model did not tag it: a swap offer on
    // the line that shares its words, never a log. The user taps if they
    // meant the saved meal; the parsed line stands if they did not. Lines
    // already on the card are the correction paths' to keep.
    // Lines an offer could sit on: new ones, not the card's own.
    const fresh = extItems.filter((it) =>
      !(correctsPrevious && prevItems.some((p) => memoryKey(p.food_name) === memoryKey(it.name)))
    );
    // Extraction is back, so the router has had that long to answer. A slow
    // router can still hold the log, but only up to the cap (1.5 s, or the
    // deps timeout if lower), and only when an offer could come of it: a
    // line to put it on, and words that do not turn saved meals down.
    const pick = fresh.length > 0 && !rejects
      ? await hint.wait(Math.min(deps.timeoutMs, HINT_WAIT_MS))
      : null;
    if (pick && !hits.some((h) => h.meal.id === pick.id) && !suggestions.some((s) => s.saved_id === pick.id)) {
      const target = hintOfferTarget(pick, saved, fresh.map((it) => it.name));
      if (target) suggestions.push({ food_name: target, saved_id: pick.id, saved_name: pick.name });
    }
    // Everything they said was a saved meal. There is nothing left to look up,
    // so return now: runParseMeal fills the lines in from the stored rows.
    if (hits.length > 0 && extItems.length === 0) {
      return {
        parsed: {
          meal_type: mealFromText ?? input.mealHint ?? mealForHour(input.localHour),
          items: correctsPrevious ? keepUncoveredPrevious([], prevItems, replacedNames) : [],
          drona_line: "",
          corrects_previous: correctsPrevious,
        },
        declined: null,
        usage,
        tool_calls: toolCalls,
        steps,
        iterations: anthropicCalls,
      };
    }
  }
  steps.push({
    iter: 0,
    tool: fastMode ? "estimate_meal" : "extract_meal",
    input: {
      item_count: extItems.length,
      declined: ext.declined === true,
      // WHAT THE MODEL ACTUALLY SAID, on corrections only.
      //
      // This trace used to record item_count and nothing else, and that gap
      // cost real time: a correction dropped a line the user never mentioned
      // (2026-09-06, "make it 2 plates of rajma chawal" deleted the poha), and
      // the stored trace could say only that three items went in and two came
      // out. Every explanation of WHY had to be inferred from reading code,
      // and the first inference was wrong.
      //
      // corrects_food_name is the field that decides whether a previous line
      // is restorable or deliberately gone, so it is the one worth keeping.
      // Correction turns only: on a fresh log it is null on every line and
      // would be pure noise on every row of the table.
      ...(correctsPrevious
        ? {
          corrects_previous: true,
          removed: removedNames,
          // "1 plate Poha <- Poha" - amount, unit, name, and the previous line
          // it claims to replace ("-" when it claims none).
          extracted: extItems.slice(0, 12).map((i) =>
            `${i.quantity} ${i.unit} ${i.name}${
              !i.correctsFoodName
                ? ""
                : i.correctsFoodName.trim().toLowerCase() === i.name.trim().toLowerCase()
                ? " EDITED"
                : ` REPLACES ${i.correctsFoodName}`
            }`
          ),
        }
        : {}),
    },
  });

  // The user accepted the offer to go and check. This is the one path that
  // spends web-search time on purpose: they have told us the fast answer was
  // wrong, so the slow one is worth it.
  if (hasPrevious && ext.requests_research === true) {
    const { lines: targets, unmatched } = markResearchTargets(prevItems, ext.research_food_names);
    if (unmatched) {
      // They named a food the card does not hold. Checking every line instead
      // would spend lookups on food they did not ask about; ask which one.
      const names = prevItems.slice(0, 6).map((p) => p.said_name?.trim() || p.food_name);
      steps.push({ iter: 1, tool: "research_previous", input: { unmatched: ext.research_food_names } });
      T.decide_ms = 0;
      steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: false } });
      return {
        parsed: null,
        declined: {
          message: scrubDashes(`Which one should I check? On the card: ${names.join(", ")}.`).slice(0, 300),
        },
        usage,
        tool_calls: toolCalls,
        steps,
        iterations: anthropicCalls,
      };
    }
    const researched = await researchPrevious(deps, targets, accumulate, () => anthropicCalls++)
      .catch(() => null);
    steps.push({
      iter: 1,
      tool: "research_previous",
      input: {
        found: researched ? researched.items.length : 0,
        // Which lines were looked up: the tapped or named ones, else null (all).
        targets: targets.some((p) => p.research) ? targets.filter((p) => p.research).map((p) => p.food_name) : null,
      },
    });
    if (researched?.conflict) {
      // The web found something materially different, most likely another
      // variant. Offer it rather than apply it: a wrong silent swap is worse
      // than the number they already had.
      // Stamped like every other return path, not left to researchPrevious
      // copying meal_type off the previous line. That copy is what makes this
      // correct TODAY, and a proposal that arrived without a section used to
      // reach a client that defaulted it to Snacks - so a breakfast line the
      // user accepted better numbers for moved meals. Defence on both sides.
      const items = assignItemMeals(
        flagPrepMismatch(checkAtwater(researched.items)), extItems,
        { explicit: mealFromText, fallback: input.mealHint ?? mealForHour(input.localHour),
          carriedFor: prevMealByName },
      );
      T.decide_ms = 0;
      steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: true } });
      return {
        parsed: null,
        declined: { message: researched.conflict },
        proposal: { items, note: "Use the label I found" },
        usage,
        tool_calls: [...toolCalls, "research_previous"],
        steps,
        iterations: anthropicCalls,
      };
    }
    if (researched) {
      const researchDefault = mealFromText ?? input.mealHint ?? mealForHour(input.localHour);
      const items = assignItemMeals(
        flagPrepMismatch(checkAtwater(researched.items)), extItems,
        { explicit: mealFromText, fallback: input.mealHint ?? mealForHour(input.localHour) },
      );
      T.decide_ms = 0;
      steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: true } });
      return {
        parsed: {
          meal_type: items[0]?.meal_type ?? researchDefault,
          items,
          drona_line: researched.note,
          corrects_previous: true,
        },
        declined: null,
        usage,
        tool_calls: [...toolCalls, "research_previous"],
        steps,
        iterations: anthropicCalls,
      };
    }
    // Nothing trustworthy online: say so plainly instead of inventing a number.
    T.decide_ms = 0;
    steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: true } });
    return {
      parsed: null,
      declined: {
        message: "I could not find a label I trust for that one. Tap the line and set the numbers yourself, and I will use them.",
      },
      usage,
      tool_calls: [...toolCalls, "research_previous"],
      steps,
      iterations: anthropicCalls,
    };
  }

  // A question about the meal on screen is answered with its real provenance,
  // never brushed off as chatter. The client keeps the card and shows this as
  // a notice, so challenging a number costs the user nothing.
  // I6b: a challenge that also states the fix must APPLY the fix. "that seems
  // high, make it 100g" is both a question and an instruction, and answering the
  // question while discarding the instruction leaves the user's correction on
  // the floor - they have to say it twice. A pure question carries no items and
  // no correction flag, so those two conditions separate the cases cleanly.
  const challengeCarriesFix = correctsPrevious || extItems.length > 0 || removedNames.length > 0;
  if (hasPrevious && ext.asks_about_previous === true && !challengeCarriesFix) {
    const answer = await answerAboutPrevious(deps, prevItems, deps.webSearchEnabled).catch(() => "");
    if (answer) {
      steps.push({ iter: 1, tool: "answer_about_previous", input: { items: prevItems.length } });
      T.decide_ms = 0;
      steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: false } });
      return {
        parsed: null,
        declined: { message: answer },
        usage,
        tool_calls: [...toolCalls, "answer_about_previous"],
        steps,
        iterations: anthropicCalls,
      };
    }
  }

  // I6a edge case: the user removed the ONLY line. extract correctly returns no
  // items, and the generic empty check below would call that non-food and tell
  // them to say what they ate - next to the line they just deleted, because a
  // decline keeps the card. Removing the last line by TEXT should behave like
  // removing it with the X button, which already clears the card.
  // Only when NOTHING survives: a removal that names one line of several
  // ("why did you add the halwa separately") lists no items either, and must
  // leave the other lines standing, not clear the card. Live, 2026-10-21.
  const survivors = hasPrevious && removedNames.length > 0
    ? prevItems.filter((p) => !removedTargets.has(p.food_name.trim().toLowerCase()))
    : prevItems;
  if (hasPrevious && extItems.length === 0 && removedNames.length > 0 && survivors.length === 0) {
    const what = removedNames.length === 1 ? removedNames[0] : "those";
    return declineResult(`Removed ${what}. Nothing left on this one.`, true);
  }
  // Only when a named line was FOUND. A misspelled or invented name matches
  // nothing: the old decline stands, rather than a "took it off" that changed
  // nothing and a corrects_previous that re-sends the card as is.
  if (hasPrevious && extItems.length === 0 && removedNames.length > 0 && removedTargets.size > 0) {
    // Hand the survivors back untouched, as a correction: the card is replaced
    // by itself minus the removed lines. keepUncoveredPrevious is the SAME
    // restore the correction guard runs at the end of the full path, and the
    // lines come straight from previous_items, so their provenance (source,
    // note, confidence) needs no preserveManual pass: nothing was re-resolved.
    // Decide never ran (decide_ms 0 below), which is why the timing step is
    // pushed here instead of by the decide block.
    const kept = keepUncoveredPrevious([], prevItems, replacedNames);
    const what = removedNames.length === 1 ? removedNames[0] : "those";
    T.decide_ms = 0;
    steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: false } });
    return {
      parsed: {
        meal_type: kept[0]?.meal_type ?? (mealFromText ?? input.mealHint ?? mealForHour(input.localHour)),
        items: kept,
        drona_line: `Took ${what} off.`,
        corrects_previous: true,
      },
      declined: null,
      usage,
      tool_calls: [...toolCalls, "remove_lines"],
      steps,
      iterations: anthropicCalls,
    };
  }

  if (ext.declined === true || extItems.length === 0) {
    const msg = typeof ext.decline_message === "string" && ext.decline_message.trim()
      ? scrubDashes(ext.decline_message).slice(0, 200)
      : "That did not look like food to me. Tell me what you ate and I will log it.";
    return declineResult(msg);
  }

  T.extract_ms = tExtract0 ? Date.now() - tExtract0 : 0;

  // Correction fast path: a pure serving/quantity change on already-identified
  // foods needs no search and no decide call — just that food's servings and
  // per-100 macros. ~2s instead of ~6s. Falls through on anything ambiguous.
  // Not for numbers the user wrote: this path recomputes from the old row's
  // per-100, so "no, 145g apple should be 90 cals" came back 75 kcal again
  // (live, 2026-09-27). The full path below applies the user's numbers.
  if (correctsPrevious && !extItems.some((it) => it.stated)) {
    const tFast0 = Date.now();
    const correctedRaw = await tryFastCorrection(deps, extItems, prevItems).catch(() => null);
    const corrected = correctedRaw ? keepUncoveredPrevious(correctedRaw, prevItems, replacedNames) : null;
    T.fast_correction_ms = Date.now() - tFast0;
    if (corrected) {
      T.fast_correction = 1;
      steps.push({ iter: 1, tool: "fast_correction", input: { items: corrected.length } });
      const correctionDefault = mealFromText ?? input.mealHint ?? mealForHour(input.localHour);
      // A corrected line keeps the section it already had - tryFastCorrection
      // carries meal_type off the previous line - so "make it 3 eggs" never
      // drags breakfast into whatever meal the clock says it is now. But
      // "that was lunch" DOES move it: mealFromText goes in as `explicit`,
      // which outranks the carried section.
      const items = assignItemMeals(
        flagPrepMismatch(checkAtwater(corrected)), extItems,
        { explicit: mealFromText, fallback: input.mealHint ?? mealForHour(input.localHour) },
      );
      T.decide_ms = 0;
      steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: false } });
      return {
        parsed: {
          meal_type: items[0]?.meal_type ?? correctionDefault,
          items,
          drona_line: "Updated. Numbers adjusted.",
          corrects_previous: true,
        },
        declined: null,
        usage,
        tool_calls: [...toolCalls, "fast_correction"],
        steps,
        iterations: anthropicCalls,
      };
    }
    T.fast_correction = 0;
  }

  // Context (recents/targets/totals) was fired concurrently with the extract
  // call in index.ts; only the decide stage needs it. Awaiting here means those
  // DB queries overlapped extraction instead of blocking before the parse.
  // Fast mode never reads recents, targets or totals (it has no decide call),
  // so it does not wait on them.
  if (input.contextPromise && !fastMode) {
    const tCtx0 = Date.now();
    try {
      const ctx = await input.contextPromise;
      input.recentFoods = ctx.recentFoods;
      input.todayTotals = ctx.todayTotals;
      input.targets = ctx.targets;
    } catch { /* non-fatal: decide runs with empty context */ }
    T.context_wait_ms = Date.now() - tCtx0;
  }

  // ── Stage 2: resolve, all items in parallel ───────────────────────────────
  // I1: on a correction, resolve only what actually CHANGED. An untouched line
  // re-resolved is an untouched line at risk: search and rerank are not
  // deterministic, so "make the roti 3" could quietly repoint the dal. The
  // previous version is restored verbatim by keepUncoveredPrevious below.
  let toResolve = extItems;
  if (correctsPrevious && prevItems.length > 0) {
    const scoped = scopeCorrection(extItems, prevItems, replacedNames, statedOut.meal !== null);
    toResolve = scoped.toResolve;
    // ALWAYS emitted, including when nothing was narrowed. The absence of this
    // step used to be the only signal that the scoping had bailed, and an
    // absence tells you nothing about WHY - it looks identical to a turn that
    // was never a correction. `unchanged` is the number the branch keys off, so
    // reading 0 or extracted-count here says at a glance which bail happened.
    steps.push({
      iter: 1,
      tool: "correction_scope",
      input: {
        extracted: extItems.length,
        unchanged: scoped.unchangedCount,
        re_resolved: toResolve.length,
        narrowed: scoped.untouched > 0,
        unreplaced: scoped.unreplaced,
        changed: scoped.changed,
        ...(scoped.contradictions.length > 0 ? { contradictions: scoped.contradictions } : {}),
      },
    });
    // "Make the whole meal 400 kcal": no food changed, so none is looked up
    // again. Re-resolving them all searched "toast" and logged Toaster pastries
    // (real model, 2026-10-11). The card's lines come back as they are and
    // runParseMeal scales them to the total.
    if (toResolve.length === 0 && statedOut.meal) {
      const kept = keepUncoveredPrevious([], prevItems, replacedNames);
      steps.push({ iter: 1, tool: "meal_total_correction", input: { items: kept.length } });
      const items = assignItemMeals(kept, extItems, {
        explicit: mealFromText, fallback: input.mealHint ?? mealForHour(input.localHour),
      });
      T.decide_ms = 0;
      steps.push({ iter: 9, tool: "__timing", input: { ...T, web_fired: false } });
      return {
        parsed: {
          meal_type: items[0]?.meal_type ?? mealFromText ?? input.mealHint ?? mealForHour(input.localHour),
          items,
          drona_line: "Updated. Numbers adjusted.",
          corrects_previous: true,
        },
        declined: null,
        usage,
        tool_calls: [...toolCalls, "meal_total_correction"],
        steps,
        iterations: anthropicCalls,
      };
    }
  }
  const tResolve0 = Date.now();
  // ── The user's own memory, before every other source ─────────────────────
  // Newly logged foods use the same memory in first shots and follow-ups.
  // Existing card edits keep their current identity/numbers; questions and
  // explicit research have already returned above.
  const memoryEligible = toResolve.map((it) => !correctsPrevious ||
    !prevItems.some((p) => memoryKey(p.food_name) === memoryKey(memoryInputName({
      name: memoryLineName(it), brand: it.brand ?? null,
    }))));
  if (hasPrevious && deps.userMemory && deps.jev) {
    if (memoryEligible.some(Boolean)) {
      memoryLoadP = deps.userMemory.load()
        .catch(() => ({ entries: [] as MemoryEntry[], timeZone: null }));
    } else {
      steps.push({ iter: 1, tool: "user_memory", input: { tier }, result: { skipped: "existing_card" } });
    }
  }
  let memTimeZone: string | null = null;
  const memoryP: Promise<Array<MemoryMatch | null>> = memoryLoadP && deps.jev
    ? (async () => {
      const loaded = await memoryLoadP;
      memTimeZone = loaded.timeZone;
      const aliases = await deps.userMemory?.lookupAliases?.(toResolve.filter((_, idx) => memoryEligible[idx]).map((it) =>
        memoryKey(memoryInputName({ name: memoryLineName(it), brand: it.brand ?? null }))
      )).catch(() => [] as MemoryEntry[]) ?? [];
      const trustMode = deps.userMemory?.originTrust ?? "off";
      const foods = buildMemory([...aliases, ...loaded.entries], tier, undefined, undefined, trustMode === "on");
      // "my usual oats": the user asked for the food she logs, so a line she
      // called her usual may be answered by numbers from any tier (they keep
      // their own numbers_tier on the card). Every other line keeps the rule.
      const usual = toResolve.map((it) => saysUsual(input.text, { name: memoryLineName(it), brand: it.brand ?? null }));
      const anyTier = tier !== "fast" && usual.some(Boolean)
        ? buildMemory([...aliases, ...loaded.entries], "fast", undefined, undefined, trustMode === "on")
        : foods;
      if (trustMode === "shadow") {
        // Where trust by origin would serve other numbers for the same food.
        const byOrigin = new Map(buildMemory([...aliases, ...loaded.entries], tier, undefined, undefined, true).map((f) => [f.key, f]));
        const differs = foods.filter((f) => {
          const o = byOrigin.get(f.key);
          return o && (o.per100.kcal !== f.per100.kcal || o.origin !== f.origin);
        });
        steps.push({
          iter: 1,
          tool: "origin_trust_shadow",
          input: { tier, foods: foods.length },
          result: { differs: differs.length, foods: differs.slice(0, 10).map((f) => ({ name: f.name, now: f.per100.kcal, by_origin: byOrigin.get(f.key)?.per100.kcal, origin: byOrigin.get(f.key)?.origin })) },
        });
      }
      if (foods.length === 0 && anyTier.length === 0) {
        steps.push({
          iter: 1,
          tool: "user_memory",
          input: { tier },
          result: {
            remembered: 0,
            logged_lines: loaded.entries.length,
            decision: { match: null, reason: "no_usable_foods" },
          },
        });
        return toResolve.map(() => null);
      }
      // Auto: a branded line takes only checked numbers from memory. An old
      // Quick guess for "Yoga Bar" must not stop the lookup that would fix it.
      const checkedFoods = autoMode && toResolve.some(isBrandedLine)
        ? buildMemory([...aliases, ...loaded.entries], "precise", undefined, undefined, trustMode === "on")
        : foods;
      // The remembered foods a line may match: on a correction, never the food
      // the user just swapped that line away from (rejectedFood).
      const memoryFoodsFor = (it: ExtractedItem, idx: number) => {
        const gone = correctsPrevious ? rejectedFood(it, prevItems) : null;
        // "My usual" asks for the logged food itself, so it wins over Auto's
        // checked-numbers rule for a brand.
        const pool = usual[idx] ? anyTier : autoMode && isBrandedLine(it) ? checkedFoods : foods;
        const usable = withoutRejected(pool, gone, (f) => f.name, prevItems);
        if (usable.length !== pool.length) {
          steps.push({ iter: 1, tool: "rejected_food", input: { item: it.name, rejected: gone, from: "memory" }, result: { dropped: pool.length - usable.length } });
        }
        return usable;
      };
      const matches = await Promise.all(
        // prep rides along ("grilled" + "chicken breast"): extract may split a
        // preparation out of the name, and without it Jev compared plain
        // "chicken breast" to a grilled row and rightly refused (sim test,
        // 2026-09-27). Same join as codeFillItems' food_name.
        toResolve.map((it, idx) =>
          // The user's own numbers win over their memory too: no call for a
          // line that carries them.
          // Numbers we can actually use, not merely numbers written: a total
          // with no typed weight falls back to the memory like any line.
          !memoryEligible[idx] || statedFor(it)
            ? Promise.resolve(null)
            : matchMemory(deps.jev!, memoryFoodsFor(it, idx), { name: memoryLineName(it), brand: it.brand ?? null }, { choice: !fastMode, usual: usual[idx] })
        ),
      );
      for (const m of matches) if (m) steps.push({ iter: 1, tool: "user_memory", input: { tier }, result: m.trace });
      return matches;
    })().catch(() => toResolve.map(() => null))
    : Promise.resolve(toResolve.map(() => null));
  const memoryByFood = new Map<string, MemoryStamp>();
  // Only foods with a repeat count are staples; the recency fallback list has
  // no `times` and must not be treated as habit.
  const stapleNames = new Set(
    (input.recentFoods ?? [])
      .filter((r) => (r.times ?? 0) >= 2)
      .map((r) => r.food_name.trim().toLowerCase()),
  );
  // FAST MODE: paint the rows BEFORE the resolve, not after it.
  //
  // The names and the model's own per-100 numbers both came back on the extract
  // call, so this is the moment they are known. Emitting after the resolve (as
  // this used to) left only the accept gate to overlap: measured on device,
  // rows landed at 7371ms of a 7628ms parse, so the user waited the full time
  // and then saw everything at once. The resolve is the slow part - catalog,
  // OFF, FatSecret, and OFF's 503 retries - and it is exactly what the
  // shimmering number is meant to cover.
  if (fastMode) {
    deps.onProgress?.({
      kind: "items",
      items: toResolve.map((r) => {
        // Auto: a branded line has no number yet. The guess is not shown, or
        // the user would watch it change when the label lands.
        const est = autoMode && isBrandedLine(r) && !statedFor(r) ? null : r.est;
        return {
          // est carries line TOTALS now, so the shimmer numbers need no scaling.
          name: foodLabel(r),
          quantity: r.quantity,
          unit: r.unit,
          est_kcal: est ? round1(est.kcal) : null,
          est_protein_g: est ? round1(est.protein_g) : null,
          est_carb_g: est ? round1(est.carb_g) : null,
          est_fat_g: est ? round1(est.fat_g) : null,
        };
      }),
    });
  }

  // The memory never refuses a meal (owner decision 2026-10-11). It used to
  // stop the whole meal with "more than one saved match for X" whenever one
  // food fitted several remembered rows, and the user's answers ("choose any",
  // "first one") rarely released it (live, 2026-10-05..09). decideMemory now
  // picks one and names any other variant on the card.
  const memory = await memoryP;

  // ── FAST MODE: the model's estimate, and nothing else ─────────────────────
  // Decided 2026-09-15. Quick used to search the catalog here and let an
  // accepted row REPLACE the estimate the naming call had already produced.
  // Three live logs on 2026-09-14 show what that bought: "chicken" became
  // Chicken feet, "toast" became Melba toast, and "with butter" became a
  // 1-cup, 1664 kcal serving - each a correct estimate overwritten by a row
  // that shared a word with the food. The 2026-08-29 A/B (commits 1d6420e,
  // a9ee92b) had already measured estimate-only as near-identical on branded
  // food; what the catalog added was a way to be precisely wrong.
  //
  // So Quick makes NO lookup: no catalog search, no OFF, no FatSecret, no
  // precise-cache read, and no row re-read in verifyItems. The one exception
  // is the user's OWN memory (owner decision 2026-09-27): foods they logged
  // in the last 10 days, one Jev call, and only when they have any. The rows were
  // painted above from these same estimates, so the fill below cannot move a
  // number the user has already seen. fastNoCatalog.test.ts counts every
  // lookup to keep it that way. Thorough and Precise are untouched.
  // Auto shares this fill for every line it does not look up.
  const quickLine = (r: ExtractedItem, idx: number): ParsedItem => {
    // The user's own numbers first: over the memory, over the estimate.
    const statedLine = (() => {
      const st = statedFor(r);
      return st ? statedQuickItem(st, r) : null;
    })();
    if (statedLine) {
      toolCalls.push("user_stated");
      steps.push({ iter: 2, tool: "fast_fill", input: { item: r.name, unit: r.unit }, result: { used: "stated" } });
      return statedLine;
    }
    // Only a served match (`food`) fills a Quick line. A 0.6 to 0.7 `maybe`
    // needs decide to judge it, and Quick has no decide, so it is ignored
    // here and the line keeps its estimate.
    const remembered = memory[idx]?.food
      ? memoryQuickItem(memory[idx]!.food!, { ...r, name: memoryLineName(r), est: r.est ?? null }, memTimeZone)
      : null;
    if (remembered) {
      toolCalls.push("user_memory_match");
      steps.push({ iter: 2, tool: "fast_fill", input: { item: r.name, unit: r.unit }, result: { used: "memory" } });
      // The same guard an estimate gets: remembered numbers at a mistyped
      // amount ("2000g" peanut butter) still log, but visibly unsure.
      const odd = implausibleLine(remembered);
      if (!odd) return remembered;
      deps.log?.(`[parse_meal] remembered line implausible for "${r.name}": ${odd}`);
      return { ...remembered, confidence: "low" as const };
    }
    // Per-item verdict in the trace. The harness prints fast_fill lines, and
    // "fallback" is the one worth seeing: a line with no usable estimate.
    steps.push({
      iter: 2,
      tool: "fast_fill",
      input: { item: r.name, unit: r.unit },
      result: { used: r.est ? "estimate" : "fallback" },
    });
    if (!r.est) {
      // All five est_ fields or nothing (see rawEst), so this is a model
      // reply missing numbers. Visibly low-confidence rather than dropped.
      return fallbackFromResolved({ ...r, candidates: [] }, new Map());
    }
    // The model's own line totals, sanity-checked before anyone sees them.
    // Atwater is scale-free, so it works unchanged on totals: when stated
    // kcal and macros disagree by more than 30% (the shipped checkAtwater
    // tolerance) the macros win - three constrained numbers against one
    // free one.
    const { protein_g, carb_g, fat_g, total_g } = r.est;
    const atwater = 4 * protein_g + 4 * carb_g + 9 * fat_g;
    const kcal = (atwater > 0 && Math.abs(r.est.kcal - atwater) > 0.3 * Math.max(r.est.kcal, atwater))
      ? atwater
      : r.est.kcal;
    const item: ParsedItem = {
      food_id: null,
      // Brand included: an estimate has no row name to display, so this IS
      // the display, and "multigrain bar" for a Yogabar loses the product
      // identity the user typed.
      food_name: foodLabel(r),
      quantity: r.quantity > 0 ? r.quantity : 1,
      serving_label: r.unit,
      // Display only. A wrong gram guess mislabels the line instead of
      // corrupting the calories. But when the user TYPED the weight ("500 ml
      // milk", "40 gm oats") there is nothing to guess: est_total_g drifted
      // to 515 for "500 ml" once no catalog row pinned it, so the stated
      // amount wins. MASS_UNITS covers every spelling gramsPerUnit accepts.
      grams: round1(Math.min(
        MASS_UNITS.has(r.unit.trim().toLowerCase()) && r.quantity > 0 ? r.quantity : total_g,
        5000,
      )),
      kcal: round1(kcal),
      protein_g: round1(protein_g),
      carb_g: round1(carb_g),
      fat_g: round1(fat_g),
      fiber_g: null,
      source: "estimate" as const,
      // No note. The card already labels an estimate line "Drona's
      // estimate", and the old notes ("No close match in the catalog...")
      // would now claim a search that never ran.
      assumption: null,
      confidence: "medium" as const,
    };
    // An absurd line still logs - visibly low-confidence - so the user sees
    // their food rather than a silent drop.
    const bad = implausibleLine(item);
    if (!bad) return item;
    deps.log?.(`[parse_meal] fast estimate implausible for "${r.name}": ${bad}`);
    return { ...item, confidence: "low" as const };
  };
  /** The card from finished lines, one per extracted food and in its order. */
  const finishQuick = (lines: ParsedItem[]): ParseMealResult => {
    const tPost0 = Date.now();
    const fastDefault = mealFromText ?? input.mealHint ?? mealForHour(input.localHour);
    const items = assignItemMeals(
      // Quick's lines are toResolve.map, one per item in order; checked anyway
      // so a later change to that cannot put a brand on another food.
      checkAtwater(lines.length === toResolve.length
        ? lines.map((it, idx) => (it.brand !== undefined ? it : { ...it, brand: toResolve[idx].brand ?? null }))
        : lines),
      extItems,
      { explicit: mealFromText, fallback: input.mealHint ?? mealForHour(input.localHour) },
    );
    T.post_ms = Date.now() - tPost0;
    T.decide_ms ??= 0;
    steps.push({ iter: 9, tool: "__timing", input: { ...T, fast: true, ...(autoMode ? { auto: true } : {}) } });
    // The meal-level field is the FIRST line's section: deterministic, and
    // for a single-meal message identical to the default it used to be.
    const fastMeal = items[0]?.meal_type ?? fastDefault;
    const fastLine = templateDronaLine(items);
    deps.onProgress?.({ kind: "fill", items, meal_type: fastMeal, drona_line: fastLine });
    return {
      parsed: {
        meal_type: fastMeal,
        items,
        drona_line: fastLine,
        corrects_previous: false,
      },
      declined: null,
      usage,
      tool_calls: toolCalls,
      steps,
      iterations: anthropicCalls,
    };
  }

  if (fastMode && !autoMode) {
    T.resolve_ms = 0;
    return finishQuick(toResolve.map(quickLine));
  }

  const sharedIdx = new Set(statedOut.mealFoods ? pickByFoods(toResolve.map((it) => [foodLabel(it)]), statedOut.mealFoods) : []);
  // ── AUTO: each line down its own path, all at once ────────────────────────
  // Plain: the user's numbers, memory, the precise cache, then the estimate.
  // Branded: the user's numbers, memory (checked only), then what Precise does
  // (cache, our own rows, web, catalog). A confirmed row needs no decide call.
  // Only a branded line left with unconfirmed rows goes on to decide below.
  const autoSlots: Array<ParsedItem | null> = [];
  const autoAsked: Array<{ idx: number; resolved: ResolvedItem }> = [];
  if (autoMode) {
    const userWords = [input.text, input.pendingMeal?.text, photoIn?.note, ...(photoIn?.read ?? [])].filter(Boolean).join(" ");
    const autoLine = async (said: ExtractedItem, idx: number): Promise<void> => {
      const branded = isBrandedLine(said);
      const item = branded ? asOnThePack(said, userWords) : said;
      const trace = (used: string) =>
        steps.push({ iter: 1, tool: "auto_line", input: { item: item.name, path: branded ? "branded" : "plain" }, result: { used } });
      const quick = (used: string) => {
        trace(used);
        autoSlots[idx] = quickLine(item, idx);
      };
      if (statedFor(item)) return quick("stated");
      if (memory[idx]?.food) return quick("memory");
      // Their own total is the answer (honourStatedTotals sets it), so nothing
      // is looked up for it, the same as Precise.
      if (userLineTotal(item) || sharedIdx.has(idx)) return quick("user_total");
      let found: ResolvedItem;
      if (branded) {
        found = await resolveOneItem(
          deps, item, steps, toolCalls, stapleNames,
          (it, onRenamed, onNoLabel) =>
            superLookupOne(deps, it, accumulate, () => { anthropicCalls++; }, (st) => steps.push(st), onRenamed, onNoLabel),
        );
      } else {
        const row = await deps.preciseCacheGet?.(itemCacheKey(item)).catch(() => null);
        if (!row) return quick("estimate");
        toolCalls.push("precise_cache_hit");
        found = { ...item, candidates: [synthesizeVolumeAnchors(cacheRowToCandidate(row))], resolvedIdentity: true };
      }
      const cand = found.candidates[0];
      if (!cand) return quick("estimate");
      // The row and the weight describe different forms. A plain food keeps its
      // estimate; a branded one goes to decide, which picks the amount for the
      // row as it does in Precise. A weight the user typed needs no guess.
      const agrees = sameForm(cand, item.est);
      const formsDiffer = !agrees && !(branded && weighed(item));
      if (formsDiffer && !branded) return quick("estimate_form_differs");
      if (!found.resolvedIdentity || formsDiffer) {
        trace(formsDiffer ? "decide_form_differs" : "decide");
        autoSlots[idx] = null;
        autoAsked.push({ idx, resolved: found });
        return;
      }
      const row = { ...found, candidates: [perOneServings(cand)] };
      const line = rowQuickItem(row.candidates[0], item);
      if (!line) return quick("estimate");
      // The same guards, in the same order, as a code-filled Precise line.
      const [done] = stripEphemeralIds(
        stampBrands(stampSaidNames(
          flagPrepMismatch(
            checkAtwater(reconcileQuantity(await verifyItems(deps, [line], per100ForItems([row])), servingsForItems([row]))),
            prepForItems([row]),
          ),
          [row],
        ), [row]),
        verifiedForItems([row]),
        undefined,
        sitesForItems([row]),
      );
      const id = cand.food_id ?? "";
      trace(id.startsWith(`${EPHEMERAL_ID_PREFIX}web_`) ? "web" : id.startsWith(`${EPHEMERAL_ID_PREFIX}pc_`) ? "cache" : "our_sources");
      // At a typed weight the row stands, but a number far from the call's own
      // is shown as unsure: a page read per pack and not per 100 ml halved
      // Amul Gold milk (71 kcal for 200 ml) in 2 of 11 eval reads, 2026-12-19.
      const odd = implausibleLine(done) || !agrees;
      autoSlots[idx] = { ...done, numbers_tier: "precise", ...(odd ? { confidence: "low" as const } : {}) };
    };
    await Promise.all(toResolve.map((it, idx) =>
      autoLine(it, idx).catch((e) => {
        // One failed lookup never costs the meal: that line is an estimate.
        deps.log?.(`[parse_meal] auto lookup failed for "${it.name}": ${String(e).slice(0, 120)}`);
        steps.push({ iter: 1, tool: "auto_line", input: { item: it.name }, result: { used: "estimate", error: String(e).slice(0, 120) } });
        autoSlots[idx] = quickLine(it, idx);
      })
    ));
    autoAsked.sort((x, y) => x.idx - y.idx);
    T.resolve_ms = Date.now() - tResolve0;
    if (autoAsked.length === 0) return finishQuick(autoSlots as ParsedItem[]);
  }
  /** Decide gave nothing for Auto's last lines: they ship as estimates. */
  const autoWithoutDecide = (why: string): ParseMealResult => {
    steps.push({ iter: 2, tool: "auto_decide_failed", input: { foods: autoAsked.length }, result: { why } });
    return finishQuick(toResolve.map((it, idx) => autoSlots[idx] ?? quickLine(it, idx)));
  };

  let resolved: ResolvedItem[] = autoMode ? autoAsked.map((a) => a.resolved) : await Promise.all(
    toResolve.map(async (item, idx) => {
      // The user's own numbers first. A full panel answers with no lookup; a
      // partial one keeps theirs and lets the tier fill only what is missing.
      const st = statedFor(item);
      if (st) {
        toolCalls.push("user_stated");
        steps.push({ iter: 1, tool: "user_stated", input: { item: item.name }, result: { per100_kcal: st.kcal, complete: st.complete } });
        if (st.complete) {
          const cand = statedCandidate(st, item);
          memoryByFood.set(cand.food_id as string, statedStamp(st, "looked up"));
          return { ...item, candidates: [cand], resolvedIdentity: true } as ResolvedItem;
        }
        const looked = await resolveOneItem(
          deps, item, steps, toolCalls, stapleNames,
          superMode
            ? (it: ExtractedItem, onRenamed?: (name: string) => void, onNoLabel?: () => void) =>
              superLookupOne(deps, it, accumulate, () => { anthropicCalls++; }, (st2) => steps.push(st2), onRenamed, onNoLabel)
            : undefined,
        );
        // Nothing to fill the missing fields from: the lookup's own answer
        // stands rather than inventing zeros for what the user did not give.
        if (!looked.candidates[0]) return looked;
        // The row that fills the missing fields must be the food she named: a
        // fried row filling "raw" chicken's fat, saved as HER numbers, would
        // then serve every tier from her memory. A clash or a grade the row
        // does not honour leaves the lookup's own answer, unlabelled.
        const said = [item.prep, foodLabel(item)].filter(Boolean).join(" ");
        const rowName = looked.candidates[0].name;
        if (variantClash(said, rowName) || unhonouredGrade(said, rowName)) {
          steps.push({ iter: 1, tool: "user_stated", input: { item: item.name }, result: { merged: false, row: rowName.slice(0, 60) } });
          return looked;
        }
        const cand = statedCandidate(st, item, looked.candidates[0]);
        memoryByFood.set(cand.food_id as string, statedStamp(st, "looked up"));
        return { ...item, candidates: [cand], resolvedIdentity: true } as ResolvedItem;
      }
      const found = memory[idx]?.food;
      if (found) {
        toolCalls.push("user_memory_match");
        return checkRememberedPiece(deps, item, found).then(({ food: remembered, check }) => {
          if (check) steps.push({ iter: 1, tool: "memory_piece_check", input: { item: item.name }, result: check });
          const cand = memoryCandidate(remembered);
          const stamp = memoryStamp(remembered, memTimeZone, memoryInputName({ name: memoryLineName(item), brand: item.brand ?? null }));
          const note = check?.replaced
            ? [stamp.note.trim().replace(/\.$/, ""), check.note].filter(Boolean).join(". ")
            : stamp.note;
          memoryByFood.set(cand.food_id as string, { ...stamp, note });
          return { ...item, candidates: [cand], resolvedIdentity: true } as ResolvedItem;
        });
      }
      // Jev was unsure (MEMORY_MAYBE_FLOOR to MEMORY_FLOOR): decide is shown
      // the saved food to judge. Stamped now so that, if decide takes it, the
      // line is her memory line like any other, her words included (the alias
      // a kept line teaches).
      const maybe = memory[idx]?.maybe;
      let savedCheck: ResolvedItem["savedCheck"];
      if (maybe) {
        const cand = memoryCandidate(maybe);
        memoryByFood.set(
          cand.food_id as string,
          memoryStamp(maybe, memTimeZone, memoryInputName({ name: memoryLineName(item), brand: item.brand ?? null })),
        );
        savedCheck = { candidate: cand, confidence: memory[idx]!.confidence, from: memory[idx]!.maybeFrom };
      }
      // The user gave this line's total and no weight to put it per 100 g
      // ("280 cals of poha + vegetable dalia"). Their number is the answer, so
      // no lookup: a row could only shape the split of the macros they left
      // out, and decide estimates that well enough. On 2026-11-04 this line
      // spent four web searches and a page read, found nothing, and FatSecret's
      // "Groundcherries (Cape-Gooseberries or Poha)" became the line. A
      // remembered food above still wins: it is the user's own split, and an
      // unsure one still goes to decide to judge.
      const userTotal = userLineTotal(item);
      if (userTotal) {
        toolCalls.push("user_stated");
        steps.push({ iter: 1, tool: "user_stated", input: { item: item.name }, result: { lookup: "skipped", total: userTotal } });
        return { ...item, candidates: [], userTotal, ...(savedCheck ? { savedCheck } : {}) } as ResolvedItem;
      }
      // The same for a food inside a total the user gave for a few foods
      // together: their number answers it, and decide's estimate only shapes
      // its share. A total for the whole message keeps its lookups.
      if (sharedIdx.has(idx)) {
        toolCalls.push("user_stated");
        steps.push({ iter: 1, tool: "user_stated", input: { item: item.name }, result: { lookup: "skipped", total: "shared" } });
        return { ...item, candidates: [], sharesUserTotal: true, ...(savedCheck ? { savedCheck } : {}) } as ResolvedItem;
      }
      // Unsure saved food: the lookup runs as it would have, beside it.
      if (savedCheck) {
        return resolveOneItem(
          deps, item, steps, toolCalls, stapleNames,
          superMode
            ? (it: ExtractedItem, onRenamed?: (name: string) => void, onNoLabel?: () => void) =>
              superLookupOne(deps, it, accumulate, () => { anthropicCalls++; }, (st) => steps.push(st), onRenamed, onNoLabel)
            : undefined,
        ).then((r) => ({ ...r, savedCheck }));
      }
      return resolveOneItem(
        deps,
        item,
        steps,
        toolCalls,
        stapleNames,
        // Per ITEM, not per meal: each food's lookup finishes on its own clock,
        // so a cached item is never held up by a sibling still being searched.
        // accumulate() is passed through so the web_search_requests these calls
        // spend land in usage, which is what 0113 prices.
        superMode
          ? (it: ExtractedItem, onRenamed?: (name: string) => void, onNoLabel?: () => void) =>
            superLookupOne(deps, it, accumulate, () => { anthropicCalls++; }, (st) => steps.push(st), onRenamed, onNoLabel)
          : undefined,
      );
    }),
  );
  T.resolve_ms = Date.now() - tResolve0;

  // ── Thorough: is the row the food? ────────────────────────────────────────
  // Precise has its own check inside resolve, and Quick never searches. A line
  // already answered by the user's numbers, their memory or the cache carries
  // resolvedIdentity and is not asked about again.
  const tm = deps.thoroughMatch;
  if (!fastMode && !superMode && tm && tm.mode !== "off" && deps.jev) {
    const tMatch0 = Date.now();
    // A line with no rows at all is asked too when it names a brand: Jev's
    // kind answer is what lets a branded product with nothing of ours reach
    // the label lookup below. With no brand there is nothing to ask.
    // Nor a line the user gave a total for: it skipped the lookup on purpose.
    const asked = resolved.map((r) => !r.resolvedIdentity && !r.userTotal && !r.sharesUserTotal && (r.candidates.length > 0 || !!r.brand?.trim()));
    if (asked.some(Boolean)) {
      // Catalog rows only. A FatSecret row carries "fs:<id>", which is not a
      // foods id: one in the list fails the whole lookup. Its origin is its
      // own source field, which candidateMeta falls back to.
      const ids = [...new Set(resolved.flatMap((r, i) =>
        asked[i] ? r.candidates
          .filter((c) => c.source === "catalog" && c.food_id && !c.food_id.startsWith(EPHEMERAL_ID_PREFIX))
          .map((c) => c.food_id!) : []
      ))];
      const sourceOf = await tm.sourcesOf(ids).catch(() => null);
      // No origins, no judgement: the gate would read every catalog row as an
      // unknown source and refuse the right one, so a failed lookup would cost
      // the user rows they had. Same rule as a Jev failure: change nothing.
      const blind = !sourceOf || (ids.length > 0 && sourceOf.size === 0);
      if (blind) steps.push({ iter: 1, tool: "thorough_match", input: { mode: tm.mode, action: "keep" }, result: { reason: "no_sources" } });
      const judged = blind ? resolved.map(() => null) : await Promise.all(resolved.map((r, i) =>
        asked[i] ? judgeThorough(deps.jev!, r, sourceOf!, deps.log).catch(() => null) : Promise.resolve(null)
      ));
      for (const j of judged) {
        if (j) steps.push({ iter: 1, tool: "thorough_match", input: { mode: tm.mode, action: j.action }, result: j.trace });
      }
      if (tm.mode === "on") resolved = resolved.map((r, i) => (judged[i] ? applyJudgement(r, judged[i]!) : r));
      // A branded product none of our rows is: its label, from the web. Only
      // in "on" (shadow must not spend), only when Jev was sure of the kind,
      // and only with a brand to search for. A miss leaves the estimate.
      const webFor = resolved.map((r, i) => !!judged[i] && wantsBrandWeb(judged[i]!, r));
      if (tm.mode === "on" && tm.brandWeb && webFor.some(Boolean)) {
        const tWeb0 = Date.now();
        const found = await Promise.all(resolved.map((r, i) =>
          webFor[i]
            ? superLookupOne(deps, r, accumulate, () => { anthropicCalls++; }, (st) => steps.push(st)).catch(() => null)
            : Promise.resolve(null)
        ));
        resolved = resolved.map((r, i) => {
          if (!webFor[i]) return r;
          steps.push({
            iter: 1,
            tool: "thorough_brand_web",
            input: { item: foodLabel(r), ms: Date.now() - tWeb0 },
            result: found[i] ? { name: found[i]!.name, kcal: found[i]!.kcal } : null,
          });
          if (!found[i]) return r;
          toolCalls.push("super_lookup");
          return { ...r, candidates: [synthesizeVolumeAnchors(found[i]!)], resolvedIdentity: true };
        });
      } else if (webFor.some(Boolean)) {
        steps.push({
          iter: 1,
          tool: "thorough_brand_web",
          input: { skipped: tm.mode !== "on" ? "shadow" : "not_pro", items: resolved.filter((_, i) => webFor[i]).map(foodLabel) },
          result: null,
        });
      }
    }
    T.thorough_match_ms = Date.now() - tMatch0;
  }
  const tDecide0 = Date.now();

  // ── Stage 3: decide ───────────────────────────────────────────────────────
  // One forced log_meal call. NO web lookup here any more: web search is a
  // USER-INITIATED lookup only (the challenge path), never an automatic one
  // for items this phase left weak. Phase 1 stays fast and always returns a
  // usable meal immediately; the web only ever improves it afterwards.
  //
  // P3: when every item reranked strongly and its quantity converts without
  // judgment, the code fill IS the answer and this whole call is skipped.
  // One place, after every source has answered and before anything reads a
  // serving: decide, the code fill and verify all see one piece per label.
  // Not a remembered food: its serving is already one of what the user logged
  // (grams / quantity, labelled with their unit), so "2 pieces" there is ONE
  // unit and dividing it would halve the user's own portion.
  resolved = resolved.map((r) => ({
    ...r,
    candidates: r.candidates.map((c) => (c.food_id?.startsWith(`${EPHEMERAL_ID_PREFIX}mem_`) ? c : perOneServings(c))),
  }));
  // A food the user just swapped OUT of a line never comes back as that line's
  // answer, from memory (filtered above) or from any search. With nothing left
  // that is the food, decide estimates it.
  if (correctsPrevious) {
    resolved = resolved.map((r) => {
      const gone = rejectedFood(r, prevItems);
      if (!gone) return r;
      const kept = withoutRejected(r.candidates, gone, (c) => c.name, prevItems);
      if (kept.length !== r.candidates.length) {
        // card_id: whether the card line carried a row id to match on. Without
        // one only the name can be matched; the trace says how often that is.
        const cardId = prevItems.some((p) => foodNameKey(p.food_name) === foodNameKey(gone) && !!p.food_id);
        steps.push({ iter: 1, tool: "rejected_food", input: { item: r.name, rejected: gone }, result: { dropped: r.candidates.length - kept.length, card_id: cardId } });
      }
      if (kept.length === r.candidates.length) return r;
      // Its only answer was the rejected food: the line is no longer resolved,
      // so a fallback treats it as an unknown estimate, never as a confirmed
      // match with nothing behind it (0 kcal at high confidence).
      return { ...r, candidates: kept, ...(kept.length === 0 ? { resolvedIdentity: false } : {}) };
    });
  }
  const candidatePer100 = per100ForItems(resolved);
  // A saved food decide may take is not a candidate, but its numbers must be
  // known here: verifyItems recomputes a picked line from them.
  for (const r of resolved) {
    const c = r.savedCheck?.candidate;
    if (c?.food_id && !candidatePer100.has(c.food_id)) {
      candidatePer100.set(c.food_id, {
        kcal: c.kcal, protein_g: c.protein_g, carb_g: c.carb_g, fat_g: c.fat_g, fiber_g: c.fiber_g, name: c.name,
      });
    }
  }


  // Auto already filled every line code can fill.
  const skipMode = autoMode ? "off" : deps.skipDecideMode ?? "off";
  const codeFill = (skipMode !== "off" && !correctsPrevious)
    ? codeFillItems(resolved, candidatePer100)
    : null;
  if (codeFill) {
    steps.push({
      iter: 2,
      tool: "code_fill",
      input: { mode: skipMode },
      result: codeFill.blockedBy
        ? { filled: false, blocked_by: codeFill.blockedBy }
        : { filled: true, items: codeFill.items.map((it) => `${it.food_name} ${it.grams}g`) },
    });
  }
  if (skipMode === "on" && codeFill && !codeFill.blockedBy) {
    T.decide_ms = 0;
    // clampVolumetricGrams included so this path runs the SAME guardrail chain
    // as the decide path. codeFillItems derives grams from real serving anchors
    // rather than free-form model output, so it should rarely bite - but "should
    // rarely" is not a reason for two paths to have different defences.
    const fillDefault = mealFromText ?? input.mealHint ?? mealForHour(input.localHour);
    const filled = assignItemMeals(
      stripEphemeralIds(
        stampBrands(stampSaidNames(
          flagPrepMismatch(
            checkAtwater(reconcileQuantity(
              await verifyItems(deps, clampVolumetricGrams(codeFill.items), candidatePer100),
              servingsForItems(resolved),
            )),
            prepForItems(resolved),
          ),
          resolved,
        ), resolved),
        verifiedForItems(resolved),
        memoryByFood,
        sitesForItems(resolved),
      ),
      extItems,
      { explicit: mealFromText, fallback: input.mealHint ?? mealForHour(input.localHour) },
    );
    steps.push({ iter: 9, tool: "__timing", input: { ...T, skipped_decide: true } });
    return {
      parsed: {
        meal_type: filled[0]?.meal_type ?? fillDefault,
        items: filled,
        drona_line: templateDronaLine(filled),
        corrects_previous: false,
      },
      declined: null,
      usage,
      tool_calls: toolCalls,
      steps,
      iterations: anthropicCalls,
    };
  }
  const decideSystem = buildDecideSystemPrompt(input, regionRules);
  // One food as decide sees it. Shared by the main call and the retry for a
  // food it left out, so both read the same evidence.
  const itemPayload = (r: ResolvedItem) => ({
    name: r.name,
    ...(r.brand ? { brand: r.brand } : {}),
    quantity: r.quantity,
    unit: r.unit,
    ...(r.prep ? { prep: r.prep } : {}),
    // I11: computed in CODE, not left for the model to notice. When the user
    // named a grade and not one candidate stocks it, say so plainly here so
    // decide estimates instead of dressing a generic row as a match.
    ...((() => {
      const g = gradeNotStocked(r.name, r.candidates);
      return g ? { grade_not_stocked: g } : {};
    })()),
    // Top 4 candidates: the ranked search already puts the right row first;
    // extra candidates only inflate decide-call input tokens (latency).
    candidates: r.candidates.slice(0, 4).map(candidatePayload),
    ...(r.lookedUpAs ? { looked_up_as: r.lookedUpAs } : {}),
    ...(r.labelNotFound ? { label_not_found: true } : {}),
    ...(r.savedCheck
      ? {
        saved_food_check: savedCheckPayload(r.savedCheck),
      }
      : {}),
    // No food_id on purpose: these can inform an estimate, never be logged.
    ...(r.similar?.length
      ? {
        similar_products: r.similar.map((c) => ({
          name: c.name,
          ...(c.brand ? { brand: c.brand } : {}),
          per_100: { kcal: c.kcal, protein_g: c.protein_g, carb_g: c.carb_g, fat_g: c.fat_g },
        })),
      }
      : {}),
    // The user's own total for this line. No lookup was made for it (see
    // userLineTotal): decide estimates the food around these numbers, and
    // honourStatedTotals then sets them exactly.
    ...(r.userTotal ? { user_total: r.userTotal } : {}),
    ...(r.sharesUserTotal ? { shares_user_total: true } : {}),
  });
  const decidePayload = {
    // The same clamped text extract saw. Decide reads this to place quantities
    // and sections against the user's own words, so feeding it a shorter cut
    // than extract got would make the two stages disagree about what was said.
    // Auto asks about its unconfirmed branded lines alone, so decide reads only
    // those: the whole message would have it log the other foods again.
    user_text: autoMode ? resolved.map((r) => eatenLabel({ ...r, name: foodLabel(r) })).join(", ") : input.pendingMeal ? continuationText(userText.text, input.pendingMeal) : userText.text,
    // A correction's own words rarely say what the food is ("why are u taking
    // boiled chana, when I said navaratri chana"). What the user wrote for the
    // meal before does ("3 pooris and chana navratri vaale in lunch"), and the
    // conversation holds the rest, Drona's replies included.
    // Live, 2026-10-19: without it decide read the dish as a dry snack.
    ...(correctsPrevious && (input.previousWords ?? input.previousText)?.trim()
      ? { earlier_text: keepEnds((input.previousWords ?? input.previousText)!) }
      : {}),
    ...(correctsPrevious && input.recentTurns?.length
      ? {
        recent_turns: input.recentTurns.slice(-FOOD_TURNS_KEPT).map((t) => ({
          [t.role === "user" ? "user" : "drona"]: t.text.slice(0, FOOD_TURN_CHARS),
        })),
      }
      : {}),
    meal_type_from_text: mealFromText,
    items: resolved.map(itemPayload),
  };

  const result = await callAnthropicOnce(deps, {
    model: deps.model,
    max_tokens: deps.maxTokens,
    system: withLanguage(cacheableSystem(decideSystem), deps.language ?? null),
    tools: withToolCache([LOG_MEAL_TOOL]),
    tool_choice: { type: "tool", name: PARSE_TERMINAL_TOOL },
    messages: [{ role: "user", content: JSON.stringify(decidePayload) }],
  }, "decide").catch((e) => {
    if (autoMode) return null;
    throw e;
  });
  if (!result) return autoWithoutDecide("error");
  if (!result.ok) {
    if (autoMode) return autoWithoutDecide(`status_${result.status}`);
    throw new Error(`anthropic_${result.status}: ${result.body.slice(0, 300)}`);
  }
  anthropicCalls++;
  accumulate(result.data);

  const blocks: Array<Record<string, any>> = result.data.content ?? [];
  const terminal = blocks.find((b) => b.type === "tool_use" && b.name === PARSE_TERMINAL_TOOL);
  if (!terminal) {
    if (autoMode) return autoWithoutDecide("no_answer");
    // Forced tool_choice makes this near-impossible; fail soft as a decline.
    return declineResult(
      "I could not pull any food out of that. Give me the foods and amounts and I will log them.",
    );
  }

  toolCalls.push(PARSE_TERMINAL_TOOL);
  const raw = (terminal.input ?? {}) as Record<string, unknown>;
  steps.push({
    iter: 2,
    tool: PARSE_TERMINAL_TOOL,
    input: { item_count: Array.isArray(raw.items) ? raw.items.length : 0 },
  });

  // Fix a slipped food_id BEFORE the macro recompute, so the numbers are
  // computed from the row the user actually meant.
  const picked = retargetMismatchedIds(
    clampVolumetricGrams(sanitizeItems(raw.items)),
    resolved,
    deps.log,
  );
  // A saved food decide took is that line's answer from here on: its
  // servings, name check and fallback all read the line's candidates.
  if (resolved.some((r) => r.savedCheck)) {
    resolved = resolved.map((r) => {
      const c = r.savedCheck?.candidate;
      if (!c) return r;
      const taken = picked.some((it) => it.food_id === c.food_id);
      steps.push({
        iter: 2, tool: "saved_food_check",
        input: { item: r.name, saved: c.name.slice(0, 60), conf: Math.round(r.savedCheck!.confidence * 100) / 100 },
        result: { taken },
      });
      return taken ? { ...r, candidates: [c, ...r.candidates], resolvedIdentity: true } : r;
    });
  }
  let items = await verifyItems(deps, picked, candidatePer100);
  if (hits.length > 0 || autoMode) {
    const before = items;
    items = dropUnextracted(items, resolved, prevItems);
    if (items.length !== before.length) {
      steps.push({
        iter: 8,
        tool: "saved_meal_guard",
        // By line, not by name: a kept line with the same name as a dropped
        // one would otherwise hide it from the trace.
        input: { dropped: before.filter((i) => !items.includes(i)).map((i) => i.food_name) },
      });
    }
  }
  // A food decide left out gets ONE more decide call, for it alone. Decide
  // writes the whole list fresh and nothing makes it keep every food, so on a
  // long list it can skip one (live: kiwi in a 9-food log on 2026-10-28, "poha
  // + vegetable dalia" in a 13-food log on 2026-11-04). The fallback in
  // reconcileExtracted used to be the only answer, and it logs the first
  // search row whatever that row is: the poha became Groundcherries. The retry
  // reads the same evidence for that food, is told what is already logged, and
  // a line it returns for any other food is dropped here. What it still
  // misses, the fallback below catches. Only for a food whose row is not
  // confirmed: a remembered, stated or cached food already has its answer,
  // and the fallback logs that answer as it is.
  const missed = missingFrom(items, resolved).filter((r) => !r.resolvedIdentity);
  if (missed.length > 0) {
    const tRetry0 = Date.now();
    const retry = await callAnthropicOnce(deps, {
      model: deps.model,
      max_tokens: deps.maxTokens,
      system: withLanguage(cacheableSystem(decideSystem), deps.language ?? null),
      tools: withToolCache([LOG_MEAL_TOOL]),
      tool_choice: { type: "tool", name: PARSE_TERMINAL_TOOL },
      messages: [{
        role: "user",
        content: JSON.stringify({
          ...decidePayload,
          items: missed.map(itemPayload),
          already_logged: items.map((i) => i.food_name),
        }),
      }],
    }, "decide_retry").catch(() => null);
    let returned = 0;
    let found: ParsedItem[] = [];
    if (retry?.ok) {
      anthropicCalls++;
      accumulate(retry.data);
      const block = (retry.data.content ?? []).find((b: Record<string, any>) => b.type === "tool_use" && b.name === PARSE_TERMINAL_TOOL);
      const rawRetry = block?.input?.items;
      returned = Array.isArray(rawRetry) ? rawRetry.length : 0;
      const lines = await verifyItems(
        deps,
        retargetMismatchedIds(clampVolumetricGrams(sanitizeItems(rawRetry)), missed, deps.log),
        candidatePer100,
      );
      found = lines.filter((l) => missed.some((r) => representsFood(l, r)));
    }
    steps.push({
      iter: 2,
      tool: "decide_retry",
      input: { missed: missed.map(foodLabel) },
      result: retry?.ok
        ? { returned, kept: found.map((i) => i.food_name), ms: Date.now() - tRetry0 }
        : { failed: retry ? retry.status : "error", ms: Date.now() - tRetry0 },
    });
    items = [...items, ...found];
  }
  if (correctsPrevious) {
    // Enforce the correction contract on every line the user did not re-target:
    // still present (1), and if it was hand-edited, its provenance and numbers
    // survive (2, 3).
    const beforeGuard = items.map((i) => i.food_name);
    // The changed lines first. `resolved` holds only what was re-resolved (the
    // untouched lines were narrowed out), so this is "every line the user
    // corrected reaches the log, even if decide forgot to emit it" - the same
    // guarantee a fresh parse already had, and the one that makes it safe to
    // list edits in replacedNames above. Then the untouched lines, verbatim.
    items = reconcileExtracted(items, resolved, candidatePer100);
    items = keepUncoveredPrevious(items, prevItems, replacedNames);
    items = preserveManual(items, prevItems, replacedNames);
    // THE STEP THAT NAMES THE CULPRIT. A correction can lose a line in exactly
    // two ways, and until now the trace could not tell them apart:
    //   decide omitted it AND the guard restored it   -> harmless
    //   decide omitted it AND the guard declined to   -> the line is GONE
    // The guard declines when the name is in replacedNames, which is how a
    // deliberate swap ("actually paneer not tofu") avoids resurrecting the
    // tofu. So a name appearing in BOTH `gone` and `replaced` below is the
    // whole diagnosis: the app believed the user threw that food away.
    const kept = new Set(items.map((i) => i.food_name.toLowerCase()));
    const gone = prevItems
      .map((p) => p.food_name)
      .filter((n) => !kept.has(n.toLowerCase()));
    const restored = items
      .map((i) => i.food_name)
      .filter((n) => !beforeGuard.includes(n));
    if (gone.length > 0 || restored.length > 0 || replacedNames.size > 0) {
      steps.push({
        iter: 8,
        tool: "correction_guard",
        input: {
          decide_returned: beforeGuard,
          restored,
          gone,
          replaced: [...replacedNames],
          removed: removedNames,
        },
      });
    }
  } else {
    // A fresh parse: every food the user named must reach the log, even if
    // decide forgot to emit one.
    items = reconcileExtracted(items, resolved, candidatePer100);
  }
  // Decide's for_item has done its work (the checks above).
  items = withoutForItem(items);

  items = stampBrands(stampSaidNames(
    flagPrepMismatch(
      checkAtwater(reconcileQuantity(items, servingsForItems(resolved))),
      prepForItems(resolved),
    ),
    resolved,
  ), resolved);

  // Shadow mode: decide already produced the real answer above. Compare what
  // the code fill WOULD have shipped, so the decision to skip decide is made on
  // measured agreement over real traffic rather than on how sure the gate feels.
  if (skipMode === "shadow" && codeFill && !codeFill.blockedBy) {
    // Compare LIKE WITH LIKE. `items` has already been through verifyItems,
    // reconcileQuantity, checkAtwater and flagPrepMismatch; comparing raw
    // codeFillItems output against that measured the guardrails as if they were
    // a disagreement, skewing the very number that gates flipping this on.
    // Costs one extra verifyItems pass while shadow is enabled, which is the
    // price of a metric worth trusting - and it means the guards themselves
    // (including the variant checks) are exercised on this path before we rely
    // on them.
    const codeItems = stripEphemeralIds(flagPrepMismatch(
      checkAtwater(reconcileQuantity(
        await verifyItems(deps, codeFill.items, candidatePer100),
        servingsForItems(resolved),
      )),
      prepForItems(resolved),
    ));
    const sameShape = codeItems.length === items.length;
    // STRICT: identical row and amount.
    const sameRow = sameShape && codeItems.every((cf, i) =>
      cf.food_id === items[i].food_id &&
      Math.abs(cf.grams - items[i].grams) <= Math.max(1, items[i].grams * 0.05)
    );
    // WHAT THE USER SEES: two different rows for the same food ("Whey Protein"
    // vs "100% Whey Protein") are not a defect if the numbers land in the same
    // place. Strict row equality would veto the skip over distinctions nobody
    // can perceive, so the decision to flip this on is judged on the macros.
    const sum = (xs: ParsedItem[], k: "kcal" | "protein_g") =>
      xs.reduce((a, it) => a + (it[k] || 0), 0);
    const near = (a: number, b: number, floor: number) =>
      Math.abs(a - b) <= Math.max(floor, Math.max(a, b) * 0.1);
    const sameMacros = sameShape &&
      near(sum(codeItems, "kcal"), sum(items, "kcal"), 20) &&
      near(sum(codeItems, "protein_g"), sum(items, "protein_g"), 3);
    steps.push({
      iter: 8,
      tool: "code_fill_shadow",
      input: { same_row: sameRow, same_macros: sameMacros },
      result: sameRow ? { agree: true } : {
        code: codeItems.map((it) => `${it.food_name} ${it.grams}g ${Math.round(it.kcal)}kcal`),
        decide: items.map((it) => `${it.food_name} ${it.grams}g ${Math.round(it.kcal)}kcal`),
        same_macros: sameMacros,
      },
    });
  }
  // See stripEphemeralIds: every path that returns items to the client must
  // strip them, not just this one. The verification map goes in with them,
  // because the id it keys on is what this call is about to erase.
  items = stripEphemeralIds(items, verifiedForItems(resolved), memoryByFood, sitesForItems(resolved));
  if (autoMode) {
    const decided = items.map((it) => ({ ...it, numbers_tier: it.numbers_tier ?? (it.source === "estimate" ? "fast" as const : "precise" as const) }));
    const merged = mergeAutoLines(autoSlots, autoAsked, decided);
    T.decide_ms = Date.now() - tDecide0;
    return finishQuick(merged);
  }
  if (items.length === 0) {
    return declineResult(
      "I could not pull any food out of that. Give me the foods and amounts and I will log them.",
    );
  }
  const rawMealType: MealType | null =
    raw.meal_type === "breakfast" || raw.meal_type === "lunch" ||
    raw.meal_type === "dinner" || raw.meal_type === "snack"
      ? raw.meal_type
      : null;
  // Same order the assignItemMeals call below uses, deliberately. It only ever
  // fires if items were somehow empty (the early return above makes that
  // unreachable today), but a constant that states a DIFFERENT precedence from
  // the code four lines under it is a trap for whoever reads it next - the two
  // orderings disagreeing is what this whole fix was about.
  const decideDefault: MealType =
    mealFromText ?? rawMealType ?? input.mealHint ?? mealForHour(input.localHour);
  // `explicit` is the meal the TEXT named, and ONLY that. decide's own
  // meal_type belongs in the fallback, below the carried section, because it is
  // a GUESS and not the user speaking - the decide prompt tells it to fall back
  // to the hint when the text names nothing, so its answer is the hint wearing
  // a different hat. Feeding it in as `explicit` let it outrank every carried
  // section: "make the poha half a plate" on a breakfast/lunch/snack day came
  // back with decide guessing "snack" and the whole day collapsed into Snacks,
  // which is the exact bug the explicit/carried split was added to prevent,
  // reintroduced one layer up. Verified on device against live v153.
  items = assignItemMeals(items, extItems, {
    explicit: mealFromText,
    fallback: rawMealType ?? input.mealHint ?? mealForHour(input.localHour),
    carriedFor: prevMealByName,
  });
  const mealType: MealType = items[0]?.meal_type ?? decideDefault;
  // Grounded against the FINAL items (stripEphemeralIds ran above), so a
  // sentence quoting a macro the model invented cannot survive next to the
  // numbers that contradict it.
  const dronaLine = typeof raw.drona_line === "string" && raw.drona_line.trim()
    ? groundDronaLine(
      scrubDashes(raw.drona_line).slice(0, 200),
      items,
      input.todayTotals,
      input.targets,
    )
    : "Here it is. Keep the protein coming.";
  T.decide_ms = Date.now() - tDecide0;

  steps.push({ iter: 9, tool: "__timing", input: { ...T } });
  return {
    parsed: { meal_type: mealType, items, drona_line: dronaLine, corrects_previous: correctsPrevious },
    declined: null,
    usage,
    tool_calls: toolCalls,
    steps,
    iterations: anthropicCalls,
  };
}

