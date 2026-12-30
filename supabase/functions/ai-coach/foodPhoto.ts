// Photo food logging (FOOD_PHOTO).
//
// The food box can send one or two photos with an optional note. ONE vision
// call reads them into a list of foods and weights. Code then turns that list
// into the words the text pipeline already reads, with each weight as a typed
// weight ("grilled chicken breast (~150 g)", statedNumbers.ts readTypedWeight).
// From there it is an ordinary food message: the catalog supplies calories and
// macros, Quick and Precise both work, threads record it, and "the rice was
// one cup" corrects it like any other card.
//
// WHY THIS SHAPE (research read 2026-11-28, sources in the PR):
// - The model names foods and weights and never states calories for a plate.
//   Recognition errors cascade when the model also prices the food; a database
//   lookup after itemising is what the accurate trackers do.
// - The user's note is the biggest accuracy lever (dish mass most of all), so
//   the note is ground truth and overrides the picture, in the prompt AND in
//   code (assumedFats reads the note itself).
// - Hidden cooking fat is the main systematic miss. A fried or curry-style
//   dish with no fat in the note gets ONE assumed line the user can remove,
//   the same "assume it, show it, ask once" rule as recipe.ts.
// - A packaged label is copied as printed. A field that could not be read is
//   left out and flagged. It is never written as 0.
//
// The request is a shape every current model takes, so the model can be
// switched by measurement (FOOD_PHOTO_MODEL): structured output through
// output_config.format, no forced tool_choice (Sonnet rejects it), no
// thinking or sampling fields.
//
// The base64 never leaves this file except inside the model request: not in a
// log line, not in an error, not on a trace.
//
// No Deno globals and no IO except the injected fetch in readFoodPhoto.

import { thinkingRoom } from "../_shared/sonnet.ts";
import { assumedAmount } from "./recipe.ts";
import { geminiBackoff, type GeminiBackoff, type GeminiGate, photoTokenEstimate } from "./geminiBudget.ts";

// ── The flag, the capability, the model ─────────────────────────────────────

export type FoodPhotoMode = "off" | "on";

/** FOOD_PHOTO: anything but "on" is off. */
export function parseFoodPhotoMode(raw: string | undefined): FoodPhotoMode {
  return raw?.trim().toLowerCase() === "on" ? "on" : "off";
}

/** FOOD_PHOTO_ONE: a photo message is answered by the one food agent
 *  (foodOne.ts), like a typed one. On by default; "off" sends photos back to
 *  the parse, with no deploy. */
export function photoOneOn(raw: string | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() !== "off";
}

/** FOOD_PHOTO_WEB: look a photo's branded foods up on the web. On by default;
 *  "off" stops it. */
export function photoWebOn(raw: string | undefined): boolean {
  return (raw ?? "").trim().toLowerCase() !== "off";
}

/** The mode a photo meal is parsed in. Quick never looks anything up, so a
 *  packet in a photo got a guess. A photo sent in Quick runs as Auto: plain
 *  foods stay estimates, a branded one is looked up. Pro only, and only where
 *  Auto itself is on. Every other mode stays as it was. */
export function photoParseMode<M extends string | null>(
  mode: M,
  on: { web: boolean; auto: boolean; freeTier: boolean },
): M | "auto" {
  return mode === "fast" && on.web && on.auto && !on.freeTier ? "auto" : mode;
}

/** What a build sends in `supports` to say it has the camera step. A build
 *  without it never sends `images`, and is never served a photo answer. */
export const CLIENT_CAP_FOOD_PHOTO = "food_photo";

/** The models the photo read may run on (FOOD_PHOTO_MODEL). Every one gets
 *  the same instructions, images and JSON form; scripts/food-photo-eval
 *  compares them on weighed dishes. */
export const FOOD_PHOTO_MODELS = ["gemini-3.1-flash-lite", "claude-haiku-5-5", "claude-sonnet-5-6"] as const;
/** Gemini 3.1 Flash-Lite (owner decision 2026-11-28). On 40 weighed
 *  Nutrition5k dishes it read weight with a 15% median error against Haiku's
 *  36%, end-to-end calories 25% against 37%, at the same $0.0012 per photo
 *  and in under half the time. */
export const FOOD_PHOTO_DEFAULT_MODEL: string = "gemini-3.1-flash-lite";
/** Reads the photo when Gemini fails or has no key. */
export const FOOD_PHOTO_FALLBACK_MODEL = "claude-haiku-5-5";

/** FOOD_PHOTO_MODEL: a listed model, else the default. */
export function foodPhotoModel(raw: string | undefined): string {
  const want = raw?.trim();
  return want && (FOOD_PHOTO_MODELS as readonly string[]).includes(want) ? want : FOOD_PHOTO_DEFAULT_MODEL;
}

// ── The request gate ────────────────────────────────────────────────────────

export const FOOD_PHOTO_MAX_IMAGES = 2;
/** Per image, decoded. The app sends about 0.3 to 0.6 MB (1568 px long edge,
 *  JPEG quality 80); this leaves room for a detailed photo and keeps the
 *  whole request (two images as base64) under about 5.5 MB. */
export const FOOD_PHOTO_MAX_BYTES = 2_000_000;
/** Same cap as a typed food message (parseMeal.ts USER_TEXT_MAX_CHARS). */
const NOTE_MAX_CHARS = 2000;

export type PhotoMediaType = "image/jpeg" | "image/png" | "image/webp";
const MEDIA_TYPES = new Set<string>(["image/jpeg", "image/png", "image/webp"]);

/** A real-world scale for one image, measured on the phone by a depth
 *  sensor (LiDAR): how far the camera was from the food, and how much the
 *  whole photo spans at that distance. Whole centimetres. */
export interface PhotoScale {
  distance_cm: number;
  long_cm?: number;
  short_cm?: number;
}

export interface PhotoImage {
  media_type: PhotoMediaType;
  /** Base64, no data: prefix. */
  data: string;
  bytes: number;
  scale?: PhotoScale;
}

/** A measure the app sent, or undefined when it is not a real photo's: it is
 *  a hint, so a bad one is dropped and the photo is still read. */
function readScale(raw: unknown): PhotoScale | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  const within = (v: unknown, lo: number, hi: number) =>
    typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? Math.round(v) : null;
  const distance = within(o.distance_cm, 10, 200);
  if (distance === null) return undefined;
  const long = within(o.long_cm, 5, 400);
  const short = within(o.short_cm, 5, 400);
  return long !== null && short !== null && long >= short
    ? { distance_cm: distance, long_cm: long, short_cm: short }
    : { distance_cm: distance };
}

export type PhotoGate =
  /** No images: exactly today's request. */
  | { kind: "none" }
  /** Images, but the flag is off or the client did not claim the capability. */
  | { kind: "unavailable" }
  | { kind: "bad"; error: "too_many_images" | "image_type" | "image_data" | "image_too_large" }
  | { kind: "photo"; images: PhotoImage[]; note: string };

