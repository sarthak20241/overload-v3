/**
 * Reads the amount out of a food search, and picks the portion a row shows.
 *
 * People type amounts in the search box ("20g gajak", "2 roti", "1 cup
 * coffee"; PostHog food_searched, 45 days to 2027-01-02). The catalog then had
 * to find a food called "20g gajak", and every row said "100 g" whatever was
 * typed. So:
 *   - readFoodQuery splits "2 roti" into the words to search ("roti") and the
 *     amount (2);
 *   - portionFor turns the amount into a portion of one food: "2 x 1 roti".
 *     The row shows that portion and "+" logs exactly that.
 *
 * It never guesses a weight. An amount this food can not weigh ("2 bowls" of a
 * food sold by the gram) is left out, and the row shows its normal portion.
 *
 * A number can also be part of a name ("5 Star", "12 grain bread", "2% milk").
 * `phrase` says a search for the text as typed is worth a try, and a food whose
 * name holds that text takes no amount.
 *
 * Deno tests it directly: deno test --allow-all --unstable-sloppy-imports lib/foodQuery.test.ts
 */
import { MASS_UNITS, VOLUME_UNITS, isMeasurementUnit } from './units';

export interface TypedAmount {
  quantity: number;
  /** One of UNITS' values ("g", "cup", "slice"...), or null for a plain count. */
  unit: string | null;
}

export interface FoodQuery {
  /** What was typed, trimmed. */
  raw: string;
  /** The words to search for, without the amount. */
  words: string;
  amount: TypedAmount | null;
  /** The number may be part of the name: search the text as typed too. */
  phrase: boolean;
}

export interface PortionServing { label: string; grams: number; is_default?: boolean }
export interface PortionFood {
  name: string;
  base_unit: 'g' | 'ml';
  servings: PortionServing[];
  density_g_per_ml?: number;
}
export interface Portion {
  quantity: number;
  /** A serving label of the food, or a unit of lib/units.ts. */
  label: string;
  /** The amount came from what was typed. */
  typed: boolean;
}

// What people write -> our one word for it.
const UNITS: Record<string, string> = {
  g: 'g', gm: 'g', gms: 'g', gr: 'g', gram: 'g', grams: 'g', grms: 'g',
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg',
  ml: 'ml', mls: 'ml', l: 'l', ltr: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l',
  oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  'fl oz': 'fl oz',
  cup: 'cup', cups: 'cup',
  tbsp: 'tbsp', tbsps: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  tsp: 'tsp', tsps: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  bowl: 'bowl', bowls: 'bowl', katori: 'katori', katoris: 'katori', plate: 'plate', plates: 'plate',
  glass: 'glass', glasses: 'glass', mug: 'mug', mugs: 'mug',
  slice: 'slice', slices: 'slice', scoop: 'scoop', scoops: 'scoop',
  piece: 'piece', pieces: 'piece', pc: 'piece', pcs: 'piece',
  serving: 'serving', servings: 'serving', portion: 'serving', portions: 'serving',
  pack: 'pack', packs: 'pack', packet: 'pack', packets: 'pack',
  bottle: 'bottle', bottles: 'bottle', can: 'can', cans: 'can',
};

// The words a serving label may use for that unit, best first. A bowl of dal
// is the katori it has, not a made-up weight.
const LABEL_WORDS: Record<string, string[]> = {
  cup: ['cup'], tbsp: ['tbsp', 'tablespoon'], tsp: ['tsp', 'teaspoon'],
  bowl: ['bowl', 'katori', 'cup'], katori: ['katori', 'bowl', 'cup'], plate: ['plate', 'order'],
  glass: ['glass', 'cup'], mug: ['mug', 'cup'],
  slice: ['slice'], scoop: ['scoop'], piece: ['piece'],
  pack: ['pack', 'packet', 'package', 'pouch'], bottle: ['bottle'], can: ['can'],
};

const WORD_NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  half: 0.5, quarter: 0.25, ek: 1, do: 2, teen: 3, aadha: 0.5, adha: 0.5,
};
const SIGNS: Record<string, string> = { '½': '1/2', '¼': '1/4', '¾': '3/4', '⅓': '1/3', '⅔': '2/3' };

const UNIT_RE = `fl\\.? ?oz|${Object.keys(UNITS).filter((u) => u !== 'fl oz').sort((a, b) => b.length - a.length).join('|')}`;
const NUM_RE = '\\d+ \\d+/\\d+|\\d+/\\d+|\\d+(?:[.,]\\d+)?|[.]\\d+';
const WORD_RE = Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).join('|');

