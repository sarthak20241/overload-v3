// deno test --allow-all --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/workoutGlance.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { buildAfterLog, buildCardState, dueSetKey, logDueSet, restAddedSeconds, restOverNote, seedInputs, startNextExercise, type CardInput, type GlanceSession } from './workoutGlance.ts';

const T0 = 1_700_000_000_000;
let n = 0;
// deno-lint-ignore no-explicit-any
const ex = (name: string, over: any = {}): any => ({
  exercise: { id: over.id ?? `e${++n}`, name, muscle_group: 'Chest', category: 'x', metric_type: over.metric ?? 'weight_reps' },
  sets: Array.from({ length: over.targetSets ?? 3 }, () => ({ weight_kg: 0, reps: 8, completed: false })),
  targetSets: 3, repsMin: 8, repsMax: 12, restSeconds: 90,
  previousSets: [{ weight_kg: 80, reps: 8 }, { weight_kg: 82.5, reps: 7 }, { weight_kg: 85, reps: 6 }],
  ...over,
});
const session = (...exercises: unknown[]): GlanceSession => ({
  // deno-lint-ignore no-explicit-any
  exercises: exercises as any, started: exercises.map(() => false), finished: exercises.map(() => false), currentIdx: 0,
});
const input = (s: GlanceSession, over: Partial<CardInput> = {}): CardInput => ({
  session: s, theme: 'dark', units: { lift: 'kg', distance: 'km' }, startMs: T0, pausedElapsed: null, inputs: null, rest: null, nowMs: T0 + 60_000, ...over,
});
const logAll = (s: GlanceSession, times: number) => {
  for (let i = 0; i < times; i++) s = logDueSet(s, seedInputs(s.exercises[s.currentIdx], 'kg')).session;
  return s;
};

Deno.test('a set that is due: last time\'s numbers, and the planned sets', () => {
  const c = buildCardState(input(session(ex('Bench Press'))));
  assertEquals([c.phase, c.exercise, c.setLabel, c.weight, c.reps, c.canLog], ['lift', 'Bench Press', 'Set 1 of 3', '80 kg', 8, true]);
});

Deno.test('typed numbers win over last time\'s', () => {
  const c = buildCardState(input(session(ex('Bench Press')), { inputs: { weight: '61.25', reps: '11', unit: 'kg' } }));
  assertEquals([c.weight, c.reps], ['61.25 kg', 11]);
});

Deno.test('log: the set is saved, the rest runs, and the card names the set after it', () => {
  const s = session(ex('Bench Press'));
  const after = buildAfterLog(input(s))!;
  assertEquals([after.forKey, after.restSeconds, after.state.phase, after.state.afterRest], [dueSetKey(s), 90, 'rest', 'lift']);
  assertEquals([after.state.setLabel, after.state.weight, after.state.reps, after.state.setsDone], ['Set 2 of 3', '82.5 kg', 7, 1]);
  const done = logDueSet(s, { weight: '80', reps: '9', unit: 'kg' });
  assertEquals([done.set.weight_kg, done.set.reps, done.session.started[0]], [80, 9, true]);
  // The card after the log is the card the real state gives: no jump when the app answers.
  const real = buildCardState(input(logAll(s, 1), { rest: { startMs: T0 + 60_000, seconds: 90 } }));
  assertEquals({ ...after.state, restStart: 0, restEnd: 0 }, { ...real, restStart: 0, restEnd: 0 });
});

Deno.test('a rest that is over is not shown as a rest', () => {
  const rest = { startMs: T0, seconds: 30 };
  assertEquals(buildCardState(input(session(ex('Row')), { rest, nowMs: T0 + 29_000 })).phase, 'rest');
  assertEquals(buildCardState(input(session(ex('Row')), { rest, nowMs: T0 + 30_000 })).phase, 'lift');
});

Deno.test('the last planned set leads to the next exercise, then to done', () => {
  let s = logAll(session(ex('Bench Press'), ex('Cable Fly', { previousSets: [{ weight_kg: 20, reps: 12 }] })), 3);
  const c = buildCardState(input(s));
  assertEquals([c.phase, c.exercise, c.setLabel, c.weight, c.canLog], ['next', 'Cable Fly', 'Next exercise · 3 sets', '20 kg', false]);
  s = startNextExercise(s)!;
  assertEquals([s.currentIdx, s.finished, s.started], [1, [true, false], [true, true]]);
  s = logAll(s, 3);
  assertEquals(buildCardState(input(s)).phase, 'done');
  assertEquals(startNextExercise(s), null);
});

Deno.test('an exercise left behind comes back after the last one', () => {
  const s = { ...session(ex('A'), ex('B')), currentIdx: 1 };
  assertEquals(buildCardState(input(logAll(s, 3))).exercise, 'A');
});

Deno.test('a superset hops with no rest, then rests at the end of the round', () => {
  const s = session(ex('A', { supersetGroup: 1 }), ex('B', { supersetGroup: 1, restSeconds: 60 }));
  const a = logDueSet(s, { weight: '10', reps: '8', unit: 'kg' });
  assertEquals([a.session.currentIdx, a.restSeconds, a.session.started], [1, null, [true, true]]);
  const b = logDueSet(a.session, { weight: '10', reps: '8', unit: 'kg' });
  assertEquals([b.session.currentIdx, b.restSeconds], [0, 60]);
  assertEquals(buildAfterLog(input(s))!.state.phase, 'lift');
});

Deno.test('a blank workout has no set limit', () => {
  const s = logAll(session(ex('Curl', { targetSets: 0, sets: [] })), 5);
  const c = buildCardState(input(s));
  assertEquals([c.phase, c.setLabel, c.setsPlanned], ['lift', 'Set 6', 0]);
  assertEquals(buildCardState(input(session())).setLabel, 'Add your first exercise');
});

