// Precise's web lookup on Exa (EXA_API_KEY).
//
// The Anthropic server-tool lookup (runSuperLookup in parseMeal.ts) pastes every
// search result into Haiku and bills us to read all of it: about 39k input
// tokens per Precise log. This path splits the same job into three parts, each
// done by the cheapest thing that can do it well:
//
//   1. FIND + JUDGE  one Exa search, for the user's country. The same request
//                    asks, per result, "is this page exactly this food?"
//                    (Exa decisions, run on Jev).             ~1 s, $0.007.
//   2. CUT           code: the page's nutrition excerpts, or its panel.  free.
//   3. READ          one Haiku call copies the numbers off.  ~1-2k tokens.
//
// Then code does the arithmetic (per serving -> per 100 g) and the physics
// checks, because neither model is trusted with numbers: Jev "is not a
// calculator", and per-serving read as per-100 g is the classic 3-5x error.
//
// ONE GOOD SOURCE IS ENOUGH (owner decision 2026-09-26). A single relevant page
// with a full panel answers; two agreeing pages earn the verified badge further
// down (meetsVerificationBar), they are not required here.
//
// Runtime-agnostic, no parseMeal import: parseMeal imports THIS file, and the
// one thing we need from it (a forced tool call to the parse model) is injected
// as callModel.

import { type ExaDecisions, type ExaDeps, type ExaResult, exaSearch } from "./exa.ts";
import { asNoul, type JevQuestion } from "./jev.ts";
import type { ReadingPer100, SourceReading } from "./preciseCache.ts";

export interface WebFoodItem {
  name: string;
  brand: string | null;
  /** The preparation the user ate it in ("cooked", "fried"), when they said or
   *  implied one. Searched for, so a cooked dish does not find its dry form. */
  prep?: string | null;
  /** The line as the user ate it ("1 katori cooked arhar dal"). Exa and the
   *  page reader judge pages against THIS, not the bare name: a page for the
   *  raw or dry form is a different food from a cooked serving, and the bare
   *  name alone cannot say which one was eaten (live, 2026-10-18: a cooked
   *  katori of dal was logged from a raw-dal panel at 3x its calories). */
  eaten?: string | null;
}

/** The food as the judges see it: the name, the brand when the user named one,
 *  and how it was eaten when we know. No brand key when they named none:
 *  "brand": null read as "a food with no brand", and the reader turned down
 *  every branded label for it (atta bread, 2026-11-08). */
export function readerFoodState(item: WebFoodItem): Record<string, unknown> {
  return {
    name: item.name,
    ...(item.brand ? { brand: item.brand } : {}),
    ...(item.eaten?.trim() ? { as_eaten: item.eaten.trim() } : {}),
  };
}

/** Said once, to Exa and to the reader: a page must match the food in the
 *  state it was eaten, judged by its numbers as well as its words. */
const AS_EATEN_RULE =
  'food.as_eaten, when present, is how the user ate it. A page or panel for a different state of the food ' +
  "is not this food: foods that absorb water when cooked (pulses, grains, rice, pasta, noodles, oats) have " +
  "far fewer calories per 100 g cooked than dry, so a panel with the dry or raw values is not a cooked or " +
  "served portion, whatever the page title says. Judge by the numbers as well as the words.";

/** Same shape as parseMeal's SuperFinding, restated so this file stays
 *  import-free of parseMeal. */
export interface WebFinding {
  readings: SourceReading[];
  serving_label: string | null;
  serving_grams: number | null;
  /** Pieces in that serving and their word ("2", "slice"), as the reader
   *  copied them off the page. Null when the page printed no count. */
  serving_count?: number | null;
  serving_unit?: string | null;
  source_note: string | null;
  /** The brand the pages sell this product under, when the user's own words
   *  name it too (brandFromPages). Null otherwise. */
  brand: string | null;
  /** Set when the label was found under a rewritten name (search_rewrite),
   *  not the user's words: the name the pages sell it as. */
  searched_as?: string | null;
}

/** One result the first searches returned, for the search rewrite to learn from. */
export interface SeenResult {
  title: string;
  site: string;
  /** Exa's "exactly this food?", null when it did not answer. */
  p: number | null;
}

/** A second try at the search, written by the model from what the first
 *  searches turned up. */
export interface SearchRewrite {
  /** The product's likely name as sold, the user's brand kept. */
  name: string;
  queries: string[];
}

export interface ExaLookupDeps {
  exa: ExaDeps;
  /** ISO country code the results should suit, e.g. "IN". null sends none. */
  country: string | null;
  /** One forced tool call to the parse model. Returns the raw response body,
   *  or null on failure. The caller counts the tokens. */
  callModel(payload: Record<string, unknown>): Promise<any | null>;
  model: string;
  log?: (msg: string) => void;
  /** Runs once, after the fixed searches found no page about exactly this
   *  food: reads what they DID return and proposes the name the product is
   *  sold under, plus searches for it. Absent: no second try. */
  suggestSearch?: (item: WebFoodItem, seen: SeenResult[]) => Promise<SearchRewrite | null>;
}

export interface LookupStep {
  tool: string;
  input: unknown;
  result: unknown;
}

export interface ExaLookupOutcome {
  finding: WebFinding | null;
  /** Dollars Exa charged for these searches, for cost logging. */
  usd: number;
  steps: LookupStep[];
  /** True when an Exa search failed (no key, auth, out of credits, down), on
   *  either attempt. The caller then runs the old lookup, so Precise keeps
   *  working. */
  unavailable: boolean;
  /** The name the search rewrite searched under, whether or not it found a
   *  label: the catalog and FatSecret can still find the food by it. Set only
   *  when it differs from the user's words and its searches ran. */
  renamed?: string | null;
  /** Every search ran and none found a label for this food: "not found" is
   *  then a fact, not an outage. */
  searchedNoLabel?: boolean;
  /** On a miss: sites where the reader agreed the page was this food but the
   *  text it got never said what its numbers were per. The label exists; this provider could not hand it over whole. */
  labelUnread?: string[];
}

// ── Tuning ──────────────────────────────────────────────────────────────────

/** Exa's yes on "is this page about exactly this food" must reach this. Set on
 *  Jev's direct answers, where every wrong one sat at or below 0.49; on Exa's
 *  (48 pages, 2026-12-12) another variant scored 0.02 to 0.12. */
