/**
 * Exercise search: one set of rules for the Add Exercise sheet and the
 * Exercise Library screen.
 *
 * What a person types is read the way they mean it:
 *   - words in any order, each from the start of a word ("incline db press");
 *     never from the middle ("rdl" is not in "Hurdle Hops")
 *   - plurals, hyphens and spaces do not matter ("pull up", "pullups", "Pull-up")
 *   - gym short names and other names ("ohp", "press up", "stairmaster")
 *   - muscles, also the exact one ("lats", "rear delts"), and equipment
 *   - a typing mistake ("hip thurst"), only when nothing matches as typed
 *
 * Order: the exact name, then how well the name fits. Exercises the person did
 * before and well-known ones move up, but never past an exact name.
 *
 * Pure: no I/O, runs on the phone. Covered by exerciseSearch.test.ts.
 */
import { COMMON_EXERCISE_NAMES, muscleParentOf } from './exercises';
import { isYoga } from '../supabase/functions/_shared/yogaPoses.ts';

export interface SearchableExercise {
  name: string;
  muscle_group: string;
  category: string;
  /** The exact muscle and what the exercise needs: catalog rows only. */
  target_muscle?: string | null;
  equipment?: string[] | null;
}

export interface SearchOptions {
  /** Lower-case name -> when it was last done (ms). See getLocalLastDone. */
  lastDone?: ReadonlyMap<string, number>;
  /** Lower-case names of the exercises the person made. */
  ownNames?: ReadonlySet<string>;
}

export interface SearchResult<T> {
  results: T[];
  /** Nothing matched as typed: these are the closest names. */
  closest: boolean;
}

// ── Words ────────────────────────────────────────────────────────────────────

const IRREGULAR: Record<string, string> = {
  calves: 'calf', flye: 'fly', flyes: 'fly', flies: 'fly', flys: 'fly',
  // The usual misspelling, also in names people made themselves.
  dumbell: 'dumbbell', dumbells: 'dumbbell',
};

/** One form for a word and its plural: "crunches" -> "crunch", "triceps" -> "tricep". */
export function stem(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (w.length < 3 || !w.endsWith('s') || /(?:ss|us|is)$/.test(w)) return w;
  if (/(?:ss|sh|ch|x)es$/.test(w)) return w.slice(0, -2);
  return w.slice(0, -1);
}

const wordsOf = (text: string): string[] =>
  text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);

interface Token {
  raw: string;
  stem: string;
  /** Typed as a plural, so the word is finished: "lats" is not "lateral". */
  plural: boolean;
}
const token = (raw: string): Token => {
  const s = stem(raw);
  return { raw, stem: s, plural: s !== raw };
};
const tokensOf = (text: string) => wordsOf(text).map(token);

// ── Other names ──────────────────────────────────────────────────────────────
// Keys are in stem form. The words as typed are always tried too, so a line
// here only adds results.

