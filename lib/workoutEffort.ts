import type { ActiveSet, Exercise } from './types';
import { CARDIO_METRIC_TYPES, CARDIO_MUSCLE_GROUP } from '../supabase/functions/_shared/activityGoals.ts';
import { tr } from './i18n.ts';

/**
 * One effort score for the whole workout, 1 (very easy) to 10 (all out), filled
 * in on the finish sheet and saved in workouts.effort. It is a guess: the
 * person can change it before the save.
 *
 * Each working set gets its own effort, then the score is their average:
 *   - the effort logged on the set (RPE), when there is one;
 *   - a set to failure is 10, a drop set 9;
 *   - a weighted set is held against last time: the reps the person could do
 *     with this weight, minus the reps done, is what was left in the tank. The
 *     same set as last time reads 8 (two reps left);
 *   - with nothing to compare, 7.
 * A short session is one lower and a long one is one higher. On 403 real
 * workouts (Dec 2026) the middle one had 15 working sets, 1 in 10 had under 8
 * and 1 in 10 had 22 or more.
 */
type EffortSet = Pick<ActiveSet,
  'completed' | 'weight_kg' | 'reps' | 'set_type' | 'rpe' | 'rpe_right' | 'duration_seconds'>;

export interface EffortExercise {
  exercise: Pick<Exercise, 'muscle_group' | 'metric_type'>;
  sets: EffortSet[];
  previousSets?: { weight_kg: number; reps: number }[];
  allTimeBestWeight?: number;
}

const UNKNOWN = 7;
const SHORT_SETS = 8;
const LONG_SETS = 22;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * The most weight for one rep (Epley), from last time's sets with two reps left.
 * The best weight ever is used only with no last time: it can be years old.
 */
function bestOneRep(ex: EffortExercise): number {
  const last = (ex.previousSets ?? [])
    .filter((p) => p.weight_kg > 0 && p.reps > 0)
    .map((p) => p.weight_kg * (1 + (p.reps + 2) / 30));
  return last.length ? Math.max(...last) : (ex.allTimeBestWeight ?? 0) * (1 + 1 / 30);
}

function setEffort(s: EffortSet, ex: EffortExercise, oneRep: number): number {
  const logged = Math.max(s.rpe ?? 0, s.rpe_right ?? 0);
  if (logged > 0) return logged;
  if (s.set_type === 'failure') return 10;
  if (s.set_type === 'dropset') return 9;
  const byWeight = (ex.exercise.metric_type ?? 'weight_reps') === 'weight_reps';
  if (!byWeight || !(s.weight_kg > 0) || !(s.reps > 0) || oneRep <= 0) return UNKNOWN;
  const repsLeft = 30 * (oneRep / s.weight_kg - 1) - s.reps;
  return clamp(10 - repsLeft, 4, 10);
}

/** Cardio has no reps to judge by, so its minutes in all decide. */
function cardioEffort(seconds: number): number {
  const min = seconds / 60;
  return min < 20 ? 4 : min < 45 ? 5 : min < 75 ? 6 : 7;
}

const isCardio = (ex: EffortExercise) =>
  ex.exercise.muscle_group === CARDIO_MUSCLE_GROUP && CARDIO_METRIC_TYPES.includes(ex.exercise.metric_type ?? '');

const average = (ns: number[]) => ns.reduce((a, b) => a + b, 0) / ns.length;

/** The score to fill in, or null when only warm-up sets were logged. */
export function guessEffort(exercises: EffortExercise[]): number | null {
  const lifts: number[] = [];
  const cardioLogged: number[] = [];
  let cardioSets = 0;
  let cardioSeconds = 0;
  for (const ex of exercises) {
    const oneRep = bestOneRep(ex);
    for (const s of ex.sets) {
      if (!s.completed || s.set_type === 'warmup') continue;
      if (isCardio(ex)) {
        cardioSets += 1;
        cardioSeconds += s.duration_seconds ?? 0;
        if (s.rpe) cardioLogged.push(s.rpe);
      } else {
        lifts.push(setEffort(s, ex, oneRep));
      }
    }
  }
  const cardio = cardioSets === 0 ? null
    : cardioLogged.length ? average(cardioLogged) : cardioEffort(cardioSeconds);
  if (!lifts.length) return cardio == null ? null : clamp(Math.round(cardio), 1, 10);
  const size = lifts.length < SHORT_SETS ? -1 : lifts.length >= LONG_SETS ? 1 : 0;
  // Cardio beside lifting never makes the day easier.
  return clamp(Math.round(Math.max(average(lifts) + size, cardio ?? 0)), 1, 10);
}

/** What a score means, in words. */
export function effortWord(score: number): string {
  if (score <= 3) return tr('Easy');
  if (score <= 6) return tr('Moderate');
  if (score <= 8) return tr('Hard');
  return tr('All out');
}

/** A whole number from 1 to 10, or null: what workouts.effort accepts. */
export function effortToSave(score: number | null | undefined): number | null {
  return score != null && Number.isInteger(score) && score >= 1 && score <= 10 ? score : null;
}

/** How far a finger moves, in points, before a touch on the effort card counts as a swipe. */
const SWIPE_SLOP = 5;

/**
 * Which way a swipe goes: 'x' changes the effort, 'y' scrolls the sheet, null
 * is too early to say. The longer side wins, so a slanted swipe still counts.
 */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  'worklet';
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < SWIPE_SLOP) return null;
  return ax > ay ? 'x' : 'y';
}

/** A finger at x over ten bars of this width in all: how much is filled, 1 to 10, not rounded. */
export function effortFill(x: number, width: number): number {
  'worklet';
  if (!(width > 0)) return 1;
  return Math.min(10, Math.max(1, (x / width) * 10));
}

/** The score of a fill: the bar the finger is on. */
export function effortOfFill(fill: number): number {
  'worklet';
  return Math.min(10, Math.max(1, Math.ceil(fill)));
}
