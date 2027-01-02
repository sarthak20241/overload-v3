/**
 * The units a person reads and types. Everything is STORED in metric (kg, cm,
 * metres, grams); this file is the only place that decides what is SHOWN.
 *
 * Five choices, because people mix them: a Canadian lifts in lbs and runs in
 * km, a Briton lifts in kg and runs in miles. Each starts from the country and
 * can be changed wherever it is shown (components/ui/UnitSwitch.tsx) or in
 * Profile > Units.
 *
 * Two traps this file exists to close:
 *  - A prefilled 60 kg shows as 132.3 lbs. Logged untouched, it must save as
 *    60 kg again, not 60.01 kg, or every repeat set is a "new PR". parseLift
 *    takes the weights the box may have been filled from (`known`).
 *  - Android's default language is "English (United States)" everywhere, so the
 *    phone's region says US for most Indian users. The time zone decides.
 *
 * Pure: no React, no storage. Covered by lib/unitPrefs.test.ts.
 */
import { CM_PER_IN, fromCm, KG_PER_LB, type LengthUnit, type WeightUnit } from './bodyLog.ts';
import { MASS_UNITS, VOLUME_UNITS } from './units.ts';
import { dec, locale, tr } from './i18n.ts';

export type { WeightUnit };
/** 'ft' means feet and inches for height, and inches for the tape. */
export type HeightUnit = 'cm' | 'ft';
export type DistanceUnit = 'km' | 'mi';
export type FoodUnit = 'g' | 'oz';

export interface Units {
  /** Weights in the gym: sets, targets, volume, estimated maxes. */
  lift: WeightUnit;
  /** Body weight and goal weight. */
  body: WeightUnit;
  length: HeightUnit;
  distance: DistanceUnit;
  food: FoodUnit;
}
export type UnitKind = keyof Units;

export const UNIT_OPTIONS: { [K in UnitKind]: readonly [Units[K], Units[K]] } = {
  lift: ['kg', 'lbs'],
  body: ['kg', 'lbs'],
  length: ['cm', 'ft'],
  distance: ['km', 'mi'],
  food: ['g', 'oz'],
};

export const METRIC: Units = { lift: 'kg', body: 'kg', length: 'cm', distance: 'km', food: 'g' };

// ─── Country defaults ────────────────────────────────────────────────────────

const US_UNITS: Units = { lift: 'lbs', body: 'lbs', length: 'ft', distance: 'mi', food: 'oz' };
const COUNTRY_UNITS: Record<string, Units> = {
  US: US_UNITS,
  CA: { ...METRIC, lift: 'lbs', body: 'lbs', length: 'ft' },
  GB: { ...METRIC, length: 'ft', distance: 'mi' },
  IE: { ...METRIC, length: 'ft' },
  IN: { ...METRIC, length: 'ft' },
};
// US territories and Liberia measure the way the US does.
for (const c of ['PR', 'GU', 'VI', 'AS', 'MP', 'LR']) COUNTRY_UNITS[c] = US_UNITS;
// Metric, but people say their height in feet. (Philippine gyms mix kg and lbs, so kg stays.)
for (const c of ['PK', 'BD', 'NP', 'LK', 'PH']) COUNTRY_UNITS[c] = { ...METRIC, length: 'ft' };
// Metric, but body weight is said in pounds.
for (const c of ['GT', 'HN', 'SV', 'NI', 'PA', 'DO']) COUNTRY_UNITS[c] = { ...METRIC, lift: 'lbs', body: 'lbs' };
// Pounds, feet and miles in daily life; food labels in grams.
for (const c of ['BS', 'BZ', 'KY']) COUNTRY_UNITS[c] = { ...US_UNITS, food: 'g' };

export function unitsForCountry(country: string | null | undefined): Units {
  const c = (country ?? '').toUpperCase();
  return { ...(Object.hasOwn(COUNTRY_UNITS, c) ? COUNTRY_UNITS[c] : METRIC) };
}

