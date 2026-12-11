import { useLayoutEffect } from 'react';
import { renderBegan, renderEnded } from '@/lib/renderCost';

/**
 * First line of a screen component: times each of its renders, from the start
 * of the function to the end of the commit (its whole subtree). The numbers go
 * out with `tab_switch` (lib/renderCost.ts).
 */
export function useRenderCost(name: string): void {
  renderBegan(name);
  // No deps: after every render of this component.
  useLayoutEffect(() => { renderEnded(name); });
}
