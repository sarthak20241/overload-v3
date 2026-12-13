import { assert, assertEquals, assertThrows } from 'jsr:@std/assert@1';
import { parseFinishedWorkoutEdit, planFinishedWorkoutEdit, type WorkoutForEdit } from './coachFinishedWorkout.ts';

const workoutId = 'def00000-0000-4000-8000-000000000000';
const bench = 'def00000-0000-4000-8000-000000000001';
const curl = 'def00000-0000-4000-8000-000000000002';
const set1 = 'def00000-0000-4000-8000-000000000003';
const set2 = 'def00000-0000-4000-8000-000000000004';
const noteOnly = 'def00000-0000-4000-8000-000000000005';

const snapshot = (): WorkoutForEdit => ({
  id: workoutId, name: 'Push', notes: 'Keep this', date: '2026-12-09T12:00:00Z', source: null, volume: 300,
  exercises: [{
    resolvedExerciseId: bench, supersetGroup: 1, note: 'Paused reps',
    def: { name: 'Bench Press', muscle_group: 'Chest', category: 'Barbell', metric_type: 'weight_reps' },
    sets: [
      { id: set1, weight_kg: 50, reps: 5, order: 0, set_type: 'warmup' },
      { id: set2, weight_kg: 60, reps: 5, order: 1, rpe: 7 },
    ],
  }, {
    resolvedExerciseId: noteOnly, note: 'Came back to this later', sets: [],
    def: { name: 'Dips', muscle_group: 'Triceps', category: 'Bodyweight', metric_type: 'bodyweight_reps' },
  }],
});

Deno.test('finished workout changes a selected set and preserves all other values and notes', () => {
  const base = snapshot();
  const edit = parseFinishedWorkoutEdit({ id: workoutId, operations: [
    { op: 'update_set', set_id: set2, values: { reps: 6 } },
  ] });
  assert(edit);
  const plan = planFinishedWorkoutEdit(base, edit, new Map());
  assertEquals(base, snapshot());
  assertEquals(plan.notes, 'Keep this');
  assertEquals(plan.totalVolumeKg, 360);
  assertEquals(plan.exercises[0].supersetGroup, 1);
  assertEquals(plan.exercises[0].sets[0].reps, 5);
  assertEquals(plan.exercises[0].sets[1].rpe, 7);
  assertEquals(plan.exercises[1].note, 'Came back to this later');
  assertEquals(plan.describe, ['Bench Press, set 2: 5 reps → 6 reps']);
});

Deno.test('finished workout adds an exact catalog exercise and counts both sides', () => {
  const edit = parseFinishedWorkoutEdit({ id: workoutId, name: 'Push and arms', operations: [
    { op: 'add_set', exercise_id: curl, values: { is_unilateral: true, weight_kg: 10, reps: 8, weight_kg_right: 12, reps_right: 7 } },
  ] });
  assert(edit);
  const plan = planFinishedWorkoutEdit(snapshot(), edit, new Map([[curl, {
    name: 'Curl', muscle_group: 'Biceps', category: 'Dumbbell', metric_type: 'weight_reps',
  }]]));
  assertEquals(plan.name, 'Push and arms');
  assertEquals(plan.totalVolumeKg, 464);
  assertEquals(plan.exercises.at(-1)?.sets[0].order, 2);
});

Deno.test('finished workout rejects unsupported axes, stale IDs, and ambiguous repeated edits', () => {
  for (const operation of [
    [{ op: 'update_set', setId: set2, patch: { duration_seconds: 60 } }],
    [{ op: 'remove_set', setId: curl }],
    [{ op: 'remove_set', setId: set2 }, { op: 'remove_set', setId: set2 }],
  ] as const) {
    assertThrows(() => planFinishedWorkoutEdit(snapshot(), {
      id: workoutId, operations: [...operation],
    }, new Map()));
  }
  assertEquals(parseFinishedWorkoutEdit({ id: workoutId, operations: [{ op: 'update_set', set_id: set1, values: { reps: -5 } }] }), null);
  assertEquals(parseFinishedWorkoutEdit({ id: workoutId, operations: [{ op: 'remove_set', set_id: 'fake' }] }), null);
});

Deno.test('two dumbbells count twice on a new set, but an older workout keeps its count', () => {
  const def = { name: 'Dumbbell Curl', muscle_group: 'Biceps', category: 'Dumbbell', metric_type: 'weight_reps' as const };
  const add = parseFinishedWorkoutEdit({ id: workoutId, operations: [
    { op: 'add_set', exercise_id: curl, values: { weight_kg: 5, reps: 10 } },
  ] })!;
  // New to the workout: 300 bench + 5 x 10 x 2.
  const fresh = planFinishedWorkoutEdit(snapshot(), add, new Map([[curl, def]]));
  assertEquals(fresh.totalVolumeKg, 400);
  // Its sets were saved before pairs counted: the added one counts like them.
  const old = snapshot();
  old.exercises.push({ resolvedExerciseId: curl, def, sets: [{ id: set1.replace(/3$/, '9'), weight_kg: 5, reps: 10, order: 2, weights_held: 1 }] });
  assertEquals(planFinishedWorkoutEdit(old, add, new Map()).totalVolumeKg, 400);
});
