import type { SupabaseClient } from '@supabase/supabase-js';
import { enqueueEdit, getPendingEdit, hydrateEditQueue } from './editQueue';
import { metricTypeOf } from './exercises';
import { planFinishedWorkoutEdit, type FinishedWorkoutEdit, type WorkoutExercise, type WorkoutForEdit } from './coachFinishedWorkout';
import { evictWorkoutFromCaches, hydrateCache, readCache, writeCache } from './localCache';
import { invalidateWorkouts } from './recentWorkouts';
import { invalidateProfile } from './profileReads';
import { earnedXp } from './healthCardio';
import { getXpForWorkout } from './xp';
import { tr } from './i18n.ts';

const EXERCISE_FIELDS = 'id, name, muscle_group, category, metric_type';
const SET_FIELDS = 'id, exercise_id, weight_kg, reps, order, duration_seconds, distance_m, resistance, set_type, rpe, is_unilateral, reps_right, rpe_right, weight_kg_right, weights_held, superset_group';

export async function loadFinishedWorkout(db: SupabaseClient, userId: string, id: string): Promise<WorkoutForEdit> {
  await hydrateEditQueue(userId);
  if (getPendingEdit(userId, id)) throw new Error(tr('This workout has an edit syncing. Let it finish and check again.'));
  const read = async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      return await db.from('workouts')
        .select(`id, name, notes, started_at, source, total_volume_kg, workout_sets(${SET_FIELDS}, exercises(${EXERCISE_FIELDS})), workout_exercise_notes(exercise_id, note, exercises(${EXERCISE_FIELDS}))`)
        .eq('user_id', userId).eq('id', id).not('finished_at', 'is', null).abortSignal(controller.signal).maybeSingle();
    } finally {
      clearTimeout(timeout);
    }
  };
  // Both the preview and the fresh check are reads. A connection failure can
  // be retried once without applying the edit or using an unverified snapshot.
  let result = await read();
  if (result.error && (result.status === 0 || result.status >= 500)) result = await read();
  const { data, error } = result;
  if (error) throw new Error(tr('Couldn’t check this workout. Check your connection and ask Drona for a fresh card.'));
  if (!data) throw new Error(tr('Couldn’t find that finished workout.'));
  const exercises = new Map<string, WorkoutExercise>();
  const ensureExercise = (exerciseId: string, rows: unknown) => {
    const existing = exercises.get(exerciseId);
    if (existing) return existing;
    const ex = (Array.isArray(rows) ? rows[0] : rows) as Record<string, string> | null;
    if (!ex?.name) throw new Error(tr('This workout has an exercise that cannot be loaded.'));
    const created: WorkoutExercise = {
      resolvedExerciseId: exerciseId,
      def: { name: ex.name, muscle_group: ex.muscle_group, category: ex.category, metric_type: metricTypeOf(ex) },
      sets: [], note: null, supersetGroup: null,
    };
    exercises.set(exerciseId, created);
    return created;
  };
  const rows = [...(data.workout_sets ?? [])].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  for (const row of rows) {
    const { exercise_id, exercises: joined, superset_group, ...set } = row;
    const exercise = ensureExercise(exercise_id, joined);
    if (!exercise.sets.length) exercise.supersetGroup = superset_group;
    exercise.sets.push({ ...set, weight_kg: set.weight_kg ?? 0, reps: set.reps ?? 0 });
  }
  for (const row of data.workout_exercise_notes ?? []) ensureExercise(row.exercise_id, row.exercises).note = row.note;
  return { id, name: data.name, notes: data.notes, date: data.started_at, source: data.source,
    volume: data.total_volume_kg ?? 0, exercises: [...exercises.values()] };
}

const WORKOUT_CACHES = ['dashboardWorkouts', 'historyWorkouts', 'historyYearWorkouts', 'analyticsWorkouts'] as const;

export interface FinishedWorkoutPreview {
  before: WorkoutForEdit;
  plan: ReturnType<typeof planFinishedWorkoutEdit>;
}

