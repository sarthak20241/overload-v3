/**
 * The one-line reason under the dashboard's TODAY card.
 *
 * "Push · 5 ex" is a label. This is the coaching: why THIS session, today.
 * It is deterministic and computed from the user's own logged sets, so it is
 * true offline, costs nothing, and never says something the data does not
 * support. Three beats, each dropped when the data cannot back it:
 *
 *   1. the gap   - how long since this routine last ran
 *   2. the case  - which muscle in it is the most rested
 *   3. the aim   - the lift that opens the session, at the weight it left off
 *
 * Pure: no React, no network. Unit-tested in todayReason.test.ts.
 * Deliberately NOT the AI coach: the model writes the plan, this narrates it.
 */

import { weightText, type WeightUnit } from './unitPrefs.ts';
import { language, tr, trMuscle } from './i18n.ts';
import { patternLine, type PatternWhy } from '../supabase/functions/_shared/ownPattern.ts';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Why the day comes next in what they really train (`patternLine`), in the app's language. */
export function patternReason(why: PatternWhy, daysAhead = 0): string {
  if (language() === 'en') return patternLine(why, daysAhead);
  if (why.clue === 'weekday') return tr('{day}: you did this {times} of the last {of} times.', { day: tr(WEEKDAYS[why.weekday]), times: why.times, of: why.of });
  if (why.clue === 'order') return tr('After {after}: you did this {times} of the last {of} times.', { after: why.after, times: why.times, of: why.of });
  if (why.clue === 'moved') return tr('{day} is your rest day, so this moved.', { day: tr(WEEKDAYS[why.weekday]) });
  const days = why.days - daysAhead;
  const last = days <= 0 ? tr('You last did this today.') : days === 1 ? tr('You last did this yesterday.') : tr('You last did this {days} days ago.', { days });
  return why.longest ? `${last} ${tr('It has waited longest.')}` : last;
}

export interface ReasonSet {
  completed?: boolean;
  weight_kg?: number | null;
  reps?: number | null;
  muscle_group?: string | null;
  exercises?: { name?: string | null; muscle_group?: string | null } | null;
}

export interface ReasonWorkout {
  id: string;
  name?: string | null;
  started_at: string;
  routine_id?: string | null;
  sets?: ReasonSet[] | null;
}

export interface ReasonRoutine {
  id: string;
  name?: string | null;
  routine_exercises?:
    | {
        /** Position in the session. Supabase returns this join UNORDERED, so
         *  never trust array position. */
        order?: number | null;
        exercises?: { name?: string | null; muscle_group?: string | null } | null;
      }[]
    | null;
}

export interface TodayReasonInput {
  routine: ReasonRoutine | null | undefined;
  workouts: ReasonWorkout[] | null | undefined;
  /** Defaults to now; injectable for tests. */
  now?: Date;
  /** The unit the person lifts in. */
  unit: WeightUnit;
}

// Catch-all buckets, not anatomy. Calling one of these "your most rested
// muscle" reads as a bug to anyone who lifts, and on a real account it is the
// bucket a custom exercise lands in by default, so it wins the "rested" race
// far too often.
const NOT_A_MUSCLE = new Set(['other', 'full body', 'cardio', 'olympic', 'compound', '']);

const startedMs = (w: ReasonWorkout) => {
  const t = new Date(w.started_at).getTime();
  return Number.isFinite(t) ? t : 0;
};

const setName = (s: ReasonSet) => s.exercises?.name?.trim() || '';
const setMuscle = (s: ReasonSet) => (s.exercises?.muscle_group || s.muscle_group || '').trim();

/** Whole days between two instants, floored, never negative. */
function daysBetween(then: number, now: number): number {
  return Math.max(0, Math.floor((now - then) / 86400000));
}

/**
 * A sentence explaining today's pick, or null when the data cannot support one
 * (no history at all, or no routine). Safe to render directly.
 */
