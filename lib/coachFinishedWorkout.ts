// Drona edits one confirmed workout with small changes addressed to real sets.
// Types from the native edit queue are shared so sets keep the same shape.
import { metricTypeDef } from './exercises';
import type { PendingEditExercise, PendingEditSet } from './editQueue';
import { setVolumeKg } from './sets';
import { weightsHeld } from '../supabase/functions/_shared/handWeights';
import { tr } from './i18n.ts';

export const WORKOUT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SET_TYPES = ['normal', 'warmup', 'dropset', 'failure', 'negative', 'left', 'right'] as const;
const SET_KEYS = {
  weight_kg: [0, 500],
  reps: [0, 200],
  duration_seconds: [0, 86400],
  distance_m: [0, 1000000],
  resistance: [0, 10000],
  rpe: [0, 10],
  weight_kg_right: [0, 500],
  reps_right: [0, 200],
  rpe_right: [0, 10],
} as const;
type Field = keyof typeof SET_KEYS;
type SetPatch = Partial<Omit<PendingEditSet, 'order' | 'weights_held'>>;
type SetOp =
  | { op: 'update_set'; setId: string; patch: SetPatch }
  | { op: 'remove_set'; setId: string }
  | { op: 'add_set'; exerciseId: string; patch: SetPatch }
  | { op: 'remove_exercise'; exerciseId: string };

export interface FinishedWorkoutEdit {
  id: string;
  name?: string;
  notes?: string | null;
  operations: SetOp[];
}

export function parseFinishedWorkoutEdit(input: Record<string, unknown>): FinishedWorkoutEdit | null {
  if (typeof input.id !== 'string' || !WORKOUT_ID.test(input.id)) return null;
  const name = input.name;
  const notes = input.notes;
  if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.trim().length > 80)) return null;
  if (notes !== undefined && notes !== null && (typeof notes !== 'string' || notes.length > 2000)) return null;
  const rawOps = input.operations ?? [];
  if (!Array.isArray(rawOps) || rawOps.length > 40) return null;
  const operations: SetOp[] = [];
  for (const raw of rawOps) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.op === 'remove_set' || raw.op === 'update_set') {
      if (typeof raw.set_id !== 'string' || !WORKOUT_ID.test(raw.set_id)) return null;
      if (raw.op === 'remove_set') operations.push({ op: raw.op, setId: raw.set_id });
      else {
        const patch = parseSetPatch(raw.values);
        if (!patch) return null;
        operations.push({ op: raw.op, setId: raw.set_id, patch });
      }
    } else if (raw.op === 'remove_exercise' || raw.op === 'add_set') {
      if (typeof raw.exercise_id !== 'string' || !WORKOUT_ID.test(raw.exercise_id)) return null;
      if (raw.op === 'remove_exercise') operations.push({ op: raw.op, exerciseId: raw.exercise_id });
      else {
        const patch = parseSetPatch(raw.values);
        if (!patch) return null;
        operations.push({ op: raw.op, exerciseId: raw.exercise_id, patch });
      }
    } else return null;
  }
  if (name === undefined && notes === undefined && operations.length === 0) return null;
  return { id: input.id, ...(typeof name === 'string' ? { name: name.trim() } : {}),
    ...(notes !== undefined ? { notes: notes?.trim() || null } : {}), operations };
}

function parseSetPatch(value: unknown): SetPatch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const patch: SetPatch = {};
  for (const [key, v] of Object.entries(value)) {
    if (key === 'set_type') {
      const type = SET_TYPES.find((type) => type === v);
      if (!type) return null;
      patch.set_type = type;
    } else if (key === 'is_unilateral') {
      if (typeof v !== 'boolean') return null;
      patch.is_unilateral = v;
    } else {
      if (!Object.prototype.hasOwnProperty.call(SET_KEYS, key)) return null;
      const field = key as Field;
      const [min, max] = SET_KEYS[field];
      if (v === null && field !== 'weight_kg' && field !== 'reps') {
        patch[field] = null;
        continue;
      }
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return null;
      if (['duration_seconds', 'reps', 'reps_right'].includes(field) && !Number.isInteger(v)) return null;
      patch[field] = v;
    }
  }
  return Object.keys(patch).length ? patch : null;
}