export const RELEVANCE_FLOOR = 0.6;
/** A page on the brand's own site is read from here up (see selectPages). */
export const BRAND_SITE_FLOOR = 0.35;
/** Characters of a page's opening shown to the reader (product name, pack size). */
export const HEADING_CHARS = 300;
/** Pages the reader sees at most. Five panels are ~2k tokens. */
export const MAX_PAGES_READ = 5;
/** Results asked for, and judged, per search. */
export const MAX_RESULTS = 8;
/** Fixed searches: the second only when the first found no panel. The search
 *  rewrite may add MAX_REWRITE_SEARCHES more after these. */
export const MAX_SEARCHES = 2;
/** Searches the rewrite may add, after the fixed ones found nothing. */
export const MAX_REWRITE_SEARCHES = 2;
/** Results shown to the rewrite: enough to see what the shops call it. */
export const MAX_SEEN_FOR_REWRITE = 16;
/** Characters of panel text kept per page. A full Indian label panel with
 *  per-100 g and per-serving columns fits in well under this. */
export const PANEL_CHARS = 1600;
/** Characters of a page's excerpts kept. Over PANEL_CHARS because an excerpt
 *  also carries the product's name and serving line from above the panel. */
export const EXCERPT_CHARS = 2200;

/** Shops that list many brands (see NOT_BRAND_SITES). */
export const LABEL_SITES_INDIA = [
  "bigbasket.com",
  "blinkit.com",
  "zeptonow.com",
  "swiggy.com",
  "jiomart.com",
  "amazon.in",
  "flipkart.com",
];
/** Nutrition databases that list many brands (see NOT_BRAND_SITES). */
export const NUTRITION_DATABASES = [
  "openfoodfacts.org",
  "fatsecret.co.in",
  "healthifyme.com",
  "nutritionix.com",
];

// ── Pure helpers (exported for tests) ───────────────────────────────────────

/** "Amul" + "Amul masti dahi" must not become "Amul Amul masti dahi": the
 *  same doubling the catalog ladder guards against. */
export function foodLabel(item: WebFoodItem): string {
  const name = item.name.trim();
  const brand = item.brand?.trim() ?? "";
  // Compared with spaces and punctuation gone: shops write a brand joined or
  // spaced, so the user's "Muscle Blaze" and a page's "MuscleBlaze" doubled up.
  const squash = (x: string) => x.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, "");
  if (!brand || squash(name).includes(squash(brand))) return name;
  return `${brand} ${name}`;
}

/** "cooked arhar dal" from name "arhar dal" and prep "cooked". A preparation
 *  already in the name is not said twice. Shared by the search queries and the
 *  Precise cache key, so the two cannot drift apart. */
export function withPrep(name: string, prep: string | null | undefined): string {
  const n = name.trim();
  const p = prep?.trim() ?? "";
  if (!p) return n;
  // Whole words: "raw" is not already in "strawberry".
  const words = (x: string) => x.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const have = new Set(words(n));
  return words(p).every((w) => have.has(w)) ? n : `${p} ${n}`;
}

export function searchQueries(item: WebFoodItem): string[] {
  // "Amul cooked arhar dal", not "Amul arhar dal": the bare name mostly finds
  // the dry product's panel. The prep goes on the food, the brand in front.
  const label = foodLabel({ ...item, name: withPrep(item.name, item.prep) });
  return [
    `${label} nutrition facts per 100g`,
    `${label} calories protein carbohydrate fat`,
  ].slice(0, MAX_SEARCHES);
}

/** What the excerpts of each page should show the reader. */
export function excerptQuery(item: WebFoodItem): string {
  const label = foodLabel({ ...item, name: withPrep(item.name, item.prep) });
  return `${label} nutrition facts: energy kcal, protein, carbohydrate, fat, per 100 g or per serving, serving size`;
}

/** What the search is for, in the shape Exa asks for: what to rank first, what
 *  to leave out, what to pull from the pages. */
export function searchObjective(item: WebFoodItem): string {
  const food = foodLabel({ ...item, name: withPrep(item.name, item.prep) }).replace(/\s+/g, " ").slice(0, 120);
  const first = item.brand?.trim()
    ? "Rank first the maker's own page for this product, then shop pages that print its label, then nutrition databases. " +
      "Exclude other brands, other flavours or variants of this brand, recipes, and lists of many foods."
    : "Rank first pages about this one food, in this state, that print its nutrition table. " +
      "Exclude other foods, other states of it (raw is not cooked), and lists of many foods.";
  return `Read the nutrition label of ${JSON.stringify(food)} for a food diary. ${first} ` +
    "Pull the energy in kcal, protein, carbohydrate and fat, whether they are per 100 g or per serving, and the serving size in grams.";
}

export function hostOf(url: string | null | undefined): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
}

/** Hosts that sell or list many brands: never a brand's own site, whatever
 *  their name holds. */
const NOT_BRAND_SITES = [...LABEL_SITES_INDIA, ...NUTRITION_DATABASES, "fatsecret.com", "myfooddata.com", "eatthismuch.com"];

/**
 * Is this page on the brand's own site? The brand's words run together are the
 * host's name, or sit inside it: "Health Factory" is thehealthfactory.in,
 * "Milky Mist" is milkymist.com. A brand's site prints its own label, so for
 * that brand's product it is the source every other site copies (or gets
 * wrong: live, 2026-11-07, a database page had a protein bread at 15.2 g
 * protein per 100 g, the maker's label about 22 g, and Jev's relevance for the
 * maker's pages was 0.08 to 0.52, so they were dropped).
 *
 * General on purpose: no brand or domain is listed. A brand shorter than four
 * letters matches nothing (too many hosts hold three letters by chance), and
 * shops and nutrition databases are never a brand's site.
 */
