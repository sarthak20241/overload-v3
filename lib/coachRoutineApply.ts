import type { SupabaseClient } from '@supabase/supabase-js';
import type { CoachRoutineChange } from './coachRoutineChange';
import { enqueueRoutine, getPendingRoutines, hydrateRoutineQueue, pendingRoutineToCacheRow, type PendingRoutine, type PendingRoutineExercise } from './routineQueue';
import { metricTypeDef, metricTypeOf } from './exercises';
import { readCache, writeCache } from './localCache';
import { invalidateUserProgram } from './screenCache';
import { newClientId } from './syncQueue';
import { withChangeSource } from './planChangeSource';
import { tr } from './i18n.ts';

async function readRoutine(db: SupabaseClient, userId: string, id: string) {
  await hydrateRoutineQueue(userId);
  if (getPendingRoutines(userId).some((routine) => routine.routineId === id)) throw new Error(tr('This routine is still syncing. Check again in a moment.'));
  const { data, error } = await db.from('routines')
    .select('id, name, description, color, created_at, program_phase_id, routine_exercises(id, exercise_id, order, sets, reps_min, reps_max, rest_seconds, note, superset_group, target_duration_seconds, target_distance_m)')
    .eq('user_id', userId).eq('id', id).order('order', { referencedTable: 'routine_exercises' }).maybeSingle();
  if (error || !data) throw new Error(tr('This routine is unavailable.'));
  return data;
}

export async function previewCoachRoutine(db: SupabaseClient, userId: string, change: CoachRoutineChange) {
  const before = change.id ? await readRoutine(db, userId, change.id) : null;
  const id = before?.id ?? newClientId();
  const name = change.name ?? before?.name;
  if (!name) throw new Error(tr('Give this routine a name.'));
  const description = change.description === undefined ? before?.description ?? null : change.description;
  const slotDetails = change.slots;
  const exercises: PendingRoutineExercise[] = [];
  const lines = [before && before.name !== name ? `${before.name} → ${name}` : name];
  if (description && description !== before?.description) lines.push(description);
  if (slotDetails) {
    const { data, error } = await db.from('exercises')
      .select('id, name, muscle_group, category, metric_type')
      .or(`created_by.is.null,created_by.eq.${userId}`).in('id', slotDetails.map((slot) => slot.exerciseId));
    if (error || !data) throw new Error(tr('Couldn’t check your exercise library.'));
    if (before) lines.push(tr('Replace the routine’s exercise list with:'));
    for (const [order, slot] of slotDetails.entries()) {
      const def = data.find((row) => row.id === slot.exerciseId);
      if (!def) throw new Error(tr('An exercise is missing from your library.'));
      const metric_type = metricTypeOf(def);
      const { axes } = metricTypeDef(metric_type);
      if ((slot.distanceM != null && !axes.includes('distance')) || (slot.durationSeconds != null && !axes.includes('duration'))) {
        throw new Error(tr('The targets don’t match how {name} is measured.', { name: def.name }));
      }
      exercises.push({
        def: { ...def, metric_type }, resolvedExerciseId: def.id, order, sets: slot.sets,
        reps_min: slot.repsMin, reps_max: slot.repsMax, rest_seconds: slot.restSeconds,
        note: slot.note, superset_group: slot.supersetGroup,
        target_duration_seconds: slot.durationSeconds, target_distance_m: slot.distanceM,
      });
      const target = [
        axes.includes('reps') ? tr('{repsMin}{x} reps', { repsMin: slot.repsMin, x: slot.repsMin === slot.repsMax ? '' : `–${slot.repsMax}` }) : '',
        slot.durationSeconds ? `${slot.durationSeconds} sec` : '',
        slot.distanceM ? `${slot.distanceM} m` : '',
      ].filter(Boolean).join(' · ');
      lines.push(tr('{name} · {sets} sets{x} · {restSeconds} sec rest{x2}{x3}', { name: def.name, sets: slot.sets, x: target ? ` · ${target}` : '', restSeconds: slot.restSeconds, x2: slot.supersetGroup ? tr(' · Superset {n}', { n: slot.supersetGroup }) : '', x3: slot.note ? ` · ${slot.note}` : '' }));
    }
  } else if (before?.name === name && before?.description === description) {
    throw new Error(tr('This routine already has those values.'));
  }
  if (before?.description && description === null) lines.push(tr('Clear the description'));
  return { id, before, name, description, exercises, replacesSlots: !!slotDetails, label: lines.join('\n') };
}

export async function applyCoachRoutine(db: SupabaseClient, userId: string, preview: Awaited<ReturnType<typeof previewCoachRoutine>>) {
  const { before, id, name, description, replacesSlots, exercises } = preview;
  if (before && JSON.stringify(await readRoutine(db, userId, id)) !== JSON.stringify(before)) {
    throw new Error(tr('This routine changed after the preview. Ask Drona for a fresh card.'));
  }
  const cached = readCache<{ id: string; program_phase_id?: string | null }[]>('routines', userId);
  if (before && !replacesSlots) {
    const { data, error } = await withChangeSource(db, 'chat').from('routines').update({ name, description })
      .eq('user_id', userId).eq('id', id).select('id').maybeSingle();
    if (error || !data) throw new Error(tr('Couldn’t update this routine.'));
    if (cached) writeCache('routines', userId, cached.map((row) => row.id === id ? { ...row, name, description } : row));
    invalidateUserProgram(userId);
    return false;
  }
  const entry: PendingRoutine = {
    schema: 1, routineId: id, ownerId: userId, name, description, exercises,
    createdAtIso: before?.created_at ?? new Date().toISOString(),
    color: before?.color ?? null, programPhaseId: before?.program_phase_id ?? null,
    source: 'chat', phase: 'queued', attempts: 0, nextAttemptAt: 0, createdAt: Date.now(),
  };
  await enqueueRoutine(userId, entry);
  if (cached) {
    writeCache('routines', userId, [pendingRoutineToCacheRow(entry, before), ...cached.filter((row) => row.id !== id)]);
  }
  invalidateUserProgram(userId);
  return true;
}
