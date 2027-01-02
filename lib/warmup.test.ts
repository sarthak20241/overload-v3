// deno test --allow-all lib/warmup.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  countSkip, newWarmup, pickWarmup, SKIPS_TO_STOP, WARMUP_MOVES, warmupLabel, warmupMinutes, warmupToSave, YOGA_FLOWS, YOGA_POSES, tickMove, timerSteps, warmupMovesToSave,
  moveFill, nextStep, oneSided, mirrored, previousStep, tipAt, WARMUP_TIPS,
  sessionKind, SESSION_WARMUPS, warmupTitle, type SessionKind,
} from './warmup.ts';
import { everydaySteps } from './exerciseSteps.ts';
import { findClipId, normClipName } from './exerciseClipPick.ts';

// The generated list has Metro's require() calls, so only its names are read here.
const CLIP_INFO: Record<string, [string, string]> = Object.fromEntries(
  [...Deno.readTextFileSync(new URL('./exerciseClips.bundled.ts', import.meta.url))
    .matchAll(/^  '([0-9a-f-]{36})': \[("(?:[^"\\]|\\.)*"), '([wd])'\]/gm)].map((m) => [m[1], [JSON.parse(m[2]), m[3]]]));

const g = (...groups: string[]) => groups.map((muscle_group) => ({ muscle_group }));
const KINDS = Object.keys(SESSION_WARMUPS) as SessionKind[];
const RAISE = ['March in Place', 'Jumping Jacks'];

const SESSIONS: [SessionKind, { name?: string; muscle_group: string }[]][] = [
  ['legs', g('Quads', 'Quads', 'Hamstrings', 'Glutes', 'Calves', 'Core')],
  ['legs', g('Calves')],
  ['push', g('Chest', 'Chest', 'Shoulders', 'Triceps')],
  ['push', g('Upper Chest', 'Side Delts')],
  ['pull', g('Back', 'Back', 'Biceps', 'Core')],
  ['pull', g('Lats', 'Rear Delts', 'Forearms')],
  ['upper', g('Chest', 'Back', 'Shoulders', 'Biceps')],
  ['upper', g('Biceps', 'Triceps')],
  ['core', g('Core', 'Core')],
  ['full', g('Quads', 'Chest', 'Back', 'Core')],
  ['full', []],
  ['full', g('Other')],
  ['run', [{ name: 'Outdoor Run', muscle_group: 'Cardio' }]],
  ['run', [{ name: 'Treadmill', muscle_group: 'Cardio' }]],
  ['cardio', [{ name: 'Cycling', muscle_group: 'Cardio' }]],
  ['cardio', [{ name: 'Rowing Machine', muscle_group: 'Cardio' }]],
  // Lifting and a run after it: the lifting comes first.
  ['push', [...g('Chest', 'Triceps'), { name: 'Outdoor Run', muscle_group: 'Cardio' }]],
];

Deno.test('what kind of session it is, from its exercises', () => {
  for (const [kind, exercises] of SESSIONS) assertEquals(sessionKind(exercises), kind, JSON.stringify(exercises));
});

Deno.test('every kind of session gets 4 to 6 different moves, one to get warm first, 3 to 6 minutes', () => {
  for (const kind of KINDS) for (const day of [0, 1]) {
    const got = pickWarmup(kind, day);
    assert(got.length >= 4 && got.length <= 6, `${kind}: ${got.length}`);
    assertEquals(new Set(got.map((m) => m.name)).size, got.length, kind);
    assert(RAISE.includes(got[0].name), `${kind} starts with ${got[0].name}`);
    assert(warmupMinutes(got) >= 3 && warmupMinutes(got) <= 6, `${kind}: ${warmupMinutes(got)} min`);
  }
});

Deno.test('the moves are for what the session trains', () => {
  const both = (kind: SessionKind) => [0, 1].flatMap((day) => pickWarmup(kind, day).map((m) => m.name));
  for (const n of ['Hip Hinge', 'Bodyweight Squat', 'Fire Hydrant']) assert(both('legs').includes(n), n);
  for (const n of ['Shoulder Taps', 'Scapular Push-up', 'Chest Opener']) assert(both('push').includes(n), n);
  for (const n of ['Floor Y Raise', 'Overhead Reach']) assert(both('pull').includes(n), n);
  for (const n of ['High Knees', 'Butt Kicks', 'Ankle Rocks', 'Pogo Hops']) assert(both('run').includes(n), n);
  for (const n of ['Arm Circles', 'Arm Swings', 'Shoulder Taps']) assert(!both('legs').includes(n) && !both('run').includes(n), n);
  for (const n of ['Leg Swings', 'Ankle Rocks', 'Fire Hydrant']) assert(!both('push').includes(n) && !both('pull').includes(n), n);
});

Deno.test('the block says what it is for', () => {
  const title = (exs: { name?: string; muscle_group: string }[], yoga = false) => warmupTitle(newWarmup(exs, { on: true, yoga })!);
  assertEquals(title(g('Quads', 'Glutes')), 'Leg warm-up');
  assertEquals(title(g('Chest')), 'Push warm-up');
  assertEquals(title([{ name: 'Outdoor Run', muscle_group: 'Cardio' }]), 'Run warm-up');
  assertEquals([title([]), title(g('Chest'), true)], ['Warm-up', 'Yoga warm-up']);
  // A workout saved on the phone by an older app has no session kind.
  assertEquals(warmupTitle({ kind: 'moves', moves: [], status: 'open' }), 'Warm-up');
});

const YOGA_FLOW = YOGA_FLOWS[0];
const DAY = new Date(2026, 11, 23); // flow number = days since 1 Jan 1970, modulo the number of flows: 0 here, the first flow

Deno.test('each yoga flow is 5 minutes, and every move and pose has its steps', () => {
  for (const flow of YOGA_FLOWS) {
    assertEquals(flow.reduce((n, m) => n + m.seconds, 0), 300);
    for (const m of flow) assert((YOGA_POSES as readonly string[]).includes(m.name), m.name);
  }
  for (const n of [...WARMUP_MOVES.map((m) => m.name), ...YOGA_POSES]) assert(everydaySteps(n).length >= 2, n);
});

Deno.test('a new workout: open, off when turned off, yoga when asked for, no yoga for a run, none for a yoga session', () => {
  const bench = [{ name: 'Bench Press', muscle_group: 'Chest' }];
  assertEquals(newWarmup(bench, { on: true, yoga: false })?.status, 'open');
  assertEquals(newWarmup([], { on: true, yoga: false })?.status, 'open');
  assertEquals(newWarmup(bench, { on: false, yoga: false })?.status, 'off');
  const yoga = newWarmup(bench, { on: false, yoga: true, now: DAY });
  assertEquals([yoga?.kind, yoga?.status, yoga?.moves.length], ['yoga', 'open', YOGA_FLOW.length]);
  assertEquals(newWarmup([{ name: 'Outdoor Run', muscle_group: 'Cardio' }], { on: true, yoga: true, now: DAY }), null);
  assertEquals(newWarmup([{ name: 'Outdoor Run', muscle_group: 'Cardio' }], { on: true, yoga: false })?.session, 'run');
  assertEquals(newWarmup([{ name: 'Yoga Flow', muscle_group: 'Other' }], { on: true, yoga: false }), null);
  assert(newWarmup([...bench, { name: 'Outdoor Run', muscle_group: 'Cardio' }], { on: true, yoga: false }));
});

Deno.test('the yoga flows take turns, and one day has one flow', () => {
  const first = (d: Date) => newWarmup([], { on: true, yoga: true, now: d })!.moves[0].name;
  assertEquals([20, 21, 22, 23, 24, 25].map((d) => first(new Date(2026, 11, d))), ['Chair Pose', 'Warrior I', 'Mountain Pose', 'Cat-Cow', 'Supine Twist', 'Chair Pose']);
  assert(first(new Date(1969, 11, 30))); // a phone with a wrong clock still gets a flow
  assertEquals(first(new Date(2026, 11, 20, 0, 5)), first(new Date(2026, 11, 20, 23, 55)));
});

Deno.test('every pose is in a flow, and every move and pose has a clip', () => {
  const used = new Set(YOGA_FLOWS.flat().map((m) => m.name));
  assertEquals(YOGA_POSES.filter((p) => !used.has(p)), []);
  assert(Object.keys(CLIP_INFO).length > 400, 'no clip names read: did gen-bundled.mjs change its format?');
  const index = new Map(Object.entries(CLIP_INFO).map(([id, [name]]) => [normClipName(name), id]));
  assertEquals([...WARMUP_MOVES.map((m) => m.name), ...YOGA_POSES].filter((name) => !findClipId({ name }, () => false, index)), []);
});

Deno.test('every warm-up move comes up in some session', () => {
  const seen = new Set(KINDS.flatMap((k) => [0, 1].flatMap((day) => pickWarmup(k, day).map((m) => m.name))));
  assertEquals(WARMUP_MOVES.map((m) => m.name).filter((n) => !seen.has(n)), []);
});

Deno.test('only a finished warm-up is saved', () => {
  const w = newWarmup([], { on: true, yoga: true, now: DAY })!;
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
  let w = newWarmup([], { on: true, yoga: true, now: DAY })!;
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

Deno.test('the timer runs every move for its full time, and a one-sided move once on each side', () => {
  const steps = timerSteps(YOGA_FLOW);
  assertEquals(steps.filter((x) => x.kind === 'go').reduce((n, x) => n + x.seconds, 0), 300);
  assertEquals(steps.filter((x) => x.last).map((x) => x.move.name), YOGA_FLOW.map((m) => m.name));
  assertEquals(
    steps.filter((x) => x.move.name === 'Low Lunge').map((x) => [x.kind, x.seconds, x.side, x.last]),
    [['ready', 5, 'First side', false], ['go', 30, 'First side', false], ['ready', 3, 'Other side', false], ['go', 30, 'Other side', true]],
  );
  // A counted move too: its clip shows one side, so the second half shows it mirrored.
  const sides = (name: string) => timerSteps(WARMUP_MOVES.filter((m) => m.name === name)).filter((x) => x.kind === 'go').map((x) => [x.seconds, x.side]);
  assertEquals(sides('Bird Dog'), [[30, 'First side'], [30, 'Other side']]);
  assertEquals(sides('Side Lunge'), [[25, 'First side'], [25, 'Other side']]); // its clip shows one side
  assertEquals(sides('Bodyweight Squat'), [[45, undefined]]);
  const dog = timerSteps(WARMUP_MOVES.filter((m) => m.name === 'Bird Dog'));
  assertEquals(dog.map((x) => mirrored(x, 1)), [false, false, true, true]);
  const march = timerSteps(WARMUP_MOVES.filter((m) => m.name === 'March in Place'));
  assertEquals([mirrored(march[0], 1), mirrored(march[1], 30), mirrored(march[1], 29), mirrored(march[1], 0)], [false, false, true, true]);
});

// Each of these clips was looked at: it shows one side only. A new "each side" move fails here until its clip is looked at too.
Deno.test('the moves whose clip is mirrored for the other side', () => {
  const all = [...WARMUP_MOVES, ...YOGA_FLOWS.flat()].filter(oneSided).map((m) => m.name);
  assertEquals([...new Set(all)].sort(), [
    'Ankle Rocks', 'Bird Dog', 'Fire Hydrant', 'Knee to Chest', 'Kneeling Back Rotation', 'Leg Circles', 'Leg Swings', 'Low Lunge',
    'Pigeon Pose', 'Seated Twist', 'Side Bend', 'Side Lunge', 'Standing Knee Hug', 'Supine Twist', 'Thread the Needle', 'Torso Twist', 'Tree Pose',
    'Triangle Pose', 'Warrior I', 'Warrior II', 'Wide-Leg Seated Fold', "World's Greatest Stretch",
  ]);
});

Deno.test('a tip never tells you to change sides when the timer does it', () => {
  for (const m of [...WARMUP_MOVES, ...YOGA_FLOWS.flat()].filter(oneSided)) {
    for (const t of WARMUP_TIPS[m.name]) assert(!/change|halfway/i.test(t), `${m.name}: ${t}`);
  }
});

Deno.test('every move and pose has three short tips, and no tip is for a move that is gone', () => {
  const all = [...WARMUP_MOVES.map((m) => m.name), ...YOGA_POSES];
  assertEquals(Object.keys(WARMUP_TIPS).sort(), [...all].sort());
  for (const [name, tips] of Object.entries(WARMUP_TIPS)) {
    assertEquals(new Set(tips).size, 3, name);
    // One line on a 360 px phone.
    for (const t of tips) assert(t.length > 0 && t.length <= 36, `${name}: ${t}`);
  }
});

Deno.test('the line under the clip: get in place, three tips over the hold, change sides', () => {
  const steps = timerSteps(YOGA_FLOW.filter((m) => m.name === 'Low Lunge'));
  const [a, b, c] = WARMUP_TIPS['Low Lunge'];
  assertEquals(tipAt(steps[0], 5), 'Get in place');
  assertEquals([30, 21, 19, 11, 9, 0].map((left) => tipAt(steps[1], left)), [a, a, b, b, c, c]);
  assertEquals(tipAt(steps[2], 3), 'Change sides');
  assertEquals(tipAt(steps[3], 30), a);
});

Deno.test('a bar fills over the whole move, both sides together, and not while getting ready', () => {
  const steps = timerSteps(YOGA_FLOW.filter((m) => m.name === 'Low Lunge' || m.name === 'Cobra Pose'));
  assertEquals([[0, 2], [1, 30], [1, 15], [2, 3], [3, 15], [3, 0], [4, 5], [5, 15]].map(([at, left]) => moveFill(steps, at, left)),
    [0, 0, 0.25, 0.5, 0.75, 1, 0, 0.5]);
});

Deno.test('Previous restarts a move that has begun, else goes to the one before; Next goes to the following move', () => {
  const steps = timerSteps(YOGA_FLOW.filter((m) => m.name === 'Low Lunge' || m.name === 'Cobra Pose'));
  // 0 to 3: Low Lunge (ready, first side, change, other side). 4 and 5: Cobra Pose.
  assertEquals([0, 1, 2, 3, 4, 5].map((at) => previousStep(steps, at)), [0, 0, 0, 0, 0, 4]);
  assertEquals([0, 1, 2, 3, 4, 5].map((at) => nextStep(steps, at)), [4, 4, 4, 4, 6, 6]);
});

Deno.test("a yoga day built pose by pose opens with no warm-up", () => {
  const poses = ["Cat-Cow", "Warrior II", "Child's Pose"].map((name) => ({ name, muscle_group: "Other" }));
  assertEquals(newWarmup(poses, { on: true, yoga: true }), null);
  assert(newWarmup([...poses, { name: "Plank", muscle_group: "Core" }], { on: true, yoga: false }));
});
