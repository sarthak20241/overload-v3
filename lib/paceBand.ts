/**
 * The three bands of the pace slider (sign-up and the new-goal intake): Slow,
 * Recommended, Fast. One rule for the picture that lights up, the words under
 * the goal date, where a tap on a picture puts the slider, and where each
 * band sits on the slider (under its own picture).
 *
 * Recommended is the recommended pace and one slider step each side. The
 * compare is in whole steps, so a slider value with float noise
 * (0.1 + 5 * 0.05 = 0.35000000000000003) never changes band.
 *
 * Pure numbers in, no app imports, so the test runs on plain Deno.
 */

/** One slider step, kg a week. */
import { dec, tr } from './i18n.ts';
export const PACE_GRID = 0.05;

export type PaceBand = 'slow' | 'rec' | 'fast';

const steps = (kg: number) => Math.round(kg / PACE_GRID);
const fromSteps = (n: number) => Math.round(n * PACE_GRID * 100) / 100;

export function paceBand(rate: number, recommended: number): PaceBand {
  const d = steps(rate - recommended);
  return d < -1 ? 'slow' : d > 1 ? 'fast' : 'rec';
}

/**
 * Where each slider step sits on the track, 0 (left end) to 1 (right end), one
 * entry per step from min to max. The track lies under the three pictures, so
 * each band owns the third under its own picture: Slow the left third,
 * Recommended the middle third with the recommended pace dead centre, Fast the
 * right third. Steps are spread evenly inside a band.
 */
export function paceTrackStops(b: { min: number; max: number; recommended: number }): number[] {
  const rec = steps(b.recommended - b.min);
  const last = Math.max(1, steps(b.max - b.min));
  // [step, place on the track]. A marker off the slider (no room for that band) is left out.
  const marks: [number, number][] = [[0, 0]];
  for (const m of [[rec - 1.5, 1 / 3], [rec, 1 / 2], [rec + 1.5, 2 / 3]] as [number, number][]) {
    if (m[0] > 0 && m[0] < last) marks.push(m);
  }
  marks.push([last, 1]);
  const stops: number[] = [];
  for (let i = 0; i <= last; i++) {
    let k = 1;
    while (marks[k][0] < i) k++;
    const [i0, f0] = marks[k - 1];
    const [i1, f1] = marks[k];
    stops.push(i === i1 ? f1 : f0 + ((i - i0) / (i1 - i0)) * (f1 - f0));
  }
  return stops;
}

/**
 * Where a tap on a band's picture puts the slider: the recommended pace, or
 * the step of that band that sits nearest to right under its picture (the
 * pictures are centred at 1/6 and 5/6 of the track). A band with no room (the
 * recommended pace sits at that end) gives the end itself.
 */
export function bandRate(
  band: PaceBand,
  b: { min: number; max: number; recommended: number },
): number {
  if (band === 'rec') return b.recommended;
  const rec = steps(b.recommended - b.min);
  const stops = paceTrackStops(b);
  const last = stops.length - 1;
  const under = band === 'slow' ? 1 / 6 : 5 / 6;
  // The band's own steps, from the recommended pace outward: a tie goes to the milder one.
  const own: number[] = [];
  if (band === 'slow') for (let i = rec - 2; i >= 0; i--) own.push(i);
  else for (let i = rec + 2; i <= last; i++) own.push(i);
  let best = own.length ? own[0] : band === 'slow' ? 0 : last;
  for (const i of own) {
    if (Math.abs(stops[i] - under) < Math.abs(stops[best] - under) - 1e-9) best = i;
  }
  return fromSteps(steps(b.min) + best);
}

/**
 * The big number. The pace is kept in kg a week; a lbs user reads the same
 * pace in lbs. kg: "0.5", "0.55", "1.0". lbs: one decimal, "1.1".
 */
export function paceValueText(rate: number, unit: 'kg' | 'lbs' = 'kg'): string {
  if (unit === 'lbs') return dec((rate * 2.20462).toFixed(1));
  return dec(rate.toFixed(2).replace(/0$/, ''));
}

/**
 * How long to the goal, for the line under the slider: "6 months". Under
 * eight weeks it reads in weeks, under two weeks in days. Months are rounded,
 * so the exact date goes on the line below.
 */
export function paceDurationText(days: number): string {
  // It follows "Goal in about", and German changes the word after "in".
  const d = Math.max(1, Math.round(days));
  if (d < 14) return d === 1 ? tr('1 day||in') : tr('{n} days||in', { n: d });
  if (d < 56) return tr('{n} weeks||in', { n: Math.round(d / 7) });
  return tr('{n} months||in', { n: Math.round(d / 30.44) });
}
