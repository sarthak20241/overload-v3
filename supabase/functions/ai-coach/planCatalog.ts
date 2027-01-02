// Which part of the exercise list a plan build is shown.
//
// The list is about 800 names (5,800 tokens) and most of it is barbell, cable
// and machine work. Someone who trains with less is not shown what they cannot
// do: fewer tokens, and fewer wrong names to pick from. What each row needs and
// what the person has are data (_shared/exerciseKit.ts); no name is guessed at.
//
// A row with no label stays, and so does one they asked for by name. The names
// left out are still known to the code: a NEW exercise that is really a catalog
// one is folded back to it (generatePlan.ts groundSkeleton gets the full list).
//
// Pure: no I/O. Covered by planCatalog.test.ts.

import { askedFor, type Kit, kitAllows } from "../_shared/exerciseKit.ts";

export interface CatalogRow {
  id?: string;
  name: string;
  category: string | null;
  metric_type?: string | null;
  /** exercises.equipment. Absent on a database from before the labels. */
  equipment?: string[] | null;
  /** The swap tags: what a lift that is ruled out is replaced by (ruledOut.ts). */
  muscle_group?: string | null;
  target_muscle?: string | null;
  swap_pattern?: string | null;
}

/** The names to show. Never an empty list: that would leave only inventions. */
export function catalogFor(rows: CatalogRow[], kit: Kit, words = ""): string[] {
  const some = rows.filter((r) => kitAllows(r.equipment, kit) || askedFor(r.name, words));
  return (some.length > 0 ? some : rows).map((r) => r.name);
}
