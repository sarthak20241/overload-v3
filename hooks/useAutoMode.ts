/**
 * May this person pick the Auto food mode? The PostHog flag `food-auto`
 * (variant "on") says so; a dev build always may.
 *
 * Turn the flag on only for accounts that the server's FOOD_AUTO secret also
 * names: for anyone else the server runs an Auto message as Quick.
 *
 * Two screens ask (the Nutrition food box and the food search), so the last
 * answer is shared in memory: a hand-off from the search parses at once on
 * Nutrition, and must run in the mode just picked there.
 */
import { useCallback, useState } from 'react';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { getFlagVariant } from '@/lib/analytics';
import { FOOD_AUTO_FLAG } from '@/lib/parseSpeed';

let last = __DEV__;

/** The last known answer, for code that runs outside a render. */
export const peekAutoMode = (): boolean => last;

export function useAutoMode(isSignedIn: boolean): boolean {
  const [allowed, setAllowed] = useState(last);
  // Read on every focus: both are retained tab screens, and one read that
  // timed out would hide the mode until the app restarts. A read that did not
  // reach the flag keeps the last answer, so a slow network never drops a
  // person from Auto in the middle of a session.
  useFocusEffect(useCallback(() => {
    setAllowed(last);
    if (__DEV__ || !isSignedIn) return;
    let alive = true;
    void getFlagVariant(FOOD_AUTO_FLAG, 'off').then((r) => {
      if (r.fromFlag) last = r.variant === 'on';
      if (alive) setAllowed(last);
    });
    return () => { alive = false; };
  }, [isSignedIn]));
  return allowed;
}
