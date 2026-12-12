/**
 * A long list is drawn a few rows at a time. The first rows (what fits on the
 * screen) come with the screen itself, the rest follow in small steps, so a
 * tab with 80 cards opens as fast as one with 8. Pure; the hook is
 * hooks/useGrowingCount.ts.
 */
export const LIST_FIRST_ROWS = 8;
export const LIST_STEP_ROWS = 10;
export const LIST_STEP_MS = 60;

/** How many rows to show after one more step. Never past the total. */
export function nextShown(shown: number, total: number, step: number = LIST_STEP_ROWS): number {
  return Math.min(total, Math.max(0, shown) + Math.max(1, step));
}

/**
 * Cut grouped rows (History's months) to the first `shown` rows overall,
 * keeping the group order. A group with no row left is dropped. Groups that
 * are whole keep their own object, so a memoised row list is not redrawn.
 */
export function takeGrouped<G extends { items: unknown[] }>(groups: G[], shown: number): G[] {
  const out: G[] = [];
  let left = shown;
  for (const g of groups) {
    if (left <= 0) break;
    out.push(g.items.length <= left ? g : { ...g, items: g.items.slice(0, left) });
    left -= g.items.length;
  }
  return out;
}
