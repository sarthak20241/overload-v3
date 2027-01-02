// Shared with the edge functions; see the file for the rules. The lines a
// person reads are said here in the app's language (English is the same text).
import * as shared from '../supabase/functions/_shared/activityGoals';
import type { ActivityGoals, GoalProgress } from '../supabase/functions/_shared/activityGoals';
import { dec, language, locale, tr } from './i18n.ts';

export * from '../supabase/functions/_shared/activityGoals';

/** 7500 -> "7.5k" ("7,5k" in German). */
export const shortSteps = (n: number): string => dec(shared.shortSteps(n));

export const stepsLine = (p: GoalProgress): string =>
  p.met ? tr('Steps done for today') : tr('{n} steps to go', { n: shortSteps(p.left) });

export const cardioLine = (p: GoalProgress): string =>
  p.met ? tr('Cardio done this week')
    : p.left === 1 ? tr('1 cardio session left this week') : tr('{n} cardio sessions left this week', { n: p.left });

/** One phase's goals in a line, for a screen. Drona reads `activityText`. */
export function activityShown(g: ActivityGoals): string {
  if (language() === 'en') return shared.activityText(g);
  const n = g.cardio_sessions_per_week;
  return [
    g.steps_per_day != null ? tr('{x} steps a day', { x: g.steps_per_day.toLocaleString(locale()) }) : null,
    n != null ? (n === 1 ? tr('1 cardio session a week') : tr('{t} cardio sessions a week', { t: n })) : null,
  ].filter(Boolean).join(', ');
}
