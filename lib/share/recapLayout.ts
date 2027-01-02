// Where things stand on the workout share picture (components/share/RecapShareCard):
// how tall the photo is, how big the name is, which muscles and numbers it says.
import { TITLE_LETTER_SPACING, titleWidth } from '../todayTitle.ts';
import { areaOfGroup } from '../bodyHologram.ts';

export const CARD_W = 1080;
export const CARD_H = 1920;

/** The photo fills the width. A tall one shows as 3:4, a wide one as a square, so neither loses its middle to a hard crop. */
export function photoHeight(width: number, height: number): number {
  const real = width > 0 && height > 0 ? (CARD_W * height) / width : (CARD_W * 4) / 3;
  return Math.round(Math.min((CARD_W * 4) / 3, Math.max(CARD_W, real)));
}

/** Lines the name needs at this size, or null when one word is wider than the room. */
function linesAt(words: string[], size: number, room: number): number | null {
  const space = titleWidth(' ', size);
  let lines = 1;
  let x = 0;
  for (const word of words) {
    const w = titleWidth(word, size) - TITLE_LETTER_SPACING;
    if (w > room) return null;
    if (x > 0 && x + space + w > room) { lines++; x = w; } else x += (x > 0 ? space : 0) + w;
  }
  return lines;
}

/** The biggest size at which the whole name fits, with no word cut in two. `small` holds
 *  a word of 27 letters beside a photo; a longer one is broken over the lines by the text itself. */
export function nameSize(name: string, room: number, maxLines: number, big = 124, small = 24): number {
  const words = name.trim().split(/\s+/);
  for (let size = big; size > small; size -= 2) {
    const lines = linesAt(words, size, room - 4);
    if (lines != null && lines <= maxLines) return size;
  }
  return small;
}

/** The words under the bodies end here; they grow upward from it. */
export const WORDS_END = 1540;
/** With no photo the two bodies start here and are this tall at most. */
export const BODY_TOP = 118;
const BODY_MAX = 1170;

/** How tall the two big bodies may be, so that the words under them never stand on their feet. */
export function bodyHeight(name: string, size: number, room: number, other: { lead: boolean; note: boolean; muscles: boolean }): number {
  const lines = linesAt(name.trim().split(/\s+/), size, room - 4) ?? 2;
  const words = Math.min(2, lines) * size * 1.02 + (other.lead ? 66 : 0) + (other.note ? 66 : 0) + (other.muscles ? 62 : 0);
  // The feet end a little above the picture's own foot.
  return Math.round(Math.min(BODY_MAX, WORDS_END - words + 20 - BODY_TOP));
}

/** The trained muscles, most sets first. Only groups the body can show; at most three. */
export function topMuscles(counts: Record<string, number>, max = 3): string[] {
  return Object.entries(counts)
    .filter(([g, n]) => n > 0 && areaOfGroup(g) != null)
    .sort((a, b) => b[1] - a[1])
    .slice(0, max)
    .map(([g]) => g);
}
