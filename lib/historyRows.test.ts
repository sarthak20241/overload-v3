// deno test --allow-all lib/historyRows.test.ts
//
// History shows "Last 12 months". These pin the shape of a card's row and that
// the year read covers every square of the grid, with no gap to the 90-day read.
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { sameRows, toHistoryRow } from './historyRows.ts';
import { GRID_WEEKS, mergeWorkoutWindows, yearWindow } from './workoutWindows.ts';

const DAY = 86_400_000;

Deno.test('the year read reaches the first square of the grid on every weekday', () => {
  for (let d = 0; d < 7; d++) {
    const now = new Date(2026, 11, 6 + d, 23, 59);
    // As ActivityGrid counts it: 53 columns, from a Sunday, local midnight.
    const first = new Date(now);
    first.setHours(0, 0, 0, 0);
    first.setDate(first.getDate() - first.getDay() - (GRID_WEEKS - 1) * 7);
    assert(Date.parse(yearWindow(now.getTime()).sinceIso) <= first.getTime(), `weekday ${d}`);
  }
});

Deno.test('the year read overlaps the 90-day read by a day, and the overlap shows once', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  const { beforeIso } = yearWindow(now);
  assertEquals(beforeIso, new Date(now - 89 * DAY).toISOString());
  const shared = { id: 'b', started_at: new Date(now - 89.5 * DAY).toISOString() };
  const old = { id: 'a', started_at: new Date(now - 300 * DAY).toISOString() };
  assertEquals(mergeWorkoutWindows([shared], [{ ...shared }, old]).map((w) => w.id), ['b', 'a']);
});

Deno.test('sets group by exercise, and a note with no sets keeps its exercise', () => {
  const row = toHistoryRow({
    id: 'w1', name: 'Push',
    workout_exercise_notes: [
      { exercise_id: 'bench', note: 'Felt good' },
      { exercise_id: 'fly', note: 'Skipped', exercises: { name: 'Cable Fly', muscle_group: 'Chest', metric_type: 'weight_reps' } },
    ],
    workout_sets: [
      { id: 's1', exercise_id: 'bench', weight_kg: 60, reps: 8, completed: true, rpe: null, exercises: { name: 'Bench Press', muscle_group: 'Chest', metric_type: 'weight_reps' } },
      { id: 's2', exercise_id: 'bench', weight_kg: 0, reps: 7, completed: false, exercises: { name: 'Bench Press' } },
    ],
  });
  assertEquals(row.exercises, [
    { exercise_id: 'bench', name: 'Bench Press', muscle_group: 'Chest', metric_type: 'weight_reps', note: 'Felt good',
      // A zero and a false are real values; only an empty field is left out.
      sets: [{ weight_kg: 60, reps: 8, completed: true }, { weight_kg: 0, reps: 7, completed: false }] },
    { exercise_id: 'fly', name: 'Cable Fly', muscle_group: 'Chest', metric_type: 'weight_reps', note: 'Skipped', sets: [] },
  ]);
  assertEquals(row.workout_sets, [{ id: 's1' }, { id: 's2' }]);
});

Deno.test('a set with no weight keeps a null weight, never an absent one', () => {
  const row = toHistoryRow({ workout_sets: [{ id: 's', exercise_id: 'plank', weight_kg: null, duration_seconds: 45, rpe: null }] });
  assertEquals(row.exercises[0].sets, [{ weight_kg: null, reps: null, duration_seconds: 45 }]);
});

Deno.test('sets come back in the order they were logged, whatever order the server sends', () => {
  const set = (id: string, exercise_id: string, order: number, reps: number) => ({ id, exercise_id, order, reps, weight_kg: 50, exercises: { name: exercise_id } });
  const row = toHistoryRow({ workout_sets: [set('c', 'row', 2, 6), set('b', 'bench', 1, 8), set('a', 'bench', 0, 10)] });
  assertEquals(row.exercises.map((e: any) => [e.exercise_id, e.sets.map((s: any) => s.reps)]), [['bench', [10, 8]], ['row', [6]]]);
  assertEquals(row.workout_sets.map((s: any) => s.id), ['a', 'b', 'c']);
});

Deno.test('sameRows: equal data is the same, a changed or missing row is not', () => {
  const a = [{ id: 1 }, { id: 2 }];
  assert(sameRows(a, [a[0], { id: 2 }]));
  assert(!sameRows(a, [a[0], { id: 3 }]));
  assert(!sameRows(a, [a[0]]));
});
