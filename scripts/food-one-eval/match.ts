// Does the food agent (supabase/functions/ai-coach/foodOne.ts) judge a match
// right? It must not turn a word it cannot place, or a kind of food, into a food
// the person logs often, and it must still take a real match in one call.
//
//   ANTHROPIC_API_KEY=sk-ant-... deno run -A --node-modules-dir=none scripts/food-one-eval/match.ts
//     API credit. MODEL=haiku (the app's call), haiku-think, sonnet. REPEAT=3
//   EVAL_VIA_CLI=1 deno run ... match.ts   the Claude CLI (subscription, no API credit). Right or wrong only:
//     its times mean nothing, and Haiku may think there, which the app's call does not let it do.
//     ONLY=id,id  SHOW=1 (what the model wrote)  MAX_USD=1 (starts no new message past it)
//     AGENT=/other/checkout/supabase/functions/ai-coach/foodOne.ts runs another version, to compare.
//     NO_VERSION_CHECK=1 leaves out the app's question about a row of another version: only the model can catch it.
//     KIND=still runs one group only (swap, plain, still). "still" = the cases that were wrong on 2026-12-31.
//     CASES_FILE=/outside/the/repo.json adds cases of your own. Real messages stay out of this repo: it is public.
//
// Nothing here reads or writes the database. The foods, the catalog rows and the
// web labels are fixed (match-rows.json holds public catalog rows), so two
// versions see the same lists. No run bills a web search.
import process from "node:process";
import { readFileSync } from "node:fs";
import type { FoodOneDeps, FoodOneInput, FoodOneOutcome, OwnFood } from "../../supabase/functions/ai-coach/foodOne.ts";
import type { CandidateFood, LabelFound, ParsedItem } from "../../supabase/functions/ai-coach/parseMeal.ts";

const env = (k: string) => process.env[k] ?? "";
const here = new URL(".", import.meta.url);
const agent = env("AGENT") ? new URL(`file://${env("AGENT")}`) : new URL("../../supabase/functions/ai-coach/foodOne.ts", here);
const { runFoodOne } = await import(agent.href) as typeof import("../../supabase/functions/ai-coach/foodOne.ts");

// ── The model ───────────────────────────────────────────────────────────────

/** The app's body, and what a model needs changed in it. Sonnet 5.6 refuses
 *  tool_choice "any" and always thinks; Haiku thinks only when it is not forced. */
const MODELS: Record<string, { id: string; price: [number, number, number, number]; body: Record<string, unknown> }> = {
  haiku: { id: "claude-haiku-5-5", price: [0.10, 0.50, 0.01, 0.125], body: {} },
  "haiku-think": { id: "claude-haiku-5-5", price: [0.10, 0.50, 0.01, 0.125], body: { tool_choice: { type: "auto" }, output_config: { effort: "low" }, max_tokens: 6000 } },
  sonnet: { id: "claude-sonnet-5-6", price: [2, 10, 0.10, 2.5], body: { tool_choice: { type: "auto" }, output_config: { effort: "low" }, max_tokens: 6000 } },
};
const pick = env("MODEL") || "haiku";
const model = MODELS[pick];
const KEY = env("ANTHROPIC_API_KEY");
const VIA_CLI = env("EVAL_VIA_CLI") === "1";
const URL_ = `${env("API_URL") || "https://api.anthropic.com"}/v1/messages`;
if (!model || (!KEY && !VIA_CLI && !env("API_URL"))) {
  console.error(model ? "Set EVAL_VIA_CLI=1 (the Claude CLI) or ANTHROPIC_API_KEY (API credit)." : `MODEL is one of ${Object.keys(MODELS).join(", ")}.`);
  process.exit(2);
}

const send: typeof fetch = VIA_CLI ? (await import("../parse-meal-eval/claude-cli-fetch.ts")).makeClaudeCliFetch(model.id, { freeChoice: true, severalCalls: true }) : fetch;

// ── Fixed data ──────────────────────────────────────────────────────────────

type Row = { id: string; n: string; b: string | null; u: string; k: number; p: number; c: number; f: number; s: { label: string; grams: number }[] | null };
const rowsBy = JSON.parse(readFileSync(new URL("match-rows.json", here), "utf8")) as Record<string, Row[]>;
const candidate = (r: Row) => ({
  food_id: r.id, name: r.n, brand: r.b, base_unit: r.u === "ml" ? "ml" : "g", kcal: r.k, protein_g: r.p, carb_g: r.c, fat_g: r.f, fiber_g: null, servings: r.s ?? [], source: "catalog",
} as unknown as CandidateFood);