export function isBrandSite(url: string | null | undefined, brand: string | null | undefined): boolean {
  const b = (brand ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (b.length < 4) return false;
  const host = hostOf(url);
  if (!host) return false;
  if (NOT_BRAND_SITES.some((d) => host === d || host.endsWith(`.${d}`))) return false;
  // Every part of the host but the last (the top-level domain), and a short
  // second-level part like the "co" of .co.in.
  const parts = host.split(".");
  const names = parts.slice(0, -1).filter((x, i, all) => !(i === all.length - 1 && x.length <= 3 && all.length > 1));
  return names.some((x) => x.replace(/[^a-z0-9]+/g, "").includes(b));
}

/**
 * Does a result's title or link name this product? Every word of the food's
 * name that is not the brand's (three letters or more) is in the title or the
 * link: "Protein Bread - (Multi Protein)" names "protein bread", "Zero Maida
 * Bread Whole Wheat" does not. A brand's site sells many products, and only a
 * page that names this one is lifted (isBrandSite).
 */
export function namesProduct(r: { title: string; url: string }, item: WebFoodItem): boolean {
  const words = (x: string) => x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(Boolean);
  const brand = new Set(words(item.brand ?? ""));
  const want = words(item.name).filter((w) => w.length >= 3 && !brand.has(w));
  let path = r.url;
  try {
    path = new URL(r.url).pathname;
  } catch { /* the raw text */ }
  const have = new Set([...words(r.title), ...words(path)]);
  // "breads" in a link names "bread".
  return want.every((w) => have.has(w) || have.has(`${w}s`) || (w.endsWith("s") && have.has(w.slice(0, -1))));
}

/**
 * isBrandSite and namesProduct together, for a result and the food. With no
 * brand on the food (find_label passes the card's name, "Health Factory protein
 * bread"), the name's first one to three words are tried as the brand, and the
 * rest must be named by the page. Only words the user typed can match a host.
 */
export function onBrandSite(r: { title: string; url: string }, item: WebFoodItem): boolean {
  if (item.brand?.trim()) return isBrandSite(r.url, item.brand) && namesProduct(r, item);
  const words = item.name.trim().split(/\s+/);
  for (let k = 1; k <= Math.min(3, words.length - 1); k++) {
    const brand = words.slice(0, k).join(" ");
    if (isBrandSite(r.url, brand) && namesProduct(r, { name: words.slice(k).join(" "), brand })) return true;
  }
  return false;
}

/** The readings to use: the brand's own site's alone when the reader kept
 *  one, else every reading. */
export function preferBrandSite<T extends { brandSite: boolean }>(kept: T[]): T[] {
  const own = kept.filter((k) => k.brandSite);
  return own.length ? own : kept;
}

/** Same classification parseMeal's providerFromRef makes, restated here. A
 *  FatSecret page a search found is a public page and counts by its host
 *  (owner decision 2026-09-05); every Open Food Facts page is one source. */
export function providerFor(url: string): SourceReading["source"] {
  const host = hostOf(url);
  if (/(^|\.)fatsecret\.[a-z.]+$/.test(host)) return "fatsecret";
  if (host === "openfoodfacts.org" || host.endsWith(".openfoodfacts.org")) return "off";
  return "web";
}

// English plus the Hindi words Indian packs print beside them. The Hindi
// alternatives carry no \b: JavaScript's word boundary only knows ASCII letters,
// so \bप्रोटीन\b never matches.
const PANEL_WORDS: Array<[string, RegExp]> = [
  ["energy", /\b(energy|calories|calorie|kcal|cals?|kj|kilojoules?)\b|ऊर्जा|कैलोरी/gi],
  ["protein", /\bproteins?\b|प्रोटीन/gi],
  ["carb", /\bcarbohydrates?\b|\bcarbs?\b|कार्बोहाइड्रेट/gi],
  ["fat", /\b(total\s+)?fats?\b|वसा/gi],
];

/**
 * The part of a page that holds its nutrition panel, or null when there is
 * none. Scores every window of PANEL_CHARS by how many DIFFERENT panel words it
 * holds (energy, protein, carbohydrate, fat), then by how many hits, and keeps
 * the best. A window needs energy plus two macros to count: a page that only
 * mentions "high protein" in its marketing copy is not a panel.
 */
export function findPanelText(text: string | null | undefined, maxChars = PANEL_CHARS): string | null {
  if (!text) return null;
  const t = text.length > 200_000 ? text.slice(0, 200_000) : text;
  const hits: Array<{ at: number; kind: string }> = [];
  for (const [kind, re] of PANEL_WORDS) {
    for (const m of t.matchAll(re)) hits.push({ at: m.index ?? 0, kind });
  }
  if (hits.length === 0) return null;
  hits.sort((a, b) => a.at - b.at);

  let best: { start: number; kinds: number; count: number } | null = null;
  let j = 0;
  for (let i = 0; i < hits.length; i++) {
    const start = Math.max(0, hits[i].at - 80);
    while (j < hits.length && hits[j].at < start + maxChars) j++;
    const window = hits.slice(i, j);
    const kinds = new Set(window.map((h) => h.kind));
    const score = { start, kinds: kinds.size, count: window.length };
    const hasEnergy = kinds.has("energy");
    if (!hasEnergy || kinds.size < 3) continue;
    if (!best || score.kinds > best.kinds || (score.kinds === best.kinds && score.count > best.count)) {
      best = score;
    }
  }
  if (!best) return null;
  return t.slice(best.start, best.start + maxChars).replace(/\s+/g, " ").trim();
}

/** The name of the question about the result at `index` (from 0). */
export const matchQuestion = (index: number) => `r${index + 1}`;

/**
 * "Is this page exactly this food?", once per search result, asked inside the
 * search itself. The results do not exist yet when the questions are written,
 * so each names its result by place: r1 is the first one returned.
 *
 * The answers follow the order of `results`: asked which site each result's URL
 * is on, something code can check, Exa was right 240 times in 240 (80 pages,
 * 2026-12-12). When fewer results come back than were asked about, the spare
 * questions still get a yes (0.6 to 0.99), so an answer counts only when its
 * result exists. The reader's same_food check is the second gate.
 */
export function matchDecisions(item: WebFoodItem, results: number): ExaDecisions {
  // The user's own words go into every question, and Exa caps their total.
  const food = foodLabel({ ...item, name: withPrep(item.name, item.prep) }).replace(/\s+/g, " ").slice(0, 120);
  const rule = item.brand?.trim()
    ? "Same brand, same product and same variant (flavour, fat level, sugar-free, size when it changes the numbers)."
    : "The same food in the same preparation state (raw is not cooked, fried is not boiled).";
  const questions: Record<string, JevQuestion> = {};
  for (let i = 0; i < results; i++) {
    const n = i + 1;
    questions[matchQuestion(i)] = {
      type: "noul",
      instructions: `Is search result ${n} a page about exactly the food ${JSON.stringify(food)}?`,
      criteria: {
        true: `Result ${n} is about exactly this food.`,
        false: `Result ${n} is about a different food, a different variant, or many foods.`,
      },
    };
  }
  return {
    decisionPrompt: `The food: ${JSON.stringify(readerFoodState(item)).slice(0, 600)}. ` +
      `Judge each search result on its own, by its own words. ${rule} ` +
      "A different brand, a different variant, a recipe that uses this food as an ingredient, " +
      "a list or comparison of many foods, or a general article is NOT exactly this food." +
      (item.eaten?.trim() ? ` ${AS_EATEN_RULE}` : ""),
    questions,
  };
}

/** What the reader reports for one page. */
export interface PageReport {
  page_id: string;
  /** The reader's one-line reason for same_food, written before it. Written
   *  first, it lifted correct calls on branded labels for a food with no brand
   *  from 0 to 7-9 in 10 (probe, 2026-11-08); traced on a drop. */
  why?: string | null;
  same_food: boolean;
  basis: "per_100g" | "per_100ml" | "per_serving" | "none";
  serving_grams: number | null;
  serving_label: string | null;
  /** Pieces in the printed serving (2 for "2 slices (50 g)"), when printed. */
  serving_count: number | null;
  /** The piece word ("slice"), when printed. */
  serving_unit: string | null;
  kcal: number | null;
  /** Energy in kJ as printed, for labels that print no kcal. */
  energy_kj: number | null;
  protein_g: number | null;
  carb_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  /** The brand the page's product is sold under, as printed. */
  brand: string | null;
}

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * A reader's page report -> a per-100 reading, or null. The conversion from a
 * serving is done HERE, in code, from the grams the page printed; the reader
 * only copies numbers. Physics last: no food carries more than ~900 kcal or
 * more than 100 g of macros per 100 g, so anything past that is a misread
 * panel (usually per-pack numbers taken as per 100 g).
 */
export function readingFromReport(r: PageReport, url: string): SourceReading | null {
  const out = readReport(r, url);
  return "reading" in out ? out.reading : null;
}

/** Why a page's report did not become a reading. The first three mean the
 *  reader agreed it is this food but the text never said what its numbers are
 *  per (or carried none): the label exists and could not be read. */
export type DropReason =
  | "not_same_food"
  | "no_basis"
  | "no_kcal"
  | "serving_no_grams"
  | "kcal_too_high"
  | "macros_over_100";

/** A whole number: ".5 oz" is half an ounce, and "1,76 oz" is not 76. */
const NUM = "(?<![\\d.,])(\\d+(?:\\.\\d+)?|\\.\\d+)\\s*";
/** One unit of a printed weight, in g. */
const WEIGHT_UNITS: Array<[RegExp, number]> = [
  [new RegExp(`${NUM}(?:g|gm|gms|grams?)\\b`, "i"), 1],
  [new RegExp(`${NUM}(?:oz|ounces?)\\b`, "i"), 28.3495],
];
/** One unit of a printed volume, in ml. */
const VOLUME_UNITS: Array<[RegExp, number]> = [
  [new RegExp(`${NUM}(?:ml|mls|millilit(?:er|re)s?)\\b`, "i"), 1],
  [new RegExp(`${NUM}(?:fl\\.?\\s*oz|fluid\\s+ounces?)\\b`, "i"), 29.5735],
  [new RegExp(`${NUM}(?:l|lit(?:er|re)s?)\\b`, "i"), 1000],
];
/** Foods where 1 ml is about 1 g. */
const DRINK =
  /\b(?:coffee|latte|cappuccino|mocha|espresso|americano|macchiato|cortado|flat white|cold brew|frapp\w*|tea|chai|matcha|cocoa|hot chocolate|milk|\w*shakes?(?! shack)|smoothies?|juices?|nectar|sodas?|colas?|coke|pepsi|sprite|fanta|lemonade|drinks?|beverages?|refreshers?|water(?! chestnut)|lassi|buttermilk|chaas|sharbat|kombucha|beer(?![- ]batter)|lager|wine|cider)\b/gi;
/** ... and foods named after a drink that are not one: ice cream is half air,
 *  and tea leaves or a drink mix are dry (their cup is the drink they make). */
const NOT_A_DRINK = /\b(?:instant (?:coffee|tea)|masala|bags?|leaves|beans?|granules|(?:pre)?mix|ice[- ]?cream|gelato|kulfi|sorbet|frozen|powder|syrup|condensed(?: milk)?|concentrate|creamer|cakes?|pudding|yogh?urt|(?<!hot |drinking )chocolates?|biscuits?|cookies?|bread|buns?|toast)\b/gi;
/** The last food word says what it is: a "cookies and cream milkshake" is a
 *  drink, a "coffee ice cream" is not. What comes "with" it does not count: a
 *  latte with vanilla syrup is a drink, porridge with milk is not. */
function isDrink(food: string): boolean {
  const main = food.split(/\swith\s/i)[0];
  const last = (re: RegExp) => Math.max(-1, ...[...main.matchAll(re)].map((m) => m.index + m[0].length));
  return last(DRINK) > last(NOT_A_DRINK);
}
/** Starbucks' cup names that have ONE size, in fl oz. Venti is 20 hot and 24 cold. */
const STARBUCKS_CUPS: Record<string, number> = { short: 8, tall: 12, grande: 16 };

/** "1 1/2 oz" and "1½ oz" as "1.5 oz". Only the fractions kitchens print. */
function wholeFractions(s: string): string {
  return s
    .replace(/(\d)([\u00bc-\u00be\u2150-\u215e])/g, "$1 $2").normalize("NFKC").replace(/\u2044/g, "/")
    .replace(/(?:\b(\d+)\s+)?\b(\d+)\s*\/\s*(2|3|4|8|16)\b/g, (all, whole, top, bottom) =>
      Number(top) < Number(bottom) ? String(Number(whole ?? 0) + Number(top) / Number(bottom)) : all);
}

/**
 * The size a serving's own words state, in g or ml: "Tall (12 fl oz)" is 354.9.
 * Restaurants sell by the cup and print no grams. Live 2026-12-23: three pages
 * had the right 240 kcal for a Starbucks Tall, all were dropped for "no grams",
 * and the lookup fell back to a wrong number.
 * A volume counts only for a drink: 100 ml of ice cream is 55 g, 15 ml of honey
 * is 21 g, and the row is saved for everybody. Such a page is dropped, as before.
 */
export function servingSize(label: string | null | undefined, food = ""): number | null {
  if (!label) return null;
  // What is still a fraction ("1/12 cake") is no size: it goes, its units too.
  const text = wholeFractions(label).replace(/\d+\s*\/\s*\d+\s*[a-z]*/gi, " ");
  const spoon = /\b(?:tbsps?|tsps?|(?:table|tea)?\s?spoons?)\b/i.test(text);
  // 1 ml = 1 g, as in the whole app: milk and juice are 3 to 5% heavier, so
  // their serving comes out that much too light.
  const drink = !spoon && isDrink(food);
  // Grams first, then a drink's volume, then ounces ("fl oz" never reads as "oz").
  for (const [re, per] of [WEIGHT_UNITS[0], ...(drink ? VOLUME_UNITS : []), WEIGHT_UNITS[1]]) {
    const n = Number(text.match(re)?.[1]);
    if (n > 0) return round1(n * per);
  }
  if (!drink || !/\bstarbucks\b/i.test(food)) return null;
  const cup = label.toLowerCase().match(/\b(short|tall|grande)\b/)?.[1];
  return cup ? round1(STARBUCKS_CUPS[cup] * 29.5735) : null;
}

/** A drop that means "right food, label not readable from this text". */
export const UNREAD_LABEL: ReadonlySet<DropReason> = new Set(["no_basis", "no_kcal", "serving_no_grams"]);

/** readingFromReport with the reason it said no. */
export function readReport(r: PageReport, url: string): { reading: SourceReading } | { dropped: DropReason } {
  if (!r.same_food) return { dropped: "not_same_food" };
  if (r.basis === "none") return { dropped: "no_basis" };
  // kJ-only labels (common outside India) are converted here, never by the
  // reader: 1 kcal = 4.184 kJ.
  const kj = num(r.energy_kj);
  const kcal = num(r.kcal) ?? (kj === null ? null : kj / 4.184);
  if (kcal === null) return { dropped: "no_kcal" };
  let factor = 1;
  if (r.basis === "per_serving") {
    const g = num(r.serving_grams);
    if (g === null || g <= 0 || g > 2000) return { dropped: "serving_no_grams" };
    factor = 100 / g;
  }
  const scale = (v: number | null) => (v === null ? null : round1(v * factor));
  const per_100: ReadingPer100 = {
    kcal: round1(kcal * factor),
    protein_g: scale(num(r.protein_g)),
    carb_g: scale(num(r.carb_g)),
    fat_g: scale(num(r.fat_g)),
    fiber_g: scale(num(r.fiber_g)),
  };
  if (per_100.kcal > 950) return { dropped: "kcal_too_high" };
  const macroSum = (per_100.protein_g ?? 0) + (per_100.carb_g ?? 0) + (per_100.fat_g ?? 0);
  if (macroSum > 105) return { dropped: "macros_over_100" };
  return { reading: { source: providerFor(url), ref: url.slice(0, 500), via: "web_search", per_100 } };
}

const brandWords = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * The brand to store for this lookup, from the brands the kept pages printed.
 *
 * The extract step often leaves a brand inside the name ("Pintola rice cake",
 * brand null), and a cache row without a brand reads as a plain food to every
 * later match. The pages know the brand. But a page brand is only taken when
 * the USER's words name it too: someone who typed "rice cake" asked for no
 * brand, and a Pintola page that answered them must not make their row
 * "Pintola". The most common qualifying brand wins, in the page's spelling.
 * A brand the line already carries is kept as is.
 */
export function brandFromPages(item: WebFoodItem, pageBrands: string[]): string | null {
  if (item.brand?.trim()) return item.brand.trim();
  const name = ` ${brandWords(item.name)} `;
  const tally = new Map<string, { n: number; spelling: string }>();
  for (const b of pageBrands) {
    const key = brandWords(b);
    if (key.length < 2 || !name.includes(` ${key} `)) continue;
    const t = tally.get(key) ?? { n: 0, spelling: b.trim() };
    t.n++;
    tally.set(key, t);
  }
  let best: { n: number; spelling: string } | null = null;
  for (const t of tally.values()) if (!best || t.n > best.n) best = t;
  return best?.spelling ?? null;
}

function parsePageReports(input: unknown): PageReport[] {
  const pages = (input as { pages?: unknown })?.pages;
  if (!Array.isArray(pages)) return [];
  const bases = new Set(["per_100g", "per_100ml", "per_serving", "none"]);
  const out: PageReport[] = [];
  for (const p of pages) {
    const o = p as Record<string, unknown>;
    if (typeof o?.page_id !== "string") continue;
    out.push({
      page_id: o.page_id,
      why: typeof o.why === "string" && o.why.trim() ? o.why.trim().slice(0, 160) : null,
      same_food: o.same_food === true,
      basis: bases.has(o.basis as string) ? (o.basis as PageReport["basis"]) : "none",
      serving_grams: num(o.serving_grams),
      serving_label: typeof o.serving_label === "string" && o.serving_label.trim()
        ? o.serving_label.trim().slice(0, 60)
        : null,
      serving_count: Number.isInteger(o.serving_count) && (o.serving_count as number) >= 1 && (o.serving_count as number) <= 50
        ? o.serving_count as number
        : null,
      serving_unit: typeof o.serving_unit === "string" && /^[a-z][a-z \-]{0,24}$/i.test(o.serving_unit.trim())
        ? o.serving_unit.trim().toLowerCase()
        : null,
      kcal: num(o.kcal),
      energy_kj: num(o.energy_kj),
      protein_g: num(o.protein_g),
      carb_g: num(o.carb_g),
      fat_g: num(o.fat_g),
      fiber_g: num(o.fiber_g),
      brand: typeof o.brand === "string" && o.brand.trim() ? o.brand.trim().slice(0, 40) : null,
    });
  }
  return out;
}

// ── The reader ──────────────────────────────────────────────────────────────

const READ_TOOL = {
  name: "report_page_panels",
  description: "Report the nutrition panel printed on each page, once, for every page given.",
  input_schema: {
    type: "object",
    properties: {
      pages: {
        type: "array",
        items: {
          type: "object",
          properties: {
            page_id: { type: "string", description: "The page_id exactly as given." },
            why: {
              type: "string",
              description: "First, one short sentence: which food this page is about, and whether that is the food asked for.",
            },
            same_food: {
              type: "boolean",
              description: "True only if this page is about exactly the food asked for: same brand and " +
                "variant when a brand is given, same food and preparation otherwise.",
            },
            basis: {
              type: "string",
              enum: ["per_100g", "per_100ml", "per_serving", "none"],
              description: "What the numbers you report are per. Prefer per 100 g / 100 ml when the page " +
                "prints it. none when the text holds no panel for this food.",
            },
            serving_grams: {
              type: ["number", "null"],
              description: "Grams (or ml) in one serving, as printed. Required when basis is per_serving.",
            },
            serving_label: {
              type: ["string", "null"],
              description: 'The printed serving, with its count of pieces when printed, e.g. "1 cup (200 g)", "2 slices (50 g)", "Medium (16 fl oz)".',
            },
            serving_count: {
              type: ["integer", "null"],
              description: 'How many pieces the printed serving holds, as printed: 2 for "2 slices (50 g)". null when the ' +
                "page prints no count. Copy it; never divide.",
            },
            serving_unit: {
              type: ["string", "null"],
              description: 'The piece word of that count, as printed: "slice" for "2 slices (50 g)". null when no count is printed.',
            },
            kcal: { type: ["number", "null"] },
            energy_kj: { type: ["number", "null"], description: "Energy in kJ, only when printed." },
            protein_g: { type: ["number", "null"] },
            carb_g: { type: ["number", "null"] },
            fat_g: { type: ["number", "null"] },
            fiber_g: { type: ["number", "null"] },
            brand: {
              type: ["string", "null"],
              description: 'The brand this page\'s product is sold under, as printed (e.g. "Pintola"). ' +
                "null for an unbranded food, or when the page names no brand.",
            },
          },
          required: ["page_id", "why", "same_food", "basis"],
        },
      },
    },
    required: ["pages"],
  },
};

const READ_SYSTEM =
  "You copy nutrition panels off web pages for a fitness app. For each page, report the numbers " +
  "EXACTLY as printed, on the basis they are printed on. Do not convert, do not calculate, do not " +
  "average and do not guess: the app does the arithmetic. If a page prints both per 100 g and per " +
  "serving, report per 100 g. If it prints only per serving, report per_serving with the serving " +
  "grams. A cup, a size (small, medium, large) or one item is a serving too: when the page prints no grams for it, " +
  "leave serving_grams null and copy its name and any fl oz into serving_label. Use null for any value the page does not print; 0 means the page printed zero. Energy in " +
  "kcal goes in kcal and energy in kJ goes in energy_kj, each only if printed. Read only the column " +
  "for THIS food: ignore columns that compare it to other foods or a category average, and % daily " +
  "value or %RDA columns. A text may be parts of one page, with ... where words were cut out; use the part for this food. " +
  "Set same_food false for a page about a different food or variant. When the food names a brand or a product, in " +
  "food.brand or in its name, a page for another brand or a generic version is a different food. When it names " +
  "neither, the user did not say which brand they ate, which is not the same as a food with no brand: a page for " +
  "any brand of this same food, a packaged product's label included, is the same food. same_food is only about " +
  "WHICH food the page is about: a page that prints only some of the numbers is still the same food, so report " +
  "what it prints and null for the rest. " +
  "A page may also carry top, its opening words (product name, pack size, price). Copy numbers only from " +
  "text. Use top only for serving_grams and serving_label, and only when the numbers in text are for one " +
  "pack of this same product and top prints that pack's size. " +
  "food.as_eaten, when present, is how the user ate it: set same_food false when the numbers you would copy are " +
  "for a different state of the food (the dry or raw panel of a food eaten cooked, or the reverse).";

// ── Orchestration ───────────────────────────────────────────────────────────

/** A page handed to the reader. */
interface ReadPage {
  r: ExaResult;
  panel: string;
  /** Whether the text is Exa's excerpts or the panel we cut from the page. */
  from: TextSource;
  /** The page's opening words when we hold the page. */
  heading: string | null;
  /** On the brand's own site: its reading wins (runExaLookup). */
  brandSite: boolean;
}

type TextSource = "excerpt" | "page";

function pageHeading(text: string | null | undefined): string | null {
  const t = text?.replace(/\s+/g, " ").trim();
  return t ? t.slice(0, HEADING_CHARS) : null;
}

const round2 = (n: number | null) => (n === null ? null : Math.round(n * 100) / 100);

/**
 * The text the reader gets for one page, or null when the page shows no panel.
 *
 * Exa's excerpts first: they are picked for this food's nutrition facts, and
 * they carry the line above the panel that says what its numbers are per.
 * Some pages' excerpts hold the panel's headings and no numbers; for those the
 * panel is cut from the page's own text.
 */
export function textForReader(r: ExaResult): { text: string; from: TextSource } | null {
  const excerpt = r.excerpts.join(" ... ").replace(/\s+/g, " ").trim();
  const panel = findPanelText(excerpt, EXCERPT_CHARS);
  if (panel) return { text: excerpt.length <= EXCERPT_CHARS ? excerpt : panel, from: "excerpt" };
  const page = findPanelText(r.text);
  return page ? { text: page, from: "page" } : null;
}

/**
 * Pick what Haiku reads: pages Exa judged to be exactly this food, best first.
 *
 * When Exa answered none of the questions (it can fail to judge and still
 * return the results), the pages go to the reader in search order, and the
 * reader's same_food check is the only gate left. Worse, never broken.
 */
function selectPages(
  item: WebFoodItem,
  results: Array<{ r: ExaResult; p: number | null }>,
  steps: LookupStep[],
): { pages: ReadPage[]; seen: SeenResult[] } {
  const judged = results.some((x) => x.p !== null);
  const cands = results.map((x) => ({ ...x, brandSite: onBrandSite(x.r, item), read: textForReader(x.r) }));
  // The brand's own page for this product never ranks below another site, and
  // is read unless Exa is sure it is another product. The reader's same_food
  // check still decides.
  const best = Math.max(RELEVANCE_FLOOR, ...cands.filter((c) => !c.brandSite).map((c) => c.p ?? 0));
  const rank = (c: typeof cands[number]) => (c.brandSite && (c.p ?? 0) >= BRAND_SITE_FLOOR ? Math.max(c.p ?? 0, best) : c.p ?? 0);

  const kept = cands
    .filter((c) => c.read && (!judged || rank(c) >= RELEVANCE_FLOOR))
    .sort((a, b) => rank(b) - rank(a) || Number(b.brandSite) - Number(a.brandSite))
    .slice(0, MAX_PAGES_READ);
  steps.push({
    tool: "web_relevance",
    input: judged ? { mode: "exa", floor: RELEVANCE_FLOOR } : { mode: "fallback", why: "no_answers" },
    result: cands.map((c) => ({
      site: hostOf(c.r.url),
      p: round2(c.p),
      ...(c.brandSite ? { brand_site: true } : {}),
      text: c.read?.from ?? null,
      used: kept.includes(c) ? c.read!.text.slice(0, 300) : null,
    })),
  });
  return {
    pages: kept.map((c) => ({ r: c.r, panel: c.read!.text, from: c.read!.from, heading: pageHeading(c.r.text), brandSite: c.brandSite })),
    seen: cands.map((c) => ({ title: c.r.title.slice(0, 120), site: hostOf(c.r.url), p: round2(c.p) })),
  };
}

/**
 * Look one food up on the web. Never throws.
 *
 * Returns unavailable=true when a search failed, so the caller can fall back
 * to the Anthropic lookup. "Searched and found nothing" is
 * NOT unavailable: it is an answer, and paying a second provider to hear the
 * same thing would double the cost of every obscure food.
 *
 * When the fixed searches find no page about exactly this food, one rewrite
 * (deps.suggestSearch) reads what they DID return and searches again under the
 * name the product is sold as. People call products by nicknames the label
 * never prints, and a fixed query built from their words can only ever find
 * pages that use those words.
 */
export async function runExaLookup(deps: ExaLookupDeps, item: WebFoodItem): Promise<ExaLookupOutcome> {
  const steps: LookupStep[] = [];
  let usd = 0;
  const seen = new Set<string>();
  const judged: SeenResult[] = [];
  const asked: string[] = [];
  /** Sites where the reader agreed it was this food but the text never said
   *  what its numbers were per (see UNREAD_LABEL). */
  const unread = new Set<string>();

  /** One search, judged against `as`, read if anything survives. */
  const attempt = async (q: string, as: WebFoodItem): Promise<WebFinding | "unavailable" | null> => {
    asked.push(q);
    const s = await exaSearch(q, {
      country: deps.country,
      maxResults: MAX_RESULTS,
      objective: searchObjective(as),
      excerptQuery: excerptQuery(as),
      decisions: matchDecisions(as, MAX_RESULTS),
    }, deps.exa);
    usd += s.usd;
    if (!s.ok) {
      steps.push({ tool: "exa_search", input: { q }, result: { failure: s.failure, detail: s.detail } });
      return "unavailable";
    }
    const fresh = s.results
      .map((r, i) => ({ r, p: asNoul(s.answers[matchQuestion(i)]) }))
      .filter(({ r }) => r.url && !seen.has(r.url));
    fresh.forEach(({ r }) => seen.add(r.url));
    steps.push({
      tool: "exa_search",
      input: { q, country: deps.country },
      result: {
        results: s.results.length,
        new: fresh.length,
        // Exa refused the country, objective or questions and searched without
        // them: the pages below were judged by nobody but the reader.
        ...(s.optionsRejected ? { options_rejected: s.optionsRejected } : {}),
        sites: fresh.map(({ r }) => hostOf(r.url)),
        // Titles too: the sites alone could not say WHICH product a search
        // brought back, and that is the first question when a lookup misses.
        titles: fresh.map(({ r }) => r.title.slice(0, 80)),
      },
    });
    if (fresh.length === 0) return null;

    const picked = selectPages(as, fresh, steps);
    judged.push(...picked.seen);
    const withPanel = picked.pages;
    if (withPanel.length === 0) {
      steps.push({ tool: "web_panels", input: { results: fresh.length }, result: { panels: 0 } });
      return null;
    }

    const byId = new Map(withPanel.map((p, i) => [`p${i + 1}`, p]));
    const data = await deps.callModel({
      model: deps.model,
      // 2000, not 1500: Haiku 5.5 counts the same text as ~30% more tokens.
      max_tokens: 2000,
      system: READ_SYSTEM,
      tools: [READ_TOOL],
      tool_choice: { type: "tool", name: READ_TOOL.name },
      messages: [{
        role: "user",
        content: JSON.stringify({
          food: readerFoodState(as),
          pages: withPanel.map((p, i) => ({
            page_id: `p${i + 1}`,
            site: hostOf(p.r.url),
            title: p.r.title,
            // The page's opening words (product name, pack size) when we hold
            // the page and they are not already inside the panel text.
            ...(p.heading && !p.panel.includes(p.heading) ? { top: p.heading } : {}),
            text: p.panel,
          })),
        }),
      }],
    });
    const block = (data?.content ?? []).find((b: any) => b?.type === "tool_use" && b?.name === READ_TOOL.name);
    const reports = parsePageReports(block?.input);

    const dropped: Array<{ site: string; why: DropReason; from: TextSource; reader?: string }> = [];
    const kept: Array<{ reading: SourceReading; rep: PageReport; brandSite: boolean }> = [];
    for (const rep of reports) {
      const page = byId.get(rep.page_id);
      if (!page) continue;
      const url = page.r.url;
      if (rep.basis === "per_serving" && !rep.serving_grams) rep.serving_grams = servingSize(rep.serving_label, foodLabel(as));
      const read = readReport(rep, url);
      if ("dropped" in read) {
        dropped.push({
          site: hostOf(url), why: read.dropped, from: page.from,
          // The reader's own words for a wrong-food call: the answer to "why
          // was this label turned down" in the trace.
          ...(read.dropped === "not_same_food" && rep.why ? { reader: rep.why.slice(0, 120) } : {}),
        });
        if (UNREAD_LABEL.has(read.dropped)) unread.add(hostOf(url));
        continue;
      }
      kept.push({ reading: read.reading, rep, brandSite: page.brandSite });
    }
    // The brand's own label, when the reader took one, is the answer: other
    // sites copy it, or get it wrong.
    const used = preferBrandSite(kept);
    const readings: SourceReading[] = used.map((k) => k.reading);
    const pageBrands: string[] = used.flatMap((k) => (k.rep.brand ? [k.rep.brand] : []));
    let serving: { label: string; grams: number; count: number | null; unit: string | null } | null = null;
    for (const { rep } of used) {
      if (!serving && rep.serving_label && rep.serving_grams && rep.serving_grams > 0 && rep.serving_grams <= 5000) {
        serving = { label: rep.serving_label, grams: rep.serving_grams, count: rep.serving_count, unit: rep.serving_unit };
      }
    }
    steps.push({
      tool: "web_read",
      input: { pages: withPanel.length },
      result: {
        reported: reports.length,
        kept: readings.map((r) => ({ site: hostOf(r.ref), kcal: r.per_100.kcal })),
        ...(used.length < kept.length ? { brand_site_won: true, set_aside: kept.length - used.length } : {}),
        // Why each other page said no, and whether the reader had Exa's
        // excerpts or the panel we cut from the page. Without this a miss could only be explained by
        // replaying the reader by hand.
        ...(dropped.length ? { dropped } : {}),
      },
    });
    if (readings.length === 0) return null;

    const sites = [...new Set(readings.map((r) => hostOf(r.ref)).filter(Boolean))];
    return {
      readings,
      serving_label: serving?.label ?? null,
      serving_grams: serving?.grams ?? null,
      serving_count: serving?.count ?? null,
      serving_unit: serving?.unit ?? null,
      source_note: sites.length ? `from ${sites.slice(0, 2).join(" and ")}`.slice(0, 80) : null,
      // The USER's words decide which page brand may be stored, never the
      // rewrite's: brandFromPages only keeps a brand the user typed.
      brand: brandFromPages(item, pageBrands),
    };
  };

  for (const q of searchQueries(item)) {
    const found = await attempt(q, item);
    // A failed search means the lookup did not finish, whichever attempt it
    // was: only a search that RAN and found nothing is an answer. So the
    // caller falls back either way. The second attempt failing is the likely
    // shape of a balance running out mid-lookup (caught on PR review).
    if (found === "unavailable") return { finding: null, usd, steps, unavailable: true };
    if (found) return { finding: found, usd, steps, unavailable: false };
  }

  const missedNow = () => ({
    finding: null,
    usd,
    steps,
    unavailable: false,
    searchedNoLabel: true,
    ...(unread.size ? { labelUnread: [...unread] } : {}),
  });
  // No results at all leaves the rewrite nothing to learn from but the name.
  if (!deps.suggestSearch || judged.length === 0) return missedNow();
  const raw = await deps.suggestSearch(item, judged.slice(0, MAX_SEEN_FOR_REWRITE)).catch(() => null);
  const rewrite = cleanRewrite(raw, item, asked);
  steps.push({
    tool: "search_rewrite",
    input: { seen: judged.length },
    result: rewrite ? { name: rewrite.name, queries: rewrite.queries } : { none: true },
  });
  if (!rewrite) return missedNow();
  // The same words with new searches is a retry, not a new name: nothing to
  // tell the catalog or decide.
  const differs = normName(rewrite.name) !== normName(foodLabel(item)) && normName(rewrite.name) !== normName(item.name);

  // Judged and read as the rewritten name, with the user's brand: the "same
  // brand, same product, same variant" question is then asked of the product the rewrite
  // believes they ate, and a page for any other one still fails it.
  const as: WebFoodItem = { ...item, name: rewrite.name, brand: item.brand };
  let ran = false;
  for (const q of rewrite.queries) {
    const found = await attempt(q, as);
    // An outage HERE is not a reason to pay the fallback provider: the fixed
    // searches ran and answered "nothing", and that answer stands.
    if (found === "unavailable") break;
    ran = true;
    if (found) {
      return {
        finding: { ...found, ...(differs ? { searched_as: rewrite.name } : {}) },
        usd,
        steps,
        unavailable: false,
        ...(differs ? { renamed: rewrite.name } : {}),
      };
    }
  }
  return { ...missedNow(), ...(differs && ran ? { renamed: rewrite.name } : {}) };
}

const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9\u0900-\u097f]+/g, " ").trim();

