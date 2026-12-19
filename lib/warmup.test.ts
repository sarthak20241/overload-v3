// deno test --allow-all lib/warmup.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  countSkip, newWarmup, pickWarmup, SKIPS_TO_STOP, WARMUP_MOVES, warmupLabel, warmupMinutes, warmupToSave, YOGA_FLOW, YOGA_POSES, tickMove, timerSteps, warmupMovesToSave } from './warmup.ts';
import { everydaySteps } from './exerciseSteps.ts';

const names = (groups: (string | null | undefined)[]) => pickWarmup(groups).map((m) => m.name);
const RAISE = ['March in Place', 'Jumping Jacks'];

Deno.test('every session gets 4 or 5 different moves, one to get warm first, 3 to 6 minutes', () => {
  const sessions = [
    [], ['Chest'], ['Back', 'Biceps'], ['Chest', 'Shoulders', 'Triceps'], ['Quads', 'Hamstrings', 'Glutes', 'Calves'],
    ['Core'], ['Calves'], ['Quads', 'Chest', 'Back', 'Core'], ['Other'], ['Upper Chest', 'Lats', 'Side Delts'],
  ];
  for (const s of sessions) {
    const got = pickWarmup(s);
    assert(got.length === 4 || got.length === 5, `${s}: ${got.length}`);
    assertEquals(new Set(got.map((m) => m.name)).size, got.length);
    assert(RAISE.includes(got[0].name), `${s} starts with ${got[0].name}`);
    assertEquals(got.filter((m) => RAISE.includes(m.name)).length, 1);
    assert(warmupMinutes(got) >= 3 && warmupMinutes(got) <= 6, `${s}: ${warmupMinutes(got)} min`);
  }
});

Deno.test('the moves are for the areas the session trains', () => {
  const push = names(['Chest', 'Chest', 'Shoulders', 'Triceps']);
  assert(push.includes('Arm Swings') && !push.includes('Glute Bridge') && !push.includes('Ankle Rocks'), push.join());
  const legs = names(['Quads', 'Quads', 'Hamstrings', 'Glutes', 'Calves']);
  assert(legs.includes('Bodyweight Squat') && legs.includes('Leg Swings') && !legs.includes('Arm Circles'), legs.join());
  // A custom muscle name means the same as its group.
  assertEquals(names(['Lats', 'Upper Back']), names(['Back', 'Back']));
});

Deno.test('a blank workout gets the whole body, upper and lower', () => {
  const all = pickWarmup([]).flatMap((p) => WARMUP_MOVES.find((m) => m.name === p.name)!.areas);
  for (const a of ['quads', 'back', 'chest', 'core']) assert(all.includes(a as never), a);
});

Deno.test('the yoga flow is 5 minutes, and every move and pose has its steps', () => {
  assertEquals(YOGA_FLOW.reduce((n, m) => n + m.seconds, 0), 300);
  for (const m of YOGA_FLOW) assert((YOGA_POSES as readonly string[]).includes(m.name), m.name);
  for (const n of [...WARMUP_MOVES.map((m) => m.name), ...YOGA_POSES]) assert(everydaySteps(n).length >= 2, n);
});

Deno.test('a new workout: open, off when turned off, yoga when asked for, none for cardio or yoga sessions', () => {
  const bench = [{ name: 'Bench Press', muscle_group: 'Chest' }];
  assertEquals(newWarmup(bench, { on: true, yoga: false })?.status, 'open');
  assertEquals(newWarmup([], { on: true, yoga: false })?.status, 'open');
  assertEquals(newWarmup(bench, { on: false, yoga: false })?.status, 'off');
  const yoga = newWarmup(bench, { on: false, yoga: true });
  assertEquals([yoga?.kind, yoga?.status, yoga?.moves.length], ['yoga', 'open', YOGA_FLOW.length]);
  assertEquals(newWarmup([{ name: 'Outdoor Run', muscle_group: 'Cardio' }], { on: true, yoga: true }), null);
  assertEquals(newWarmup([{ name: 'Yoga Flow', muscle_group: 'Other' }], { on: true, yoga: false }), null);
  assert(newWarmup([...bench, { name: 'Outdoor Run', muscle_group: 'Cardio' }], { on: true, yoga: false }));
});

Deno.test('only a finished warm-up is saved', () => {
  const w = newWarmup([], { on: true, yoga: true })!;
  assertEquals(warmupToSave(w), null);
  assertEquals(warmupToSave({ ...w, status: 'skipped' }), null);
  assertEquals(warmupToSave({ ...w, status: 'done' }), 'yoga');
  assertEquals(warmupToSave(null), null);
  assertEquals([warmupLabel('yoga'), warmupLabel('moves'), warmupLabel(null), warmupLabel(undefined)], ['Yoga warm-up done', 'Warm-up done', null, null]);
});

Deno.test('three skips in a row turn it off, and the count starts again', () => {
  let skips = 0;
  for (let i = 1; i < SKIPS_TO_STOP; i++) {
    const r = countSkip(skips);
    assertEquals(r, { skips: i, stop: false });
    skips = r.skips;
  }
  assertEquals(countSkip(skips), { skips: 0, stop: true });
});

Deno.test('moves ticked one by one: some are saved by name, the last one finishes it', () => {
  let w = newWarmup([], { on: true, yoga: true })!;
  w = tickMove(w, 'Cobra Pose');
  w = tickMove(w, 'Cat-Cow');
  assertEquals([w.status, w.ticked], ['open', ['Cat-Cow', 'Cobra Pose']]);
  assertEquals(warmupMovesToSave(w), null); // still running
  const some = { ...w, status: 'done' as const };
  assertEquals([warmupToSave(some), warmupMovesToSave(some)], ['yoga', ['Cat-Cow', 'Cobra Pose']]);
  assertEquals(warmupLabel('yoga', warmupMovesToSave(some)), 'Yoga warm-up: Cat-Cow, Cobra Pose');
  assertEquals(tickMove(w, 'Cat-Cow').ticked, ['Cobra Pose']);
  assertEquals(tickMove(w, 'Cat-Cow', true).ticked, w.ticked); // the timer never takes a tick off
  for (const m of YOGA_FLOW) w = tickMove(w, m.name, true);
  assertEquals([w.status, warmupToSave(w), warmupMovesToSave(w)], ['done', 'yoga', null]);
  assertEquals(warmupMovesToSave({ ...newWarmup([], { on: true, yoga: false })!, status: 'done' }), null); // Done with no ticks = all
});

Deno.test('the timer runs every move for its full time, and a hold once on each side', () => {
  const steps = timerSteps(YOGA_FLOW);
  assertEquals(steps.filter((x) => x.kind === 'go').reduce((n, x) => n + x.seconds, 0), 300);
  assertEquals(steps.filter((x) => x.last).map((x) => x.move.name), YOGA_FLOW.map((m) => m.name));
  assertEquals(
    steps.filter((x) => x.move.name === 'Low Lunge').map((x) => [x.kind, x.seconds, x.side, x.last]),
    [['ready', 5, 'First side', false], ['go', 30, 'First side', false], ['ready', 3, 'Other side', false], ['go', 30, 'Other side', true]],
  );
  // Counted moves change sides by themselves: one countdown.
  assertEquals(timerSteps(WARMUP_MOVES.filter((m) => m.name === 'Bird Dog')).map((x) => x.kind), ['ready', 'go']);
});
