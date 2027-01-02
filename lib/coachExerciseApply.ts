import type { SupabaseClient } from '@supabase/supabase-js';
import type { CoachExerciseChange, CustomExerciseFields } from './coachExerciseChange';
import { metricTypeDef } from './exercises';
import { readCache, writeCache, type CacheEntity } from './localCache';
import { newClientId } from './syncQueue';
import { tr } from './i18n.ts';

const COLS = 'id, name, muscle_group, category, metric_type, created_by';
type Row = CustomExerciseFields & { id: string; created_by: string };

async function custom(db: SupabaseClient, userId: string, id: string): Promise<Row> {
  const { data, error } = await db.from('exercises').select(COLS).eq('created_by', userId).eq('id', id).maybeSingle();
  if (error || !data) throw new Error(tr('This custom exercise is unavailable.'));
  return data as Row;
}

async function usage(db: SupabaseClient, id: string) {
  const [routines, sets] = await Promise.all([
    db.from('routine_exercises').select('id', { count: 'exact', head: true }).eq('exercise_id', id),
    db.from('workout_sets').select('id', { count: 'exact', head: true }).eq('exercise_id', id),
  ]);
  if (routines.error || sets.error || routines.count == null || sets.count == null) {
    throw new Error(tr('Couldn’t check where this exercise is used.'));
  }
  return { routines: routines.count, sets: sets.count };
}

export async function previewExerciseChange(db: SupabaseClient, userId: string, action: CoachExerciseChange) {
  const before = action.mode === 'create' ? null : await custom(db, userId, action.id);
  const id = before?.id ?? newClientId();
  if (action.mode === 'delete' && before) {
    const uses = await usage(db, id);
    return {
      id, before, patch: null, uses,
      label: tr('{name}\nUsed by {routines} routine entries and {sets} logged sets.', { name: before.name, routines: uses.routines, sets: uses.sets }),
    };
  }
  if (action.mode === 'delete') throw new Error(tr('This custom exercise is unavailable.'));
  const patch = action.patch;
  const after = { ...before, ...patch } as CustomExerciseFields;
  if (before?.metric_type && before.metric_type !== after.metric_type) {
    const uses = await usage(db, id);
    if (uses.routines || uses.sets) throw new Error(tr('This exercise is already used in a workout or routine. Create a new exercise to measure it differently.'));
  }
  const label = (row: CustomExerciseFields) =>
    `${row.name} · ${row.muscle_group} · ${row.category} · ${metricTypeDef(row.metric_type).label}`;
  if (before && label(before) === label(after)) throw new Error(tr('This exercise already has those values.'));
  return { id, before, patch, uses: null, label: before ? tr('Before\n{before}\n\nAfter\n{after}', { before: label(before), after: label(after) }) : label(after) };
}

export async function applyExerciseChange(db: SupabaseClient, userId: string, preview: Awaited<ReturnType<typeof previewExerciseChange>>) {
  const { id, before, patch, uses } = preview;
  if (before && JSON.stringify(await custom(db, userId, id)) !== JSON.stringify(before)) {
    throw new Error(tr('The exercise changed. Ask Drona for a fresh card.'));
  }
  if (!patch && JSON.stringify(await usage(db, id)) !== JSON.stringify(uses)) {
    throw new Error(tr('This exercise is now used in different workouts or routines. Review a fresh card.'));
  }
  if (patch?.metric_type && before && before.metric_type !== patch.metric_type) {
    const counts = await usage(db, id);
    if (counts.routines || counts.sets) throw new Error(tr('This exercise is already in use and its measurement cannot change.'));
  }
  const query = db.from('exercises');
  const result = !patch ? await query.delete().eq('created_by', userId).eq('id', id).select(COLS).maybeSingle()
    : before ? await query.update(patch).eq('created_by', userId).eq('id', id).select(COLS).maybeSingle()
      : await query.insert({ ...patch, id, created_by: userId }).select(COLS).single();
  if (result.error || !result.data) throw new Error(result.error?.code === '23505' ? tr('That exercise name is already in use.') : tr('Couldn’t change this exercise.'));
  for (const entity of ['exercises', 'catalog', 'swapCatalog'] satisfies CacheEntity[]) {
    const old = readCache<{ id: string }[]>(entity, userId);
    // Only the exercise list is populated on a new custom; a catalog cache
    // may be a filtered catalog and refreshes on its own.
    if (old) {
      const rows = old.filter((row) => row.id !== id);
      const show = !!patch && (entity === 'exercises' || old.some((row) => row.id === id));
      writeCache(entity, userId, show ? [result.data, ...rows] : rows);
    }
  }
}
