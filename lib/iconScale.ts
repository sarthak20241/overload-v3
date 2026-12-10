// The size scale and line weight of the app's icons (components/ui/Icon).
// Kept apart from the component so it can be tested without React Native.

export const ICON_SCALE = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40] as const;

/** The nearest size on ICON_SCALE; a tie goes up (13 -> 14, 22 -> 24). */
export function snapIconSize(size: number): number {
  let best: number = ICON_SCALE[0];
  for (const s of ICON_SCALE) {
    if (Math.abs(s - size) <= Math.abs(best - size)) best = s;
  }
  return best;
}

/** Line weight in screen px for an icon drawn at `size`: 1.25 small, 2 from 24 px. */
export function iconStrokePx(size: number): number {
  return Math.min(2, Math.max(1.25, size / 12));
}
