/**
 * Previous-performance prefill computed from LOCAL data only — no network on
 * the workout-start path.
 *
 * The data we need is already on the device: every workout is cached
 * (dashboard 90d + analytics 180d, both nest workout_sets(*, exercises(*))),
 * and a just-finished session sits in the sync queue before it uploads. So
 * "what did I lift last time for this exercise" is a pure local lookup, exactly
 * the way guest mode already works. The caches are kept fresh by the
 * dashboard/history screens, so this stays current without a dedicated fetch.
 */
import { getPendingWorkouts } from '@/lib/syncQueue';
import { applyEditsToDashboardRows, applyEditsToHistoryRows } from '@/lib/editQueue';
import { readCache } from '@/lib/localCache';
import { getGuestWorkouts } from '@/lib/guestStore';
import { countsAsWorkingSet } from '@/components/workout/SetTypeBadge';

type Sets = { weight_kg: number; reps: number }[];

/**
 * For each exercise name, the sets from the most recent local workout that
 * contained it. Keyed by the original name passed in.
 */
export function getLocalPreviousPerformance(
  userId: string | null | undefined,
  names: string[],
): Record<string, Sets> {
  if (!userId) return {};
  const want = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  if (want.size === 0) return {};

  // Each candidate is one workout's sets for the wanted exercises, with a time.
  const candidates: { time: number; perEx: Record<string, Sets> }[] = [];

  // 1) Pending (not-yet-synced) workouts — the freshest data; includes the
  //    session just finished before it has uploaded.
  for (const e of getPendingWorkouts(userId)) {
    const perEx: Record<string, Sets> = {};
    for (const ex of e.exercises) {
      const key = ex.def.name.trim().toLowerCase();
      if (!want.has(key)) continue;
      // Warmups and drop sets never seed prefill / PR comparison — a drop set
      // is a continuation below the working weight, not next time's target.
      const working = ex.sets.filter((s) => countsAsWorkingSet(s.set_type));
      if (working.length === 0) continue;
      perEx[key] = working.map((s) => ({ weight_kg: s.weight_kg, reps: s.reps }));
    }
    if (Object.keys(perEx).length > 0) {
      // Key by FINISH time (start + duration) so ordering is consistent with the
      // cached workouts below, which sort by finished_at. Otherwise a long
      // just-finished session could sort behind an older, shorter one.
      candidates.push({ time: (Date.parse(e.startedAtIso) || 0) + (e.durationSeconds || 0) * 1000, perEx });
    }
  }

  // 2) Locally cached workouts (analytics 180d ∪ dashboard 90d), deduped by id.
  //    Overlay not-yet-synced edits so a corrected workout feeds the right
  //    prefill before the edit reaches the server.
  const seen = new Set<string>();
  const cachedWorkouts = applyEditsToDashboardRows(userId, [
    ...(readCache<any[]>('analyticsWorkouts', userId) ?? []),
    ...(readCache<any[]>('dashboardWorkouts', userId) ?? []),
  ]);
  for (const w of cachedWorkouts) {
    if (w?.id) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
    }
    const sets = w.workout_sets ?? w.sets ?? [];
    const grouped: Record<string, { weight_kg: number; reps: number; order: number }[]> = {};
    for (const s of sets) {
      const nm = s?.exercises?.name;
      if (!nm) continue;
      const key = String(nm).trim().toLowerCase();
      if (!want.has(key) || s.completed === false || !countsAsWorkingSet(s.set_type)) continue;
      (grouped[key] ??= []).push({
        weight_kg: Number(s.weight_kg),
        reps: s.reps,
        order: s.order ?? (grouped[key]?.length ?? 0),
      });
    }
    const perEx: Record<string, Sets> = {};
    for (const [k, arr] of Object.entries(grouped)) {
      perEx[k] = arr.sort((a, b) => a.order - b.order).map(({ weight_kg, reps }) => ({ weight_kg, reps }));
    }
    if (Object.keys(perEx).length > 0) {
      candidates.push({ time: Date.parse(w.finished_at ?? w.started_at) || 0, perEx });
    }
  }

  // 3) History cache, which stores a different (grouped) shape:
  //    exercises: [{ name, sets: [{ weight_kg, reps, completed }] }]. Covers a
  //    user who has only opened History (deduped against the above by id).
  for (const w of applyEditsToHistoryRows(userId, readCache<any[]>('historyWorkouts', userId) ?? [])) {
    if (w?.id) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
    }
    const perEx: Record<string, Sets> = {};
    for (const ex of w.exercises ?? []) {
      const key = String(ex?.name ?? '').trim().toLowerCase();
      if (!key || !want.has(key)) continue;
      const sets: Sets = (ex.sets ?? [])
        .filter((s: any) => s?.completed !== false && countsAsWorkingSet(s?.set_type))
        .map((s: any) => ({ weight_kg: Number(s.weight_kg), reps: s.reps }));
      if (sets.length > 0) perEx[key] = sets;
    }
    if (Object.keys(perEx).length > 0) {
      candidates.push({ time: Date.parse(w.finished_at ?? w.started_at) || 0, perEx });
    }
  }

  // Most recent first; for each wanted exercise take the newest workout with it.
  candidates.sort((a, b) => b.time - a.time);
  const newest = new Map<string, Sets>();
  for (const c of candidates) {
    for (const key of Object.keys(c.perEx)) if (!newest.has(key)) newest.set(key, c.perEx[key]);
  }
  const result: Record<string, Sets> = {};
  for (const name of names) {
    const sets = newest.get(name.trim().toLowerCase());
    if (sets) result[name] = sets;
  }
  return result;
}