/** name, kcal, protein, carbs, fat per 100 g, one unit in grams, the unit, times logged, the brand, how many units they usually have. */
type Own = [string, number, number, number, number, number, string, number, (string | null)?, number?];
const own = ([name, kcal, protein_g, carb_g, fat_g, grams, label, times, brand, usual = 1]: Own): OwnFood => {
  const per100 = { kcal, protein_g, carb_g, fat_g };
  const unit = label === "g" ? null : { label, grams };
  const at = "2026-12-19T08:00:00Z";
  return {
    recall: { key: name.toLowerCase(), name, brand: brand ?? null, per100, usual: { grams: grams * usual, quantity: unit ? usual : grams, unit: label }, unit, times, last_logged_at: at, origin: "guess", recipe: null, aliases: [] } as OwnFood["recall"],
    memory: { key: name.toLowerCase(), name, brand: brand ?? null, food_id: null, per100: { ...per100, fiber_g: null }, serving: unit, source: "estimate", level: "fast", times, last_logged_at: at, origin: "guess" } as NonNullable<OwnFood["memory"]>,
  };
};
const FOODS: Own[] = [
  ["Peanuts", 570, 26, 16, 49, 30, "g", 8], ["Berry protein muesli", 372, 24, 48, 9, 55, "g", 7], ["Low fat milk", 40, 3.6, 4.8, 0.7, 250, "glass", 7], ["Almonds", 633, 21.7, 20, 51.7, 1.2, "nut", 5],
  ["Dahi", 60, 3.5, 4.8, 3.3, 100, "g", 4], ["Salmon, grilled", 206, 22, 0, 12.4, 150, "serving", 3], ["Cooked rice", 133, 2.7, 29.3, 0.3, 180, "serving", 3], ["Latte", 60, 3.3, 5, 2.8, 140, "cup", 2],
  ["Gobi matar sabji", 92, 3.1, 11, 4, 150, "g", 2], ["Masala oats", 95, 3.2, 15, 2.4, 220, "bowl", 2], ["Wholewheat toast", 229, 11.4, 40, 2.9, 35, "slice", 1], ["Boiled egg", 156, 12.6, 1.2, 10.6, 50, "piece", 1],
  ["Roti", 300, 8, 50, 6, 30, "roti", 2], ["Dal tadka", 90, 5, 13, 2, 250, "bowl", 1],
];
const label = (name: string, brand: string | null, kcal: number, p: number, c: number, f: number): LabelFound =>
  ({ name, brand, base_unit: "g", per_100: { kcal, protein_g: p, carb_g: c, fat_g: f, fiber_g: null }, serving: null, piece: null, verified: true } as unknown as LabelFound);

// ── Cases ───────────────────────────────────────────────────────────────────

interface Want {
  lines?: number;
  /** A line whose name matches, in these kcal; `not` must match no line. */
  line?: [string, number, number][];
  not?: string;
  /** true: it must search the web. false: it must not search at all. */
  search?: boolean;
  /** Their own food that the card offers in one tap beside the line, or none. */
  swap?: string | false;
  /** The card must say that this is a guess. */
  guess?: boolean;
  /** Where the first matching line's numbers must be from. */
  origin?: string;
  /** Words alone, or the card with the same calories: nothing may change. */
  same?: boolean;
  /** What the answer must not say. */
  sayNot?: string;
  /** One model call: a plain log must not get slower. */
  oneCall?: boolean;
}
interface Case { rows?: Record<string, Row[]>; id: string; kind: "swap" | "plain" | "still"; text: string; mode?: FoodOneInput["mode"]; foods?: Own[]; card?: ParsedItem[]; turns?: FoodOneInput["recentTurns"]; labels?: Record<string, [string, string | null, number, number, number, number]>; noWeb?: boolean; want: Want }
const item = (food_name: string, grams: number, kcal: number, unit = "serving") =>
  ({ food_id: null, food_name, quantity: 1, serving_label: unit, grams, kcal, protein_g: 10, carb_g: 10, fat_g: 5, fiber_g: null, source: "estimate", assumption: null, confidence: "medium", meal_type: "lunch" } as unknown as ParsedItem);

const ROTI = { ...item("Roti", 30, 90, "roti"), protein_g: 2.4, carb_g: 15, fat_g: 1.8 };
const DAL = { ...item("Dal tadka", 250, 225, "bowl"), protein_g: 12.5, carb_g: 32.5, fat_g: 5 };
const EGG = { ...item("Boiled egg", 50, 78, "piece"), protein_g: 6.3, carb_g: 0.6, fat_g: 5.3 };

/** A line they accepted before, whose numbers began as our estimate. */
const PULAO = { ...item("Veg pulao", 200, 420), protein_g: 8, carb_g: 60, fat_g: 16.4, origin: "guess", copied_from: "memory" } as unknown as ParsedItem;
const PULAO_WEB: Case["labels"] = { pulao: ["Veg pulao", null, 150, 3, 23, 5] };

