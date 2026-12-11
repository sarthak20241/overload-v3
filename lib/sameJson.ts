/**
 * True when two values hold the same data. For lists read again from the cache
 * or the network: the rows are new objects each time, so `===` never matches.
 * Costs a few ms on a 90-day list, against a full redraw of it.
 */
export function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try {
    return JSON.stringify(a) === JSON.stringify(b);
  } catch {
    return false;
  }
}
