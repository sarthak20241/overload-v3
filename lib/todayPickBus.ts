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

// A day's own workout was saved for today, whether or not a new pick came
// with it (the pick can fail to save while the plan row did). The dashboard
// reads today's plan again on this.
const planListeners = new Set<() => void>();

/** Listen for a saved change to today's plan. Returns the unsubscribe. */
export function onTodayPlanChanged(fn: () => void): () => void {
  planListeners.add(fn);
  return () => {
    planListeners.delete(fn);
  };
}

/** Tell every listener that today's plan changed. A listener that throws never stops the others. */
export function announceTodayPlan(): void {
  for (const fn of [...planListeners]) {
    try {
      fn();
    } catch {
      // A broken screen must not keep the change from the rest.
    }
  }
}