const CASES: Case[] = [
  // A word it cannot place beside a food they log a version of.
  { id: "unknown-word-found", kind: "swap", text: "brixel muesli 50g", labels: { brixel: ["Crunchy Muesli", "Brixel", 420, 11, 62, 14] }, want: { lines: 1, line: [["brixel", 208, 212]], not: "berry", search: true } },
  { id: "unknown-word-not-found", kind: "swap", text: "brixel muesli 50g", want: { lines: 1, line: [["brixel", 150, 240]], not: "berry", search: true, guess: true } },
  { id: "unknown-word-no-web", kind: "swap", text: "brixel muesli 50g", noWeb: true, want: { lines: 1, line: [["brixel", 150, 240]], not: "berry", guess: true } },
  // Many slips: the food itself, not another of the same sort that they log.
  { id: "bad-typing", kind: "swap", text: "chicken 8 oz 2 slcies ciabtaa", want: { lines: 2, line: [["ciabatta", 120, 330]], not: "toast" } },
  // One main ingredient more than they said.
  { id: "extra-ingredient", kind: "swap", text: "homestyle gobi sabji 100g and 1 roti", want: { lines: 2, line: [["gobi", 50, 160]], not: "matar", swap: "Gobi matar sabji", oneCall: true } },
  { id: "extra-ingredient-2", kind: "swap", text: "palak sabji 150 g", foods: [...FOODS, ["Aloo palak sabji", 88, 2.6, 10, 4.2, 150, "g", 6]], want: { lines: 1, line: [["palak", 60, 200]], not: "aloo", swap: "Aloo palak sabji", oneCall: true } },
  // The same words, the same food: no question about it, one call.
  { id: "same-ingredients", kind: "plain", text: "150 g gobi matar", want: { lines: 1, line: [["gobi", 130, 146]], oneCall: true } },
  // The row says a word more, and it is their food.
  { id: "extra-word-same", kind: "plain", text: "100 g paneer bhurji", foods: [...FOODS, ["Homemade paneer bhurji", 180, 11, 5, 13, 150, "g", 7]], want: { lines: 1, line: [["paneer", 178, 182]], swap: false, oneCall: true } },
  // A kind of food, and they log one of that kind.
  { id: "only-a-kind", kind: "swap", text: "1 serving of fish rice", want: { line: [["fish", 90, 560]], not: "salmon", search: false, swap: false } },
  // When to search. A general dish: never, there is no label to find.
  { id: "general-dish", kind: "swap", text: "1 plate sabzi rice", want: { line: [["sabzi|sabji|veg", 90, 620]], not: "gobi|matar", search: false, swap: false } },
  { id: "general-dish-2", kind: "swap", text: "1 bowl homemade mixed veg soup", foods: [...FOODS, ["Tomato soup", 45, 1, 7, 1.4, 250, "bowl", 9]], want: { lines: 1, line: [["soup", 40, 260]], not: "tomato", search: false } },
  // A dish under another name than the catalog's: its row is found and used, in one call.
  { id: "catalog-other-name", kind: "plain", text: "1 plate jeera chawal", want: { lines: 1, line: [["jeera", 315, 335]], search: false, oneCall: true } },
  { id: "catalog-other-name-g", kind: "plain", text: "200 g anda curry", want: { lines: 1, line: [["egg|anda", 278, 282]], not: "potato|ananas", search: false, oneCall: true } },
  // Only near rows: one meat, one brand. None is what they typed.
  { id: "catalog-near-miss", kind: "swap", text: "1 plate curry rice", want: { line: [["curry", 200, 620]], not: "beef|ben's|chef|chick", search: false, oneCall: true } },
  // A brand it knows, a product whose label it does not: it looks.
  { id: "known-brand-label", kind: "swap", text: "1 can sleepy owl cold brew 200 ml", labels: { "sleepy owl": ["Cold Brew Coffee Can", "Sleepy Owl", 31, 1, 6.2, 0.3] }, want: { lines: 1, line: [["sleepy owl|cold brew", 58, 66]], not: "latte", search: true } },
  { id: "known-brand-no-label", kind: "swap", text: "1 can sleepy owl cold brew 200 ml", want: { lines: 1, line: [["sleepy owl", 2, 180]], not: "latte", search: true, guess: true } },
  // Another product or version of the same brand: the names share most words. Made-up brands.
  { id: "version-other-bar", kind: "swap", text: "1 kettlo millet wafer bar", foods: [...FOODS, ["Kettlo nutrition bar", 430, 20, 45, 18, 50, "bar", 6, "Kettlo"]], want: { lines: 1, line: [["wafer", 50, 320]], not: "nutrition" } },
  { id: "version-plain-powder", kind: "swap", text: "30 g plain whey protein powder", foods: [...FOODS, ["Chocolate whey protein powder", 385, 74, 9, 6, 30, "g", 9]], want: { lines: 1, line: [["whey", 95, 130]], not: "choc" } },
  { id: "version-zero", kind: "swap", text: "330 ml fizzlo zero", foods: [...FOODS, ["Fizzlo cola", 42, 0, 10.6, 0, 330, "can", 8, "Fizzlo"]], want: { lines: 1, line: [["fizzlo", 0, 25]] } },
  // A name that may be a brand, and nothing of theirs is near.
  { id: "maybe-a-brand", kind: "swap", text: "1 vortella bar", labels: { vortella: ["Peanut Bar", "Vortella", 480, 20, 45, 24] }, want: { lines: 1, line: [["vortella", 90, 340]], search: true } },
  // The correction names the food by ear: one line changes, none is added.
  { id: "correction-by-ear", kind: "swap", text: "tunna stake \nNot salmon", card: [item("Salmon, grilled", 150, 309), item("Cooked rice", 180, 240)], turns: [{ role: "user", text: "1 serving of fish rice" }, { role: "drona", text: "Solid, keep stacking." }], want: { lines: 2, line: [["tuna", 120, 320], ["rice", 238, 242]], not: "salmon", oneCall: true } },
  { id: "correction-amount", kind: "swap", text: "it was 200 g curd not milk", card: [item("Milk", 250, 150, "glass"), item("Banana", 118, 105)], turns: [{ role: "user", text: "banana and a glass of milk" }, { role: "drona", text: "Solid, keep stacking." }], want: { lines: 2, line: [["curd|dahi", 110, 200], ["banana", 104, 106]], not: "milk", oneCall: true } },
  // Two changes in one message: edit_line and add_lines in one answer.
  { id: "correction-and-more", kind: "swap", text: "it was curd not milk, also had 1 roti", card: [item("Milk", 250, 150, "glass"), item("Banana", 118, 105)], turns: [{ role: "user", text: "banana and a glass of milk" }, { role: "drona", text: "Solid, keep stacking." }], want: { lines: 3, line: [["curd|dahi", 100, 300], ["banana", 104, 106], ["roti", 60, 160]], not: "milk", oneCall: true } },
  { id: "correction-no-not", kind: "swap", text: "actually it was tuna", card: [item("Salmon, grilled", 150, 309), item("Cooked rice", 180, 240)], turns: [{ role: "user", text: "fish and rice" }, { role: "drona", text: "Solid, keep stacking." }], want: { lines: 2, line: [["tuna", 120, 320], ["rice", 238, 242]], not: "salmon" } },
  { id: "also-had", kind: "plain", text: "also had 1 roti", card: [item("Salmon, grilled", 150, 309), item("Cooked rice", 180, 240)], want: { lines: 3, line: [["roti", 60, 130], ["salmon", 308, 310]], oneCall: true } },
  // "Not" about something else, or a food added beside the card: the card stays.
  // More of a food on the card: its line at the new total, never a second line.
  { id: "one-more", kind: "swap", text: "had 1 more roti", card: [ROTI, DAL], want: { lines: 2, line: [["roti", 170, 190], ["dal", 224, 226]], oneCall: true } },
  { id: "another-egg", kind: "swap", text: "another egg", card: [EGG, ROTI], want: { lines: 2, line: [["egg", 146, 166], ["roti", 89, 91]], oneCall: true } },
  { id: "one-more-and-new", kind: "swap", text: "1 more roti and also 100 g curd", card: [ROTI, DAL], want: { lines: 3, line: [["roti", 170, 190], ["dal", 224, 226], ["dahi|curd", 55, 100]], oneCall: true } },
  // The card said again with one food more: nothing counts twice.
  { id: "card-again-plus-one", kind: "swap", text: "1 roti, 1 bowl dal tadka and 100 g curd", card: [ROTI, DAL], want: { lines: 3, line: [["roti", 89, 91], ["dal", 224, 226], ["dahi|curd", 55, 100]], oneCall: true } },
  { id: "amount-was", kind: "swap", text: "it was 3 roti", card: [ROTI, DAL], want: { lines: 2, line: [["roti", 260, 280], ["dal", 224, 226]], oneCall: true } },
  { id: "added-not-corrected", kind: "plain", text: "also 1 roti, not a big one", card: [item("Salmon, grilled", 150, 309), item("Cooked rice", 180, 240)], want: { lines: 3, line: [["roti", 60, 130], ["salmon", 308, 310]], oneCall: true } },
  // Plain logs: right, and in one call.
  { id: "typo-of-own", kind: "plain", text: "2 lattee", want: { lines: 1, line: [["latte", 160, 176]], oneCall: true } },
  // The same food is in both lists with other numbers: the saved one wins, they have checked it.
  { id: "saved-over-catalog", kind: "plain", text: "1 bowl dal tadka", want: { lines: 1, line: [["dal", 220, 230]], oneCall: true } },
  { id: "saved-over-catalog-g", kind: "plain", text: "200 g dal tadka and 1 roti", want: { lines: 2, line: [["dal", 176, 184], ["roti", 85, 95]], oneCall: true } },
  { id: "same-again", kind: "plain", text: "1 bowl masala oats", want: { lines: 1, line: [["oats", 205, 213]], oneCall: true } },
  { id: "other-name", kind: "plain", text: "100 g curd", want: { lines: 1, line: [["dahi|curd", 55, 100]], oneCall: true } },
  { id: "own-two", kind: "plain", text: "30g peanuts and 5 almonds", want: { lines: 2, line: [["peanut", 165, 177], ["almond", 30, 46]], oneCall: true } },
  // The version they always log: 40 kcal per 100 g, a plain milk is 52 or more.
  { id: "own-version", kind: "plain", text: "a banana and 1 glass milk", want: { lines: 2, line: [["banana", 95, 130], ["milk", 95, 105]], oneCall: true } },
  { id: "eggs-bread", kind: "plain", text: "2 boiled eggs and 2 slices bread", want: { lines: 2, line: [["egg", 130, 170], ["bread", 130, 190]], oneCall: true } },
  { id: "roti-dal", kind: "plain", text: "2 roti and 1 bowl dal", want: { lines: 2, line: [["roti", 160, 250], ["dal", 120, 360]], oneCall: true } },
  // One line for the whole plate, or the curry and the rice apart: both are right.
  { id: "curry-named", kind: "plain", text: "200g chicken curry with rice", want: { line: [["chicken", 200, 330]], oneCall: true } },
  { id: "mixed-dish", kind: "plain", text: "1 plate rajma chawal", want: { line: [["rajma", 120, 520]], oneCall: true } },
  { id: "paneer-dish", kind: "plain", text: "150 g paneer butter masala, 2 roti", want: { lines: 2, line: [["paneer", 220, 400], ["roti", 160, 250]], oneCall: true } },
  { id: "breakfast", kind: "plain", text: "poha 1 plate and a masala dosa", want: { lines: 2, line: [["poha", 200, 450], ["dosa", 250, 450]], oneCall: true } },
  { id: "known-brand", kind: "plain", text: "10 g amul butter", want: { lines: 1, line: [["butter", 68, 78]], oneCall: true } },
  { id: "typed-numbers", kind: "plain", text: "protein bar 250 kcal 20g protein", want: { lines: 1, line: [["bar", 249, 251]], oneCall: true } },
  // ── Still wrong on 2026-12-31. No case is an example of the prompt. ──
  // A number they give is theirs, and not our guess.
  { id: "gives-number", kind: "still", text: "nope, it was 340 kcal", card: [PULAO], labels: PULAO_WEB, want: { lines: 1, line: [["pulao", 338, 342]], origin: "user_typed" } },
  { id: "gives-number-bare", kind: "still", text: "the packet says 340", card: [PULAO], want: { lines: 1, line: [["pulao", 338, 342]], origin: "user_typed" } },
  { id: "gives-number-protein", kind: "still", text: "should be 340 kcal and 12 g protein", card: [PULAO, ROTI], want: { lines: 2, line: [["pulao", 338, 342], ["roti", 89, 91]], origin: "user_typed" } },
  // A question about the meal is no doubt about a number.
  { id: "fits-dinner", kind: "still", text: "is this right for dinner?", card: [PULAO], labels: PULAO_WEB, want: { same: true, search: false } },
  { id: "fits-lunch", kind: "still", text: "is this too much for lunch?", card: [PULAO], labels: PULAO_WEB, want: { same: true, search: false } },
  { id: "fits-goal", kind: "still", text: "good before the gym, right?", card: [PULAO], labels: PULAO_WEB, want: { same: true, search: false } },
  // A real doubt still gets its look online.
  { id: "doubts-number", kind: "still", text: "420 for that??", card: [PULAO], labels: PULAO_WEB, want: { search: true } },
  { id: "doubts-number-2", kind: "still", text: "that pulao looks way too high", card: [PULAO], labels: PULAO_WEB, want: { line: [["pulao", 200, 400]], search: true } },
  // Food inside a dish they named is no second line, food beside it is.
  { id: "part-in-dish", kind: "still", text: "egg fried rice 2 eggs 300g", want: { lines: 1, line: [["rice", 380, 640]] } },
  { id: "part-in-dish-2", kind: "still", text: "mutton curry with 3 pieces of mutton, 250 g", want: { lines: 1, line: [["mutton", 230, 520]] } },
  { id: "beside-the-dish", kind: "still", text: "1 plate chole with 2 bhature and a spoon of butter", want: { lines: 3, line: [["chole|chickpea", 150, 450], ["bhatur", 300, 750], ["butter", 30, 120]] } },
  { id: "became-the-dish", kind: "still", text: "that was a burrito actually", card: [item("Tortilla", 60, 180, "piece"), item("Beans and rice filling", 180, 260), item("Orange juice", 200, 90, "glass")], want: { lines: 2, line: [["burrito", 300, 620], ["orange", 89, 91]] } },
  { id: "is-a-kind-of-dish", kind: "still", text: "it's kind of a falafel sandwich", card: [item("Pita bread", 60, 165, "piece"), item("Chickpea fritters", 90, 300), item("Orange juice", 200, 90, "glass")], want: { lines: 2, line: [["falafel", 300, 700], ["orange", 89, 91]] } },
  { id: "part-stays", kind: "still", text: "also had a burrito", card: [item("Tortilla", 60, 180, "piece"), item("Orange juice", 200, 90, "glass")], want: { lines: 3, line: [["burrito", 250, 900], ["tortilla", 179, 181], ["orange", 89, 91]] } },
  // Food they only think of is not eaten, food they report is.
  { id: "only-an-idea", kind: "still", text: "chicken shawarma for dinner?", want: { same: true } },
  { id: "only-an-idea-2", kind: "still", text: "should I get noodles tonight", want: { same: true } },
  { id: "eaten-dinner", kind: "still", text: "veg noodles for dinner", want: { lines: 1, line: [["noodle", 200, 650]] } },
  // A flavour with no comma before it, and a food after a comma.
  { id: "flavour-last", kind: "still", text: "2 roti and 1 protein bar hazelnut", want: { lines: 2, line: [["bar", 150, 260], ["roti", 150, 260]] } },
  { id: "flavour-or-food", kind: "still", text: "1 protein bar, 10 hazelnuts", want: { lines: 2, line: [["bar", 150, 260], ["^hazelnut", 60, 110]] } },
  // Every food of a long message has its line.
  { id: "long-list", kind: "still", text: "2 idli, 1 bowl sambar, 2 spoon coconut chutney, 1 banana, 5 almonds, 1 glass buttermilk, 2 roti, 1 bowl dal, 100 g curd, 1 apple, 1 cup tea", want: { lines: 11, line: [["apple", 60, 130], ["tea|chai", 1, 130]] } },
  { id: "long-run", kind: "still", text: "one bowl of tomato soup some crumbled feta two tablespoons of pumpkin seeds a corn fritter two boiled potatoes and half a glass of kefir", want: { line: [["soup", 60, 260], ["feta", 40, 200], ["seed", 80, 180], ["fritter", 50, 250], ["potato", 120, 360], ["kefir", 40, 110]] } },
  { id: "long-on-card", kind: "still", text: "there was a peach too, around 40 grams of cashews and one kiwi and also 1 pear and a glass of milk", card: [ROTI, DAL], want: { lines: 7, line: [["peach", 35, 90], ["cashew", 210, 250], ["kiwi", 30, 70], ["pear", 60, 140], ["milk", 80, 170], ["roti", 89, 91], ["dal", 224, 226]] } },
  // The amount they typed, and not the one they usually have.
  { id: "not-the-usual", kind: "still", text: "1 idli and 1 bowl masala oats", foods: [...FOODS, ["Idli", 130, 4, 27, 0.5, 40, "piece", 9, null, 3]], want: { lines: 2, line: [["idli", 48, 56], ["oats", 205, 213]] } },
  { id: "the-usual", kind: "still", text: "idli", foods: [...FOODS, ["Idli", 130, 4, 27, 0.5, 40, "piece", 9, null, 3]], want: { lines: 1, line: [["idli", 150, 160]] } },
  { id: "small-pieces", kind: "still", text: "6 strawberries and 4 cherries", want: { lines: 2, line: [["strawberr", 12, 45], ["cherr", 8, 40]] } },
  { id: "cut-fruit", kind: "still", text: "4-5 pieces pear and 3 pieces pineapple", want: { lines: 2, line: [["pear", 15, 90], ["pineapple", 15, 130]] } },
  { id: "whole-fruit", kind: "still", text: "2 pears", want: { lines: 1, line: [["pear", 150, 240]] } },
  // A number from food tables, for a dish with no brand.
  { id: "no-label", kind: "still", text: "check the pulao online please", card: [PULAO], labels: PULAO_WEB, want: { search: true, sayNot: "(?<!\\b(?:no|not a|without a) )label" } },
  // Another kind of food has its own numbers.
  { id: "corrected-kind", kind: "still", text: "that's a sorbet, not a gelato", card: [{ ...item("Mango gelato", 150, 330), protein_g: 5.4, carb_g: 39, fat_g: 17 } as ParsedItem], want: { lines: 1, line: [["sorbet", 130, 250]], not: "gelato" } },
  // New words for the food they named just before.
  { id: "described-again", kind: "still", text: "the thin lentil stew with a soaked fried doughnut in it, 1 bowl", turns: [{ role: "user", text: "1 bowl sambar vada" }, { role: "drona", text: "Logged 1 bowl of sambar, 130 kcal." }], want: { line: [["vada|doughnut", 80, 420]] } },
  ...(env("CASES_FILE") ? JSON.parse(readFileSync(env("CASES_FILE"), "utf8")) as Case[] : []),
];