// "20g gajak", "1 cup of coffee", "half katori dal"
const LEAD_UNIT = new RegExp(`^(${NUM_RE}|${WORD_RE}) ?(?:(?:a|an) )?(${UNIT_RE})\\b\\.? +(?:of +)?(.+)$`);
// "milk 250ml", "rice 1 cup"
const TAIL_UNIT = new RegExp(`^(.+?) +(${NUM_RE}) ?(${UNIT_RE})\\.?$`);
// "2 roti", "2x eggs", "half banana"
const LEAD_COUNT = new RegExp(`^(${NUM_RE}|${WORD_RE})(?: ?x)? +(.+)$`);
// "roti 2", "eggs x3"
const TAIL_COUNT = new RegExp(`^(.+?) +(?:x ?)?(${NUM_RE})$`);

// More than one food: an amount belongs to one of them, and we can not say
// which. Drona reads those.
const MANY = /[,+&;\n]| and | with | aur /;
// "20g protein bar" is a kind of bar. "30g protein powder" is an amount.
const NUTRIENT = /^(?:of )?(?:protein|carbs?|fat|fiber|fibre|sugar|cocoa)\b(?! (?:powder|isolate|concentrate))/;
/** A count this high is a weight: nobody means 150 chicken breasts. */
const COUNT_MAX = 50;

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function readNumber(s: string): number {
  if (has(WORD_NUMBERS, s)) return WORD_NUMBERS[s];
  return s.replace(',', '.').split(' ').reduce((sum, part) => {
    const [a, b] = part.split('/').map(Number);
    return sum + (b === undefined ? a : b ? a / b : NaN);
  }, 0);
}

/** Lower case, no accents, one space between words: how names are compared. */
function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
}

const singular = (w: string) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);

export function readFoodQuery(text: string): FoodQuery {
  const raw = text.trim().replace(/\s+/g, ' ');
  const plain: FoodQuery = { raw, words: raw, amount: null, phrase: false };
  // "1,5 cup" is how half the world types 1.5. "1,000" is left alone.
  const t = raw.toLowerCase().replace(/(\d),(\d{1,2})(?![\d,])/g, '$1.$2').replace(/[½¼¾⅓⅔]/g, (c) => ` ${SIGNS[c]}`).replace(/ +/g, ' ').trim();
  if (MANY.test(` ${t} `)) return plain;

  const made = (num: string, unit: string | null, words: string, phrase: boolean): FoodQuery => {
    let quantity = readNumber(num);
    if (!(quantity > 0) || quantity > 10000 || !/[a-z]/.test(fold(words))) return plain;
    let u = unit ? UNITS[unit.replace(/^fl.*/, 'fl oz')] : null;
    if (!u && quantity >= COUNT_MAX) u = 'g';
    quantity = Math.round(quantity * 1000) / 1000;
    return { raw, words: words.trim(), amount: { quantity, unit: u }, phrase };
  };

  let m = t.match(LEAD_UNIT);
  if (m) return NUTRIENT.test(m[3]) ? plain : made(m[1], m[2], m[3], false);
  m = t.match(TAIL_UNIT);
  if (m) return made(m[2], m[3], m[1], false);
  m = t.match(LEAD_COUNT);
  if (m) return made(m[1], null, m[2], true);
  m = t.match(TAIL_COUNT);
  if (m) return made(m[2], null, m[1], true);
  return plain;
}

/** The text as typed is part of this food's name: "5 Star", "12 grain bread". */
export function namesPhrase(name: string, query: FoodQuery): boolean {
  return ` ${fold(name)} `.includes(` ${fold(query.raw)} `);
}

// "1 cup (8 fl oz)" -> 1 and "cup (8 fl oz)"; "roti" -> 1 and "roti".
function sizeOf(label: string): { n: number; rest: string } {
  const m = label.trim().toLowerCase().match(/^(\d+\/\d+|\d+(?:\.\d+)?)\s*(.*)$/);
  return m ? { n: readNumber(m[1]), rest: m[2] } : { n: 1, rest: label.trim().toLowerCase() };
}

/** "100 g" and "3 oz" are a bare weight; "250 ml bottle" and "1 cup" are not. */
export const isWeight = (label: string): boolean => {
  const { rest } = sizeOf(label);
  return rest !== 'cup' && rest !== 'tbsp' && rest !== 'tsp' && isMeasurementUnit(rest);
};

