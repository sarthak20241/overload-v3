/**
 * "Push is still open": the session of the goal plan that was due on an earlier
 * day and was not trained, because the person rested or the day went by. The
 * session stays due by itself (todayPick.ts), so this only says so and offers
 * two ways on: do it today, or replan the week with Drona.
 *
 * Read by the dashboard's card (components/workout/StillOpenCard) and by the
 * workout reminder (drona-push), so both say it about the same day.
 *
 * Pure: no imports. Unit-tested in stillOpen.test.ts.
 */

/** A session nobody chose to put off is spoken of for this many days. After that it is a break, not a missed day. */
export const MISSED_DAYS = 3;
/** With a rest set by hand on every day since, for this many. */
export const RESTED_DAYS = 7;

export interface StillOpen {
  /** The day it was due, YYYY-MM-DD. */
  due: string;
  /** Days since then, 1 = it was due yesterday. */
  late: number;
  /** They set rest on every day since. False: the day went by with no word. */
  rested: boolean;
  /** Today is the first day back: the one day the reminder says so. `rested`
   *  needs yesterday to be a rest too, so on the next training day it is false.
   *  A day that is a rest itself gets no reminder (dailySuggestion.ts). */
  first: boolean;
}

const localISO = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** `dueDay`: todayPick's, for a session of the plan. `restDays`: the days they set as rest by hand. */
export function stillOpen(dueDay: Date | null | undefined, restDays: readonly string[], now: Date): StillOpen | null {
  if (!dueDay) return null;
  const today = localISO(now);
  const rests = new Set(restDays);
  let late = 0;
  let rested = true;
  for (let at = new Date(dueDay.getFullYear(), dueDay.getMonth(), dueDay.getDate(), 12); localISO(at) < today; at.setDate(at.getDate() + 1)) {
    late += 1;
    if (!rests.has(localISO(at))) rested = false;
    if (late > RESTED_DAYS) return null;
  }
  if (late === 0 || (!rested && late > MISSED_DAYS)) return null;
  return { due: localISO(dueDay), late, rested, first: rested || late === 1 };
}

/** The reminder's words. Never "missed": resting was their choice. */
export function stillOpenPush(name: string): { title: string; body: string } {
  return { title: `${name} is still open`, body: 'Do it today, or replan your week.' };
}
