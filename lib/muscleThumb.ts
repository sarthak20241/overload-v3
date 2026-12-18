// Which side of the body a small muscle picture shows. A workout row has room
// for one body only, so it shows the side where more of the trained muscles are.

/** Body regions that are drawn on the back view only. */
const BACK_ONLY = new Set(['upper-back', 'lower-back', 'trapezius', 'hamstring', 'gluteal', 'triceps']);
/** Body regions that are drawn on the front view only. */
const FRONT_ONLY = new Set(['chest', 'abs', 'obliques', 'quadriceps', 'biceps', 'adductors', 'tibialis']);

/** 'back' when more of the lit regions are on the back. A tie, or nothing lit, shows the front. */
export function thumbSide(slugs: string[]): 'front' | 'back' {
  let front = 0;
  let back = 0;
  for (const s of new Set(slugs)) {
    if (BACK_ONLY.has(s)) back++;
    else if (FRONT_ONLY.has(s)) front++;
  }
  return back > front ? 'back' : 'front';
}

/** Muscle group names -> one count each, the shape the body map reads. Blank names are dropped. */
export function groupsToCounts(groups: Array<string | null | undefined>): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const g of groups) {
    if (!g) continue;
    counts[g] = (counts[g] || 0) + 1;
  }
  return counts;
}
