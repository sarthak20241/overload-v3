/**
 * Superset grouping rules, shared so the routine editor and the active-workout
 * logger can't drift apart on what a valid grouping is.
 *
 * A superset is 2+ CONTIGUOUS exercises that share a `supersetGroup` ordinal
 * (null = solo). Members must form one unbroken run; a run of one is not a
 * superset. After any link / split / reorder / remove, normalize: renumber each
 * contiguous run to 1, 2, 3… and dissolve singletons.
 */
export interface HasSupersetGroup {
  supersetGroup?: number | null;
}

/**
 * Renumber each contiguous run of equal `supersetGroup` to a fresh 1-based id and
 * dissolve singleton runs to null. Returns a shallow-copied array (inputs are not
 * mutated). The numeric id values are not meaningful on their own — only "same id +
 * contiguous = one superset" is — so callers may use any temporary id before
 * normalizing.
 */
export function normalizeSupersetGroups<T extends HasSupersetGroup>(items: T[]): T[] {
  const out = items.map((e) => ({ ...e }));
  let nextId = 1;
  let i = 0;
  while (i < out.length) {
    const g = out[i].supersetGroup ?? null;
    if (g == null) { i++; continue; }
    let j = i;
    while (j < out.length && (out[j].supersetGroup ?? null) === g) j++;
    if (j - i >= 2) {
      const id = nextId++;
      for (let k = i; k < j; k++) out[k].supersetGroup = id;
    } else {
      out[i].supersetGroup = null;
    }
    i = j;
  }
  return out;
}

/**
 * Group item `i` with its successor `i+1` into a superset (extending `i`'s existing
 * group if it has one). Returns a normalized copy. No-op if `i` is the last item.
 */
export function linkWithNext<T extends HasSupersetGroup>(items: T[], i: number): T[] {
  if (i < 0 || i >= items.length - 1) return items;
  const next = items.map((e) => ({ ...e }));
  const gid = next[i].supersetGroup ?? next[i + 1].supersetGroup ?? 9000 + i;
  next[i].supersetGroup = gid;
  next[i + 1].supersetGroup = gid;
  return normalizeSupersetGroups(next);
}

/**
 * Dissolve the whole superset that item `i` belongs to (every member back to solo).
 * Returns a normalized copy. No-op if `i` isn't in a group.
 */
export function dissolveGroupAt<T extends HasSupersetGroup>(items: T[], i: number): T[] {
  const g = items[i]?.supersetGroup ?? null;
  if (g == null) return items;
  const next = items.map((e) => (e.supersetGroup === g ? { ...e, supersetGroup: null } : { ...e }));
  return normalizeSupersetGroups(next);
}

/**
 * Group item `currentIdx` with the items at `picked` (any positions): the picked
 * items are MOVED to sit directly after currentIdx's run (contiguity is the
 * invariant), and all of them share one group. Extends currentIdx's existing
 * group when it has one. A picked member of another group is pulled out of it
 * (normalize dissolves any singleton it leaves behind).
 *
 * Returns the new array plus `indexMap` (old index -> new index) so callers can
 * remap parallel per-exercise arrays (started/finished flags, layout caches) and
 * the current index. Picks that are invalid or already in the run are ignored;
 * with nothing left to do it returns the inputs unchanged (identity map).
 */
export function groupWithPartners<T extends HasSupersetGroup>(
  items: T[],
  currentIdx: number,
  picked: number[],
): { items: T[]; indexMap: number[] } {
  const identity = { items, indexMap: items.map((_, i) => i) };
  if (currentIdx < 0 || currentIdx >= items.length) return identity;
  // currentIdx's contiguous run (just itself when solo).
  const g = items[currentIdx].supersetGroup ?? null;
  let start = currentIdx;
  let end = currentIdx;
  if (g != null) {
    while (start > 0 && (items[start - 1].supersetGroup ?? null) === g) start--;
    while (end < items.length - 1 && (items[end + 1].supersetGroup ?? null) === g) end++;
  }
  const pickedClean = [...new Set(picked)]
    .filter((i) => i >= 0 && i < items.length && (i < start || i > end))
    .sort((a, b) => a - b);
  if (pickedClean.length === 0) return identity;
  const pickedSet = new Set(pickedClean);
  // New order, expressed as old indices: everything up to the run end (minus the
  // picked), then the picked, then the rest (minus the picked).
  const order: number[] = [];
  for (let i = 0; i <= end; i++) if (!pickedSet.has(i)) order.push(i);
  for (const i of pickedClean) order.push(i);
  for (let i = end + 1; i < items.length; i++) if (!pickedSet.has(i)) order.push(i);
  const gid = g ?? 9000 + currentIdx;
  const inGroup = new Set<number>(pickedClean);
  for (let i = start; i <= end; i++) inGroup.add(i);
  const next = order.map((oldI) => ({
    ...items[oldI],
    supersetGroup: inGroup.has(oldI) ? gid : items[oldI].supersetGroup ?? null,
  }));
  const indexMap = items.map((_, oldI) => order.indexOf(oldI));
  return { items: normalizeSupersetGroups(next), indexMap };
}

// ─── Supersets (migration 0060) ──────────────────────────────────────────────
// After a set is logged for exercise `fromIdx`, decide the next step within its
// superset group (members share supersetGroup, kept contiguous in the array):
//  - 'solo'      : not in a group of 2+ → normal one-exercise-at-a-time behaviour.
//  - 'advance'   : a member is BEHIND this round → hop to it with NO rest (mid-round).
//  - 'round'     : the round is complete → rest, then go to the next round's first
//                  member (idx; restTarget = the group's pinned round rest).
//  - 'groupDone' : every member has finished all its sets → normal rest, stay.
// The "next to log" is always the in-rotation member with the fewest completed sets
// (ties by array order), which also handles unequal target sets for free.
export type SupersetStep =
  | { kind: 'solo' }
  | { kind: 'advance'; idx: number }
  | { kind: 'round'; idx: number; restTarget: number }
  | { kind: 'groupDone' };

/** What the step reads of an exercise in the workout. */
interface SupersetMember extends HasSupersetGroup {
  sets: { completed: boolean }[];
  targetSets?: number;
  restSeconds?: number;
}

export function nextSupersetStep(exs: SupersetMember[], fromIdx: number, finished: boolean[]): SupersetStep {
  const g = exs[fromIdx]?.supersetGroup;
  if (g == null) return { kind: 'solo' };
  const members = exs.map((e, i) => (e.supersetGroup === g ? i : -1)).filter((i) => i >= 0);
  if (members.length < 2) return { kind: 'solo' };
  const done = (i: number) => exs[i].sets.filter((s) => s.completed).length;
  const target = (i: number) => exs[i].targetSets ?? 0;
  // A member drops out of the rotation when it has hit its target OR the user has
  // manually finished it — so finishing one member mid-superset can't wedge the hop.
  const rotation = members.filter((i) => done(i) < target(i) && !finished[i]);
  if (rotation.length === 0) return { kind: 'groupDone' };
  const minDone = Math.min(...rotation.map(done));
  if (minDone < done(fromIdx)) {
    return { kind: 'advance', idx: rotation.find((i) => done(i) === minDone)! };
  }
  // Round-end rest = the just-logged (round-closing) member's rest, i.e. the rest set
  // on the exercise you just finished the round on.
  return { kind: 'round', idx: rotation[0], restTarget: exs[fromIdx].restSeconds ?? 0 };
}