/** The first bytes of the image, to check the type it claims. */
function sniff(b64: string): PhotoMediaType | null {
  let head: string;
  try {
    head = atob(b64.slice(0, 16));
  } catch {
    return null;
  }
  const c = (i: number) => head.charCodeAt(i);
  if (c(0) === 0xff && c(1) === 0xd8 && c(2) === 0xff) return "image/jpeg";
  if (c(0) === 0x89 && head.slice(1, 4) === "PNG") return "image/png";
  if (head.slice(0, 4) === "RIFF" && head.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** Read `images` off a parse_meal body. Never throws. */
export function readPhotoRequest(body: Record<string, unknown>, opts: { mode: FoodPhotoMode }): PhotoGate {
  const raw = body?.images;
  if (!Array.isArray(raw) || raw.length === 0) return { kind: "none" };
  const claims = Array.isArray(body.supports) && (body.supports as unknown[]).includes(CLIENT_CAP_FOOD_PHOTO);
  if (opts.mode !== "on" || !claims) return { kind: "unavailable" };
  if (raw.length > FOOD_PHOTO_MAX_IMAGES) return { kind: "bad", error: "too_many_images" };
  const images: PhotoImage[] = [];
  for (const r of raw) {
    const o = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    if (typeof o.media_type !== "string" || !MEDIA_TYPES.has(o.media_type)) return { kind: "bad", error: "image_type" };
    const data = o.data;
    if (typeof data !== "string" || data.length < 16 || data.length % 4 !== 0) return { kind: "bad", error: "image_data" };
    const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
    const bytes = (data.length / 4) * 3 - pad;
    if (bytes > FOOD_PHOTO_MAX_BYTES) return { kind: "bad", error: "image_too_large" };
    if (!BASE64.test(data)) return { kind: "bad", error: "image_data" };
    if (sniff(data) !== o.media_type) return { kind: "bad", error: "image_type" };
    const scale = readScale(o.scale);
    images.push({ media_type: o.media_type as PhotoMediaType, data, bytes, ...(scale ? { scale } : {}) });
  }
  const note = typeof body.text === "string" ? body.text.trim().slice(0, NOTE_MAX_CHARS) : "";
  return { kind: "photo", images, note };
}

/**
 * What the server answers before any model call and before a parse slot is
 * spent, or null to go on. No images: null, so every other request is exactly
 * today's. These refusals cost no parse slot; a photo that passes here and
 * then fails to read DOES spend one, like any parse that fails. Flag off (or a
 * client that did not claim the camera step): a plain reply, since the photo
 * is not the user's mistake. A photo beside a card
 * under review is refused: the app opens the camera only with no card, and
 * marking a correction's kept lines as photo reads would be wrong.
 */
export function photoRefusal(
  gate: PhotoGate,
  ctx: { cardLines: number },
): { status: number; body: Record<string, unknown> } | null {
  if (gate.kind === "none") return null;
  if (gate.kind === "unavailable") {
    return {
      status: 200,
      body: {
        parsed: null,
        declined: { message: "I can't read photos on your account yet. Type what you ate and I'll log it." },
        proposal: null,
      },
    };
  }
  if (gate.kind === "bad") return { status: 400, body: { error: gate.error } };
  if (ctx.cardLines > 0) {
    return {
      status: 200,
      body: { parsed: null, declined: { message: "Add or clear the meal on screen first, then send the photo." }, proposal: null },
    };
  }
  return null;
}

// ── What the model returns ──────────────────────────────────────────────────

/** menu: food is listed, but not what was eaten (a menu, a price board, a
 *  grocery bill, a recipe). order: a bill or an app's order of a meal. */
export type PhotoKind = "plate" | "label" | "menu" | "order" | "not_food" | "unclear";
const PHOTO_KINDS: PhotoKind[] = ["plate", "label", "menu", "order", "not_food", "unclear"];
type Meal = "breakfast" | "lunch" | "dinner" | "snack";
type Confidence = "high" | "medium" | "low";
export type HiddenName = "oil" | "ghee" | "butter" | "dressing" | "sugar" | "cream" | "mayonnaise";
const HIDDEN_NAMES: HiddenName[] = ["oil", "ghee", "butter", "dressing", "sugar", "cream", "mayonnaise"];
const COOKING_FATS = new Set<HiddenName>(["oil", "ghee", "butter"]);
export type UnreadField = "calories" | "protein" | "carbs" | "fat";

export interface PhotoLabel {
  basis: "per_100g" | "per_100ml" | "per_serving";
  serving_g: number | null;
  kcal: number | null;
  protein_g: number | null;
  carb_g: number | null;
  fat_g: number | null;
  fiber_g: number | null;
  /** The fields that could not be read, in a fixed order. Fiber is not one:
   *  many labels do not print it. */
  unread: UnreadField[];
}

export interface PhotoItem {
  name: string;
  brand: string | null;
  method: string | null;
  count: number | null;
  unit: string | null;
  grams: { low: number; best: number; high: number } | null;
  /** Where the weight came from. `note`: the user gave it, so it is not an
   *  estimate. */
  grams_from: "note" | "photo" | "label";
  scale_cue: string | null;
  confidence: Confidence;
  hidden: { name: HiddenName; in_note: boolean }[];
  /** A packaged product, also when it stands beside a plate of food. */
  packed: boolean;
  /** Printed values. Only ever set on a packaged product. */
  label: PhotoLabel | null;
}

export interface PhotoRead {
  kind: PhotoKind;
  meal: Meal | null;
  items: PhotoItem[];
  question: string | null;
}

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const obj = (properties: Record<string, unknown>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

/** The structured output form. A plate item has no field for calories or
 *  macros on purpose: printed values live only under `label`. */
export const PHOTO_READ_SCHEMA: Record<string, unknown> = obj({
  kind: {
    type: "string",
    enum: PHOTO_KINDS,
    description: "plate: prepared or served food or drink, also with a package beside it. label: only packaged products, from any side, with or without a nutrition table. menu: food listed, but not what was eaten. order: a bill or an app's order of a meal. not_food: nothing to log. unclear: too dark, blurred or cropped to read.",
  },
  meal: nullable({ type: "string", enum: ["breakfast", "lunch", "dinner", "snack"], description: "Only when the note names the meal." }),
  items: {
    type: "array",
    items: obj({
      name: { type: "string", description: "The food as a person would search for it in a food database. Not a description of the picture." },
      brand: nullable({ type: "string", description: "Only when printed on a package or given in the note." }),
      method: nullable({ type: "string", description: "Cooking method in one word when it matters: grilled, fried, boiled, steamed, sauteed, roasted, baked, raw." }),
      count: nullable({ type: "number", description: "For countable food: how many (2 rotis is 2)." }),
      unit: nullable({ type: "string", description: "The counted unit: piece, slice, bowl, cup, glass." }),
      grams: nullable(obj({
        low: { type: "number" },
        best: { type: "number" },
        high: { type: "number" },
      })),
      grams_from: { type: "string", enum: ["note", "photo", "label"], description: "note: the note gave the amount. photo: estimated from the picture. label: a printed serving." },
      scale_cue: nullable({ type: "string", description: "The visible object the weight was judged against, or null when there was none." }),
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      hidden: {
        type: "array",
        description: "Fat or sugar likely added that the camera cannot see and the name does not already cover.",
        items: obj({
          name: { type: "string", enum: HIDDEN_NAMES },
          in_note: { type: "boolean", description: "True when the note names it, gives its amount, or says there was none." },
        }),
      },
      packed: { type: "boolean", description: "True for a packaged product in the picture, false for prepared or served food and for a line of text." },
      label: nullable(obj({
        basis: { type: "string", enum: ["per_100g", "per_100ml", "per_serving"] },
        serving_g: nullable({ type: "number", description: "The printed serving weight in grams." }),
        kcal: nullable({ type: "number" }),
        protein_g: nullable({ type: "number" }),
        carb_g: nullable({ type: "number" }),
        fat_g: nullable({ type: "number" }),
        fiber_g: nullable({ type: "number" }),
        unread: { type: "array", items: { type: "string", enum: ["calories", "protein", "carbs", "fat"] }, description: "Printed fields you could not read." },
      })),
    }),
  },
  question: nullable({ type: "string", description: "One short question, only when its answer would change the log a lot and the note does not give it." }),
});

export const PHOTO_SYSTEM = `You read food photos for a calorie tracking app. A person photographed what they ate and may have added a note. Your reading becomes a food log that the person checks and corrects, and a nutrition database supplies the calories afterwards. So your job is to say what the food is and how much of it there is, as accurately as the picture and the note allow. Do not estimate calories or macros for a plate of food: the database does that from your names and weights, and a number from you would only get in its way.

The note is the truth. The person knows what they cooked and ate; the camera does not. When the note and the picture disagree, follow the note: its food names, its amounts, its cooking method, and what was or was not eaten ("ate half", "no rice", "left the bread"). Put every food the note names into items even when you cannot see it, and leave out anything the note says was not eaten. For each weight say where it came from: note, photo, or label.

First decide what the picture is:
- plate: prepared or served food or drink. It stays a plate when a package stands beside the food.
- label: only packaged products, from any side. The nutrition table may be in the picture or not: the front of a pack is a label too, never unclear.
- menu: text that lists food but does not say what the person ate: a restaurant menu, a price board, a grocery bill, a recipe.
- order: text that says which dishes were bought as a meal: a restaurant bill, or a food app's order or cart.
- not_food: nothing edible to log.
- unclear: there may be food, but the picture is too dark, blurred or cropped to read.
Two images show the same meal from a second angle, or a product and its label. Read them together and list each food once. When one shows the food itself and the other a menu or a bill, it is a plate: the text gives the name, the food gives the amount.

For a plate:
- One item per distinct food. Name it the way a person would search a food database, specific enough to find the right entry ("grilled chicken breast", "dal tadka", "steamed basmati rice"). Sauces, chutneys, dressings and drinks are items too.
- Give the weight in grams of the portion as served: your best estimate, with a low and a high you would be surprised to see broken. Judge it against something you can actually see whose size you know: a fork or spoon, a hand, the plate or bowl, a can, an egg, a slice of bread. Name the cue you used. With no cue, say so and widen the range. A second angle helps with depth; use it. When an image comes with a measured scale (how far the camera was, and the real width and height the whole photo spans), size the plate and the food from that first: it is a measurement, and it is better than any cue you can see.
- When the food is countable (2 rotis, 3 eggs, 1 slice), give the count and the unit as well as the total weight.
- Confidence covers both what the food is and how much there is.
- Hidden additions: food is often cooked or finished with fat or sugar the camera cannot see. For each item list what was likely added that its name does not already cover: oil, ghee or butter for fried, sauteed, tempered or curry-style dishes; butter or ghee on breads; dressing on salad; sugar in drinks; cream; mayonnaise. For each one say whether the note already covers it, meaning the note names it, gives its amount, or says there was none. List nothing for plainly boiled, steamed, raw or packaged food.

For a label, and for each package beside a plate of food (set packed to true for these, and to false for everything else):
- Copy the printed values exactly as printed. If you cannot read a value, leave it null and list it in unread. Never write 0 for a value you could not read; write 0 only where the label prints 0.
- Give the basis the label prints (per 100 g, per 100 ml, or per serving) and the printed serving weight when there is one. Prefer the per 100 g column when both are printed.
- The amount eaten comes from the note. If the note gives none, leave the weight null.
- Name and brand as printed, with the flavour or variety: the app looks the product up by them when the numbers are missing.
- When no nutrition table is in the picture, set label to null. Never fill in numbers you know from elsewhere.

For a menu:
- List only the dishes the note says they had. With no note, or a note that names none, leave items empty. Never list the whole menu.

For an order:
- One item per dish or drink, named as a person would search for it: spell out short forms, and leave out prices, codes, taxes, fees, tips and anything that is not food. When the note says which of them they had, list only those.
- Give the printed count. Give a weight only when it is printed (grams_from label) or in the note; otherwise leave it null.
- Give a brand only for a packaged product or a large chain that publishes its nutrition numbers, not for a local restaurant.

If one thing you cannot tell would change the log a lot (paneer or tofu, regular or diet, how much of a shared dish was theirs) and the note does not answer it, ask one short question. Otherwise leave the question null.`;

/** The model request. Images first, labelled when there are two, the note
 *  last (vision guide: image before text). */
export function buildPhotoPayload(
  images: PhotoImage[],
  note: string,
  model: string,
  opts: { effort?: "low" | "medium" | "high"; maxTokens?: number } = {},
): Record<string, unknown> {
  const content: Record<string, unknown>[] = [];
  images.forEach((img, i) => {
    if (images.length > 1) content.push({ type: "text", text: `Image ${i + 1}:` });
    content.push({ type: "image", source: { type: "base64", media_type: img.media_type, data: img.data } });
    if (img.scale) {
      const s = img.scale;
      content.push({
        type: "text",
        text: `Measured by the phone's depth sensor for this image: the camera was about ${s.distance_cm} cm from the food` +
          (s.long_cm && s.short_cm ? `, and the whole photo spans about ${s.long_cm} cm by ${s.short_cm} cm at that distance.` : "."),
      });
    }
  });
  content.push({
    type: "text",
    text: note ? `The person's note: ${note}` : "The person added no note.",
  });
  return {
    model,
    // Thinking tokens count against this. A read is a few hundred tokens.
    max_tokens: (opts.maxTokens ?? 6000) + thinkingRoom(model),
    system: PHOTO_SYSTEM,
    output_config: {
      effort: opts.effort ?? "medium",
      format: { type: "json_schema", schema: PHOTO_READ_SCHEMA },
    },
    messages: [{ role: "user", content }],
  };
}

// ── Reading the answer ──────────────────────────────────────────────────────

const MAX_ITEMS = 12;

const posNum = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
const nonNeg = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const r1 = (n: number) => Math.round(n * 10) / 10;

/** A name or unit that cannot break the sentence it is put in: letters,
 *  digits, spaces, and - ' & % only. */
function clean(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  return v.replace(/[^\p{L}\p{N}\s\-'&%]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
}

const UNREAD_ORDER: UnreadField[] = ["calories", "protein", "carbs", "fat"];

function readLabel(raw: unknown): PhotoLabel | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const basis = o.basis;
  if (basis !== "per_100g" && basis !== "per_100ml" && basis !== "per_serving") return null;
  const flagged = new Set(Array.isArray(o.unread) ? o.unread.filter((u): u is UnreadField => UNREAD_ORDER.includes(u as UnreadField)) : []);
  // A field the model said it could not read carries no number, whatever it
  // also wrote there; a null it did not flag is flagged here.
  const field = (v: unknown, name: UnreadField): number | null => {
    const n = flagged.has(name) ? null : nonNeg(v);
    if (n === null) flagged.add(name);
    return n;
  };
  const serving = posNum(o.serving_g);
  return {
    basis,
    serving_g: serving !== null && serving <= 2000 ? r1(serving) : null,
    kcal: field(o.kcal, "calories"),
    protein_g: field(o.protein_g, "protein"),
    carb_g: field(o.carb_g, "carbs"),
    fat_g: field(o.fat_g, "fat"),
    fiber_g: nonNeg(o.fiber_g),
    unread: UNREAD_ORDER.filter((u) => flagged.has(u)),
  };
}

function readGrams(raw: unknown): PhotoItem["grams"] {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const best = posNum(o.best);
  if (best === null || best < 1 || best > 3000) return null;
  const low = posNum(o.low) ?? best * 0.7;
  const high = posNum(o.high) ?? best * 1.3;
  // Inside a real portion (a bound past it falls back to best), and around
  // best: best is never moved, since it may be the user's own weight.
  // Swapped bounds are put back in order first.
  const fit = (n: number) => (n >= 0.5 && n <= 5000 ? n : best);
  const lo = Math.min(fit(low), fit(high));
  const hi = Math.max(fit(low), fit(high));
  return { low: r1(Math.min(lo, best)), best: r1(best), high: r1(Math.max(hi, best)) };
}

/** The model's JSON as a PhotoRead, or null when it is not one. Everything
 *  the rest of this file trusts is checked here. */
export function parsePhotoRead(raw: unknown): PhotoRead | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const kind = o.kind;
  if (!PHOTO_KINDS.includes(kind as PhotoKind)) return null;
  const meal = o.meal === "breakfast" || o.meal === "lunch" || o.meal === "dinner" || o.meal === "snack" ? o.meal : null;
  const items: PhotoItem[] = [];
  for (const r of Array.isArray(o.items) ? o.items.slice(0, MAX_ITEMS) : []) {
    const it = (r && typeof r === "object" ? r : {}) as Record<string, unknown>;
    const name = clean(it.name, 80);
    if (!name) continue;
    const packed = kind === "label" || (kind === "plate" && it.packed === true);
    const from = it.grams_from === "note" || it.grams_from === "label" ? it.grams_from : "photo";
    const count = posNum(it.count);
    const hidden: PhotoItem["hidden"] = [];
    for (const h of Array.isArray(it.hidden) ? it.hidden : []) {
      const ho = (h && typeof h === "object" ? h : {}) as Record<string, unknown>;
      if (HIDDEN_NAMES.includes(ho.name as HiddenName) && !hidden.some((x) => x.name === ho.name)) {
        hidden.push({ name: ho.name as HiddenName, in_note: ho.in_note === true });
      }
    }
    items.push({
      name,
      brand: clean(it.brand, 40) || null,
      // A cooking method "read" off a bill or a menu is a guess: the dish's name says it.
      method: kind === "menu" || kind === "order" ? null : clean(it.method, 20).toLowerCase() || null,
      count: count !== null && count <= 60 ? r1(count) : null,
      unit: count !== null && count <= 60 ? clean(it.unit, 20).toLowerCase() || "piece" : null,
      // Text shows no portion: a weight "seen" on a bill is a guess.
      grams: from === "photo" && (kind === "menu" || kind === "order") ? null : readGrams(it.grams),
      grams_from: from,
      scale_cue: clean(it.scale_cue, 40) || null,
      confidence: it.confidence === "high" || it.confidence === "medium" ? it.confidence : "low",
      hidden,
      packed,
      // Printed values exist only on a package. Served food never carries
      // calories from the model, whatever it sent.
      label: packed ? readLabel(it.label) : null,
    });
  }
  const question = typeof o.question === "string" ? o.question.replace(/\s+/g, " ").trim().slice(0, 160) : "";
  return { kind: kind as PhotoKind, meal, items: kind === "not_food" || kind === "unclear" ? [] : items, question: question || null };
}

/** The note itself gives the numbers: calories, or two of protein, carbs and
 *  fat. One macro alone is often a name ("20 g protein bar"). */
function noteGivesNumbers(note: string): boolean {
  if (/\d\s*(?:k?cals?\b|calories\b)|\b(?:k?cals?|calories)\s*[:=-]?\s*\d/i.test(note)) return true;
  const given = ["protein", "carb(?:s|ohydrates?)?", "fats?"].filter((m) =>
    new RegExp(`\\d\\s*(?:g|gm|gms|grams?)?\\s*(?:of\\s+)?${m}\\b|\\b${m}\\s*[:=-]?\\s*\\d`, "i").test(note)
  );
  return given.length >= 2;
}

/** A pack photo with no calories read for any food in it (the table was not
 *  readable, or only the front was shown), and none in the note. */
export function labelUnread(read: PhotoRead, note: string): boolean {
  return read.kind === "label" && read.items.length > 0 &&
    read.items.every((i) => !i.label || i.label.kcal === null) && !noteGivesNumbers(note);
}

// ── The call ────────────────────────────────────────────────────────────────

export interface PhotoReadDeps {
  anthropicApiKey: string;
  model: string;
  /** Per try. A broken try is tried once more, so the worst case is twice. */
  timeoutMs: number;
  effort?: "low" | "medium" | "high";
  fetchFn?: typeof fetch;
  /** Wait before the second try. Tests pass 0. */
  retryDelayMs?: number;
  /** One deadline for the whole read, both tries included. Default: one and
   *  a half tries. Each try gets the smaller of timeoutMs and what is left. */
  budgetMs?: number;
  /** A second try needs at least this much of the deadline left. */
  minTryMs?: number;
}

export interface PhotoUsage {
  input_tokens: number;
  output_tokens: number;
}

/** The try whose read was not used, why, and what it used (for the usage log).
 *  Mostly the first model's, when it failed or read no numbers off a label;
 *  the fallback's own when it could not read that label either. */
export interface PhotoFallback {
  from: string;
  error: string;
  usage: PhotoUsage;
  /** Set when the first model was not called at all: it was near one of its
   *  limits (rpm, tpm, rpd) or waiting out a 429 (backoff). No tokens spent. */
  skipped?: string;
}

export type PhotoReadResult =
  | { ok: true; read: PhotoRead; usage: PhotoUsage; model: string; ms: number; tries: number; fallback?: PhotoFallback }
  | { ok: false; error: string; status: number; usage: PhotoUsage; model: string; ms: number; tries: number; fallback?: PhotoFallback };

/** An error text safe to log: no image data, no key, short. */
function cleanError(text: string, images: PhotoImage[], secrets: (string | null | undefined)[] = []): string {
  let out = text;
  for (const img of images) out = out.split(img.data).join("[image]");
  for (const k of secrets) if (k) out = out.split(k).join("[key]");
  // Any other long run of base64 (a cut copy of the image) goes too.
  return out.replace(/[A-Za-z0-9+/=]{64,}/g, "[data]").slice(0, 200);
}

/** HTTP answers worth one more try: the service was busy or broke, not the
 *  request. 400s (a bad request) would fail the same way again. */
const RETRY_STATUS = new Set([408, 409, 429, 500, 502, 503, 504, 529]);

type Attempt =
  | { ok: true; read: PhotoRead }
  | { ok: false; error: string; status: number; retry: boolean };

/** One call. Never throws. Says whether a failure is worth one more try. */
async function attemptRead(
  deps: PhotoReadDeps,
  body: string,
  usage: PhotoUsage,
  timeoutMs: number,
): Promise<Attempt> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await (deps.fetchFn ?? fetch)("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": deps.anthropicApiKey,
        "anthropic-version": "2023-06-01",
      },
      body,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status, retry: RETRY_STATUS.has(res.status), error: `photo_read_http_${res.status}: ${await res.text()}` };
    }
    // deno-lint-ignore no-explicit-any
    const data = (await res.json()) as any;
    usage.input_tokens += Number(data?.usage?.input_tokens) || 0;
    usage.output_tokens += Number(data?.usage?.output_tokens) || 0;
    // A refusal would refuse again; a cut-off answer is worth one more try.
    if (data?.stop_reason === "refusal") return { ok: false, status: 502, retry: false, error: "photo_read_stop_refusal" };
    if (data?.stop_reason !== "end_turn") {
      return { ok: false, status: 502, retry: true, error: `photo_read_stop_${String(data?.stop_reason).slice(0, 30)}` };
    }
    const text = (Array.isArray(data.content) ? data.content : [])
      // deno-lint-ignore no-explicit-any
      .filter((b: any) => b?.type === "text" && typeof b.text === "string").map((b: any) => b.text).join("");
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, status: 502, retry: true, error: "photo_read_not_json" };
    }
    const read = parsePhotoRead(json);
    if (!read) return { ok: false, status: 502, retry: true, error: "photo_read_bad_shape" };
    return { ok: true, read };
  } catch (e) {
    const aborted = (e as Error)?.name === "AbortError";
    return {
      ok: false,
      status: aborted ? 504 : 502,
      retry: true,
      error: aborted ? `photo_read_timeout_${timeoutMs}ms` : `photo_read_threw: ${String(e)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** The vision call, tried at most twice: a busy or broken service, a network
 *  error, a timeout or a garbled answer gets one more try; a bad request or a
 *  refusal does not. Never throws, and never returns a guess. The error text
 *  is short and never holds image data. Tokens of both tries are counted. */
export async function readFoodPhoto(deps: PhotoReadDeps, images: PhotoImage[], note: string): Promise<PhotoReadResult> {
  const t0 = Date.now();
  const usage: PhotoUsage = { input_tokens: 0, output_tokens: 0 };
  const body = JSON.stringify(buildPhotoPayload(images, note, deps.model, { effort: deps.effort }));
  const deadline = t0 + (deps.budgetMs ?? Math.round(deps.timeoutMs * 1.5));
  const minTry = deps.minTryMs ?? 5_000;
  let last: Attempt | null = null;
  let tries = 0;
  for (;;) {
    tries++;
    last = await attemptRead(deps, body, usage, Math.max(1, Math.min(deps.timeoutMs, deadline - Date.now())));
    if (last.ok || !last.retry || tries >= 2) break;
    const delay = deps.retryDelayMs ?? 800;
    // No second try that the deadline would cut short.
    if (deadline - Date.now() - delay < minTry) break;
    if (delay > 0) await new Promise((r) => setTimeout(r, delay));
  }
  const base = { usage, model: deps.model, ms: Date.now() - t0, tries };
  if (last && last.ok) return { ok: true, read: last.read, ...base };
  return { ok: false, error: cleanError(last?.error ?? "photo_read_failed", images), status: last?.status ?? 502, ...base };
}

// ── Gemini, with Claude as the fallback ─────────────────────────────────────

/** One Gemini call: the same instructions, images (with their labels and
 *  measured scale) and JSON form as the Claude call, so only the model
 *  differs. The key goes in a header, never the URL. Never throws. */
async function readGeminiPhoto(
  deps: { geminiApiKey: string; model: string; fetchFn?: typeof fetch; effort?: "low" | "medium" | "high" },
  images: PhotoImage[],
  note: string,
  timeoutMs: number,
): Promise<PhotoReadResult & { backoff?: GeminiBackoff | null }> {
  const t0 = Date.now();
  const usage: PhotoUsage = { input_tokens: 0, output_tokens: 0 };
  let backoff: GeminiBackoff | null = null;
  const done = (r: Attempt): PhotoReadResult & { backoff?: GeminiBackoff | null } => {
    const base = { usage, model: deps.model, ms: Date.now() - t0, tries: 1 };
    return r.ok
      ? { ok: true, read: r.read, ...base }
      : { ok: false, error: cleanError(r.error, images, [deps.geminiApiKey]), status: r.status, ...base, backoff };
  };
  // deno-lint-ignore no-explicit-any
  const claude = buildPhotoPayload(images, note, deps.model, { effort: deps.effort }) as any;
  // deno-lint-ignore no-explicit-any
  const parts = (claude.messages[0].content as any[]).map((c) =>
    c.type === "image" ? { inline_data: { mime_type: c.source.media_type, data: c.source.data } } : { text: c.text }
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await (deps.fetchFn ?? fetch)(
      `https://generativelanguage.googleapis.com/v1beta/models/${deps.model}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": deps.geminiApiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: claude.system }] },
          contents: [{ role: "user", parts }],
          generationConfig: {
            responseMimeType: "application/json",
            responseJsonSchema: claude.output_config.format.schema,
            maxOutputTokens: claude.max_tokens,
          },
        }),
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      const text = await res.text();
      // A 429 says how long Google wants us away; the caller tells the counter.
      backoff = geminiBackoff(res.status, text, new Date());
      return done({ ok: false, status: res.status, retry: false, error: `gemini_http_${res.status}: ${text}` });
    }
    // deno-lint-ignore no-explicit-any
    const data = (await res.json()) as any;
    const u = data?.usageMetadata ?? {};
    usage.input_tokens = Number(u.promptTokenCount) || 0;
    // Thinking is billed as output.
    usage.output_tokens = (Number(u.candidatesTokenCount) || 0) + (Number(u.thoughtsTokenCount) || 0);
    const cand = data?.candidates?.[0];
    if (cand?.finishReason !== "STOP") {
      return done({ ok: false, status: 502, retry: false, error: `gemini_stop_${String(cand?.finishReason).slice(0, 30)}` });
    }
    const text = ((cand?.content?.parts ?? []) as { text?: unknown; thought?: unknown }[])
      .filter((x) => typeof x.text === "string" && !x.thought).map((x) => x.text as string).join("");
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return done({ ok: false, status: 502, retry: false, error: "gemini_not_json" });
    }
    const read = parsePhotoRead(json);
    if (!read) return done({ ok: false, status: 502, retry: false, error: "gemini_bad_shape" });
    return done({ ok: true, read });
  } catch (e) {
    const aborted = (e as Error)?.name === "AbortError";
    return done({ ok: false, status: aborted ? 504 : 502, retry: false, error: aborted ? `gemini_timeout_${timeoutMs}ms` : `gemini_threw: ${String(e)}` });
  } finally {
    clearTimeout(timer);
  }
}

