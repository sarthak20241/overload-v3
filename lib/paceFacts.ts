/**
 * Facts for the pace slider (sign-up and the new-goal intake). We never tell
 * the user no: a fast pace gets the numbers behind it (share of body weight,
 * where the loss tends to come from, what the calorie floor does to it) and
 * the choice stays theirs.
 *
 * The one thing that is not advice but math: calories never go below
 * CALORIE_FLOOR, so a pace that needs less food than that does not happen.
 * realRateKg is the pace the floor allows, and the goal date should use it.
 *
 * Pure numbers in, no app imports, so the test runs on plain Deno.
 */

/** The lowest daily calorie target the app sets. lib/onboarding imports it. */
import { dec, locale, tr } from './i18n.ts';
export const CALORIE_FLOOR = 1200;
/** Energy in one kg of body weight change. lib/onboarding imports it. */
export const KCAL_PER_KG = 7700;

export type PaceLevel = 'steady' | 'fast' | 'very_fast';

export interface PaceFacts {
  level: PaceLevel;
  /** The box title: "1.4% of your body weight a week", or "Calorie floor
   *  reached" when only the floor applies, or null. */
  headline: string | null;
  /** At most two short lines under the title. Empty at a steady pace. */
  facts: string[];
  /** How the box is drawn: amber for a fast pace, red for a very fast one or
   *  one the calorie floor slows. null = no box. */
  tone: 'caution' | 'danger' | null;
  /** True when the calorie floor slows the picked pace. */
  floored: boolean;
  /** The weekly pace the user will actually get (kg), or null when the
   *  floor leaves no deficit to promise. Equals the picked rate if not floored. */
  realRateKg: number | null;
}

export interface PaceInput {
  direction: 'loss' | 'gain';
  weightKg: number;
  rateKg: number;
  heightCm?: number | null;
  /** Maintenance calories; without it the floor is not checked. */
  maintenanceKcal?: number | null;
}

// Share of body weight a week where each level starts (percent).
const LOSS_FAST = 0.75;
const LOSS_VERY_FAST = 1.25;
const GAIN_FAST = 0.4;

const pctText = (p: number) => dec(`${Number(p.toFixed(1))}%`);
// Down to the 0.05 grid, so a promised pace is never faster than the floor
// allows (the tiny epsilon keeps an exact 0.7 from flooring to 0.65).
const floor05 = (v: number) => Math.floor(v / 0.05 + 1e-6) * 0.05;
const kgText = (v: number) => `${Number(v.toFixed(2))} kg`;

export function paceFacts(input: PaceInput): PaceFacts {
  const { direction, weightKg, rateKg } = input;
  const pct = weightKg > 0 ? (rateKg / weightKg) * 100 : 0;
  const facts: string[] = [];

  let level: PaceLevel = 'steady';
  if (direction === 'loss') {
    if (pct > LOSS_VERY_FAST) level = 'very_fast';
    else if (pct > LOSS_FAST) level = 'fast';
  } else if (pct > GAIN_FAST) {
    level = 'fast';
  }

  // The floor: only a cut can run into it.
  let floored = false;
  let realRateKg: number | null = rateKg;
  const m = input.maintenanceKcal;
  if (direction === 'loss' && m != null && m > 0) {
    const wanted = (rateKg * KCAL_PER_KG) / 7;
    const room = m - CALORIE_FLOOR;
    if (wanted > room) {
      floored = true;
      realRateKg = room > 0 ? Math.round(floor05((room * 7) / KCAL_PER_KG) * 100) / 100 : null;
      if (realRateKg != null && realRateKg <= 0) realRateKg = null;
    }
  }

  const bmi = input.heightCm && input.heightCm > 0 ? weightKg / (input.heightCm / 100) ** 2 : null;

  if (level !== 'steady') {
    if (direction === 'gain') facts.push(tr('More of the gain may be fat.'));
    else if (bmi != null && bmi >= 30) facts.push(tr('With more to lose, you keep muscle better.'));
    else if (bmi != null && bmi < 25) facts.push(tr('Leaner people lose more muscle at this pace.'));
    else facts.push(tr('More of the loss can be muscle at this pace.'));
  }

  if (floored) {
    facts.push(realRateKg != null
      ? tr('Calories stop at {CALORIE_FLOOR}, so expect {realRateKg} a week.', { CALORIE_FLOOR: CALORIE_FLOOR.toLocaleString(locale()), realRateKg: kgText(realRateKg) })
      : tr('Calories stop at {CALORIE_FLOOR}, so there is no goal date yet.', { CALORIE_FLOOR: CALORIE_FLOOR.toLocaleString(locale()) }));
  }

  const tone = level === 'very_fast' || floored ? 'danger' : level === 'fast' ? 'caution' : null;
  const headline = level !== 'steady'
    ? tr('{pct} of your body weight a week', { pct: pctText(pct) })
    : floored ? tr('Calorie floor reached') : null;
  return { level, headline, facts, tone, floored, realRateKg };
}

/**
 * The weekly pace a goal date may use. The picked pace unless the calorie
 * floor slows it: then the real pace, or null when the floor leaves no pace
 * to promise (the card shows no date rather than one the floor rules out).
 */
export function goalDateRate(pace: PaceFacts | null, pickedKg: number): number | null {
  if (!pace || !pace.floored) return pickedKg;
  return pace.realRateKg;
}