const ZONES: Record<string, string> = {};
const zones = (country: string, prefix: string, names: string) => {
  for (const n of names.split(' ')) ZONES[`${prefix}${n}`] = country;
};
zones('US', 'America/', 'New_York Detroit Chicago Menominee Denver Boise Phoenix Los_Angeles Anchorage Juneau Sitka Metlakatla Yakutat Nome Adak Atka Shiprock Louisville Indianapolis Fort_Wayne Knox_IN');
zones('US', 'Pacific/', 'Honolulu Johnston');
zones('PR', 'America/', 'Puerto_Rico');
zones('VI', 'America/', 'St_Thomas Virgin');
zones('GU', 'Pacific/', 'Guam');
zones('MP', 'Pacific/', 'Saipan');
zones('AS', 'Pacific/', 'Pago_Pago Samoa');
zones('LR', 'Africa/', 'Monrovia');
zones('CA', 'America/', 'Toronto Montreal Vancouver Edmonton Winnipeg Halifax St_Johns Regina Moncton Glace_Bay Goose_Bay Whitehorse Yellowknife Iqaluit Thunder_Bay Nipigon Rainy_River Atikokan Swift_Current Creston Dawson Dawson_Creek Fort_Nelson Inuvik Cambridge_Bay Rankin_Inlet Resolute Pangnirtung Blanc-Sablon Coral_Harbour');
zones('GB', 'Europe/', 'London Belfast Jersey Guernsey Isle_of_Man');
zones('IE', 'Europe/', 'Dublin');
zones('IN', 'Asia/', 'Kolkata Calcutta');
zones('PK', 'Asia/', 'Karachi');
zones('BD', 'Asia/', 'Dhaka Dacca');
zones('NP', 'Asia/', 'Kathmandu Katmandu');
zones('LK', 'Asia/', 'Colombo');
zones('PH', 'Asia/', 'Manila');
zones('GT', 'America/', 'Guatemala');
zones('HN', 'America/', 'Tegucigalpa');
zones('SV', 'America/', 'El_Salvador');
zones('NI', 'America/', 'Managua');
zones('PA', 'America/', 'Panama');
zones('DO', 'America/', 'Santo_Domingo');
zones('BS', 'America/', 'Nassau');
zones('BZ', 'America/', 'Belize');
zones('KY', 'America/', 'Cayman');
const ZONE_PREFIX: [string, string][] = [
  ['America/Indiana/', 'US'], ['America/Kentucky/', 'US'], ['America/North_Dakota/', 'US'],
  ['US/', 'US'], ['Canada/', 'CA'],
];

/**
 * The country whose habits a new install starts from. The time zone wins over
 * the phone's region: see the header. A zone we do not list is a country with
 * no special habits, so it answers null, never the region's "US".
 */
export function homeCountry(p: { timeZone?: string | null; region?: string | null }): string | null {
  const tz = p.timeZone?.trim();
  if (tz && tz.includes('/')) {
    if (Object.hasOwn(ZONES, tz)) return ZONES[tz];
    return ZONE_PREFIX.find(([prefix]) => tz.startsWith(prefix))?.[1] ?? null;
  }
  return p.region?.trim().toUpperCase() || null;
}

/** Stored or server units, each field checked; a bad field takes `fallback`'s. Null when it is no object at all. */
export function readUnits(v: unknown, fallback: Units = METRIC): Units | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const pick = <K extends UnitKind>(k: K): Units[K] =>
    (UNIT_OPTIONS[k] as readonly unknown[]).includes(o[k]) ? o[k] as Units[K] : fallback[k];
  return { lift: pick('lift'), body: pick('body'), length: pick('length'), distance: pick('distance'), food: pick('food') };
}

export const sameUnits = (a: Units, b: Units): boolean =>
  (Object.keys(UNIT_OPTIONS) as UnitKind[]).every((k) => a[k] === b[k]);

/**
 * What a phone that used the app before units existed was showing: sets in kg,
 * distance in km, food in g, and its own kg/lbs and cm/in picks. An update
 * must not change the numbers on someone's screen by itself.
 */
export function unitsBefore(saved: { weightUnit?: string | null; tape?: string | null }): Units {
  return { ...METRIC, body: saved.weightUnit === 'lbs' ? 'lbs' : 'kg', length: saved.tape === 'in' ? 'ft' : 'cm' };
}

// ─── Numbers ─────────────────────────────────────────────────────────────────

const round = (n: number, places: number) => {
  const f = 10 ** places;
  return Math.round(n * f) / f;
};