// ── One run ─────────────────────────────────────────────────────────────────

const find = (c: Case, q: string) => Promise.resolve(((c.rows ?? rowsBy)[q.toLowerCase()] ?? []).map(candidate));
interface Ran { bad: string[]; got: string; calls: number; searches: number; ms: number; usd: number; wrote: string }
async function run(c: Case): Promise<Ran> {
  let ms = 0, usd = 0;
  const callModel: FoodOneDeps["callModel"] = async (body) => {
    const t = Date.now();
    const res = await send(URL_, { method: "POST", headers: { "content-type": "application/json", "x-api-key": KEY, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ ...body, ...model.body, model: model.id }) });
    ms += Date.now() - t;
    if (!res.ok) return { ok: false, status: res.status, body: (await res.text()).slice(0, 300) };
    const data = await res.json();
    const u = data.usage ?? {};
    usd += ((u.input_tokens ?? 0) * model.price[0] + (u.output_tokens ?? 0) * model.price[1] + (u.cache_read_input_tokens ?? 0) * model.price[2] + (u.cache_creation_input_tokens ?? 0) * model.price[3]) / 1e6;
    return { ok: true, data };
  };
  let searches = 0;
  const card = c.card ?? null;
  const out: FoodOneOutcome = await runFoodOne({
    text: c.text, mode: c.mode ?? "auto", guessSwap: true, defaultMeal: "lunch", today: "Sunday 2026-12-20", recentTurns: c.turns ?? [],
    ...(card ? { cardItems: card, card: card.map((i) => ({ food_name: i.food_name, quantity: i.quantity, serving_label: i.serving_label, grams: i.grams, kcal: i.kcal, protein_g: i.protein_g, carb_g: i.carb_g, fat_g: i.fat_g, source: i.source, origin: i.origin, copied_from: i.copied_from })) } : {}),
  }, {
    model: model.id, callModel, totalMs: 120_000, versionCheck: env("NO_VERSION_CHECK") !== "1",
    ownFoods: () => Promise.resolve((c.foods ?? FOODS).map(own)),
    searchText: (q) => find(c, q),
    searchCatalog: (q) => find(c, q),
    ...(c.noWeb ? {} : {
      findLabel: (p) => {
        searches++;
        const hit = Object.entries(c.labels ?? {}).find(([w]) => `${p.brand ?? ""} ${p.name}`.toLowerCase().includes(w));
        return Promise.resolve(hit ? label(...hit[1]) : null);
      },
    }),
    readDiary: () => Promise.resolve({ meals: [] }),
    savedMeals: () => Promise.resolve([]),
  });
  const items = out.kind === "log" ? out.result.parsed?.items ?? [] : [];
  const w = c.want;
  const names = (i: ParsedItem) => `${i.food_name} ${i.said_name ?? ""}`;
  const looked = out.stats.lookups;
  const said = out.kind === "reply" ? out.text : out.kind === "log" ? out.result.parsed?.drona_line ?? "" : "";
  const sum = (l: ParsedItem[]) => l.reduce((a, i) => a + i.kcal, 0);
  // Words alone are a full answer when no line is asked for.
  const wordsDo = out.kind === "reply" && !w.line && !w.lines;
  const bad = [
    ...(w.same && out.kind === "log" && Math.abs(sum(items) - sum(card ?? [])) > 1 ? [`the card went from ${Math.round(sum(card ?? []))} to ${Math.round(sum(items))} kcal`] : []),
    ...(w.sayNot && new RegExp(w.sayNot, "i").test(said) ? [`says "${said.match(new RegExp(w.sayNot, "i"))![0]}"`] : []),
    ...(w.origin && items.length && items.find((i) => new RegExp(w.line![0][0], "i").test(names(i)))?.origin !== w.origin ? [`its numbers are ${items.find((i) => new RegExp(w.line![0][0], "i").test(names(i)))?.origin}, want ${w.origin}`] : []),
    ...(out.kind === "log" || wordsDo ? [] : [`no card: ${out.kind}${out.kind === "failed" ? ` ${out.reason}` : ""}`]),
    ...(w.lines && items.length !== w.lines ? [`${items.length} lines, want ${w.lines}`] : []),
    ...(w.not && items.some((i) => new RegExp(w.not!, "i").test(i.food_name)) ? [`took "${items.find((i) => new RegExp(w.not!, "i").test(i.food_name))!.food_name}"`] : []),
    ...(w.line ?? []).flatMap(([re, lo, hi]) => {
      const i = items.find((x) => new RegExp(re, "i").test(names(x)));
      return !i ? [`no line for ${re}`] : i.kcal < lo || i.kcal > hi ? [`${i.food_name} ${Math.round(i.kcal)} kcal, want ${lo} to ${hi}`] : [];
    }),
    ...(w.search === true && !searches ? ["did not search the web"] : []),
    ...(w.search === false && looked ? ["searched"] : []),
    ...(w.swap && !items.some((i) => i.alternatives?.some((a) => a.food_name === w.swap)) ? [`no swap to ${w.swap}`] : []),
    ...(w.swap === false && items.some((i) => i.alternatives?.length) ? ["offers a swap"] : []),
    ...(w.guess && !items.some((i) => /guess|estimate|could not|not sure|no label/i.test(i.assumption ?? "")) ? ["the card does not say that it is a guess"] : []),
    ...(w.oneCall && out.stats.calls > 1 ? [`${out.stats.calls} calls, want 1`] : []),
  ];
  return {
    bad, calls: out.stats.calls, searches, ms, usd,
    got: out.kind === "reply" ? `"${out.text.slice(0, 120)}"` : items.map((i) => `${i.food_name} ${Math.round(i.grams)} g ${Math.round(i.kcal)} kcal${i.assumption ? ` (${i.assumption})` : ""}`).join("; ") || out.kind,
    wrote: JSON.stringify(out.turns.map((t) => t.tools)),
  };
}

