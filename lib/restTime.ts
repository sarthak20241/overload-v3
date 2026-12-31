import type { ActiveSet } from './types';

/**
 * The total rest of a live workout, for the finish sheet. Each logged set
 * keeps the workout clock at its tap (`logged_at_seconds`; a pause is not in
 * that clock). Rest = the time from a set to the next set of the same exercise
 * (or of the same superset), minus the time that next set took. The app never
 * sees a set start, so a set with no time of its own counts as 3 seconds a rep.
 * A tap on Skip says "I am ready": the rest ends there (`rest_ended_at_seconds`).
 * The way to another exercise is not rest: walking, setting up, waiting.
 * A superset can be made or broken later, so each set keeps the partner's set
 * it followed (`paired_after_seconds`), as it was when it was logged.
 */
export const SECONDS_PER_REP = 3;

type TimedSet = Pick<ActiveSet, 'completed' | 'reps' | 'reps_right' | 'duration_seconds' | 'logged_at_seconds' | 'paired_after_seconds' | 'rest_ended_at_seconds'>;
type TimedExercise = { sets: TimedSet[]; supersetGroup?: number | null };

function setSeconds(s: TimedSet): number {
  if (s.duration_seconds) return s.duration_seconds;
  return ((s.reps || 0) + (s.reps_right || 0)) * SECONDS_PER_REP;
}

function newestLogged<S extends TimedSet>(exercises: { sets: S[] }[]): S | null {
  let last: S | null = null;
  for (const s of exercises.flatMap((e) => e.sets)) {
    if (s.completed && s.logged_at_seconds != null && s.logged_at_seconds >= (last?.logged_at_seconds ?? -1)) last = s;
  }
  return last;
}

/** For a set about to be logged on exercise `idx`: when its superset partner's set was logged, if that was the set before it. */
export function pairedAfter(exercises: TimedExercise[], idx: number): number | null {
  const last = newestLogged(exercises);
  const from = last && exercises.findIndex((e) => e.sets.includes(last));
  if (!last || from == null || from === idx) return null;
  const group = exercises[idx]?.supersetGroup;
  return group != null && exercises[from].supersetGroup === group ? last.logged_at_seconds! : null;
}

/** Skip was tapped: the rest after the newest logged set ends now. A second tap changes nothing. */
export function endRestAt<S extends TimedSet, E extends { sets: S[] }>(exercises: E[], atSeconds: number): E[] {
  const last = newestLogged(exercises);
  if (!last || last.rest_ended_at_seconds != null) return exercises;
  return exercises.map((e) => (e.sets.includes(last)
    ? { ...e, sets: e.sets.map((s) => (s === last ? { ...s, rest_ended_at_seconds: atSeconds } : s)) }
    : e));
}

/**
 * Null when there is nothing true to show: fewer than two sets, a set with no
 * time (logged before this existed), or under a minute in all (sets ticked off
 * together at the end, or one set of each exercise).
 */
export function totalRestSeconds(exercises: TimedExercise[]): number | null {
  const done = exercises.flatMap((e, i) => e.sets
    .filter((s) => s.completed)
    .map((s) => ({ s, exercise: i, group: e.supersetGroup ?? null })));
  if (done.length < 2 || done.some(({ s }) => s.logged_at_seconds == null)) return null;
  done.sort((a, b) => a.s.logged_at_seconds! - b.s.logged_at_seconds!);
  let rest = 0;
  for (let i = 1; i < done.length; i++) {
    const [prev, next] = [done[i - 1], done[i]];
    // A set logged before this was kept has no word on it: then the superset of now decides.
    const paired = next.s.paired_after_seconds === undefined
      ? next.group != null && next.group === prev.group
      : next.s.paired_after_seconds === prev.s.logged_at_seconds;
    if (prev.exercise !== next.exercise && !paired) continue;
    const setStart = next.s.logged_at_seconds! - setSeconds(next.s);
    rest += Math.max(0, Math.min(setStart, prev.s.rest_ended_at_seconds ?? Infinity) - prev.s.logged_at_seconds!);
  }
  return rest >= 60 ? rest : null;
}
