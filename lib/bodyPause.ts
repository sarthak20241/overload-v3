/**
 * The dashboard's spinning body stands still while a drawer is up.
 *
 * The body's frames are unpacked on the thread that also slides a drawer.
 * With the body turning behind it, the Start Workout drawer drew about 5 of
 * the 29 pictures of its slide on Android (2026-12-19). So every drawer that
 * can open over the dashboard says "up" here (hooks/useBodyPause), and the
 * body turns again a moment after the last one is gone: its close slide runs
 * after the drawer has told us it is down.
 */

/** A close slide is 200 to 320 ms. The body waits this long after the last
 *  drawer went down. */
export const BODY_RELEASE_MS = 400;

export type PauseCount = {
  /** A drawer went up. Call the returned function once when it goes down. */
  up: () => () => void;
};

/**
 * Counts the drawers that are up. `set(true)` at the first one, `set(false)`
 * `BODY_RELEASE_MS` after the last one, and not at all when another went up in
 * that time. The timer functions are arguments so a test needs no real clock.
 */
export function createPauseCount(
  set: (paused: boolean) => void,
  later: (fn: () => void, ms: number) => unknown = setTimeout,
  cancel: (handle: any) => void = clearTimeout,
): PauseCount {
  let ups = 0;
  let timer: unknown;
  let paused = false;
  const put = (p: boolean) => { if (p !== paused) { paused = p; set(p); } };
  return {
    up() {
      ups += 1;
      cancel(timer);
      timer = undefined;
      put(true);
      let down = false;
      return () => {
        if (down) return;
        down = true;
        ups -= 1;
        if (ups > 0) return;
        timer = later(() => { if (ups === 0) put(false); }, BODY_RELEASE_MS);
      };
    },
  };
}
