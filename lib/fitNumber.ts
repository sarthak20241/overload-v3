/**
 * The font size that shows a whole number in a narrow box. 60 kg is "60", the
 * same plate in pounds is "132.3": five characters, and the set row's box is
 * smallest while it is being typed in (the - and + sit beside it). A text input
 * cannot shrink its own words, so the size is worked out here.
 */

/**
 * Widths in the heavy number font, as a share of the font size. Measured on the
 * small sizes, which iOS draws wider than the large ones.
 */
const DIGIT = 0.7;
const MARK = 0.38;
const SMALLEST = 11;

export function fitNumber(text: string, boxWidth: number, fontSize: number, fontScale = 1): number {
  if (!(boxWidth > 0)) return fontSize;
  let ems = 0;
  for (const ch of text) ems += ch >= '0' && ch <= '9' ? DIGIT : MARK;
  if (ems === 0) return fontSize;
  const fits = boxWidth / (ems * Math.max(fontScale, 0.5));
  return Math.max(SMALLEST, Math.min(fontSize, Math.floor(fits * 2) / 2));
}