interface WorkoutSet extends PendingEditSet {
  id: string;
}
export interface WorkoutExercise extends Omit<PendingEditExercise, 'sets' | 'resolvedExerciseId'> {
  resolvedExerciseId: string;
  sets: WorkoutSet[];
}
export interface WorkoutForEdit {
  id: string;
  name: string;
  notes: string | null;
  date: string;
  source: string | null;
  volume: number;
  exercises: WorkoutExercise[];
}

const LABELS: Record<keyof SetPatch, string> = {
  weight_kg: 'kg', reps: tr('reps'), duration_seconds: tr('sec'), distance_m: 'm', resistance: tr('resistance'),
  rpe: 'RPE', weight_kg_right: tr('kg right'), reps_right: tr('right reps'), rpe_right: tr('right RPE'),
  set_type: tr('type'), is_unilateral: tr('unilateral'),
};

function describeField(key: keyof SetPatch, value: unknown) {
  return value == null ? tr('clear {x}', { x: LABELS[key] })
    : typeof value === 'number' ? `${value} ${LABELS[key]}`
      : key === 'is_unilateral' ? (value ? tr('unilateral') : tr('bilateral')) : tr('type: {value}', { value: String(value) });
}

function patchSet(set: WorkoutSet, patch: SetPatch, exercise: WorkoutExercise): WorkoutSet {
  const diff = { ...set, ...patch };
  const { axes } = metricTypeDef(exercise.def.metric_type);
  const supported: Record<Field, boolean> = {
    weight_kg: axes.some((axis) => axis.endsWith('weight')),
    reps: axes.includes('reps'), duration_seconds: axes.includes('duration'),
    distance_m: axes.includes('distance'), resistance: axes.includes('resistance'), rpe: true,
    weight_kg_right: diff.is_unilateral === true && axes.some((axis) => axis.endsWith('weight')),
    reps_right: diff.is_unilateral === true && axes.includes('reps'), rpe_right: diff.is_unilateral === true,
  };
  for (const field of Object.keys(patch) as (keyof SetPatch)[]) {
    if (field !== 'set_type' && field !== 'is_unilateral' && !supported[field]) {
      throw new Error(tr("{name} doesn't use {x} for that set.", { name: exercise.def.name, x: LABELS[field] }));
    }
  }
  if (!diff.is_unilateral) {
    diff.weight_kg_right = null;
    diff.reps_right = null;
    diff.rpe_right = null;
  }
  // Each side counts itself. Back to both hands at once: ask the exercise.
  if (diff.is_unilateral) diff.weights_held = 1;
  else if (set.is_unilateral) diff.weights_held = weightsHeld(exercise.def);
  if (!(supported.reps && (diff.reps > 0 || (diff.reps_right ?? 0) > 0)) &&
      !(supported.duration_seconds && (diff.duration_seconds ?? 0) > 0) &&
      !(supported.distance_m && (diff.distance_m ?? 0) > 0)) {
    throw new Error(tr('Give a valid completed set for {name}, or explicitly remove that set.', { name: exercise.def.name }));
  }
  return diff;
}

/** Like the sets already there, so an older workout is not half doubled. */
function heldFor(exercise: WorkoutExercise): number {
  const like = exercise.sets.find((s) => !s.is_unilateral);
  return like ? like.weights_held ?? 1 : weightsHeld(exercise.def);
}

