import { assertEquals } from 'jsr:@std/assert';
import { effortFill, effortOfFill, effortToSave, effortWord, guessEffort, swipeAxis, type EffortExercise } from './workoutEffort.ts';

const bench = (sets: Partial<EffortExercise['sets'][number]>[], extra: Partial<EffortExercise> = {}): EffortExercise => ({
  exercise: { muscle_group: 'Chest', metric_type: 'weight_reps' },
  sets: sets.map((s) => ({ completed: true, weight_kg: 60, reps: 10, ...s })),
  ...extra,
});
const times = <T,>(n: number, x: T): T[] => Array.from({ length: n }, () => x);
const LAST = { previousSets: [{ weight_kg: 60, reps: 10 }] };

Deno.test('the same as last time is hard: 8', () => {
  assertEquals(guessEffort([bench(times(12, {}), LAST)]), 8);
});

Deno.test('less than last time is lower, more is higher', () => {
  assertEquals(guessEffort([bench(times(12, { reps: 7 }), LAST)]), 5);
  assertEquals(guessEffort([bench(times(12, { reps: 13 }), LAST)]), 10);
  assertEquals(guessEffort([bench(times(12, { weight_kg: 20 }), LAST)]), 4);
});

Deno.test('an old record does not make a normal day look easy; it counts only with no last time', () => {
  assertEquals(guessEffort([bench(times(12, {}), { ...LAST, allTimeBestWeight: 100 })]), 8);
  assertEquals(guessEffort([bench(times(12, {}), { previousSets: [], allTimeBestWeight: 100 })]), 4);
});

Deno.test('the effort logged on a set beats the guess', () => {
  assertEquals(guessEffort([bench(times(12, { rpe: 6 }), LAST)]), 6);
  assertEquals(guessEffort([bench(times(12, { rpe: 6, rpe_right: 9 }), LAST)]), 9);
});

Deno.test('sets to failure are all out', () => {
  assertEquals(guessEffort([bench(times(12, { set_type: 'failure' }))]), 10);
});

Deno.test('a first workout has nothing to compare with: 7, lower when short, higher when long', () => {
  assertEquals(guessEffort([bench(times(12, {}))]), 7);
  assertEquals(guessEffort([bench(times(3, {}))]), 6);
  assertEquals(guessEffort([bench(times(25, {}))]), 8);
});

Deno.test('bodyweight reps are never read as a weight', () => {
  const pullUps = bench(times(12, { weight_kg: 5 }), LAST);
  pullUps.exercise.metric_type = 'weighted_bodyweight' as never;
  assertEquals(guessEffort([pullUps]), 7);
});

Deno.test('warm-up sets and sets not done are left out', () => {
  assertEquals(guessEffort([bench([{ set_type: 'warmup' }, { completed: false }])]), null);
  assertEquals(guessEffort([]), null);
  assertEquals(guessEffort([bench([...times(12, {}), ...times(4, { set_type: 'warmup' as const, weight_kg: 20 })], LAST)]), 8);
});

const run = (minutes: number, rpe?: number): EffortExercise => ({
  exercise: { muscle_group: 'Cardio', metric_type: 'distance_duration' },
  sets: [{ completed: true, weight_kg: 0, reps: 0, duration_seconds: minutes * 60, rpe }],
});

Deno.test('cardio goes by its minutes, or by the effort logged', () => {
  assertEquals(guessEffort([run(10)]), 4);
  assertEquals(guessEffort([run(30)]), 5);
  assertEquals(guessEffort([run(90)]), 7);
  assertEquals(guessEffort([run(30, 9)]), 9);
});

Deno.test('a walk after lifting does not make the day easier', () => {
  assertEquals(guessEffort([bench(times(12, {}), LAST), run(10)]), 8);
});

Deno.test('every score has a word; only 1 to 10 is saved', () => {
  assertEquals([1, 4, 7, 9].map(effortWord), ['Easy', 'Moderate', 'Hard', 'All out']);
  assertEquals([0, 1, 10, 11, 7.5, null, undefined].map(effortToSave), [null, 1, 10, null, null, null, null]);
});

Deno.test('a swipe on the effort card: sideways sets the effort, up and down scrolls the sheet', () => {
  assertEquals(swipeAxis(2, 3), null);
  assertEquals(swipeAxis(-9, 4), 'x');
  assertEquals(swipeAxis(4, -9), 'y');
  // A quick swipe: the first move is already long on both sides.
  assertEquals(swipeAxis(40, 22), 'x');
  assertEquals(swipeAxis(22, 40), 'y');
});

Deno.test('the score is the bar under the finger, and stays in 1 to 10 past both ends', () => {
  const at = (x: number) => effortOfFill(effortFill(x, 300));
  assertEquals([0, 15, 29, 31, 165, 299].map(at), [1, 1, 1, 2, 6, 10]);
  assertEquals([at(-50), at(900)], [1, 10]);
  assertEquals(effortOfFill(effortFill(40, 0)), 1);
});
