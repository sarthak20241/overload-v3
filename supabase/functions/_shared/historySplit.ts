/**
 * The split a person trains, read from their logged sessions alone.
 *
 * Someone who brings their history in (Profile > Import, a Hevy CSV) or logs
 * every session as a blank workout has no saved routines, so the TODAY pick
 * (todayPick.ts) had nothing to offer and showed "Build a session", even to an
 * account with 36 imported sessions of Push 1 / Pull 1 / Legs / Pull 2.
 * Imported exercises also all arrive with muscle group "Other", so the pick's
 * muscle reading cannot see them either.
 *
 * What it reads is the session names, which people who import or log by hand
 * keep steady ("Push 1", "Pull 1 + Cardio", "mini legs"):
 *   - each name becomes a day key: "Push 1 + Cardio" -> "push 1",
 *     "mini legs" -> "legs", "Leg 2" -> "legs 2". Generic names ("Morning
 *     workout") and cardio-only sessions say nothing.
 *   - a day is in the split when it was trained at least twice in the last 6
 *     weeks, or (a numbered day) once in the last 2 weeks while a day of its
 *     family ("pull" for "Pull 2") is in the split. A bare "Pull" beside
 *     numbered pull days is not a day of its own.
 *   - the most due day comes first: its family done longest ago ("Pull 1"
 *     waits when "Pull 2" was done yesterday), then the day itself.
 *   - nothing when the last session is more than 3 weeks old: that history is
 *     not what they train now.
 *
 * Each day comes with a workout built from its last full session: the same
 * exercises, the same number of working sets, the reps and the top weight of
 * that session. The TODAY card offers it as a day's own workout
 * (plannedDays.ts DayWorkout), and the save prompt turns the days into
 * routines when the person says yes.
 *
 * Pure: no imports but types, no network. Unit-tested in historySplit.test.ts.
 */
import type { DayWorkout, DayWorkoutExercise } from './plannedDays.ts';

type HistoryExercise = {
  name?: string | null;
  muscle_group?: string | null;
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
  started_at?: string | null;
  finished_at?: string | null;
  created_at?: string | null;
  sets?: HistorySet[] | null;
  workout_sets?: HistorySet[] | null;
}

export interface HistoryDay {
  /** The day key, lower case: "push 1". */
  key: string;
  /** How the person writes it: "Push 1". */
  name: string;
  /** The key without its number: "push". */
  family: string;
  /** Sessions of this day in the last 6 weeks. */
  sessions: number;
  /** When this day was last trained (epoch ms). */
  lastDone: number;
  /** When any day of its family was last trained (epoch ms). */
  familyLastDone: number;
  /** The day as a workout, from its last full session. */
  workout: DayWorkout;
}

export interface HistorySplit {
  /** The split's days, most due first. days[0] is today's pick. */
  days: HistoryDay[];
  /** The same days in the order they were last trained, oldest first: the rotation as it reads. */
  rotation: HistoryDay[];
}

const DAY_MS = 86_400_000;
/** How far back a day must repeat to count. */
const LOOKBACK_DAYS = 42;
/** A day seen once this recently joins when its family is in the split. */
const RECENT_DAYS = 14;
/** A history older than this is not what they train now. */
const STALE_DAYS = 21;
/** Working sets a lifting session needs. */
const MIN_SETS = 3;
/** Exercises a session needs to stand for its day. */
const MIN_EXERCISES = 3;

const one = <T>(v: T | T[] | null | undefined): T | undefined => (Array.isArray(v) ? v[0] : v ?? undefined);
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const ms = (iso: string | null | undefined) => {
  const t = new Date(iso || 0).getTime();
  return Number.isFinite(t) ? t : 0;
};
const startedAt = (w: HistoryWorkout) => ms(w.started_at || w.created_at);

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
const CARDIO_METRICS = new Set(['duration', 'distance_duration', 'resistance_duration']);

/** Anything but letters (Latin, Greek, Cyrillic, Hebrew, Arabic, Indic, Thai, CJK, Hangul) and digits:
 *  emoji and marks. Spelled out, not \p{L}: the app's engine is not promised Unicode property escapes. */
