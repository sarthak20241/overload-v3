/**
 * Timing rules for sign-up's commit hold (components/onboarding/CommitmentHold).
 * Pure, so the test can pin them: how long the hold takes, when the words
 * change, when the haptic ticks come, and how big the lime flood grows.
 */

/** The whole hold, from the finger landing to "Committed". */
export const HOLD_MS = 2500;
/** "Keep holding!" turns to "Almost there…" here. */
export const ALMOST_AT_MS = 1400;
/**
 * The lime circle's edge moves at this steady speed (points a second), with
 * no ease: measured on the reference, where it fills a phone in about 1.5 s.
 */
export const FLOOD_PT_PER_S = 400;
/** "Committed" and the confetti stay this long before the flood fades. */
export const COMMITTED_MS = 2000;

/** After the tick at touch-down the phone is quiet until here. */
export const BEAT_FROM_MS = 1000;
/** Then one tick every this long. HOLD_MS is on the beat too: the success haptic. */
export const BEAT_MS = 300;

export function holdWords(elapsedMs: number): 'Keep holding!' | 'Almost there…' {
  return elapsedMs < ALMOST_AT_MS ? 'Keep holding!' : 'Almost there…';
}

/** When each haptic tick fires: one at touch-down, then a steady beat from 1 s. */
export function tickTimesMs(): number[] {
  const times = [0];
  for (let t = BEAT_FROM_MS; t < HOLD_MS; t += BEAT_MS) times.push(t);
  return times;
}

/** Radius that covers the whole screen from the button's centre, plus a margin. */
export function floodRadius(
  center: { x: number; y: number },
  screen: { width: number; height: number },
): number {
  const dx = Math.max(center.x, screen.width - center.x);
  const dy = Math.max(center.y, screen.height - center.y);
  return Math.ceil(Math.hypot(dx, dy)) + 24;
}

/** How long the flood's edge takes to go from one radius to a bigger one. */
export function floodMs(fromR: number, toR: number): number {
  return Math.round((Math.max(toR - fromR, 0) / FLOOD_PT_PER_S) * 1000);
}