export interface MealPhotoDeps extends PhotoReadDeps {
  /** The Gemini key. Without one a Gemini model setting reads with the
   *  fallback (Claude) instead. */
  geminiApiKey?: string | null;
  /** The most of the deadline Gemini may use, so the fallback still has time.
   *  Default 12 s. */
  geminiShareMs?: number;
  /** The shared counter of Gemini's limits (geminiBudget.ts). Without one,
   *  Gemini is always tried, as before. */
  geminiGate?: GeminiGate | null;
  /** The longest the counter may take before Gemini is tried anyway. */
  gateTimeoutMs?: number;
}

/** Asks the counter for one Gemini call. A counter that fails or is slow is
 *  a yes: it guards Gemini's limits, it must never cost a photo. */
async function askGate(
  gate: GeminiGate,
  model: string,
  tokens: number,
  timeoutMs: number,
): Promise<{ ok: true; id: number | null } | { ok: false; reason: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      gate.reserve(model, tokens),
      new Promise<{ ok: true; id: null }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: true, id: null }), timeoutMs);
      }),
    ]);
  } catch (e) {
    console.warn(`gemini gate: ${String(e).slice(0, 120)}`);
    return { ok: true, id: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Runs a counter write without letting it throw or hold up the read. */
function quietly(run: () => unknown): void {
  try {
    Promise.resolve(run()).catch((e) => console.warn(`gemini gate: ${String(e).slice(0, 120)}`));
  } catch (e) {
    console.warn(`gemini gate: ${String(e).slice(0, 120)}`);
  }
}

/**
 * The photo read the handler runs. A Gemini model (the default) gets one try
 * within its share of the deadline; if it fails for any reason, the fallback
 * (Haiku) reads the photo with whatever is left, with its own one retry. A
 * Claude model setting reads with Claude only. One deadline covers it all.
 * With a gate, Gemini is asked for first: near one of its limits, or after a
 * 429, Haiku reads at once and Gemini is not called.
 * A label Gemini read no calories on is looked at once more by Haiku, when the
 * deadline leaves time for it. If Haiku has none either, the food agent looks
 * the product up (PhotoText lookup); the person is not asked.
 * Never throws, never returns a guess, never logs image data or a key.
 */
export async function readMealPhoto(deps: MealPhotoDeps, images: PhotoImage[], note: string): Promise<PhotoReadResult> {
  if (!deps.model.startsWith("gemini")) return readFoodPhoto(deps, images, note);
  const t0 = Date.now();
  const budget = deps.budgetMs ?? Math.round(deps.timeoutMs * 1.5);
  const fallbackDeps = { ...deps, model: FOOD_PHOTO_FALLBACK_MODEL };
  if (!deps.geminiApiKey) return readFoodPhoto({ ...fallbackDeps, budgetMs: budget }, images, note);
  const gate = deps.geminiGate ?? null;
  let slot: number | null = null;
  if (gate) {
    const ask = await askGate(gate, deps.model, photoTokenEstimate(images.length), deps.gateTimeoutMs ?? 1_500);
    if (!ask.ok) {
      const left = Math.max(1, budget - (Date.now() - t0));
      const read = await readFoodPhoto({ ...fallbackDeps, budgetMs: left }, images, note);
      return {
        ...read,
        ms: Date.now() - t0,
        fallback: { from: deps.model, error: `gemini_skipped_${ask.reason}`, usage: { input_tokens: 0, output_tokens: 0 }, skipped: ask.reason },
      };
    }
    slot = ask.id;
  }
  const share = Math.min(deps.timeoutMs, deps.geminiShareMs ?? 12_000, budget);
  const first = await readGeminiPhoto({ ...deps, geminiApiKey: deps.geminiApiKey }, images, note, share);
  if (gate) {
    if (slot !== null && gate.finish && first.usage.input_tokens > 0) {
      const id = slot;
      quietly(() => gate.finish!(id, first.usage.input_tokens));
    }
    const wait = first.ok ? null : first.backoff;
    if (wait) quietly(() => gate.limited(deps.model, wait.seconds, wait.reason));
  }
  const left = Math.max(1, budget - (Date.now() - t0));
  if (first.ok) {
    if (!labelUnread(first.read, note) || left < (deps.minTryMs ?? 5_000)) return first;
    const look = await readFoodPhoto({ ...fallbackDeps, budgetMs: left }, images, note);
    const ms = Date.now() - t0;
    // A read with fewer foods would drop one from the card.
    if (look.ok && look.read.kind === "label" && look.read.items.length >= first.read.items.length && !labelUnread(look.read, note)) {
      return { ...look, ms, fallback: { from: deps.model, error: "label_unread", usage: first.usage } };
    }
    return { ...first, ms, fallback: { from: look.model, error: look.ok ? "label_unread" : look.error, usage: look.usage } };
  }
  const second = await readFoodPhoto({ ...fallbackDeps, budgetMs: left }, images, note);
  return {
    ...second,
    ms: Date.now() - t0,
    fallback: { from: deps.model, error: first.error, usage: first.usage },
  };
}

// ── Hidden cooking fat ──────────────────────────────────────────────────────

export interface AssumedFat {
  /** As it is written into the words: "cooking oil", "ghee", "butter". */
  name: string;
  grams: number;
  /** "1 tsp", "2 tsp", "1 tbsp". */
  label: string;
  /** The dishes it was assumed for. */
  for: string[];
}

const FAT_WORDS: Record<string, string> = { oil: "cooking oil", ghee: "ghee", butter: "butter" };
/** One tablespoon. More dishes mean more fat, but an assumption stays small:
 *  it is a floor the user can raise, not a guess at a restaurant's pan. */
const ASSUMED_FAT_MAX_G = 15;

/** The note speaks about cooking fat at all: it names one, or says how the
 *  food was cooked without one. Then nothing is assumed; the note is the truth
 *  and the model has already read the amount from it. */
const NOTE_COVERS_FAT = /\b(?:oil|oily|oils|ghee|butter|buttery|makhan|air[- ]?fr(?:ied|yer|y))\b/i;
const NOTE_COVERS: Partial<Record<HiddenName, RegExp>> = {
  dressing: /\bdressing\b/i,
  sugar: /\b(?:sugar|sweetened|unsweetened|sweetener|jaggery|honey)\b/i,
  cream: /\b(?:cream|malai)\b/i,
  mayonnaise: /\bmayo(?:nnaise)?\b/i,
};

const lastWord = (name: string) => name.toLowerCase().trim().split(/\s+/).pop() ?? "";

/** The food's own name or method already says it was cooked in fat, so its
 *  database price already holds that fat. Measured 2026-11-28 on 40 weighed
 *  dishes (Nutrition5k): an assumed oil line on such dishes put calories
 *  about 22 points too high and fat 6 g over. A fat is assumed only where the
 *  name is silent: ghee on plain rice or a roti, butter on toast. */
const COOKED_IN_FAT = new RegExp(
  "\\b(?:fried|fry|fries|saut[eé]e?d?|roast(?:ed)?|grilled|baked|stir|pan|crisp(?:y)?|curry|masala|tadka|tarka|" +
    "makhani|korma|gravy|bhurji|sabzi|sabji|bhaji|bhujia|poriyal|thoran|pakora|biryani|pulao|pilaf|tikka|" +
    "butter(?:ed)?|ghee|oil|creamy|alfredo|carbonara)\\b",
  "i",
);
const fatInName = (it: PhotoItem) => COOKED_IN_FAT.test(`${it.method ?? ""} ${it.name}`);
/** The item is itself a cooking fat ("ghee", "olive oil"), not "peanut butter". */
const isFatItem = (it: PhotoItem) => lastWord(it.name) in FAT_WORDS && assumedAmount(it.name) !== null;

const spoonLabel = (grams: number) => (grams >= 15 ? "1 tbsp" : `${Math.round(grams / 5)} tsp`);

function hiddenOf(read: PhotoRead, note: string): { assumed: AssumedFat[]; ask: HiddenName[] } {
  if (read.kind !== "plate") return { assumed: [], ask: [] };
  const fatCovered = NOTE_COVERS_FAT.test(note) || read.items.some(isFatItem);
  const assumed: AssumedFat[] = [];
  const ask: HiddenName[] = [];
  for (const it of read.items) {
    if (it.packed) continue;
    for (const h of it.hidden) {
      if (h.in_note) continue;
      if (COOKING_FATS.has(h.name)) {
        if (fatCovered || fatInName(it)) continue;
        const per = assumedAmount(h.name)?.grams ?? 5;
        const have = assumed.find((a) => a.name === FAT_WORDS[h.name]);
        if (have) {
          have.grams = Math.min(ASSUMED_FAT_MAX_G, have.grams + per);
          have.label = spoonLabel(have.grams);
          have.for.push(it.name);
        } else {
          assumed.push({ name: FAT_WORDS[h.name], grams: per, label: spoonLabel(per), for: [it.name] });
        }
      } else if (!NOTE_COVERS[h.name]?.test(note) && !ask.includes(h.name)) {
        ask.push(h.name);
      }
    }
  }
  return { assumed, ask };
}

// ── The read as words ───────────────────────────────────────────────────────

const g = (n: number) => String(n >= 10 ? Math.round(n) : r1(n));

/** "sauteed aloo gobi", never "grilled grilled chicken". */
function namedWith(it: PhotoItem): string {
  const name = it.brand && !it.name.toLowerCase().includes(it.brand.toLowerCase()) ? `${it.brand} ${it.name}` : it.name;
  return it.method && !name.toLowerCase().includes(it.method) && it.method !== "raw" ? `${it.method} ${name}` : name;
}

/** A label item with no amount from the note is one printed serving, also when
 *  the numbers are per 100 g ("1 serve = 70 g" beside them). A per 100 g label
 *  with no printed serving has no amount, and none is made up. */
export const assumesOneServing = (it: PhotoItem) =>
  !!it.label && !it.grams && !it.count && (it.label.basis === "per_serving" || it.label.serving_g !== null);

/** A drink's label prints its serving in ml. */
const servingUnit = (l: PhotoLabel) => (l.basis === "per_100ml" ? "ml" : "g");

function amountOf(it: PhotoItem): string {
  const weight = it.grams ? ` (~${g(it.grams.best)} g)` : "";
  if (it.count) return ` - ${g(it.count)} ${it.unit ?? "piece"}${weight}`;
  if (weight) return weight;
  if (!assumesOneServing(it)) return "";
  // A per serving panel says the weight itself ("Per serving (50 g): ...").
  const l = it.label!;
  const inPanel = l.basis === "per_serving" && l.kcal !== null;
  return l.serving_g && !inPanel ? ` - 1 serving (~${g(l.serving_g)} ${servingUnit(l)})` : " - 1 serving";
}

/** "I assumed 1 serving (70 g)." for the card, or null. Not when the line has
 *  another weight: the note changed it ("half of it"). */
function servingNote(it: PhotoItem, line: PhotoLine): string | null {
  if (!assumesOneServing(it)) return null;
  const s = it.label!.serving_g;
  if (s === null) return "I assumed 1 serving.";
  if (Math.abs(line.grams - s) > Math.max(1, s * 0.02)) return null;
  return `I assumed 1 serving (${g(s)} ${servingUnit(it.label!)}).`;
}

/** The printed panel as the words the stated-numbers rule reads ("Per 100 g:
 *  130 kcal, 22.5 g protein"). Only what was read: a missing field is left
 *  out, so the tier looks it up instead of logging a 0. No calories read
 *  means no panel at all. */
function panelOf(l: PhotoLabel): string {
  if (l.kcal === null) return "";
  const head = l.basis === "per_100g" ? "Per 100 g" : l.basis === "per_100ml" ? "Per 100 ml" : l.serving_g ? `Per serving (${g(l.serving_g)} g)` : "Per serving";
  const parts = [`${g(l.kcal)} kcal`];
  if (l.protein_g !== null) parts.push(`${r1(l.protein_g)} g protein`);
  if (l.carb_g !== null) parts.push(`${r1(l.carb_g)} g carbs`);
  if (l.fat_g !== null) parts.push(`${r1(l.fat_g)} g fat`);
  if (l.fiber_g !== null) parts.push(`${r1(l.fiber_g)} g fiber`);
  return `. ${head}: ${parts.join(", ")}.`;
}

/** A product in the photo whose numbers nobody has yet. */
export interface PhotoProduct {
  name: string;
  brand: string | null;
}

/** The packs and branded foods with no calories read off them, or in the
 *  note: the food agent looks these up. Plain food on a plate is not here. */
function productsToLookUp(read: PhotoRead, note: string): PhotoProduct[] {
  const products = read.items
    .filter((i) => (i.packed || !!i.brand) && (i.label?.kcal ?? null) === null)
    .map((i) => ({ name: i.name, brand: i.brand }));
  // Numbers in the note are for the one food in the photo. With more foods,
  // only the agent can tell whose they are, so it gets every product.
  return read.items.length === 1 && noteGivesNumbers(note) ? [] : products;
}

export interface PhotoText {
  /** The card's text: the user's note, then what the photo read. Everything
   *  that reads a food message's words (router, corrections, threads) reads
   *  this. */
  text: string;
  /** The same two parts, apart, for the parse's own model call
   *  (parseMeal.ts PHOTO_EXTRACT_NOTE): the note decides what the foods are. */
  forParse: { note: string; read: string[]; lookup: PhotoProduct[] };
  assumed: AssumedFat[];
  /** Hidden additions that are asked about, never assumed. */
  ask: HiddenName[];
}

/** The read as a food message. Plate foods are joined by commas, each with
 *  its weight as a typed weight; a label item is its own sentence with the
 *  printed panel. Nothing here states a calorie for plate food. */
export function photoToText(read: PhotoRead, note: string): PhotoText {
  const { assumed, ask } = hiddenOf(read, note);
  const plain: string[] = [];
  const labelled: string[] = [];
  for (const it of read.items) {
    const panel = it.label ? panelOf(it.label) : "";
    (panel ? labelled : plain).push(`${it.label ? (it.brand && !it.name.toLowerCase().includes(it.brand.toLowerCase()) ? `${it.brand} ${it.name}` : it.name) : namedWith(it)}${amountOf(it)}${panel}`);
  }
  for (const a of assumed) plain.push(`${a.name} (~${g(a.grams)} g)`);
  const seen = [...labelled, plain.join(", ")].filter(Boolean).join(" ");
  const said = note.trim();
  const forParse = { note: said, read: [...labelled, ...plain], lookup: productsToLookUp(read, said) };
  if (!seen) return { text: "", forParse, assumed, ask };
  // With a note, its own words name the meal; without one, the read does.
  if (said) return { text: `${said}${/[.!?]$/.test(said) ? "" : "."} From my photo: ${seen}`, forParse, assumed, ask };
  const text = read.meal ? `${seen.replace(/\.$/, "")} for ${read.meal}${labelled.length && !plain.length ? "." : ""}` : seen;
  return { text, forParse, assumed, ask };
}

// ── The card ────────────────────────────────────────────────────────────────

/** The fields of a parsed line this file reads and writes. */
export interface PhotoLine {
  food_name: string;
  grams: number;
  assumption: string | null;
  confidence: Confidence;
  said_name?: string;
  /** Where the line's numbers came from ("estimate" = the model's own). */
  source?: string;
}

/** The card shows and sends back this many characters of a line's note. */
const ASSUMPTION_MAX = 160;

const STOP = new Set(["the", "and", "with", "of", "in", "a", "an", "cooked", "raw", "fresh", "plain"]);
const words = (s: string) => new Set(s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w)));
function overlap(a: string, b: string): number {
  const wa = words(a);
  const wb = words(b);
  if (!wa.size || !wb.size) return 0;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared++;
  return shared / Math.min(wa.size, wb.size);
}

