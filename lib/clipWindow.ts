/**
 * Which rows of a scrolling list play their form clip: only those on screen
 * (and a little past each edge), so a whole week's plan never runs a video
 * player per exercise. Pure: components/exercises/ClipScroll.tsx measures the
 * rows and the list, and asks here.
 */

/** A row this close to the edge already plays, so it moves as it comes in. */
export const CLIP_WINDOW_EDGE = 40;

export interface RowBox {
  top: number;
  height: number;
}

export interface ScrollWindow {
  top: number;
  height: number;
}

/** False until both the row and the list are measured: the row shows its still. */
export function rowInWindow(row: RowBox | null, win: ScrollWindow, edge = CLIP_WINDOW_EDGE): boolean {
  if (!row || win.height <= 0) return false;
  return row.top + row.height > win.top - edge && row.top < win.top + win.height + edge;
}
