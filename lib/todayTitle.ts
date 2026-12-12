// Type size for today's session name on the dashboard, so the whole name always
// shows and no word is ever cut in two. The phone's own shrink-to-fit is not
// used: it cut a name short ("Full Bo...") and once drew it a few pixels tall.
// The name sits in a column beside the body. That column is about 195 px wide
// on a big phone and only about 155 px on a 360 px Android phone, so the size
// comes from the name AND from the real column (todayTitleSize), and the body
// gives some room back on a narrow screen (heroLayout).

export type TitleSize = { fontSize: number; lineHeight: number };

const BIG = 40;
const MID = 32;
const SMALL = 26;
// Past this the name is no longer a headline; a name that still does not fit
// may then break (one 20-letter word on a tiny screen).
const SMALLEST = 16;

/** Lines the name may take. Four lines of the small size hold about 60 letters. */
export const TITLE_MAX_LINES = 4;

/** The phone's text size setting grows the name only this much: it is already
 *  the biggest text on the screen. */
const MAX_FONT_SCALE = 1.2;

/** The wanted size with the phone's text size setting in it. We apply it here,
 *  and the name's <Text> has allowFontScaling off: new Android versions grow big
 *  text less than small text, so the drawn width could not be known. */
function scaled(size: number, fontScale: number): number {
  return Math.round(size * Math.min(Math.max(fontScale, 0.8), MAX_FONT_SCALE));
}

/** The name's letter spacing in px (heroTitle in TodaySuggestionCard). */
export const TITLE_LETTER_SPACING = -1;
/** Room for rounding, so a word that fits here also fits on the phone. */
const SLACK = 2;

// Letter widths of Space Grotesk Bold (the name's font), in 1/100 of the size,
// read from the font file. A letter not listed counts as a wide one. Read them
// again if the display font changes.
const WIDTHS: Record<string, number> = {};
const put = (letters: string, widths: number[]) => {
  [...letters].forEach((l, i) => { WIDTHS[l] = widths[i]; });
};
put('abcdefghijklmnopqrstuvwxyz', [58, 64, 59, 64, 58, 44, 64, 62, 27, 27, 56, 27, 85, 62, 61, 64, 64, 40, 52, 46, 62, 55, 78, 59, 62, 52]);
put('ABCDEFGHIJKLMNOPQRSTUVWXYZ', [63, 66, 64, 67, 55, 53, 66, 66, 26, 61, 63, 54, 88, 67, 68, 60, 68, 63, 61, 59, 67, 62, 90, 64, 62, 58]);
put('0123456789', [65, 45, 59, 61, 64, 60, 62, 55, 60, 62]);
put(" -&+/.,'()—–:", [25, 43, 59, 62, 39, 30, 29, 29, 40, 39, 89, 58, 30]);
const WIDE_LETTER = 90;

/** How wide a text is on one line, in px, at this size. */
export function titleWidth(text: string, fontSize: number): number {
  let sum = 0;
  for (const letter of text) sum += ((WIDTHS[letter] ?? WIDE_LETTER) * fontSize) / 100 + TITLE_LETTER_SPACING;
  return sum;
}

/** The hero's picture and the column left for the text, for a screen width.
 *  `side` is the padding on each side, `gap` the space between text and body. */
export function heroLayout(screenWidth: number, side: number, gap: number): { artWidth: number; artHeight: number; column: number } {
  // The body keeps its full size from 390 px up and gives room back below that.
  const artWidth = Math.round(Math.max(96, Math.min(150, 150 - (390 - screenWidth) * 0.8)));
  return {
    artWidth,
    artHeight: Math.round((artWidth * 194) / 150),
    column: screenWidth - side * 2 - gap - artWidth,
  };
}

/** The size at which a short name shares one line with the done tick, or null
 *  when the name must wrap. `room` is the width the row may use, `tick` the tick
 *  and its gap. */
export function oneLineWithTick(title: string, room: number, fontScale = 1, tick = 32): TitleSize | null {
  const t = title.trim();
  if (t.length > 9) return null;
  for (let size = scaled(BIG, fontScale); size >= MID; size--) {
    if (titleWidth(t, size) + tick + SLACK <= room) return { fontSize: size, lineHeight: size + 4 };
  }
  return null;
}

/** Does the name fit the column at this size: every word whole, and not more
 *  than the allowed lines? `tail` is what is stuck to the last word (the tick). */
function fits(words: string[], size: number, column: number, tail: number): boolean {
  const space = titleWidth(' ', size);
  let lines = 1;
  let x = 0;
  for (let i = 0; i < words.length; i++) {
    const w = titleWidth(words[i], size) + (i === words.length - 1 ? tail : 0);
    if (w + SLACK > column) return false;
    if (x > 0 && x + space + w + SLACK > column) {
      lines++;
      x = w;
    } else {
      x += (x > 0 ? space : 0) + w;
    }
  }
  return lines <= TITLE_MAX_LINES;
}

/** The size for a name: big for short names, smaller when a word or the name is
 *  long, and then as small as the column needs so that no word breaks. */
export function todayTitleSize(title: string, column = Infinity, fontScale = 1, tail = 0): TitleSize {
  const t = title.trim();
  const words = t.split(/\s+/);
  const longestWord = words.reduce((m, w) => Math.max(m, w.length), 0);
  let size = SMALL;
  if (longestWord <= 9 && t.length <= 20) size = BIG;
  else if (longestWord <= 12 && t.length <= 36) size = MID;
  size = scaled(size, fontScale);
  while (size > SMALLEST && !fits(words, size, column, tail)) size--;
  return { fontSize: size, lineHeight: size + 4 };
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