/**
 * All-time best weight for each exercise, across every local workout.
 * Used for true all-time PR detection in the active workout screen.
 * Returns the highest working-set weight_kg ever logged per exercise name.
 */
export function getLocalAllTimeBestWeight(
  userId: string | null | undefined,
  names: string[],
): Record<string, number> {
  if (!userId) return {};
  const want = new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean));
  if (want.size === 0) return {};

  const best: Record<string, number> = {};

  // 1) Pending (not-yet-synced) workouts
  for (const e of getPendingWorkouts(userId)) {
    for (const ex of e.exercises) {
      const key = ex.def.name.trim().toLowerCase();
      if (!want.has(key)) continue;
      for (const s of ex.sets) {
        if (!countsAsWorkingSet(s.set_type)) continue;
        if (s.weight_kg > (best[key] ?? 0)) best[key] = s.weight_kg;
        if (s.is_unilateral) {
          const wR = Number(s.weight_kg_right ?? s.weight_kg);
          if (wR > (best[key] ?? 0)) best[key] = wR;
        }
      }
    }
  }

  // 2) Locally cached workouts (analytics 180d ∪ dashboard 90d)
  const seen = new Set<string>();
  const cachedWorkouts = applyEditsToDashboardRows(userId, [
    ...(readCache<any[]>('analyticsWorkouts', userId) ?? []),
    ...(readCache<any[]>('dashboardWorkouts', userId) ?? []),
  ]);
  for (const w of cachedWorkouts) {
    if (w?.id) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
    }
    for (const s of (w.workout_sets ?? w.sets ?? [])) {
      const nm = s?.exercises?.name;
      if (!nm) continue;
      const key = String(nm).trim().toLowerCase();
      if (!want.has(key) || s.completed === false || !countsAsWorkingSet(s.set_type)) continue;
      const wkg = Number(s.weight_kg);
      if (wkg > (best[key] ?? 0)) best[key] = wkg;
      if (s.is_unilateral) {
        const wR = Number(s.weight_kg_right ?? s.weight_kg);
        if (wR > (best[key] ?? 0)) best[key] = wR;
      }
    }
  }

  // 3) History cache (grouped shape)
  for (const w of applyEditsToHistoryRows(userId, readCache<any[]>('historyWorkouts', userId) ?? [])) {
    if (w?.id) {
      if (seen.has(w.id)) continue;
      seen.add(w.id);
    }
    for (const ex of (w.exercises ?? [])) {
      const key = String(ex?.name ?? '').trim().toLowerCase();
      if (!key || !want.has(key)) continue;
      for (const s of (ex.sets ?? [])) {
        if (s?.completed === false || !countsAsWorkingSet(s?.set_type)) continue;
        const wkg = Number(s.weight_kg);
        if (wkg > (best[key] ?? 0)) best[key] = wkg;
        if (s.is_unilateral) {
          const wR = Number(s.weight_kg_right ?? s.weight_kg);
          if (wR > (best[key] ?? 0)) best[key] = wR;
        }
      }
    }
  }

  // Map back to original names
  const result: Record<string, number> = {};
  for (const name of names) {
    const key = name.trim().toLowerCase();
    if (best[key] !== undefined) result[name] = best[key];
  }
  return result;
}

/**
 * When each exercise was last done, from the workouts on this phone: lower-case
 * name -> time in ms, newest first. For the exercise search (lib/exerciseSearch)
 * and the "Recent" rows of the Add Exercise sheet.
 */
export function getLocalLastDone(userId: string | null | undefined, isGuest = false): Map<string, number> {
  const last = new Map<string, number>();
  const add = (name: unknown, time: number) => {
    const key = String(name ?? '').trim().toLowerCase();
    if (key && time > (last.get(key) ?? 0)) last.set(key, time);
  };
  const addGrouped = (w: any) => {
    const time = Date.parse(w.finished_at ?? w.started_at) || 0;
    for (const ex of w.exercises ?? []) {
      if ((ex?.sets ?? []).some((s: any) => s?.completed !== false)) add(ex.name, time);
    }
  };
  if (isGuest) {
    getGuestWorkouts().forEach(addGrouped);
  } else if (userId) {
    for (const e of getPendingWorkouts(userId)) {
      const time = (Date.parse(e.startedAtIso) || 0) + (e.durationSeconds || 0) * 1000;
      for (const ex of e.exercises) if (ex.sets.length > 0) add(ex.def.name, time);
    }
    const seen = new Set<string>();
    const isNew = (w: any) => !w?.id || (!seen.has(w.id) && !!seen.add(w.id));
    for (const w of applyEditsToDashboardRows(userId, [
      ...(readCache<any[]>('analyticsWorkouts', userId) ?? []),
      ...(readCache<any[]>('dashboardWorkouts', userId) ?? []),
    ])) {
      if (!isNew(w)) continue;
      const time = Date.parse(w.finished_at ?? w.started_at) || 0;
      for (const s of w.workout_sets ?? w.sets ?? []) if (s?.completed !== false) add(s?.exercises?.name, time);
    }
    for (const w of applyEditsToHistoryRows(userId, readCache<any[]>('historyWorkouts', userId) ?? [])) {
      if (isNew(w)) addGrouped(w);
    }
  }
  return new Map([...last].sort((a, b) => b[1] - a[1]));
}