/**
 * The model's rewrite, made safe to search with. Null when it adds nothing:
 * no name, or the same words and only searches already run.
 */
export function cleanRewrite(raw: SearchRewrite | null | undefined, item: WebFoodItem, asked: string[]): SearchRewrite | null {
  const name = typeof raw?.name === "string" ? raw.name.replace(/\s+/g, " ").trim().slice(0, 100) : "";
  if (!name) return null;
  const done = new Set(asked.map(normName));
  const queries: string[] = [];
  for (const q of Array.isArray(raw?.queries) ? raw!.queries : []) {
    if (typeof q !== "string") continue;
    const t = q.replace(/\s+/g, " ").trim().slice(0, 150);
    if (!t || done.has(normName(t)) || queries.some((x) => normName(x) === normName(t))) continue;
    queries.push(t);
    if (queries.length >= MAX_REWRITE_SEARCHES) break;
  }
  const renamed = normName(name) !== normName(foodLabel(item)) && normName(name) !== normName(item.name);
  if (queries.length === 0) {
    if (!renamed) return null;
    const q = `${name} nutrition facts`;
    if (done.has(normName(q))) return null;
    queries.push(q);
  }
  return { name, queries };
}

// ── The search rewrite request ──────────────────────────────────────────────

export const SUGGEST_TOOL = {
  name: "search_again",
  description: "Name the product as it is sold, and write new searches for its nutrition label.",
  input_schema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        description: "The product's most likely name as the brand and the shops print it, the user's brand " +
          "kept. The user's words unchanged when you cannot tell.",
      },
      queries: {
        type: "array",
        items: { type: "string" },
        description: `Up to ${MAX_REWRITE_SEARCHES} web searches that would find this exact product's nutrition label.`,
      },
    },
    required: ["name", "queries"],
  },
};

