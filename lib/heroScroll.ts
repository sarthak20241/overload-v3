/**
 * The dashboard's top part (today's session and the spinning body) while the
 * page scrolls.
 *
 * The body turns only while the page rests at its top. During a scroll, and
 * while the sheet is up over the top part, it stands still: unpacking its
 * frames cost the scroll about one frame in four on Android.
 */

/** Past this many points the page is no longer "at its top". */
export const HERO_TOP_SLACK = 8;

/** A scroll counts as over this long after its last step. */
export const HERO_SETTLE_MS = 140;

/** Should the body stand still? `y` is the scroll offset; `moving` is true
 *  from the first drag until shortly after the last scroll step. */
export function bodyHeld(y: number, moving: boolean): boolean {
  return moving || y > HERO_TOP_SLACK;
}
