import { startTransition, useEffect, useState } from 'react';
import { LIST_FIRST_ROWS, LIST_STEP_MS, LIST_STEP_ROWS, nextShown } from '@/lib/growList';

/**
 * How many rows of a long list to draw now (lib/growList.ts): the first few at
 * once, then a few more every step until all are there. Each step is a
 * transition, so a tap in the middle of one is answered first. It only grows:
 * a list that gets shorter and longer again (a search) is not drawn in steps
 * twice.
 */
export function useGrowingCount(total: number): number {
  const [shown, setShown] = useState(LIST_FIRST_ROWS);
  useEffect(() => {
    if (shown >= total) return;
    const timer = setTimeout(() => {
      startTransition(() => setShown((s) => nextShown(s, total, LIST_STEP_ROWS)));
    }, LIST_STEP_MS);
    return () => clearTimeout(timer);
  }, [shown, total]);
  return Math.min(shown, total);
}
