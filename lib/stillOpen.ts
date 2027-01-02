/**
 * The dashboard's "Push is still open" card: its words, when it shows, and what
 * Drona is told when they tap "Replan my week". The rule itself is shared with
 * the server (supabase/functions/_shared/stillOpen).
 *
 * Pure: no React, no storage. The stored value is read by StillOpenCard.
 */
import type { StillOpen } from '../supabase/functions/_shared/stillOpen';
import type { CoachTopic } from './coachTopic';
import { tr } from './i18n.ts';

export { stillOpen, type StillOpen } from '../supabase/functions/_shared/stillOpen';

/** What this phone remembers of the last card. */
export interface StillOpenSeen {
  /** The day that card's session was due. */
  due: string;
  /** The day the card showed. */
  day: string;
  /** Answered, or put off with Later. */
  answered: boolean;
}

/** With no rest set by hand, the card comes this often at most: a person who
 *  trains less than the plan asks must not see it after every session. */
export const QUIET_DAYS = 7;

const WEEKDAYS = [tr('Sunday'), tr('Monday'), tr('Tuesday'), tr('Wednesday'), tr('Thursday'), tr('Friday'), tr('Saturday')];
const dayMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const weekday = (iso: string) => WEEKDAYS[new Date(dayMs(iso)).getUTCDay()];

/** One day per session: on that day until answered, and never again after it. */
export function showStillOpen(open: StillOpen, seen: StillOpenSeen | null, today: string): boolean {
  if (!seen) return true;
  if (seen.due === open.due) return seen.day === today && !seen.answered;
  return open.rested || (dayMs(today) - dayMs(seen.day)) / 86_400_000 >= QUIET_DAYS;
}

export function stillOpenWords(open: StillOpen, name: string): { title: string; body: string } {
  const why = open.rested
    ? (open.late === 1 ? tr('You rested yesterday.') : tr('You rested {late} days.', { late: open.late }))
    : (open.late === 1 ? tr('It was up yesterday.') : tr('It was up on {due}.', { due: weekday(open.due) }));
  return { title: tr('{name} is still open', { name }), body: tr('{why} What now?', { why }) };
}

/** "Replan my week": a request, so Drona answers with the change card at once. */
export function replanTopic(open: StillOpen, name: string, exerciseCount: number, today: string): CoachTopic {
  const left = (7 - new Date(dayMs(today)).getUTCDay()) % 7;
  const said = tr('Replan my week so {name} still fits in.', { name });
  return {
    source: 'still_open',
    title: tr('Replan the week: {name}', { name }),
    facts: [
      `${name} (${exerciseCount} exercises) was due on ${weekday(open.due)} ${open.due}. ${open.rested ? 'They chose to rest.' : 'It was not trained.'}`,
      `With no change it is today's session, and every session after it moves on by the same number of days.`,
      left === 0 ? 'Today is Sunday, the last day of this week.' : `This week ends on Sunday, ${left} ${left === 1 ? 'day' : 'days'} after today.`,
      `They want this week's sessions fitted into the days left: one change_schedule card with every day from today to Sunday that changes. One session a day, and rest between days that train the same muscles. When they do not all fit, say which one goes to next week.`,
      `They tapped the button: "${said}"`,
    ],
    ask: said,
    wrote: said,
  };
}
