import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { exerciseProgress } from './exerciseProgress.ts';

const set = (name: string, weight_kg: number, reps: number, extra: Record<string, unknown> = {}) => ({
  exercises: { id: `id-${name}`, name }, exercise_id: `id-${name}`, weight_kg, reps, completed: true, ...extra,
});

Deno.test('one point per session, oldest first: the heaviest weight of that day', () => {
  const p = exerciseProgress([
    { started_at: '2026-09-11T10:00:00Z', workout_sets: [set('Bench Press', 60, 8), set('Bench Press', 67.5, 5)] },
    { started_at: '2026-09-02T10:00:00Z', workout_sets: [set('Bench Press', 62.5, 6), set('Squat', 100, 5)] },
  ], { id: 'id-Bench Press', name: 'Bench Press' });
  assertEquals(p.unit, 'kg');
  assertEquals(p.points.map((x) => x.value), [62.5, 67.5]);
  assertEquals([p.latest, p.best, p.change], [67.5, 67.5, 5]);
});

Deno.test('a warm-up set and a set not done are not results', () => {
  const p = exerciseProgress([
    { started_at: '2026-09-02T10:00:00Z', workout_sets: [
      set('Squat', 140, 1, { completed: false }), set('Squat', 120, 3, { set_type: 'warmup' }), set('Squat', 100, 5),
    ] },
  ], { name: 'squat' });
  assertEquals(p.points.map((x) => x.value), [100]);
  assertEquals(p.change, null);
});

Deno.test('with no weight the line counts reps; with neither, the hold in seconds', () => {
  const reps = exerciseProgress([
    { started_at: '2026-09-01T10:00:00Z', workout_sets: [set('Push Up', 0, 12)] },
    { started_at: '2026-09-05T10:00:00Z', workout_sets: [set('Push Up', 0, 15)] },
  ], { name: 'Push Up' });
  assertEquals([reps.unit, reps.latest, reps.change], ['reps', 15, 3]);
  const hold = exerciseProgress([
    { started_at: '2026-09-01T10:00:00Z', sets: [set('Plank', 0, 0, { duration_seconds: 45 })] },
  ], { name: 'Plank' });
  assertEquals([hold.unit, hold.latest], ['sec', 45]);
});

Deno.test('an exercise never done has no points', () => {
  const p = exerciseProgress([{ started_at: '2026-09-01T10:00:00Z', workout_sets: [set('Squat', 100, 5)] }], { name: 'Deadlift' });
  assertEquals([p.points.length, p.latest, p.best, p.change], [0, null, null, null]);
});

Deno.test('only the last 12 sessions are kept', () => {
  const ws = Array.from({ length: 20 }, (_, i) => ({
    started_at: `2026-08-${String(i + 1).padStart(2, '0')}T10:00:00Z`, workout_sets: [set('Row', 40 + i, 8)],
  }));
  const p = exerciseProgress(ws, { name: 'Row' });
  assertEquals([p.points.length, p.points[0].value, p.latest], [12, 48, 59]);
});

Deno.test('an assisted exercise counts reps: more help is not progress', () => {
  const a = { metric_type: 'assisted_bodyweight' };
  const p = exerciseProgress([
    { started_at: '2026-09-01T10:00:00Z', workout_sets: [set('Assisted Pull-up', 20, 5, { exercises: { id: 'id-Assisted Pull-up', name: 'Assisted Pull-up', ...a } })] },
    { started_at: '2026-09-08T10:00:00Z', workout_sets: [set('Assisted Pull-up', 40, 8, { exercises: { id: 'id-Assisted Pull-up', name: 'Assisted Pull-up', ...a } })] },
  ], { id: 'id-Assisted Pull-up', name: 'Assisted Pull-up' });
  assertEquals(p.unit, 'reps');
  assertEquals(p.points.map((x) => x.value), [5, 8]);
});

Deno.test('one unit for the whole line: after weight is added, the earlier no-weight sessions are left out', () => {
  const p = exerciseProgress([
    { started_at: '2026-09-01T10:00:00Z', workout_sets: [set('Pull Up', 0, 8)] },
    { started_at: '2026-09-08T10:00:00Z', workout_sets: [set('Pull Up', 5, 6)] },
    { started_at: '2026-09-15T10:00:00Z', workout_sets: [set('Pull Up', 10, 5)] },
  ], { name: 'Pull Up' });
  assertEquals(p.unit, 'kg');
  assertEquals(p.points.map((x) => x.value), [5, 10]);
  assertEquals(p.change, 5);
});
