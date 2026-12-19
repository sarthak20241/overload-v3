/**
 * The slide of a bottom sheet that moves with React Native's `Animated` and
 * the native driver.
 *
 * Use a spring, not `Animated.timing`: the native driver plays a timing from a
 * list of 60 steps a second, so a 90 or 120 Hz phone shows some steps twice and
 * the slide shakes (trace on a OnePlus, 2026-12-20: every third picture at 90 a
 * second did not move). A spring works out a new place for every picture.
 *
 * Damping is exactly 2 x the square root of stiffness: as fast as it can be
 * with no bounce. The rest limits are in points and points a second; with the
 * defaults (0.001) the spring goes on, unseen, for a long time before it ends.
 */
export const SHEET_IN = {
  stiffness: 676, damping: 52, mass: 1,
  overshootClamping: true, restDisplacementThreshold: 0.5, restSpeedThreshold: 20,
} as const;

export const SHEET_OUT = {
  stiffness: 1296, damping: 72, mass: 1,
  overshootClamping: true, restDisplacementThreshold: 2, restSpeedThreshold: 200,
} as const;
