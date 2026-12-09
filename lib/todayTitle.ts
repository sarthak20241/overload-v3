// Type size for today's session name on the dashboard, so the whole name always
// shows. The phone's own shrink-to-fit is not used: it cut a name short ("Full
// Bo...") and once drew it a few pixels tall. The name sits in a column about
// 195 px wide beside the body, so the size comes from the name itself.

export type TitleSize = { fontSize: number; lineHeight: number };

const BIG: TitleSize = { fontSize: 40, lineHeight: 44 };
const MID: TitleSize = { fontSize: 32, lineHeight: 36 };
const SMALL: TitleSize = { fontSize: 26, lineHeight: 30 };

/** Lines the name may take. Three lines of the small size hold about 50 letters. */
export const TITLE_MAX_LINES = 4;

/** A name fits on one line with the done tick beside it. */
export function fitsOneLineWithTick(title: string): boolean {
  return title.trim().length <= 9;
}

/** The size for a name: big for short names, smaller when a word or the name is long. */
export function todayTitleSize(title: string): TitleSize {
  const t = title.trim();
  const longestWord = t.split(/\s+/).reduce((m, w) => Math.max(m, w.length), 0);
  if (longestWord <= 9 && t.length <= 20) return BIG;
  if (longestWord <= 12 && t.length <= 36) return MID;
  return SMALL;
}

export type TitleParts = { lead: string | null; main: string; note: string | null };

/** Cut a name at its own marks, so no line breaks in the middle of a phrase.
 *  "Day 1 — Upper Power (Shoulder Emphasis)" gives the day label "Day 1", the
 *  name "Upper Power" and the note "Shoulder Emphasis". A first part longer than
 *  10 letters is part of the name, not a label, so the name then stays whole. */
export function splitTodayTitle(title: string): TitleParts {
  let main = title.trim();
  let lead: string | null = null;
  let note: string | null = null;

  const bracket = main.match(/^(.+?)\s*\(([^()]+)\)$/);
  if (bracket) {
    main = bracket[1].trim();
    note = bracket[2].trim();
  }
  // A dash with a space on each side, or a colon with a space after it.
  const mark = main.match(/^(.{1,10}?)(?:\s+[—–-]\s+|:\s+)(.+)$/);
  if (mark) {
    lead = mark[1].trim();
    main = mark[2].trim();
  }
  return { lead, main, note };
}
