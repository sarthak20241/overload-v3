// Shared with the edge functions; see the file for the rules.
import { DAY_NAMES, fuelDaysText, type FuelDay } from '../supabase/functions/_shared/fuelDays';
import { language, tr } from './i18n.ts';

export * from '../supabase/functions/_shared/fuelDays';

/** The fuel days in a line for a screen, in the app's language. Drona reads `fuelDaysText`. */
export const fuelDaysShown = (days: FuelDay[]): string =>
  language() === 'en' ? fuelDaysText(days)
    : days.map((d) => [tr(DAY_NAMES[d.dow]), d.label, `+${d.kcal}`].filter(Boolean).join(' ')).join(', ');
