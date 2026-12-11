/**
 * What a tab switch costs, by screen. Each tab screen (and the tab layout)
 * marks the start of its render and the end of the commit that follows; the
 * sum goes out with the `tab_switch` event, so the phone tells us which screen
 * the time went to. List rows only count their renders.
 *
 * Pure: no React, no clock of its own in tests (pass `now`).
 */
type Cost = { n: number; ms: number };

let open: Record<string, number> = {};
let costs: Record<string, Cost> = {};
let round = 0;

/** A render of `name` began. A render React threw away is simply overwritten. */
export function renderBegan(name: string, now: number = Date.now()): void {
  open[name] = now;
}

/** The commit of that render ended. Without a begin it counts nothing. */
export function renderEnded(name: string, now: number = Date.now()): void {
  const began = open[name];
  if (began === undefined) return;
  delete open[name];
  const cost = (costs[name] ??= { n: 0, ms: 0 });
  cost.n += 1;
  cost.ms += Math.max(0, now - began);
}

/** One more render of a list row: counted, not timed. */
export function renderCounted(name: string): void {
  (costs[name] ??= { n: 0, ms: 0 }).n += 1;
}

/** Start counting again (a tab was tapped). */
export function resetRenderCosts(): void {
  open = {};
  costs = {};
  round += 1;
}

/** Which count this is. It changes at each reset, so a late reader can tell
 *  that the costs it is about to take belong to a newer tap. */
export function renderRound(): number {
  return round;
}

/**
 * The costs since the last take or reset, as one short string for an event:
 * "history:1:412 layout:2:31 SessionCard:24:0" (name:renders:ms), the most
 * costly first. Empty when nothing rendered. A screen's time holds its whole
 * subtree (`layout` holds the screens under it), so the numbers overlap and
 * are not to be summed; row counts include renders React threw away.
 */
export function takeRenderCosts(): string {
  const out = Object.entries(costs)
    .sort((a, b) => b[1].ms - a[1].ms || b[1].n - a[1].n)
    .map(([name, c]) => `${name}:${c.n}:${Math.round(c.ms)}`)
    .join(' ');
  costs = {};
  return out;
}