Deno.test('what the card cannot log goes to the app', () => {
  const plank = buildCardState(input(session(ex('Plank', { metric: 'duration', targetDurationSeconds: 45, previousSets: [] }))));
  assertEquals([plank.measure, plank.reps, plank.canLog], ['0:45', 0, false]);
  // A first ever lift has no weight yet: never log it as 0 kg.
  assertEquals(buildCardState(input(session(ex('Squat', { previousSets: [] })))).canLog, false);
  assertEquals(buildCardState(input(session(ex('Lunge')), { screenOnly: true })).canLog, false);
  assertEquals(buildAfterLog(input(session(ex('Lunge')), { screenOnly: true })), null);
  // Pull-ups with no added weight are fine.
  const pull = buildCardState(input(session(ex('Pull Up', { metric: 'weighted_bodyweight', previousSets: [] }))));
  assertEquals([pull.weight, pull.canLog], ['', true]);
});

Deno.test('a paused workout shows the stopped clock and no rest', () => {
  const c = buildCardState(input(session(ex('Row')), { pausedElapsed: 120, rest: { startMs: T0 + 50_000, seconds: 90 } }));
  assertEquals([c.phase, c.pausedElapsed, c.restEnd], ['paused', 120, null]);
});

Deno.test('warm-ups do not move last time\'s numbers', () => {
  const s = session(ex('Bench Press'));
  const one = logDueSet(s, { weight: '40', reps: '10', unit: 'kg' }, { warmup: true }).session;
  assertEquals(seedInputs(one.exercises[0], 'kg'), { weight: '80', reps: '8', unit: 'kg' });
});

// ── Pounds and miles: stored numbers stay metric, the card reads in the person's units. ──
const LBS = { lift: 'lbs', distance: 'mi' } as const;

Deno.test('in pounds: last time reads in lbs, and logging it saves the exact kg', () => {
  const s = session(ex('Bench Press'));
  const c = buildCardState(input(s, { units: LBS }));
  assertEquals(c.weight, '176.4 lbs');
  assertEquals(logDueSet(s, seedInputs(s.exercises[0], 'lbs')).set.weight_kg, 80);
});

Deno.test('a number typed in pounds is saved as kg', () => {
  const s = session(ex('Bench Press'));
  const typed = { weight: '135', reps: '8', unit: 'lbs' } as const;
  assertEquals(buildCardState(input(s, { units: LBS, inputs: typed })).weight, '135 lbs');
  assertEquals(logDueSet(s, typed).set.weight_kg, 61.235);
});

Deno.test('the unit changed after the number was typed: the same weight, in the new unit', () => {
  const s = session(ex('Bench Press'));
  const typed = { weight: '80', reps: '8', unit: 'kg' } as const;
  assertEquals(buildCardState(input(s, { units: LBS, inputs: typed })).weight, '176.4 lbs');
});

Deno.test('a distance reads in miles', () => {
  const s = session(ex('Row', { metric: 'distance_duration', previousSets: [], targetDistanceM: 5000 }));
  assertEquals(buildCardState(input(s, { units: LBS })).measure, '3.11 mi');
});

// ── The rest: the next set can be logged from the card the whole time, so nothing waits for 0:00. ──
Deno.test('during a rest the next set can be logged, and it starts the rest after it', () => {
  const s = logDueSet(session(ex('Bench Press')), { weight: '80', reps: '8', unit: 'kg' }).session;
  const resting = input(s, { rest: { startMs: T0 + 50_000, seconds: 90 } });
  const c = buildCardState(resting);
  assertEquals([c.phase, c.setLabel, c.weight, c.canLog], ['rest', 'Set 2 of 3', '82.5 kg', true]);
  const after = buildAfterLog(resting)!;
  assertEquals([after.forKey, after.restSeconds, after.state.phase, after.state.setLabel], [c.setKey, 90, 'rest', 'Set 3 of 3']);
});

Deno.test('the buzz at the end of a rest names the set that is due', () => {
  const rest = { startMs: T0 + 50_000, seconds: 90 };
  const s = logDueSet(session(ex('Bench Press'), ex('Cable Fly')), { weight: '80', reps: '8', unit: 'kg' }).session;
  assertEquals(restOverNote(buildCardState(input(s, { rest }))), { atMs: T0 + 140_000, title: 'Rest is over', body: 'Bench Press, set 2 of 3: 82.5 kg × 7' });
  assertEquals(restOverNote(buildCardState(input(logAll(s, 2), { rest })))?.body, 'Next up: Cable Fly');
  const warm = buildCardState(input(s, { rest, warmup: true }));
  assertEquals(restOverNote(warm)?.body, 'Bench Press, warm-up, set 2 of 3: 82.5 kg × 7');
});

Deno.test('no buzz with no rest, in a pause, or after the last set', () => {
  const rest = { startMs: T0 + 50_000, seconds: 90 };
  const s = session(ex('Bench Press'));
  assertEquals(restOverNote(buildCardState(input(s))), null);
  assertEquals(restOverNote(buildCardState(input(s, { rest, pausedElapsed: 60 }))), null);
  assertEquals(restOverNote(buildCardState(input(logAll(s, 3), { rest }))), null);
});

Deno.test('+15 s: a rest that runs gets longer, one that sits on 0:00 starts again at 15', () => {
  const rest = { startMs: T0, seconds: 90 };
  assertEquals(restAddedSeconds(rest, 15, T0 + 30_000), 105);
  assertEquals(restAddedSeconds(rest, 15, T0 + 130_000), 145); // 40 s late: the rest ends 15 s from the tap
});