export const SUGGEST_SYSTEM =
  "A web search for a food's nutrition label found no page about exactly that food. You see the food as the " +
  "user named it and the titles of the pages the search did return. Work out what the product is most likely " +
  "called where it is sold, from those titles and from what you know of the brand's range. People often use a " +
  "nickname the label never prints: a flavour called after a well known product of another company, a short " +
  "form of the brand, a misspelling, a size or pack word in place of the product line. Keep the user's brand " +
  "and the kind of product. Never swap to another brand, and never to a different product of the same brand " +
  "just because it came up: a different flavour or variant is a different product. Never add a size, weight, " +
  "protein amount or pack count the user did not say, even when a title carries one: a brand often sells the " +
  "same flavour in several sizes, and picking one for them guesses the very number they are logging. If you " +
  "cannot tell, keep the user's words as the name. " +
  "A dish can also go by a festival, family or regional name that recipe and nutrition pages rarely print. When " +
  "the titles show what that dish is, name it the way those pages do, by what it is made of and how it is cooked, " +
  "never as a plainer or differently cooked form of its main ingredient. " +
  "Then write up to two short searches for that exact product's nutrition facts.";

/** The forced call the caller sends to its model for a rewrite. */
export function suggestSearchPayload(model: string, item: WebFoodItem, seen: SeenResult[]): Record<string, unknown> {
  return {
    model,
    max_tokens: 400,
    system: SUGGEST_SYSTEM,
    tools: [SUGGEST_TOOL],
    tool_choice: { type: "tool", name: SUGGEST_TOOL.name },
    messages: [{
      role: "user",
      content: JSON.stringify({
        food: { name: item.name, brand: item.brand, ...readerFoodState(item) },
        results: seen.map((r) => ({ title: r.title, site: r.site })),
      }),
    }],
  };
}

/** The rewrite out of the model's response, or null. Shape only; cleanRewrite
 *  makes it safe. */
export function parseSuggestion(data: any): SearchRewrite | null {
  const block = (data?.content ?? []).find((b: any) => b?.type === "tool_use" && b?.name === SUGGEST_TOOL.name);
  const input = block?.input;
  if (!input || typeof input.name !== "string") return null;
  return { name: input.name, queries: Array.isArray(input.queries) ? input.queries.filter((q: unknown) => typeof q === "string") : [] };
}
