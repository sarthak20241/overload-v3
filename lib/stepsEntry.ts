/**
 * Steps typed by hand: the rules the app sheet and Drona's "log steps" card
 * share. Pure, so Deno tests cover it (lib/stepsEntry.test.ts).
 *
 * A manual row is daily_metrics (steps, source 'manual'). The health sync's
 * manual-wins guard (lib/healthSync) keeps a later Apple Health or Health
 * Connect read from overwriting it, so what the person typed stands.
 */

/** No day takes more steps than this; anything above is a typo. */
import { locale } from './i18n.ts';
export const MAX_MANUAL_STEPS = 100_000;

/** The sheet's quick picks, and the stepper's step. */
export const STEP_CHIPS = [5000, 8000, 10000, 12000] as const;
export const STEPS_STEP = 500;

/** A whole number of steps from 1 to MAX_MANUAL_STEPS, or null. */
export function validSteps(n: unknown): number | null {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const v = Math.round(n);
  return v >= 1 && v <= MAX_MANUAL_STEPS ? v : null;
}

/**
 * What the person typed in the box: "10000", "10,000", "10 000", "10.000"
 * (a thousands dot, as in Germany) or "10k" / "7.5k". Null when it is not a
 * step count we would save.
 */
export function parseStepsText(raw: string): number | null {
  const t = raw.trim().toLowerCase().replace(/\s+/g, '');
  if (!t) return null;
  const k = t.match(/^(\d+(?:[.,]\d+)?)k$/);
  if (k) return validSteps(Number(k[1].replace(',', '.')) * 1000);
  // Separators between groups of three are thousands marks, never decimals.
  if (/^\d{1,3}([,.]\d{3})+$/.test(t)) return validSteps(Number(t.replace(/[,.]/g, '')));
  if (/^\d+$/.test(t)) return validSteps(Number(t));
  return null;
}

/** 10500 -> "10,500", for the box and the card. */
export function formatStepsFull(n: number): string {
  return Math.round(n).toLocaleString(locale('en-US'));
}

/** Clamp a stepper move to 0..MAX_MANUAL_STEPS. */
export function bumpSteps(current: number, delta: number): number {
  return Math.max(0, Math.min(MAX_MANUAL_STEPS, Math.round(current + delta)));
}