const NOT_A_WORD = /[^0-9A-Za-z\u00C0-\u024F\u0370-\u03FF\u0400-\u04FF\u0590-\u06FF\u0900-\u0DFF\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]+/g;

/** Emoji (surrogate pairs, dingbats, variation selectors, joiners). */
const EMOJI = /[\uD800-\uDFFF\u2600-\u27BF\uFE0F\u200D]/g;

/** The part of a session name that names the day, as written: "Push 1 + Cardio" -> "Push 1".
 *  "Chest & Triceps" stays whole: "&" joins a day's own name, "+" an add-on. */
function writtenDay(name: string): string {
  return name
    .split(/\s*(?:\+|\||,|@|\(|\[)\s*/)[0]
    .replace(EMOJI, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The same, in plain words for comparing: "Chest & Triceps" -> "Chest Triceps". */
function dayPart(name: string): string {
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

const title = (key: string) => key.replace(/(^|\s)(\S)/g, (_, sp: string, c: string) => sp + c.toUpperCase());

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

const isCardioExercise = (ex: HistoryExercise) =>
  CARDIO_METRICS.has(ex.metric_type ?? '') || (ex.muscle_group ?? '').toLowerCase() === 'cardio';

/** A lifting session: at least 3 working sets, not all of them cardio. A set
 *  whose exercise was not read (no name) counts, so a lean read still sees it. */
export function isLiftingSession(w: HistoryWorkout): boolean {
  const all = (w.sets ?? w.workout_sets ?? []).filter(working);
  if (all.length < MIN_SETS) return false;
  if (all.every((s) => !(one(s.exercises)?.name))) {
    return all.some((s) => { const ex = one(s.exercises); return !ex || !isCardioExercise(ex); });
  }
  return isLifting(w);
}

/** A lifting session: at least 3 working sets, not all of them cardio. */
function isLifting(w: HistoryWorkout): boolean {
  const list = exercisesOf(w);
  const sets = list.reduce((n, e) => n + e.sets.length, 0);
  return sets >= MIN_SETS && list.some((e) => !isCardioExercise(e.ex));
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
      muscle_group: (ex.muscle_group ?? '').trim() || 'Other',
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

// ── The split ───────────────────────────────────────────────────────────────

/**
 * The split the person's sessions follow, most due day first, or null when
 * their history shows none (too little, too old, or only generic names).
 * Only sessions started before `now`'s local day count.
 */
export function detectHistorySplit(
  workouts: ReadonlyArray<HistoryWorkout> | null | undefined,
  now: Date = new Date(),
): HistorySplit | null {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const since = startOfToday - LOOKBACK_DAYS * DAY_MS;
  const recent = startOfToday - RECENT_DAYS * DAY_MS;

  type Seen = { key: string; at: number; w: HistoryWorkout; written: string };
  const seen: Seen[] = [];
  let lastLift = 0;
  for (const w of workouts ?? []) {
    const at = startedAt(w);
    if (at <= 0 || at >= startOfToday) continue;
    if (!isLifting(w)) continue;
    lastLift = Math.max(lastLift, at);
    if (at < since) continue;
    const key = sessionKey(w.name);
    if (!key) continue;
    seen.push({ key, at, w, written: writtenDay(w.name ?? '') });
  }
  if (lastLift < startOfToday - STALE_DAYS * DAY_MS) return null;

  const byKey = new Map<string, Seen[]>();
  for (const s of seen) {
    if (!byKey.has(s.key)) byKey.set(s.key, []);
    byKey.get(s.key)!.push(s);
  }
  for (const list of byKey.values()) list.sort((a, b) => b.at - a.at); // newest first

  const regular = [...byKey.keys()].filter((k) => byKey.get(k)!.length >= 2);
  const families = new Set(regular.map(familyOf));
  const numbered = (k: string) => k !== familyOf(k);
  const keys = [
    ...regular,
    // "Pull 2", once lately, beside a regular "Pull 1".
    ...[...byKey.keys()].filter((k) => !regular.includes(k) && numbered(k) && families.has(familyOf(k)) && byKey.get(k)![0].at >= recent),
  ].filter((k, _, all) =>
    // A bare "Pull" ("Pull + Cardio") beside numbered pull days is one of
    // them written loosely, not a day of its own. It still dates the family.
    numbered(k) || !all.some((o) => o !== k && numbered(o) && familyOf(o) === k));
  if (keys.length === 0) return null;

  const familyLast = new Map<string, number>();
  for (const s of seen) familyLast.set(familyOf(s.key), Math.max(familyLast.get(familyOf(s.key)) ?? 0, s.at));

  const days: HistoryDay[] = [];
  for (const key of keys) {
    const list = byKey.get(key)!;
    // How they write it: the newest spelling whose own key is this one.
    const name = list.map((s) => s.written).find((t) => dayPart(t).toLowerCase() === key) ?? title(key);
    // The newest full session stands for the day: a "mini" or "light" one, or
    // one well short of the day's usual exercise count, does not.
    const counts = list.map((s) => exercisesOf(s.w).length).sort((a, b) => a - b);
    const usual = counts[Math.floor(counts.length / 2)];
    const full = (s: Seen) => {
      const n = exercisesOf(s.w).length;
      const cut = dayPart(s.w.name ?? '').toLowerCase().split(' ');
      return n >= Math.min(MIN_EXERCISES, usual) && n >= Math.ceil(usual * 0.6) && !cut.some((w) => MODIFIERS.has(w) && w !== 'day');
    };
    const source = list.find(full) ?? [...list].sort((a, b) => exercisesOf(b.w).length - exercisesOf(a.w).length)[0];
    const workout = workoutFromSession(name, source.w);
    if (!workout) continue;
    days.push({
      key,
      name,
      family: familyOf(key),
      sessions: list.length,
      lastDone: list[0].at,
      familyLastDone: familyLast.get(familyOf(key)) ?? list[0].at,
      workout,
    });
  }
  if (days.length === 0) return null;

  const due = [...days].sort(
    (a, b) => a.familyLastDone - b.familyLastDone || a.lastDone - b.lastDone || b.sessions - a.sessions,
  );
  const rotation = [...days].sort((a, b) => a.lastDone - b.lastDone);
  return { days: due, rotation };
}

/** "Pull 1, Push 1, Legs and Pull 2". */
export function listNames(days: ReadonlyArray<HistoryDay>): string {
  const names = days.map((d) => d.name);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** What the plan or routines would have offered, when the day comes from the person's own way. */
export interface InsteadOf {
  /** The routine's name (for a rest day, the session after it). */
  name: string;
  /** From a Drona plan, not saved routines. */
  fromPlan: boolean;
  /** The plan had a rest day today. */
  rest?: boolean;
}

/**
 * The line under the TODAY card for a day picked from history: where it sits
 * in the rotation and where the weights come from. With `instead`, it also says
 * that the person has been training their own way, and what the plan has.
 */
export function historyReason(split: HistorySplit, now: Date = new Date(), instead?: InsteadOf | null): string {
  const day = split.days[0];
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const last = new Date(day.lastDone);
  const ago = Math.max(1, Math.round((startOfToday - new Date(last.getFullYear(), last.getMonth(), last.getDate()).getTime()) / DAY_MS));
  const when = ago === 1 ? 'yesterday' : `${ago} days ago`;
  if (instead) {
    const own = split.rotation.length > 1 ? `your own ${listNames(split.rotation)} split` : `${day.name} on your own`;
    const whose = instead.fromPlan ? 'Your plan' : 'Your routines';
    const theirs = instead.rest ? `${whose} has a rest day today.` : `${whose} had ${instead.name} next.`;
    return `You've been training ${own} lately, so this follows it. ${theirs}`;
  }
  const lead = split.rotation.length > 1
    ? `Next in your ${listNames(split.rotation)} rotation.`
    : `${day.name} is what you train.`;
  return `${lead} You last did it ${when}, and it starts where you left off.`;
}

/** A short fingerprint of the split's days, so a "Not now" holds until the split changes. */
export function splitSignature(split: HistorySplit): string {
  return split.days.map((d) => d.key).sort().join('|');
}