/** A typed number. Many phones have a comma on the number pad: "62,5". */
export function typedNumber(text: string | null | undefined): number {
  const n = parseFloat(String(text ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

// ─── Weight ──────────────────────────────────────────────────────────────────

/** kg as a number in `unit`, unrounded. For sums, charts and volumes. */
export const weightIn = (kg: number, unit: WeightUnit): number => (unit === 'lbs' ? kg / KG_PER_LB : kg);

/** "60", "62.5", "132.3": one decimal, no trailing .0. */
export function weightNum(kg: number, unit: WeightUnit): string {
  return String(round(weightIn(kg, unit), 1));
}

/** "60kg" / "132.3lbs". */
export const weightText = (kg: number, unit: WeightUnit, gap = ''): string => `${dec(weightNum(kg, unit))}${gap}${unit}`;

/** "-6.2 kg", the difference between the two numbers as they are shown. */
const changeText = (from: number, to: number, unit: string, same: string): string => {
  const d = round(to - from, 1);
  return d === 0 ? same : `${d < 0 ? '\u2212' : '+'}${dec(String(Math.abs(d)))} ${unit}`;
};
export const weightChangeText = (fromKg: number, toKg: number, unit: WeightUnit): string =>
  changeText(Number(weightNum(fromKg, unit)), Number(weightNum(toKg, unit)), unit, tr('Same weight'));
export const tapeChangeText = (from: number, to: number, unit: LengthUnit): string =>
  changeText(fromCm(from, unit), fromCm(to, unit), unit, tr('Same'));

/** What a weight box is filled with. kg keeps two decimals, for 1.25 kg plates. */
export function liftInput(kg: number, unit: WeightUnit): string {
  return unit === 'lbs' ? weightNum(kg, unit) : String(round(kg, 2));
}

/**
 * The kg behind the text in a weight box. `known` is the weights the box may
 * have been filled from: when the text is exactly how one of them reads, that
 * weight comes back untouched.
 */
export function parseLift(text: string, unit: WeightUnit, known: readonly (number | null | undefined)[] = []): number {
  const n = Math.max(0, typedNumber(text));
  const shown = String(round(n, 2));
  for (const kg of known) {
    if (kg != null && kg > 0 && liftInput(kg, unit) === shown) return kg;
  }
  // Four decimals: 135 lbs must come back as 135, and 61.2 kg does not.
  return unit === 'lbs' ? round(n * KG_PER_LB, 4) : n;
}

/** The text of a weight box after the unit switch, for a box someone was typing in. */
export function liftTextIn(text: string, from: WeightUnit, to: WeightUnit, known: readonly (number | null | undefined)[] = []): string {
  if (from === to || !text.trim()) return text;
  return liftInput(parseLift(text, from, known), to);
}

/** One press of - or +: 2.5 kg, or 5 lbs landing on a number the plates can make. */
export function stepLift(text: string, unit: WeightUnit, dir: 1 | -1): string {
  const n = Math.max(0, typedNumber(text));
  if (unit === 'kg') return String(Math.max(0, round(n + dir * 2.5, 2)));
  const onPlates = Math.abs(n / 2.5 - Math.round(n / 2.5)) < 1e-6;
  const next = onPlates ? n + dir * 5 : (dir > 0 ? Math.ceil(n / 5) : Math.floor(n / 5)) * 5;
  return String(Math.max(0, next));
}

/** A weight Drona set, moved to one that can be loaded in this unit (60 kg -> 132.5 lbs). History is never moved. */
export function loadableKg(kg: number, unit: WeightUnit): number {
  if (unit === 'kg' || !(kg > 0)) return kg;
  return round(Math.max(2.5, Math.round(weightIn(kg, 'lbs') / 2.5) * 2.5) * KG_PER_LB, 4);
}

// ─── Distance ────────────────────────────────────────────────────────────────

export const METERS_PER_MILE = 1609.344;
const metersPer = (unit: DistanceUnit) => (unit === 'mi' ? METERS_PER_MILE : 1000);

/** Metres as "5", "3.11": two decimals, no trailing zeros. */
export function distanceNum(meters: number | null | undefined, unit: DistanceUnit): string {
  return String(round(Math.max(0, meters ?? 0) / metersPer(unit), 2));
}

/** The metres behind a distance box; `known` as in parseLift. */
export function parseDistance(text: string, unit: DistanceUnit, known: readonly (number | null | undefined)[] = []): number {
  const n = Math.max(0, typedNumber(text));
  const shown = String(round(n, 2));
  for (const m of known) {
    if (m != null && m > 0 && distanceNum(m, unit) === shown) return m;
  }
  return Math.round(n * metersPer(unit));
}

export function distanceTextIn(text: string, from: DistanceUnit, to: DistanceUnit, known: readonly (number | null | undefined)[] = []): string {
  if (from === to || !text.trim()) return text;
  return distanceNum(parseDistance(text, from, known), to);
}

// ─── Height and tape ─────────────────────────────────────────────────────────

export const tapeUnit = (unit: HeightUnit): LengthUnit => (unit === 'ft' ? 'in' : 'cm');

/** 172 cm -> 5 ft 8 in, to the nearest inch. Never "5 ft 12 in". */
export function feetInches(cm: number): { ft: number; inch: number } {
  const total = Math.round(cm / CM_PER_IN);
  return { ft: Math.floor(total / 12), inch: total % 12 };
}

export const cmFromFeet = (ft: number, inch: number): number => round((ft * 12 + inch) * CM_PER_IN, 1);

/** "172 cm" / "5'8\"". */
export function heightText(cm: number, unit: HeightUnit): string {
  if (unit === 'cm') return `${Math.round(cm)} cm`;
  const { ft, inch } = feetInches(cm);
  return `${ft}'${inch}"`;
}

// ─── Food ────────────────────────────────────────────────────────────────────

const METRIC_FOOD = ['g', 'kg', 'ml', 'l'];
const US_FOOD = ['oz', 'lb', 'fl oz'];
// A label that is only a weight or a volume: "g", "100 g", "1.5 kg". Anything
// else names the portion ("2 slices", "250 ml bottle") and is left alone.
const FOOD_LABEL = /^(?:(\d+(?:\.\d+)?)\s*)?(kg|g|ml|l|fl oz|oz|lb)$/i;

/**
 * A logged amount in the user's food unit: 150 "g" -> 5.3 "oz", 250 "ml" ->
 * 8.5 "fl oz". Cups, spoons and named portions read the same everywhere.
 * Returns the line untouched when there is nothing to convert.
 */
export function foodAmountIn(quantity: number, label: string, unit: FoodUnit): { quantity: number; label: string } {
  const same = { quantity, label };
  const m = label.trim().match(FOOD_LABEL);
  if (!m || !(quantity > 0)) return same;
  const from = m[2].toLowerCase();
  if ((unit === 'g' ? METRIC_FOOD : US_FOOD).includes(from)) return same;
  const total = quantity * (m[1] ? Number(m[1]) : 1);
  const liquid = Object.hasOwn(VOLUME_UNITS, from);
  const base = total * (liquid ? VOLUME_UNITS[from] : MASS_UNITS[from]);
  if (unit === 'g') return { quantity: Math.max(1, Math.round(base)), label: liquid ? 'ml' : 'g' };
  const oz = base / (liquid ? VOLUME_UNITS['fl oz'] : MASS_UNITS.oz);
  // Under an ounce one decimal is too rough: 5 g of oil is 0.18 oz, not 0.2.
  return { quantity: round(oz, oz < 1 ? 2 : 1) || 0.01, label: liquid ? 'fl oz' : 'oz' };
}

/** A catalog serving's own words: "100 g" -> "3.5 oz", "1 roti" as it is. */
export function servingLabelIn(label: string, unit: FoodUnit): string {
  const a = foodAmountIn(1, label, unit);
  return a.label === label ? label : `${a.quantity} ${a.label}`;
}

const isBareWeight = (label: string): boolean => {
  const m = label.trim().match(FOOD_LABEL);
  return !!m && !m[1];
};

/**
 * A count of a bare unit, in the person's unit: 150 x "g" -> 5.3 x "oz". A
 * serving with its own size ("100 g", "1 roti") keeps its count.
 */
export function barePortionIn(quantity: number, label: string, unit: FoodUnit): { quantity: number; label: string } {
  if (!isBareWeight(label)) return { quantity, label };
  return quantity > 0 ? foodAmountIn(quantity, label, unit) : { quantity, label: foodAmountIn(1, label, unit).label };
}

/**
 * The servings to pick from. A person who thinks in ounces also gets a bare
 * "oz" ("fl oz" for a drink), so "6 oz" is 6 of one thing, not 1.7 x "3.5 oz".
 * A bare "g" would read "0.04 oz" there, so it is left out.
 */
export function servingChoices<T extends { label: string; grams: number }>(
  servings: T[], base: 'g' | 'ml', unit: FoodUnit, picked: string,
): { label: string; grams: number }[] {
  const now = picked.trim().toLowerCase();
  const list = unit === 'oz' ? servings.filter((s) => barePortionIn(1, s.label, 'oz').label === s.label) : servings;
  // The unit the line is counted in always has its chip.
  const label = isBareWeight(now) ? barePortionIn(1, now, unit).label
    : unit === 'oz' ? (base === 'ml' ? 'fl oz' : 'oz') : null;
  if (!label || list.some((s) => s.label.toLowerCase() === label)) return list;
  return [...list, { label, grams: VOLUME_UNITS[label] ?? MASS_UNITS[label] }];
}

/** "40 g" / "1.4 oz". */
export function gramsText(grams: number, unit: FoodUnit): string {
  if (unit === 'g') return `${Math.round(grams)} g`;
  const a = foodAmountIn(grams, 'g', 'oz');
  return `${a.quantity} oz`;
}

/**
 * Is a choice kept on this phone still to be sent to this account? One made
 * before sign-in has no owner and goes to the account that signs in. One made
 * by another account on the same phone never does.
 */
export function pendingFor(saved: { pending: boolean; owner?: string | null }, userId: string): boolean {
  return saved.pending && (!saved.owner || saved.owner === userId);
}

// ─── Sentences written in kg ─────────────────────────────────────────────────

const NUM = '\\d[\\d,]*(?:\\.\\d+)?';
const KG = '(?:kgs?|kilograms?|kilos?)\\b';

/**
 * Our own sentences (Drona's cards, a plan's lines, weekly notes) are written
 * on the server in kg and km. This turns "up from 60 kg" into "up from 132.3
 * lbs". Only a number right before the unit moves, so "1.6 g/kg" stays.
 */
export function textInUnits(text: string, units: Units, kind: 'lift' | 'body' = 'lift'): string {
  let out = text;
  if (units[kind] === 'lbs') out = swapUnit(out, KG, 'lbs', (n) => n / KG_PER_LB);
  if (units.distance === 'mi') {
    out = swapUnit(out, '(?:kms?|kilometers?|kilometres?)\\b(?!\\/h)', 'mi', (n) => n * 1000 / METERS_PER_MILE);
  }
  return out;
}

// "Week 3 - 60 kg": the 3 counts weeks, it is not the low end of a range.
const COUNTED = /\b(?:weeks?|wks?|days?|months?|phases?|blocks?|stages?|sessions?|workouts?|sets?|rounds?|steps?|no\.?)\s*#?$/i;

function swapUnit(text: string, unit: string, to: string, f: (n: number) => number): string {
  const one = (s: string) => {
    const v = f(Number(s.replace(/,/g, '')));
    // A total that was whole stays whole: "4,915 kg" -> "10,836 lbs".
    if (v >= 1000) return s.includes(',') ? Math.round(v).toLocaleString(locale('en-US')) : String(Math.round(v));
    return String(round(v, 1));
  };
  return text
    // "71.0 to 69.6 kg", "60-70 kg": both numbers belong to the unit.
    .replace(new RegExp(`(?<![\\d.,])(${NUM})(\\s?(?:to|-|–|→)\\s?)(${NUM})(\\s?)${unit}`, 'gi'),
      (_m, a, mid, b, gap, at: number, all: string) => {
        const [x, y] = [a, b].map((s: string) => Number(s.replace(/,/g, '')));
        // Two ends of one range are near each other: "x 8 - 60 kg" is reps, then a weight.
        const range = !COUNTED.test(all.slice(0, at)) && Math.max(x, y) <= 5 * Math.min(x, y);
        return `${range ? one(a) : a}${mid}${one(b)}${gap}${to}`;
      })
    .replace(new RegExp(`(?<![\\d.,])(${NUM})(\\s?)${unit}`, 'gi'), (_m, a, gap) => `${one(a)}${gap}${to}`);
}
