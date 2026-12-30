import type { ActiveSet } from './types';

/**
 * The total rest of a live workout, for the finish sheet. Each logged set
 * keeps the workout clock at its tap (`logged_at_seconds`; a pause is not in
 * that clock). Rest = the time between two taps, minus the time the later set
 * took. The app never sees a set start, so a set with no time of its own
 * counts as 3 seconds a rep.
 */
export const SECONDS_PER_REP = 3;

type TimedSet = Pick<ActiveSet, 'completed' | 'reps' | 'reps_right' | 'duration_seconds' | 'logged_at_seconds'>;

function setSeconds(s: TimedSet): number {
  if (s.duration_seconds) return s.duration_seconds;
  return ((s.reps || 0) + (s.reps_right || 0)) * SECONDS_PER_REP;
}

/**
 * Null when there is nothing true to show: fewer than two sets, a set with no
 * time (logged before this existed), or under a minute in all (sets ticked off
 * together at the end).
 */
export function totalRestSeconds(exercises: { sets: TimedSet[] }[]): number | null {
  const done = exercises.flatMap((e) => e.sets.filter((s) => s.completed));
  if (done.length < 2 || done.some((s) => s.logged_at_seconds == null)) return null;
  done.sort((a, b) => a.logged_at_seconds! - b.logged_at_seconds!);
  let rest = 0;
  for (let i = 1; i < done.length; i++) {
    rest += Math.max(0, done[i].logged_at_seconds! - done[i - 1].logged_at_seconds! - setSeconds(done[i]));
  }
  return rest >= 60 ? rest : null;
}