const capConfidence = (c: Confidence, max: Confidence): Confidence => {
  const rank: Record<Confidence, number> = { low: 0, medium: 1, high: 2 };
  return rank[c] > rank[max] ? max : c;
};

type Target =
  | { type: "item"; name: string; grams: number | null; item: PhotoItem; listed: boolean }
  | { type: "fat"; name: string; grams: number; fat: AssumedFat };

function noteFor(t: Target, line: PhotoLine): { text: string | null; max: Confidence } {
  if (t.type === "fat") {
    return { text: `Assumed, not seen: ${t.fat.label} ${t.fat.name} for cooking. Remove it if there was none.`, max: "low" };
  }
  const it = t.item;
  if (it.packed && (it.label?.kcal ?? null) === null) {
    // No panel went to the parse (panelOf), so the numbers are not the label's.
    // They are from the web, a food row, the person, or an estimate.
    const why = it.label ? "I could not read the label's numbers" : "The photo shows no nutrition numbers";
    const said = line.source === "estimate"
      ? `${why}, so these are my estimate.`
      : line.source === "web"
      ? `${why}, so these are from the web.`
      : line.source === "manual"
      ? `${why}, so these are the ones you typed or logged before.`
      : `${why}, so these are from our food list.`;
    return { text: [said, servingNote(it, line)].filter(Boolean).join(" "), max: "medium" };
  }
  if (it.label) {
    const bits = ["Numbers from the label in your photo."];
    if (it.label.unread.length) bits.push(`I could not read ${it.label.unread.join(" or ")}.`);
    const serving = servingNote(it, line);
    if (serving) bits.push(serving);
    return { text: bits.join(" "), max: it.label.unread.length ? "medium" : "high" };
  }
  // The user gave this weight. It is theirs, not an estimate.
  if (it.grams_from === "note") return { text: null, max: "high" };
  if (t.listed) {
    return it.grams
      ? { text: "Weight as printed in your photo.", max: "medium" }
      : { text: "Your photo names the dish, not its size. This is a usual serving.", max: "medium" };
  }
  if (!it.grams) return { text: "I could not judge the amount from your photo. This is a usual serving.", max: "medium" };
  // The card's weight is the photo's read: say its range. A tier that landed
  // somewhere else keeps the plain line, so the numbers never disagree.
  const same = Math.abs(line.grams - it.grams.best) <= Math.max(1, it.grams.best * 0.02);
  return {
    text: same
      ? `Portion read from your photo: about ${g(it.grams.best)} g (${g(it.grams.low)} to ${g(it.grams.high)} g).`
      : "Portion read from your photo. Check the amount.",
    max: capConfidence(it.confidence, "medium"),
  };
}

