/**
 * The order of the Start Workout sheet's routines: oldest first. The saved
 * list ('routines' cache) is written newest first by the Routines tab, so the
 * sheet used to open in one order and jump to the other when the network read
 * landed. Now both reads go through here. A routine with no date yet (saved
 * offline) counts as the newest. Does not change the list it is given.
 */
export function oldestFirst<T>(rows: T[]): T[] {
  const at = (r: T): number => {
    const t = Date.parse(String((r as { created_at?: string | null })?.created_at ?? ''));
    return Number.isNaN(t) ? Infinity : t;
  };
  return rows
    .map((row, i) => ({ row, i, t: at(row) }))
    .sort((a, b) => (a.t === b.t ? a.i - b.i : a.t < b.t ? -1 : 1))
    .map((x) => x.row);
}