export function todayReason(input: TodayReasonInput): string | null {
  const { routine, unit } = input;
  const workouts = (input.workouts ?? []).filter((w) => w && w.started_at);
  if (!routine || workouts.length === 0) return null;

  const now = (input.now ?? new Date()).getTime();
  const routineName = routine.name?.trim() || tr('this session');

  // ── 1. The gap ─────────────────────────────────────────────────────────────
  // Match on routine_id, falling back to the name: a session started before the
  // routine existed (or logged as a one-off) still counts as the same work.
  const lowerName = routineName.toLowerCase();
  const mine = workouts.filter(
    (w) =>
      (w.routine_id && w.routine_id === routine.id) ||
      (w.name && w.name.trim().toLowerCase() === lowerName),
  );
  const lastRunMs = mine.length > 0 ? Math.max(...mine.map(startedMs)) : null;
  const gap =
    lastRunMs != null
      ? (() => {
          const d = daysBetween(lastRunMs, now);
          if (d === 0) return tr('Second {routineName} today', { routineName });
          return (d === 1 ? tr('{d} day since {routineName}', { d, routineName }) : tr('{d} days since {routineName}', { d, routineName }));
        })()
      : tr('First {routineName} on record', { routineName });

  // ── 2. The case ────────────────────────────────────────────────────────────
  // The routine's own muscles, ranked by how long since each was last worked.
  // A muscle with NO history is untrained, not rested, so it is left out: the
  // card should never claim someone is "rested" on work they have never done.
  const lastByMuscle = new Map<string, number>();
  for (const w of workouts) {
    const t = startedMs(w);
    for (const s of w.sets ?? []) {
      if (s.completed === false) continue;
      const m = setMuscle(s);
      if (!m) continue;
      if (t > (lastByMuscle.get(m) ?? 0)) lastByMuscle.set(m, t);
    }
  }
  // Sorted once here: everything downstream reads the session in its real order.
  const orderedExercises = [...(routine.routine_exercises ?? [])].sort(
    (a, b) => (a?.order ?? Number.MAX_SAFE_INTEGER) - (b?.order ?? Number.MAX_SAFE_INTEGER),
  );
  const routineMuscles = Array.from(
    new Set(
      orderedExercises
        .map((re) => (re?.exercises?.muscle_group || '').trim())
        .filter((m) => m && !NOT_A_MUSCLE.has(m.toLowerCase())),
    ),
  );
  const rested = routineMuscles
    .filter((m) => lastByMuscle.has(m))
    .sort((a, b) => (lastByMuscle.get(a) ?? 0) - (lastByMuscle.get(b) ?? 0))[0];

  // ── 3. The aim ─────────────────────────────────────────────────────────────
  // The first exercise in the routine that carries real load, and the heaviest
  // weight it was last completed at, so "opens at" is a number to beat rather
  // than a guess. Bodyweight movements carry no weight and are skipped.
  const heaviestByExercise = new Map<string, { weight: number; at: number }>();
  for (const w of workouts) {
    const t = startedMs(w);
    for (const s of w.sets ?? []) {
      if (s.completed === false) continue;
      const kg = typeof s.weight_kg === 'number' ? s.weight_kg : 0;
      if (!(kg > 0)) continue;
      const n = setName(s);
      if (!n) continue;
      const prev = heaviestByExercise.get(n);
      // Latest session wins; within it, the heaviest set.
      if (!prev || t > prev.at || (t === prev.at && kg > prev.weight)) {
        heaviestByExercise.set(n, { weight: t === prev?.at ? Math.max(kg, prev.weight) : kg, at: t });
      }
    }
  }
  let aim: string | null = null;
  for (const re of orderedExercises) {
    const n = re?.exercises?.name?.trim();
    if (!n) continue;
    const hit = heaviestByExercise.get(n);
    if (hit) {
      aim = tr('{n} opens at {weight}', { n, weight: weightText(hit.weight, unit, ' ') });
      break;
    }
  }
  if (!aim && lastRunMs == null) {
    const first = orderedExercises.find((re) => re?.exercises?.name?.trim());
    const n = first?.exercises?.name?.trim();
    if (n) aim = tr('{n} sets your baseline', { n });
  }

  const parts = [gap, rested ? tr('{rested} is your most rested', { rested: trMuscle(rested) }) : null, aim].filter(
    (p): p is string => !!p,
  );
  return parts.join('. ') + '.';
}
