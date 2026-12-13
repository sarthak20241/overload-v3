/**
 * The portion on a food page that picks a serving and a count. A line logged by
 * weight alone ("150" x "g") opens in the person's unit as 5.3 oz, not as
 * 150 x "0.04 oz", and follows the g / oz switch. Left untouched, it is still
 * the stored 150 g: the rounded ounces are only how it reads.
 */
import { useLayoutEffect, useRef } from 'react';
import { barePortionIn, type FoodUnit } from '@/lib/unitPrefs';

type Portion = { quantity: number; label: string };

export function usePickedPortion({ food, unit, label, qty, setLabel, setQty }: {
  /** Which food is open: a new one forgets the last one's exact amount. */
  food: string | null | undefined;
  unit: FoodUnit;
  label: string;
  /** The count as typed. */
  qty: string;
  setLabel: (label: string) => void;
  setQty: (qty: string) => void;
}): Portion {
  const shown = useRef<{ food: typeof food; label: string; qty: string; stored: Portion } | null>(null);
  const s = shown.current;
  const portion: Portion = s && s.food === food && s.label === label && s.qty === qty
    ? s.stored
    : { quantity: Math.max(parseFloat(qty) || 0, 0), label };

  useLayoutEffect(() => {
    const to = barePortionIn(portion.quantity, portion.label, unit);
    if (to.label === label) return;
    const text = portion.quantity > 0 ? String(to.quantity) : qty;
    shown.current = portion.quantity > 0 ? { food, label: to.label, qty: text, stored: portion } : null;
    setLabel(to.label);
    setQty(text);
  }, [food, unit, label, portion, qty, setLabel, setQty]);

  return portion;
}
