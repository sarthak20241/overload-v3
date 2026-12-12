import { useEffect } from 'react';
import { updateWidgets } from '@/lib/glance';
import { buildWidgetFuel, localIso, type WidgetMacros } from '@/lib/widgetData';

/** Sends today's food and goal to the phone's widgets. `day` is the day the totals belong to; another day is not sent. */
export function useWidgetFuel(
  day: string,
  totals: { kcal: number; protein_g: number; carb_g: number; fat_g: number },
  goalOn: (d: Date) => WidgetMacros,
  on: boolean,
): void {
  const { kcal, protein_g, carb_g, fat_g } = totals;
  useEffect(() => {
    const now = new Date();
    if (!on || day !== localIso(now)) return;
    updateWidgets({ fuel: buildWidgetFuel({ kcal, protein_g, carb_g, fat_g }, goalOn, now) });
  }, [on, day, kcal, protein_g, carb_g, fat_g, goalOn]);
}