/**
 * Mark the parsed lines that came from the photo, so the card reads as what
 * it is: a weight read from a picture is an estimate, an assumed fat is an
 * assumption, a label's numbers are the label's. A line is matched to the
 * photo's food by its weight (the typed weight sets the line's grams in every
 * tier) and its name, best match first, each food used once. A weight the
 * user gave in the note is left alone.
 */
export function markPhotoLines<T extends PhotoLine>(lines: T[], read: PhotoRead, assumed: AssumedFat[]): T[] {
  const targets: Target[] = [
    ...read.items.map((item): Target => ({
      type: "item",
      name: item.brand ? `${item.brand} ${item.name}` : item.name,
      grams: item.grams?.best ?? (assumesOneServing(item) ? item.label!.serving_g : null),
      item,
      listed: read.kind === "menu" || read.kind === "order",
    })),
    ...assumed.map((fat): Target => ({ type: "fat", name: fat.name, grams: fat.grams, fat })),
  ];
  const pairs: { li: number; ti: number; score: number }[] = [];
  lines.forEach((line, li) => {
    targets.forEach((t, ti) => {
      const name = Math.max(overlap(line.food_name, t.name), line.said_name ? overlap(line.said_name, t.name) : 0);
      const weight = t.grams !== null && Math.abs(line.grams - t.grams) <= Math.max(0.5, t.grams * 0.02) ? 1 : 0;
      // An assumed fat is only ever a fat line: weight alone is not enough.
      if (t.type === "fat" && name === 0) return;
      if (name + weight > 0) pairs.push({ li, ti, score: name + weight });
    });
  });
  pairs.sort((a, b) => b.score - a.score || a.li - b.li || a.ti - b.ti);
  const lineTarget = new Map<number, Target>();
  const usedTargets = new Set<number>();
  for (const p of pairs) {
    if (lineTarget.has(p.li) || usedTargets.has(p.ti)) continue;
    lineTarget.set(p.li, targets[p.ti]);
    usedTargets.add(p.ti);
  }
  const estimated = read.kind === "plate" && read.items.some((i) => i.grams_from === "photo");
  return lines.map((line, li) => {
    const t = lineTarget.get(li);
    // A line no food matched (the parse split or merged one): still from the
    // photo, so it still says so when any weight was an estimate.
    const mark = t ? noteFor(t, line) : estimated ? { text: "Read from your photo. Check the amount.", max: "medium" as Confidence } : { text: null, max: "high" as Confidence };
    if (!mark.text) return line;
    const assumption = [mark.text, line.assumption].filter(Boolean).join(" ").slice(0, ASSUMPTION_MAX).trim();
    return { ...line, assumption, confidence: capConfidence(line.confidence, mark.max) };
  });
}

