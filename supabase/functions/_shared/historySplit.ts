/**
 * Reading a person's logged sessions: which day a session name says it was
 * ("Push 1 + Cardio" -> "push 1", "mini legs" -> "legs"), and a session as a
 * workout to do again. Which of their days comes next is ownPattern.ts.
 *
 * Someone who brings their history in (Profile > Import, a Hevy CSV) or logs
 * every session as a blank workout has no saved routines, and imported
 * exercises arrive with muscle group "Other". Generic names ("Morning
 * workout") and cardio sessions say nothing.
 *
 * Pure: no network. Unit-tested in historySplit.test.ts.
 */
import { muscleParent } from './muscles.ts';
import type { DayWorkout, DayWorkoutExercise } from './plannedDays.ts';

type HistoryExercise = {
  name?: string | null;
  muscle_group?: string | null;
  /** The exact muscle, read when muscle_group says nothing (muscles.ts). */
  target_muscle?: string | null;
  category?: string | null;
  metric_type?: string | null;
};

export interface HistorySet {
  completed?: boolean | null;
  set_type?: string | null;
  weight_kg?: number | string | null;
  reps?: number | string | null;
  duration_seconds?: number | null;
  distance_m?: number | string | null;
  order?: number | null;
  exercise_id?: string | null;
  /** PostgREST sends a to-one embed as an object; untyped supabase-js as a list. */
  exercises?: HistoryExercise | HistoryExercise[] | null;
}

export interface HistoryWorkout {
  name?: string | null;
  routine_id?: string | null;
  started_at?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
  sets?: HistorySet[] | null;
  workout_sets?: HistorySet[] | null;
}

export interface HistoryDay {
  /** The day for comparing, lower case: "push 1". */
  key: string;
  /** How the person writes it ("Push 1"), or its muscles when no name says. */
  name: string;
  /** Sessions of this day in the last 12 weeks. */
  sessions: number;
  /** When this day was last trained (epoch ms). */
  lastDone: number;
  /** The day as a workout, from its last sessions. */
  workout: DayWorkout;
}

export interface HistorySplit {
  /** days[0] is the day that comes next; the rest of the rotation follows. */
  days: HistoryDay[];
  /** The days they keep coming back to, the one trained longest ago first.
   *  Empty when nothing has repeated yet. */
  rotation: HistoryDay[];
}

const one = <T>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : v ?? undefined);
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

// ── Names ───────────────────────────────────────────────────────────────────

/** Words that change how a day went, not which day it was. */
const MODIFIERS = new Set(['mini', 'deload', 'light', 'short', 'quick', 'easy', 'home', 'day']);
/** A time of day or a weekday in front of a name: "Morning core", "Sunday core". */
const WHEN = new Set([
  'morning', 'afternoon', 'evening', 'night', 'late', 'lunch', 'midday', 'weekend',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
]);
/** Names that only say a workout happened. */
const GENERIC = new Set(['', 'workout', 'imported workout', 'training', 'session', 'gym', 'lift', 'lifting']);
/** Names of a cardio or mobility session, not a lifting day. */
const CARDIO_WORDS = /\b(cardio|run|running|jog|walk|walking|elliptical|cycling|cycle|bike|spin|swim|swimming|yoga|stretch|stretching|mobility|treadmill|rowing|erg|hike|hiking|zone|5k|10k)\b/;

/** Anything but letters (Latin, Greek, Cyrillic, Hebrew, Arabic, Indic, Thai, CJK, Hangul) and digits:
 *  emoji and marks. Spelled out, not \p{L}: the app's engine is not promised Unicode property escapes. */
const NOT_A_WORD = /[^0-9A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u06FF\u0900-\u0DFF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]+/g;

/** Emoji (surrogate pairs, dingbats, variation selectors, joiners). */
const EMOJI = /[\uD800-\uDFFF\u2600-\u27BF\uFE0F\u200D]/g;

/** The part of a session name that names the day, as written: "Push 1 + Cardio" -> "Push 1".
 *  "Chest & Triceps" stays whole: "&" joins a day's own name, "+" an add-on. */