/** The serving whose label names the unit: "1 cup (8 fl oz)" for a cup. */
function servingNamed(servings: PortionServing[], unit: string): PortionServing | null {
  for (const word of LABEL_WORDS[unit] ?? []) {
    const re = new RegExp(`^${word}s?\\b`);
    // "1 slice" first, then "1 medium slice", then "1 slice, crust not eaten".
    const named = servings.filter((s) => s.grams > 0 && sizeOf(s.label).n === 1);
    const hit = named.find((s) => sizeOf(s.label).rest === word)
      ?? named.find((s) => new RegExp(`^(?:medium|regular)(?: or \\w+)* ${word}\\b`).test(sizeOf(s.label).rest))
      ?? named.find((s) => re.test(sizeOf(s.label).rest));
    if (hit) return hit;
  }
  return null;
}

/** One of this food, for "2 eggs": "1 egg", else "1 medium", else one piece. */
function oneOf(food: PortionFood, words: string): PortionServing | null {
  const single = food.servings.filter((s) => s.grams > 0 && sizeOf(s.label).n === 1 && !isWeight(s.label));
  const nameWords = new Set(`${fold(food.name)} ${fold(words)}`.split(' ').map(singular));
  const first = (s: PortionServing) => singular(fold(sizeOf(s.label).rest).split(' ')[0] ?? '');
  const byName = single.find((s) => nameWords.has(first(s)));
  if (byName) return byName;
  for (const word of ['medium', 'regular', 'piece', 'whole', 'item', 'slice', 'bar', 'large', 'small']) {
    const hit = single.find((s) => first(s) === word);
    if (hit) return hit;
  }
  return single.find((s) => s.is_default) ?? single.find((s) => first(s) === 'serving') ?? null;
}

/** The portion to start from when nothing was typed: the food's own default,
 *  but a cup of coffee, not the "1 fl oz" the USDA gives for drinks, and a
 *  small handful of almonds (an ounce), not "1 nut". */
function usual(food: PortionFood): PortionServing {
  const d = food.servings.find((s) => s.is_default) ?? food.servings[0]
    ?? { label: `100 ${food.base_unit}`, grams: 100 };
  if (/^1 fl oz\b/i.test(d.label)) return servingNamed(food.servings, 'glass') ?? servingNamed(food.servings, 'bottle') ?? servingNamed(food.servings, 'can') ?? d;
  if (d.grams < 5 && /^1 (?:nut|kernel|seed|almond|cashew|raisin|piece|half|chip)\b/i.test(d.label)) {
    return food.servings.find((s) => /^1 oz\b/i.test(s.label)) ?? food.servings.find((s) => s.grams >= 20 && s.grams <= 50) ?? d;
  }
  return d;
}

/** The portion a search row shows, and "+" logs. */
export function portionFor(food: PortionFood, query: FoodQuery | null): Portion {
  const normal: Portion = { quantity: 1, label: usual(food).label, typed: false };
  const amount = query?.amount;
  if (!query || !amount || namesPhrase(food.name, query)) return normal;
  const { quantity, unit } = amount;
  const of = (s: PortionServing | null): Portion => (s ? { quantity, label: s.label, typed: true } : normal);

  if (unit == null) return of(oneOf(food, query.words));
  if (unit === 'serving') return of(food.servings.find((s) => sizeOf(s.label).rest.startsWith('serving')) ?? usual(food));
  if (unit === 'piece') return of(servingNamed(food.servings, 'piece') ?? oneOf(food, query.words));

  const isSpoon = unit === 'tbsp' || unit === 'tsp';
  if (unit === 'cup' || isSpoon) {
    const own = servingNamed(food.servings, unit);
    if (own) return of(own);
    // A cup of an unknown solid can weigh 30 g or 250 g: no guess. A spoon is
    // small enough, and a drink is its own volume.
    return isSpoon || food.base_unit === 'ml' || food.density_g_per_ml ? { quantity, label: unit, typed: true } : normal;
  }
  if (has(MASS_UNITS, unit) || has(VOLUME_UNITS, unit)) return { quantity, label: unit, typed: true };
  return of(servingNamed(food.servings, unit));
}

/** Typed "1 cup yogurt": of the first few matches, the foods that can show a
 *  cup go before the ones that can not. Only the first few, so a worse match
 *  never jumps up for its cup; and only with a unit, as a bare number may be
 *  part of the name ("5 star"). Near misses stay where they are. */
export function amountFirst<T extends PortionFood & { close?: boolean }>(foods: T[], query: FoodQuery, among = 5): T[] {
  if (!query.amount?.unit) return foods;
  const end = foods.slice(0, among).findIndex((f) => f.close);
  const n = end < 0 ? Math.min(among, foods.length) : end;
  const top = foods.slice(0, n);
  const fits = (f: T) => portionFor(f, query).typed;
  return [...top.filter(fits), ...top.filter((f) => !fits(f)), ...foods.slice(n)];
}