/**
 * markPhotoLines for a card that was on screen before the photo. A line that
 * did not change since is not from this photo, and neither is a card line with
 * a new name or amount, unless the photo shows that food: both keep their own
 * note and confidence.
 */
export function markNewPhotoLines<T extends PhotoLine & { kcal: number }>(
  lines: T[],
  before: { food_name: string; grams: number; kcal?: number | null }[],
  read: PhotoRead,
  assumed: AssumedFat[],
): T[] {
  const left = [...before];
  const isOld = lines.map((l) => {
    const i = left.findIndex((b) => b.food_name === l.food_name && Math.abs(b.grams - l.grams) < 0.5 && Math.abs((b.kcal ?? 0) - l.kcal) < 1);
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
  const inPhoto = [...read.items.map((i) => i.name), ...assumed.map((a) => a.name)];
  lines.forEach((l, i) => {
    if (isOld[i] || inPhoto.some((name) => overlap(l.food_name, name) > 0)) return;
    const b = left.findIndex((x) => overlap(x.food_name, l.food_name) > 0);
    if (b < 0) return;
    left.splice(b, 1);
    isOld[i] = true;
  });
  const marked = markPhotoLines(lines.filter((_, i) => !isOld[i]), read, assumed);
  let n = 0;
  return lines.map((l, i) => (isOld[i] ? l : marked[n++]));
}

const HIDDEN_SAID: Partial<Record<HiddenName, string>> = { dressing: "dressing", sugar: "sugar", cream: "cream", mayonnaise: "mayo" };

/**
 * Drona's line for a photo meal: the parse's own line, then that the portions
 * are a read, then ONE question. The model's own question comes first (its
 * answer changes the most); else the assumed fat is asked about, the way
 * recipe.ts asks ("I assumed 1 tsp oil. Change it?"); else a hidden addition.
 */
export function photoDronaLine(base: string, read: PhotoRead, assumed: AssumedFat[], ask: HiddenName[]): string {
  const said: string[] = [base.trim()];
  if (read.kind === "plate" && read.items.some((i) => i.grams_from === "photo")) {
    said.push("The portions are my read of your photo, so check them.");
  }
  if (read.kind === "order") said.push("I took these from your order. Remove anything you did not eat.");
  const fats = assumed.map((a) => `${a.label} ${a.name}`);
  const fatSaid = fats.length
    ? `I assumed ${fats.join(" and ")}${assumed.length === 1 && assumed[0].for.length === 1 ? ` for the ${assumed[0].for[0]}` : ""}`
    : null;
  if (read.question) {
    if (fatSaid) said.push(`${fatSaid}.`);
    said.push(read.question.endsWith("?") ? read.question : `${read.question.replace(/[.!]+$/, "")}?`);
  } else if (fatSaid) {
    said.push(`${fatSaid}. Change ${fats.length === 1 ? "it" : "them"}?`);
  } else if (ask.length) {
    said.push(`Was there any ${ask.map((a) => HIDDEN_SAID[a] ?? a).join(" or ")} on it?`);
  }
  return said.filter(Boolean).join(" ");
}

/** A word by its sound, so "biriyani" is "biryani" and "daal" is "dal": the
 *  first letter, then the consonants, with no doubles and no plural s. */
const soundOf = (w: string) => {
  const one = w.length > 3 ? w.replace(/s$/, "") : w;
  return (one.slice(0, 1) + one.slice(1).replace(/[aeiouy]/g, "")).replace(/(.)\1+/g, "$1");
};

/** The model listed a menu's dishes, not the ones the note names: more dishes
 *  than the note has words for, or none of them in the note. One match is
 *  enough: the others may be spelled in a way this cannot see. */
function menuNotFromNote(items: PhotoItem[], note: string): boolean {
  const said = new Set([...words(note)].map(soundOf));
  return items.length > words(note).size || !items.some((i) => [...words(i.name)].some((w) => said.has(soundOf(w))));
}

/** Why this photo is not a meal, in Drona's words, or null when it is one. A
 *  menu is a meal only when the note says what they had from it. */
export function photoDecline(read: PhotoRead, note = ""): string | null {
  if ((read.kind === "menu" && (!note.trim() || menuNotFromNote(read.items, note))) || ((read.kind === "menu" || read.kind === "order") && read.items.length === 0)) {
    return "That photo lists food, but I can't tell what you ate. Type what you had and I'll log it.";
  }
  if (read.kind === "not_food") {
    return "I can't find food in that photo. Take it again with the whole plate in frame, or type what you ate.";
  }
  if (read.kind === "unclear" || read.items.length === 0) {
    return "That photo is too dark or too close for me to read. Take it again from above, in good light, with the whole plate in frame.";
  }
  return null;
}

/** What the trace keeps of a photo request: sizes and counts, never the image. */
export function photoTraceView(images: PhotoImage[], res: PhotoReadResult | null): Record<string, unknown> {
  return {
    images: images.map((i) => ({ media_type: i.media_type, bytes: i.bytes, ...(i.scale ? { scale: i.scale } : {}) })),
    ...(res
      ? {
        model: res.model,
        ms: res.ms,
        tries: res.tries,
        ...(res.fallback ? { fallback: { from: res.fallback.from, error: res.fallback.error } } : {}),
        ok: res.ok,
        input_tokens: res.usage.input_tokens,
        output_tokens: res.usage.output_tokens,
        ...(res.ok
          ? {
            kind: res.read.kind,
            items: res.read.items.map((i) => ({
              name: i.name, grams: i.grams, grams_from: i.grams_from, cue: i.scale_cue, confidence: i.confidence,
              hidden: i.hidden, label: i.label,
            })),
            question: res.read.question,
          }
          : { error: res.error, status: res.status }),
      }
      : {}),
  };
}