export function writtenDay(name: string): string {
  return name
    .split(/\s*(?:\+|\||,|@|\(|\[)\s*/)[0]
    .replace(EMOJI, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same, in plain words for comparing: "Chest & Triceps" -> "Chest Triceps". */
export function dayPart(name: string): string {
  return writtenDay(name).replace(NOT_A_WORD, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The day key of a session name, lower case, or null when the name does not
 * name a day. "Push 1 + Cardio" -> "push 1", "mini legs" -> "legs",
 * "Leg 2" -> "legs 2", "Upper body" -> "upper", "Late night workout" -> null.
 */
export function sessionKey(name: string | null | undefined): string | null {
  let words = dayPart(name ?? '').toLowerCase().split(' ').filter(Boolean);
  while (words.length > 1 && WHEN.has(words[0])) words = words.slice(1);
  words = words.filter((w) => !MODIFIERS.has(w));
  // The name, then at most one number after it: "legs 1 1 2" -> "legs 1".
  const base: string[] = [];
  let n: string | null = null;
  for (const w of words) {
    if (/^\d+$/.test(w)) {
      if (base.length > 0) { n = String(Number(w)); break; }
      continue;
    }
    if (n === null) base.push(w);
  }
  let text = base.join(' ');
  // "Day 1", "Day 2": the day word is the name itself.
  if (!text && n === null) {
    const m = /^day (\d+)\b/.exec(dayPart(name ?? '').toLowerCase().replace(/^(?:\S+ )*?(?=day \d)/, ''));
    if (m) return `day ${Number(m[1])}`;
  }
  if (text === 'leg') text = 'legs';
  text = text.replace(/^(upper|lower|full) body$/, '$1').replace(/^fbd$/, 'full');
  if (GENERIC.has(text) || /^(\w+ )?workout$/.test(text)) return null;
  if (CARDIO_WORDS.test(text)) return null;
  return n ? `${text} ${n}` : text;
}

/** The key without its number: "pull 2" -> "pull". */
export const familyOf = (key: string) => key.replace(/\s+\d+$/, '');

/** "push 1" -> "Push 1". */
export const title = (key: string) => key.replace(/(^|\s)(\S)/g, (_, sp: string, c: string) => sp + c.toUpperCase());

// ── Sessions ────────────────────────────────────────────────────────────────

const working = (s: HistorySet) => !!s && s.completed !== false && s.set_type !== 'warmup';

/** A session's working sets grouped by exercise, in the order they were logged. */
function exercisesOf(w: HistoryWorkout) {
  const sets = (w.sets ?? w.workout_sets ?? [])
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => working(s))
    .sort((a, b) => (num(a.s.order) ?? 0) - (num(b.s.order) ?? 0) || a.i - b.i);
  const byName = new Map<string, { ex: HistoryExercise; sets: HistorySet[] }>();
  for (const { s } of sets) {
    const ex = one(s.exercises);
    const name = (ex?.name ?? '').trim();
    if (!ex || !name) continue;
    const k = name.toLowerCase();
    if (!byName.has(k)) byName.set(k, { ex, sets: [] });
    byName.get(k)!.sets.push(s);
  }
  return [...byName.values()];
}

/** A session, read as a day: its exercises with the sets, reps and top weight of that session. */
export function workoutFromSession(name: string, w: HistoryWorkout): DayWorkout | null {
  const exercises: DayWorkoutExercise[] = [];
  for (const { ex, sets } of exercisesOf(w).slice(0, 20)) {
    const reps = sets.map((s) => num(s.reps) ?? 0).filter((r) => r > 0);
    const weights = sets.map((s) => num(s.weight_kg) ?? 0).filter((x) => x > 0);
    const durations = sets.map((s) => num(s.duration_seconds) ?? 0).filter((x) => x > 0);
    const distances = sets.map((s) => num(s.distance_m) ?? 0).filter((x) => x > 0);
    const top = weights.length > 0 ? Math.max(...weights) : null;
    const repsAtTop = top != null
      ? sets.filter((s) => num(s.weight_kg) === top).map((s) => num(s.reps) ?? 0).filter((r) => r > 0)
      : reps;
    const lastTime = top != null && repsAtTop.length > 0
      ? `Last time ${Math.round(top * 10) / 10} kg x ${repsAtTop.join(', ')}`
      : reps.length > 0 ? `Last time ${reps.join(', ')} reps` : null;
    exercises.push({
      name: (ex.name ?? '').trim().slice(0, 80),
      muscle_group: (muscleParent(ex.muscle_group) ? ex.muscle_group : ex.target_muscle || ex.muscle_group)?.trim() || 'Other',
      category: (ex.category ?? '').trim() || 'Other',
      metric_type: (ex.metric_type ?? '').trim() || 'weight_reps',
      sets: Math.min(Math.max(sets.length, 1), 10),
      reps_min: reps.length > 0 ? Math.min(Math.min(...reps), 100) : 0,
      reps_max: reps.length > 0 ? Math.min(Math.max(...reps), 100) : 0,
      rest_seconds: 90,
      weight_kg: top != null ? Math.round(Math.min(top, 1000) * 10) / 10 : null,
      target_duration_seconds: durations.length > 0 ? Math.round(Math.min(Math.max(...durations), 21600)) : null,
      target_distance_m: distances.length > 0 ? Math.round(Math.min(Math.max(...distances), 200000)) : null,
      note: lastTime ? lastTime.slice(0, 200) : null,
    });
  }
  if (exercises.length === 0) return null;
  return { name: name.slice(0, 80), exercises };
}

/** A short fingerprint of the split's days, so a "Not now" holds until the split changes. */
export function splitSignature(split: HistorySplit): string {
  return split.rotation.map((d) => d.key).sort().join('|');
}