export async function previewFinishedWorkout(db: SupabaseClient, userId: string, edit: FinishedWorkoutEdit): Promise<FinishedWorkoutPreview> {
  const before = await loadFinishedWorkout(db, userId, edit.id);
  const known = new Set(before.exercises.map((ex) => ex.resolvedExerciseId));
  const added = [...new Set(edit.operations.flatMap((op) => op.op === 'add_set' && !known.has(op.exerciseId) ? [op.exerciseId] : []))];
  const catalog = new Map<string, WorkoutExercise['def']>();
  if (added.length) {
    const { data, error } = await db.from('exercises').select(EXERCISE_FIELDS)
      .or(`created_by.is.null,created_by.eq.${userId}`).in('id', added);
    if (error) throw error;
    for (const row of data ?? []) catalog.set(row.id, { ...row, metric_type: metricTypeOf(row) });
  }
  return { before, plan: planFinishedWorkoutEdit(before, edit, catalog) };
}

export async function verifyWorkoutPreview(db: SupabaseClient, userId: string, before: WorkoutForEdit): Promise<void> {
  const current = await loadFinishedWorkout(db, userId, before.id);
  if (JSON.stringify(current) !== JSON.stringify(before)) {
    throw new Error(tr('This workout changed after the preview. Ask Drona for a new card.'));
  }
}

export async function applyFinishedWorkout(
  db: SupabaseClient, userId: string, edit: FinishedWorkoutEdit, { before, plan }: FinishedWorkoutPreview,
) {
  if (before.id !== edit.id) throw new Error(tr('That workout doesn’t match this confirmation.'));
  await verifyWorkoutPreview(db, userId, before);
  if (!edit.operations.length) {
    // Header-only edits never replace sets, recalculate XP or touch exercise notes.
    const update = db.from('workouts').update({ name: plan.name, notes: plan.notes })
      .eq('id', before.id).eq('user_id', userId).eq('name', before.name);
    const match = before.notes == null ? update.is('notes', null) : update.eq('notes', before.notes);
    const { data, error } = await match.select('id').maybeSingle();
    if (error || !data) throw new Error(tr('Couldn’t save the workout. Refresh its details first.'));
    // Off the disk first: a copy still loading at launch would land after this with the old name.
    await hydrateCache(userId, [...WORKOUT_CACHES]);
    for (const entity of WORKOUT_CACHES) {
      const cached = readCache<{ id: string }[]>(entity, userId);
      if (cached) writeCache(entity, userId, cached.map((row) => row.id === before.id
        ? { ...row, name: plan.name, notes: plan.notes } : row));
    }
    invalidateWorkouts(userId);
    return false;
  }

  // The app's ordinary workout editor uses this same queue for set replacement,
  // derived lift stats, and the XP delta. Refuse a stale or already queued edit.
  if (getPendingEdit(userId, before.id)) throw new Error(tr('This workout already has a change syncing.'));
  await enqueueEdit(userId, {
    workoutId: before.id, ownerId: userId, name: plan.name, notes: plan.notes,
    exercises: plan.exercises, totalVolumeKg: plan.totalVolumeKg,
    baseSetCount: before.exercises.reduce((sum, ex) => sum + ex.sets.length, 0),
    baseVolumeKg: before.volume, source: before.source,
  });
  return true;
}

export async function deleteFinishedWorkout(db: SupabaseClient, userId: string, before: WorkoutForEdit) {
  await verifyWorkoutPreview(db, userId, before);
  const { data, error } = await db.from('workouts').delete()
    .eq('id', before.id).eq('user_id', userId).select('id').maybeSingle();
  if (error || !data) throw new Error(tr('Couldn’t delete this workout.'));
  await hydrateCache(userId, [...WORKOUT_CACHES]);
  evictWorkoutFromCaches(userId, before.id);
  invalidateWorkouts(userId);
  if (earnedXp(before.source)) {
    const sets = before.exercises.reduce((total, e) => total + e.sets.length, 0);
    const earned = getXpForWorkout(sets, before.volume);
    if (earned > 0) {
      // Matches the History screen’s best-effort XP refund after deletion.
      void db.rpc('award_xp', { p_earned: -earned }).then(() => invalidateProfile(userId), () => {});
    }
  }
}