export const OTHER_NAMES: Record<string, string[]> = {
  // Short names
  db: ['dumbbell'],
  bb: ['barbell'],
  kb: ['kettlebell'],
  bw: ['bodyweight'],
  ohp: ['overhead press', 'military press', 'shoulder press'],
  bp: ['bench press'],
  cgbp: ['close grip bench press'],
  dl: ['deadlift'],
  rdl: ['romanian deadlift'],
  sldl: ['stiff leg deadlift'],
  bss: ['bulgarian split squat'],
  ghr: ['glute ham raise'],
  ghd: ['glute ham raise'],
  // The same exercise under another name
  'shoulder press': ['overhead press', 'military press'],
  'overhead press': ['shoulder press', 'military press'],
  'military press': ['overhead press'],
  'incline bench': ['incline bench press'],
  'decline bench': ['decline bench press'],
  'press up': ['push up'],
  pressup: ['push up'],
  // With "machine", or the yoga pose comes too.
  'pec deck': ['butterfly machine'],
  'pec fly': ['chest fly', 'butterfly machine'],
  'chest fly': ['butterfly machine'],
  'reverse fly': ['rear delt fly'],
  'side raise': ['lateral raise'],
  'farmer carry': ['farmer walk'],
  'nose breaker': ['skull crusher'],
  woodchopper: ['wood chop'],
  'back extension': ['hyperextension'],
  single: ['one'],
  one: ['single'],
  unilateral: ['one', 'single'],
  resistance: ['band'],
  // Cardio
  running: ['run', 'jog'],
  jogging: ['jog', 'run'],
  walking: ['walk'],
  skipping: ['jump rope'],
  cycle: ['bike', 'cycling'],
  cycling: ['bike'],
  bicycle: ['bike', 'cycling'],
  spinning: ['bike'],
  rower: ['rowing machine'],
  'rowing erg': ['rowing machine'],
  'cross trainer': ['elliptical'],
  stairmaster: ['stair climber', 'step mill'],
  // Muscles in everyday words
  pec: ['chest'],
  pectoral: ['chest'],
  deltoid: ['delt'],
  ham: ['hamstring'],
  bi: ['bicep'],
  tri: ['tricep'],
  trapezius: ['trap'],
  booty: ['glute'],
  butt: ['glute'],
  bum: ['glute'],
  'inner thigh': ['adductor'],
  'outer thigh': ['abductor', 'glute medius'],
};

/** A body part that is many muscles. Weaker, so "leg curl" stays about leg curls. */
export const BODY_PARTS: Record<string, string[]> = {
  leg: ['quad', 'hamstring', 'glute', 'calf'],
  arm: ['bicep', 'tricep', 'forearm'],
  thigh: ['quad', 'hamstring'],
  ab: ['core'],
  delt: ['shoulder'],
  'lower body': ['quad', 'hamstring', 'glute', 'calf'],
  'upper body': ['chest', 'back', 'shoulder', 'bicep', 'tricep'],
};

/** Words that say nothing in the middle of a search. */
const FILLER = new Set(['a', 'an', 'the', 'with', 'on', 'for', 'of', 'and', 'to', 'in', 'my', 'exercise', 'workout']);

interface Variant { tokens: Token[]; compact: string; cost: number }
const MAX_VARIANTS = 16;

/** The query as typed, then with its other names filled in. */
function variantsOf(query: string): Variant[] {
  let typed = tokensOf(query).slice(0, 8);
  // The last word may still be half typed ("in" for "incline"), so it stays.
  const useful = typed.filter((t, i) => i === typed.length - 1 || !FILLER.has(t.raw));
  if (useful.length > 0) typed = useful;
  const out: Variant[] = [];
  const walk = (i: number, done: Token[], cost: number) => {
    if (out.length >= MAX_VARIANTS) return;
    if (i >= typed.length) {
      out.push({ tokens: done, compact: done.map((t) => t.stem).join(''), cost });
      return;
    }
    walk(i + 1, [...done, typed[i]], cost);
    for (const size of [2, 1]) {
      if (i + size > typed.length) continue;
      const key = typed.slice(i, i + size).map((t) => t.stem).join(' ');
      (OTHER_NAMES[key] ?? []).forEach((name, n) => walk(i + size, [...done, ...tokensOf(name)], cost + 5 + n * 5));
      const alone = typed.length === size;
      (BODY_PARTS[key] ?? []).forEach((name) => walk(i + size, [...done, ...tokensOf(name)], cost + (alone ? 10 : 120)));
    }
  };
  walk(0, [], 0);
  return out;
}

// ── An exercise, ready to match ──────────────────────────────────────────────

/** Equipment worth a word in the search. A bench or a rack is in too many. */
const EQUIPMENT_WORDS: Record<string, string> = {
  barbell: 'barbell', dumbbells: 'dumbbell', kettlebell: 'kettlebell', bands: 'band',
  cable: 'cable', machine: 'machine', cardio_machine: 'machine', medicine_ball: 'medicine ball', straps: 'trx',
};

