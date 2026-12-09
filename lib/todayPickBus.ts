/**
 * Tells the dashboard that today's saved TODAY pick changed somewhere else in
 * the app. Drona's schedule card is applied inside the coach sheet, which sits
 * over the dashboard and never takes its focus, so without this the card kept
 * the old session until the next refocus or restart.
 *
 * Pure, no imports: covered by lib/coachSchedule.test.ts.
 */

export interface AnnouncedPick {
  day: string;
  kind: 'planned' | 'rest' | 'new';
  routine_id: string | null;
  resumes_on: string | null;
  scheduled: boolean;
  basis: string;
}

type Listener = (row: AnnouncedPick) => void;
const listeners = new Set<Listener>();

/** Listen for a new pick. Returns the unsubscribe. */
export function onTodayPickChanged(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Hand a freshly saved pick to every listener. A listener that throws never
 *  stops the others. */
export function announceTodayPick(row: AnnouncedPick): void {
  for (const fn of [...listeners]) {
    try {
      fn(row);
    } catch {
      // A broken screen must not keep the pick from the rest.
    }
  }
}
