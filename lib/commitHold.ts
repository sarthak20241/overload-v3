/**
 * Timing rules for sign-up's commit hold (components/onboarding/CommitmentHold).
 * Pure, so the test can pin them: how long the hold takes, when the words
 * change, how fast the haptic ticks come, and how big the lime flood grows.
 */

/** The whole hold, from the finger landing to "Committed". */
export const HOLD_MS = 3200;
/** "Keep holding!" turns to "Almost there…" here. */
export const ALMOST_AT_MS = 1800;
/**
 * The lime circle's edge moves at this steady speed (points a second), with
 * no ease: measured on the reference, where it fills a phone in about 1.5 s.
 */
export const FLOOD_PT_PER_S = 400;
/** "Committed" and the confetti stay this long before the flood fades. */
export const COMMITTED_MS = 2000;

const FIRST_GAP_MS = 150;
const LAST_GAP_MS = 60;

export function holdWords(elapsedMs: number): 'Keep holding!' | 'Almost there…' {
  return elapsedMs < ALMOST_AT_MS ? 'Keep holding!' : 'Almost there…';
}

/** Gap before the next haptic tick: slow at first, faster near the end. */
export function tickGapMs(elapsedMs: number): number {
  const t = Math.min(Math.max(elapsedMs / HOLD_MS, 0), 1);
  return Math.round(FIRST_GAP_MS + (LAST_GAP_MS - FIRST_GAP_MS) * t);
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