export function planFinishedWorkoutEdit(
  workout: WorkoutForEdit, edit: FinishedWorkoutEdit, catalog: ReadonlyMap<string, WorkoutExercise['def']>,
) {
  const exercises = workout.exercises.map((ex) => ({ ...ex, sets: ex.sets.map((set) => ({ ...set })) }));
  const describe: string[] = [];
  const seenSets = new Set<string>();
  const name = edit.name ?? workout.name;
  const notes = edit.notes === undefined ? workout.notes : edit.notes;
  if (name !== workout.name) describe.push(tr('Name: {name} → {name2}', { name: workout.name, name2: name }));
  if (notes !== workout.notes) describe.push(notes ? tr('Workout notes: {notes}', { notes }) : tr('Clear the workout notes'));
  for (const [i, operation] of edit.operations.entries()) {
    if (operation.op === 'remove_exercise') {
      const index = exercises.findIndex((ex) => ex.resolvedExerciseId === operation.exerciseId);
      if (index < 0) throw new Error(tr('That exercise is missing from this workout.'));
      const [removed] = exercises.splice(index, 1);
      describe.push((removed.note ? tr('Remove {name} ({n} sets and its note)', { name: removed.def.name, n: removed.sets.length }) : tr('Remove {name} ({n} sets)', { name: removed.def.name, n: removed.sets.length })));
      continue;
    }
    if (operation.op === 'add_set') {
      let exercise = exercises.find((ex) => ex.resolvedExerciseId === operation.exerciseId);
      if (!exercise) {
        const def = catalog.get(operation.exerciseId);
        if (!def) throw new Error(tr('That exercise is unavailable in your library.'));
        exercise = { resolvedExerciseId: operation.exerciseId, def, sets: [] };
        exercises.push(exercise);
      }
      exercise.sets.push(patchSet({ id: `new-${i}`, order: 0, weight_kg: 0, reps: 0, weights_held: heldFor(exercise) }, operation.patch, exercise));
      describe.push(tr('Add {name}: {join}', { name: exercise.def.name, join: Object.entries(operation.patch).map(([k, v]) => describeField(k as keyof SetPatch, v)).join(', ') }));
      continue;
    }
    if (seenSets.has(operation.setId)) throw new Error(tr('Combine changes to the same set in one operation.'));
    seenSets.add(operation.setId);
    const exercise = exercises.find((ex) => ex.sets.some((set) => set.id === operation.setId));
    const original = workout.exercises.find((ex) => ex.sets.some((set) => set.id === operation.setId));
    if (!exercise || !original) throw new Error(tr('That set no longer belongs to this workout.'));
    const index = exercise.sets.findIndex((s) => s.id === operation.setId);
    const label = tr('{name}, set {findIndex}', { name: exercise.def.name, findIndex: original.sets.findIndex((s) => s.id === operation.setId) + 1 });
    if (operation.op === 'remove_set') {
      exercise.sets.splice(index, 1);
      describe.push(tr('Remove {label}', { label }));
    } else {
      const old = exercise.sets[index];
      const updated = patchSet(old, operation.patch, exercise);
      exercise.sets[index] = updated;
      const fields = (Object.keys(LABELS) as (keyof SetPatch)[]).filter((key) => (old[key] ?? null) !== (updated[key] ?? null));
      if (fields.length) describe.push(`${label}: ${fields.map((key) => `${describeField(key, old[key])} → ${describeField(key, updated[key])}`).join(', ')}`);
    }
  }
  if (!exercises.some((ex) => ex.sets.length || ex.note?.trim())) throw new Error(tr('This would leave the workout empty. Delete it instead.'));
  if (!describe.length) throw new Error(tr('This workout already has those values.'));
  let order = 0;
  const result: PendingEditExercise[] = exercises.filter((ex) => ex.sets.length || ex.note).map((ex) => ({
    ...ex, sets: ex.sets.map(({ id: _id, ...set }) => ({ ...set, order: order++ })),
  }));
  const totalVolumeKg = Math.round(result.flatMap((ex) => ex.sets).reduce((sum, set) => sum + setVolumeKg(set), 0) * 100) / 100;
  return { name, notes, exercises: result, totalVolumeKg, describe };
}