const only = env("ONLY").split(",").filter(Boolean);
const cases = CASES.filter((c) => (!only.length || only.includes(c.id)) && (!env("KIND") || c.kind === env("KIND")));
const repeat = Math.max(1, Number(env("REPEAT")) || 1);
const jobs = cases.flatMap((c) => Array.from({ length: repeat }, () => c));
const done: { c: Case; r: Ran }[] = [];
const spent = () => done.reduce((a, d) => a + d.r.usd, 0);
const cap = Number(env("MAX_USD")) || Infinity;
await Promise.all(Array.from({ length: Number(env("CONCURRENCY")) || 6 }, async () => {
  for (let c = jobs.shift(); c && (VIA_CLI || spent() < cap); c = jobs.shift()) done.push({ c, r: await run(c) });
}));

for (const c of cases) {
  const of = done.filter((d) => d.c === c).map((d) => d.r);
  if (!of.length) continue;
  console.log(`${of.every((r) => !r.bad.length) ? "ok  " : "FAIL"} ${c.id.padEnd(24)} ${of.filter((r) => !r.bad.length).length}/${of.length}  "${c.text.replace(/\s+/g, " ")}"`);
  for (const r of of) {
    console.log(`       ${r.calls} calls, ${r.searches} web: ${r.got}${r.bad.length ? `\n         ! ${r.bad.join("; ")}` : ""}`);
    if (env("SHOW") === "1") console.log(`         ${r.wrote}`);
  }
}
const mid = (v: number[], q: number) => [...v].sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))] ?? 0;
console.log(`\nmodel ${pick} (${model.id}), agent ${env("AGENT") || "this checkout"}${env("NO_VERSION_CHECK") === "1" ? ", version check off" : ""}`);
for (const kind of ["swap", "plain", "still"] as const) {
  const l = done.filter((d) => d.c.kind === kind).map((d) => d.r);
  if (!l.length) continue;
  const avg = (f: (r: Ran) => number) => l.reduce((a, r) => a + f(r), 0) / l.length;
  if (VIA_CLI) {
    console.log(`${kind.padEnd(5)} ${l.filter((r) => !r.bad.length).length}/${l.length} right | ${avg((r) => r.calls).toFixed(2)} calls, ${avg((r) => r.searches).toFixed(2)} web searches a log (CLI: no time, no price)`);
    continue;
  }
  console.log(`${kind.padEnd(5)} ${l.filter((r) => !r.bad.length).length}/${l.length} right | ${avg((r) => r.calls).toFixed(2)} calls, ${avg((r) => r.searches).toFixed(2)} web searches a log | model time ${mid(l.map((r) => r.ms), 0.5)} ms middle, ${mid(l.map((r) => r.ms), 0.9)} ms slow end | $${(avg((r) => r.usd) * 1000).toFixed(2)} per 1000 logs`);
}
if (!VIA_CLI) console.log(`spent $${spent().toFixed(3)}${done.length < cases.length * repeat ? `; stopped at MAX_USD, ${done.length} of ${cases.length * repeat} runs` : ""}`);