interface Doc {
  words: number;
  compact: string;
  /** The name from each word on, with no spaces: "pullup", "up". */
  tails: string[];
  rawTails: string[];
  /** Where a word ends inside each tail. */
  ends: ReadonlySet<number>[];
  muscles: string[];
  tools: string[];
}

const docs = new WeakMap<object, Doc>();

function docOf(ex: SearchableExercise): Doc {
  const known = docs.get(ex);
  if (known) return known;
  const name = tokensOf(ex.name);
  const ends = name.map((_, i) => {
    const at = new Set<number>();
    let length = 0;
    for (const t of name.slice(i)) at.add(length += t.stem.length);
    return at;
  });
  const field = (v?: string | null) => (v && v !== 'Other' ? tokensOf(v).map((t) => t.stem) : []);
  // The label says what it needs; the category calls a kettlebell a dumbbell.
  const tools = ex.equipment
    ? [
        ...ex.equipment.flatMap((n) => n.split('|')).flatMap((n) => EQUIPMENT_WORDS[n]?.split(' ') ?? []),
        ...(isBodyweight(ex) ? ['bodyweight'] : []),
      ]
    : field(ex.category);
  const doc: Doc = {
    words: name.length,
    compact: name.map((t) => t.stem).join(''),
    tails: name.map((_, i) => name.slice(i).map((t) => t.stem).join('')),
    rawTails: name.map((_, i) => name.slice(i).map((t) => t.raw).join('')),
    ends,
    // "Grip" is a forearm muscle too.
    muscles: [ex.muscle_group, ex.target_muscle, muscleParentOf(ex.muscle_group), muscleParentOf(ex.target_muscle ?? '')].flatMap(field),
    tools: isYoga(ex.name) ? [...tools, 'yoga'] : tools,
  };
  docs.set(ex, doc);
  return doc;
}

// ── Matching ─────────────────────────────────────────────────────────────────

/** Points for one word. 0 = no match. */
const WHOLE = 40;
const START = 20;
const NEAR = 5;

