// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/workoutAlone.test-import-map.json lib/workoutAlone.test.ts
// Android: a button of the live card with the app closed. No screen is there: the press
// goes into the saved workout, and the card gets the true state back.
import { assertEquals } from 'jsr:@std/assert@1';

// deno-lint-ignore no-explicit-any
type Any = any;
const g = globalThis as Any;
const phone = { presses: [] as Any[], card: null as Any, ended: 0, restNote: undefined as Any, duringSync: null as null | (() => void), done: [] as string[] };
g.glanceNative = {
  pendingActions: () => [...phone.presses],
  ack: (id: string) => { phone.presses = phone.presses.filter((p) => p.id !== id); },
  syncCard: (json: string) => { phone.card = JSON.parse(json); phone.duringSync?.(); phone.duringSync = null; return Promise.resolve(true); },
  endCard: () => { phone.ended += 1; phone.presses = []; return Promise.resolve(); },
  taskDone: (run: string) => { phone.done.push(run); },
  setRestNote: (json: string | null) => { phone.restNote = json && JSON.parse(json); return Promise.resolve(); },
};
g.restEndCue = true;
g.foodAlone = 0;

const { runCardAlone } = await import('./workoutAlone.ts');
const { glanceTask } = await import('./glanceTask.ts');
const { hostGlance } = await import('./glanceHosts.ts');
const { workoutCardStore } = await import('./workoutCardStore.ts');
const { dueSetKey } = await import('./workoutGlance.ts');
const { getActiveWorkoutSnapshot, persistActiveWorkout, clearActiveWorkout } = await import('./activeWorkoutPersistence.ts');
const { default: AsyncStorage } = await import('@react-native-async-storage/async-storage');

const ex = (id: string) => ({
  exercise: { id, name: id, muscle_group: 'Chest', category: 'x', metric_type: 'weight_reps' },
  sets: [1, 2, 3].map(() => ({ weight_kg: 0, reps: 8, completed: false })),
  targetSets: 3, repsMin: 8, repsMax: 12, restSeconds: 90, previousSets: [{ weight_kg: 80, reps: 8 }],
});
const snap = () => getActiveWorkoutSnapshot() as Any;
const key = () => dueSetKey({ exercises: snap().exercises, started: snap().exerciseStarted, finished: snap().exerciseFinished, currentIdx: snap().currentIdx });
const logged = () => snap().exercises[0].sets.filter((s: Any) => s.completed).map((s: Any) => [s.weight_kg, s.reps]);
let n = 0;
const press = (kind: string, value = 0, over: Any = {}) => {
  phone.presses.push({ id: `p${++n}`, kind, sessionId: 's1', setKey: kind === 'restAdd' ? '' : key(), value, at: Date.now() / 1000, ...over });
};
const start = async () => {
  Object.assign(phone, { presses: [], card: null, ended: 0, restNote: undefined, duringSync: null });
  workoutCardStore.clear();
  await persistActiveWorkout({
    schema: 1, ownerId: null, isGuestSession: true, workoutScreenId: 'new', routineId: null, routineName: 'Push', sessionId: 's1',
    exercises: [ex('Bench'), ex('Fly')], exerciseStarted: [true, false], exerciseFinished: [false, false], currentIdx: 0,
    startTimeEpochMs: Date.now() - 600_000, isPaused: false, pausedElapsedSeconds: 0, savedAt: 0,
  } as Any);
};

Deno.test('log: the set is saved on the phone, the rest runs, and the card and the rest note are true', async () => {
  await start();
  press('log', 9);
  await runCardAlone();
  assertEquals([logged(), phone.presses], [[[80, 9]], []]);
  const saved = JSON.parse((await AsyncStorage.getItem('active_workout_v1'))!);
  assertEquals(saved.exercises[0].sets.filter((s: Any) => s.completed).length, 1);
  assertEquals([phone.card.state.phase, phone.card.state.setLabel, phone.card.state.theme], ['rest', 'Set 2 of 3', 'volt']);
  assertEquals(Math.round((phone.restNote.atMs - Date.now()) / 1000), 90);
});

Deno.test('log: the set keeps the workout clock at the tap, for the total rest', async () => {
  await start();
  press('log', 9);
  await runCardAlone();
  assertEquals(Math.round(snap().exercises[0].sets[0].logged_at_seconds / 10), 60); // 600 s in
});

Deno.test('a double tap logs once: the second one is for a set that is no longer due', async () => {
  await start();
  press('log', 8);
  press('log', 8); // Same set key.
  await Promise.all([runCardAlone(), runCardAlone()]);
  assertEquals([logged().length, phone.presses.length], [1, 0]);
});

Deno.test('a press from an older workout changes nothing', async () => {
  await start();
  press('log', 8, { sessionId: 'old' });
  await runCardAlone();
  assertEquals([logged().length, phone.presses.length], [0, 0]);
});

Deno.test('+1 rep, then log: the new number is logged, also when the process ended in between', async () => {
  await start();
  press('reps', 11);
  await runCardAlone();
  assertEquals([phone.card.state.reps, phone.card.state.setLabel], [11, 'Set 1 of 3']);
  assertEquals(JSON.parse((await AsyncStorage.getItem('workout_card_logger_v1'))!).inputs.reps, '11');
  assertEquals(snap().capture.inputReps, '11', 'the workout screen opens with it too');
  press('log', 11);
  await runCardAlone();
  assertEquals(logged(), [[80, 11]]);
});

Deno.test('+15 s: the rest and its note move', async () => {
  await start();
  press('log', 8);
  await runCardAlone();
  const before = phone.restNote.atMs;
  press('restAdd', 15);
  await runCardAlone();
  assertEquals([phone.restNote.atMs - before, workoutCardStore.rest()?.seconds], [15_000, 105]);
});

Deno.test('the rest note follows the setting', async () => {
  await start();
  g.restEndCue = false;
  press('log', 8);
  await runCardAlone();
  assertEquals(phone.restNote, null);
  g.restEndCue = true;
});

Deno.test('next: the second exercise starts', async () => {
  await start();
  for (let i = 0; i < 3; i++) { press('log', 8); await runCardAlone(); }
  press('next');
  await runCardAlone();
  assertEquals([snap().currentIdx, phone.card.state.exercise, phone.card.state.phase], [1, 'Fly', 'lift']);
});

Deno.test('a press that comes while one is being done is done too', async () => {
  await start();
  press('log', 8);
  phone.duringSync = () => press('restAdd', 15);
  await runCardAlone();
  assertEquals([phone.presses.length, workoutCardStore.rest()?.seconds], [0, 105]);
});

Deno.test('a card with no workout behind it goes away', async () => {
  await start();
  press('log', 8);
  await clearActiveWorkout();
  await runCardAlone();
  assertEquals([phone.ended, phone.presses.length], [1, 0]);
});

Deno.test('with the screens alive they do the press, not this', async () => {
  await start();
  let host = 0;
  const off = hostGlance('workout', () => { host += 1; return Promise.resolve(); });
  press('log', 8);
  await glanceTask({ run: 'r' });
  assertEquals([host, logged().length, g.foodAlone], [1, 0, 1]);
  off();
  await glanceTask({ run: 'r' });
  assertEquals([host, logged().length], [1, 1]);
  assertEquals(phone.done, ['r', 'r'], 'Android is told each time, so it lets the phone rest');
});