/** Fewest typing mistakes that turn `typed` into the start of `word`; two swapped letters count as one. */
function mistakes(typed: string, word: string, max: number): number {
  const w = word.slice(0, typed.length + max);
  let before: number[] = [];
  let prev = Array.from({ length: w.length + 1 }, (_, j) => j);
  for (let i = 1; i <= typed.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= w.length; j += 1) {
      const same = typed[i - 1] === w[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + same);
      if (i > 1 && j > 1 && typed[i - 1] === w[j - 2] && typed[i - 2] === w[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > max) return max + 1;
    before = prev;
    prev = row;
  }
  return Math.min(...prev);
}

function nearly(t: Token, word: string): boolean {
  // Short words have too many neighbours, and people rarely miss the first letter.
  if (t.stem.length < 4 || t.stem[0] !== word[0]) return false;
  const max = t.stem.length >= 7 ? 2 : 1;
  return mistakes(t.stem, word, max) <= max;
}

function inName(t: Token, doc: Doc, near: boolean): number {
  let best = 0;
  for (let i = 0; i < doc.tails.length; i += 1) {
    const tail = doc.tails[i];
    if (tail.startsWith(t.stem)) {
      if (doc.ends[i].has(t.stem.length)) return WHOLE;
      // Past the end of the first word ("benchpress") it needs four letters to count.
      const firstWord = Math.min(...doc.ends[i]);
      if (!t.plural && (t.stem.length < firstWord || t.stem.length >= 4)) best = START;
    }
    // "pres" looks like a plural on the way to "press".
    if (t.plural && doc.rawTails[i].startsWith(t.raw)) best = START;
    if (near && best === 0 && nearly(t, tail)) best = NEAR;
  }
  return best;
}

/** In "Triceps Lateral Head": "lat" must not find it. */
const HEAD_WORDS = new Set(['lateral', 'medial', 'long', 'short', 'head']);

function inWords(t: Token, words: string[], near: boolean): number {
  let best = 0;
  for (const w of words) {
    if (w === t.stem) return WHOLE;
    if (!t.plural && t.stem.length >= 3 && !HEAD_WORDS.has(w) && w.startsWith(t.stem)) best = START;
    else if (near && best === 0 && nearly(t, w)) best = NEAR;
  }
  return best;
}

interface Hit {
  points: number;
  /** All words are in the name; all words are its muscle. */
  name: boolean;
  muscle: boolean;
  /** The words found in the name, joined. */
  named: string;
}

/** Every word must match somewhere; null when one does not. */
function match(tokens: Token[], doc: Doc, near: boolean, from = 0, known: (Hit | null | undefined)[] = []): Hit | null {
  if (from >= tokens.length) return { points: 0, name: true, muscle: true, named: '' };
  if (known[from] !== undefined) return known[from]!;
  const t = tokens[from];
  let best: Hit | null = null;
  const take = (points: number, name: string, muscle: boolean, next: number) => {
    if (points === 0) return;
    const rest = match(tokens, doc, near, next, known);
    if (!rest) return;
    const hit = {
      points: points + rest.points, name: !!name && rest.name, muscle: muscle && rest.muscle, named: name + rest.named,
    };
    if (!best || Number(hit.name) > Number(best.name) || (hit.name === best.name && hit.points > best.points)) best = hit;
  };
  const name = inName(t, doc, near);
  const muscle = inWords(t, doc.muscles, near);
  if (name) take(name, t.stem, muscle > 0, from + 1);
  else if (muscle) take(muscle, '', true, from + 1);
  else take(inWords(t, doc.tools, near), '', false, from + 1);
  // Two words that are one in the name: "dead lift", "pull down".
  const next = tokens[from + 1];
  if (next) {
    const joined = { raw: t.raw + next.raw, stem: t.raw + next.stem, plural: next.plural };
    if (joined.stem.length >= 4) take(inName(joined, doc, near) * 2, joined.stem, false, from + 2);
  }
  known[from] = best;
  return best;
}

const MUSCLE_WORDS = new Set([
  'chest', 'back', 'shoulder', 'bicep', 'tricep', 'quad', 'hamstring', 'glute', 'calf', 'core', 'forearm',
  'lat', 'trap', 'delt', 'ab', 'oblique', 'cardio', 'neck',
]);

function scoreOf(variant: Variant, doc: Doc, near: boolean, typed: boolean): number {
  const hit = match(variant.tokens, doc, near);
  if (!hit) return 0;
  const perWord = hit.points / variant.tokens.length;
  // The exact name as typed is out of reach for the extra points below. Under
  // another name ('ohp') it leads, but what they do every week can pass it.
  if (doc.compact === variant.compact) return typed ? 1000 : 520 - variant.cost;
  // Its whole name, and the rest of the words are what it is: "barbell squat" is Squat.
  if (hit.named === doc.compact) return 500 + perWord - variant.cost;
  // A muscle by itself ("back"): what trains it, before what only has the word.
  const muscleOnly = variant.tokens.every((t) => MUSCLE_WORDS.has(t.stem));
  let base = 300;
  if (hit.muscle) base = 400;
  else if (hit.name) base = muscleOnly ? 280 : 400 - Math.min(40, (doc.words - variant.tokens.length) * 5);
  if (hit.name && (!muscleOnly || hit.muscle)) {
    if (doc.compact.startsWith(variant.compact)) base += 50;
    else if (doc.compact.includes(variant.compact)) base += 30;
  }
  return base + perWord - variant.cost;
}

/**
 * Reads every name ahead of the first letter typed, a few at a time: the whole
 * catalog in one go would hold a slow phone. Returns a stop.
 */
export function prepareSearch(list: readonly SearchableExercise[]): () => void {
  let at = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const step = () => {
    for (const end = Math.min(at + 50, list.length); at < end; at += 1) docOf(list[at]);
    timer = at < list.length ? setTimeout(step, 0) : undefined;
  };
  timer = setTimeout(step, 0);
  return () => clearTimeout(timer);
}

/** With no query the list comes back as it is. */
export function searchExercises<T extends SearchableExercise>(query: string, list: T[], opts: SearchOptions = {}): SearchResult<T> {
  const variants = variantsOf(query);
  if (variants.length === 0 || variants[0].tokens.length === 0) return { results: list, closest: false };
  const now = Date.now();
  const run = (near: boolean): T[] => {
    const found: { ex: T; key: string; score: number }[] = [];
    for (const ex of list) {
      const doc = docOf(ex);
      let score = 0;
      // The first variant is always the words as typed.
      for (const v of variants) score = Math.max(score, scoreOf(v, doc, near, v === variants[0]));
      if (score <= 0) continue;
      const key = ex.name.toLowerCase();
      const done = opts.lastDone?.get(key);
      // 150 when done today, down to 110 after two months.
      if (done != null) score += 150 - Math.min(40, Math.max(0, now - done) / 86_400_000 / 1.5);
      if (opts.ownNames?.has(key)) score += 60;
      if (COMMON_EXERCISE_NAMES.has(key)) score += 80;
      found.push({ ex, key, score });
    }
    // A plain compare: localeCompare is slow on a phone.
    found.sort((a, b) => b.score - a.score || a.key.length - b.key.length || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return found.map((f) => f.ex);
  };
  const exact = run(false);
  if (exact.length > 0) return { results: exact, closest: false };
  const near = run(true);
  return { results: near, closest: near.length > 0 };
}

// ── Filters ──────────────────────────────────────────────────────────────────

export const EQUIPMENT_FILTERS = ['Barbell', 'Dumbbell', 'Machine', 'Cable', 'Bodyweight', 'Kettlebell', 'Bands'] as const;
export type EquipmentFilter = (typeof EQUIPMENT_FILTERS)[number];

const FILTER_LABELS: Record<Exclude<EquipmentFilter, 'Bodyweight'>, string[]> = {
  Barbell: ['barbell'],
  Dumbbell: ['dumbbells'],
  Machine: ['machine', 'cardio_machine'],
  Cable: ['cable'],
  Kettlebell: ['kettlebell'],
  Bands: ['bands'],
};
const BODYWEIGHT_KIT = new Set(['pull_up_bar', 'dip_bars', 'straps']);

function isBodyweight(ex: SearchableExercise): boolean {
  if (ex.category === 'Bodyweight') return true;
  // Some rows say "Other" ("Pull-ups"). Swimming needs nothing too, but it is cardio.
  return !!ex.equipment && ex.muscle_group !== 'Cardio' && ex.equipment.every((n) => BODYWEIGHT_KIT.has(n));
}

/** Rows with no label (made by the person, or the built-in list) go by their category and name. */
export function usesEquipment(ex: SearchableExercise, filter: EquipmentFilter): boolean {
  if (filter === 'Bodyweight') return isBodyweight(ex);
  if (ex.equipment) {
    const needs = ex.equipment.flatMap((n) => n.split('|'));
    return FILTER_LABELS[filter].some((x) => needs.includes(x));
  }
  return ex.category === filter || wordsOf(ex.name).some((w) => stem(w) === stem(filter.toLowerCase()));
}

/**
 * "Front Delts" is in Shoulders. A catalog row filed under "Other" counts for
 * the muscle it trains (Goblet Squat is Quads).
 */
export function trainsGroup(ex: SearchableExercise, group: string): boolean {
  if (ex.muscle_group === group || muscleParentOf(ex.muscle_group) === group) return true;
  return ex.muscle_group === 'Other' && !!ex.target_muscle &&
    (ex.target_muscle === group || muscleParentOf(ex.target_muscle) === group);
}
