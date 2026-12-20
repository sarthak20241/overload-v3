/**
 * The warm-up that can open a workout: the moves, which ones a session gets,
 * and when to stop offering it.
 *
 * It is not an exercise. It lives beside the workout's exercise list, never in
 * it, so nothing that reads exercises or sets (volume, PRs, the set count, XP,
 * previous performance, the weekly cardio goal, the Lock Screen card) can see
 * it. A finished one is saved as one word on the workout (`workouts.warmup`),
 * with the names of the moves when only some were done (`warmup_moves`);
 * a skipped one saves nothing.
 *
 * How to do each move: lib/exerciseSteps.ts, found by the move's name. What a
 * right animation must show: .planning/warmup-yoga-moves.md.
 *
 * Pure: no React, no storage. Covered by lib/warmup.test.ts.
 */

export type WarmupKind = 'moves' | 'yoga';

export interface WarmupMove {
  name: string;
  /** How much, as the person reads it. */
  dose: string;
  /** The whole dose in seconds, both sides together. */
  seconds: number;
}

type Area = 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'quads' | 'hamstrings' | 'glutes' | 'calves';

interface PickMove extends WarmupMove {
  /** 'raise' gets the body warm; a warm-up opens with one of them. */
  raise?: boolean;
  areas: Area[];
}

/** No kit, easy for a beginner. In the order they are done: standing first, the floor last. */
export const WARMUP_MOVES: readonly PickMove[] = [
  { name: 'March in Place', dose: '60 sec', seconds: 60, raise: true, areas: ['quads', 'glutes', 'calves', 'hamstrings'] },
  { name: 'Jumping Jacks', dose: '45 sec', seconds: 45, raise: true, areas: ['shoulders', 'chest', 'back', 'arms'] },
  { name: 'Arm Circles', dose: '15 each way', seconds: 45, areas: ['shoulders', 'arms'] },
  { name: 'Arm Swings', dose: '20 swings', seconds: 40, areas: ['chest', 'shoulders', 'arms'] },
  { name: 'Ankle Rocks', dose: '10 each side', seconds: 60, areas: ['calves', 'quads'] },
  { name: 'Standing Knee Hug', dose: '8 each side', seconds: 50, areas: ['glutes', 'hamstrings'] },
  { name: 'Leg Swings', dose: '10 each side', seconds: 60, areas: ['hamstrings', 'glutes'] },
  { name: 'Bodyweight Squat', dose: '12 slow', seconds: 45, areas: ['quads', 'glutes'] },
  { name: 'Leg Circles', dose: '8 each side', seconds: 50, areas: ['glutes', 'quads'] },
  { name: 'Side Lunge', dose: '6 each side', seconds: 50, areas: ['quads', 'glutes'] },
  { name: 'Inchworm', dose: '6 slow', seconds: 60, areas: ['core', 'hamstrings', 'chest', 'shoulders'] },
  { name: "World's Greatest Stretch", dose: '4 each side', seconds: 75, areas: ['back', 'glutes', 'hamstrings', 'quads'] },
  { name: 'Scapular Push-up', dose: '10 slow', seconds: 40, areas: ['back', 'chest', 'arms'] },
  { name: 'Kneeling Back Rotation', dose: '8 each side', seconds: 60, areas: ['back', 'shoulders', 'core'] },
  { name: 'Bird Dog', dose: '8 each side', seconds: 60, areas: ['core', 'back', 'glutes'] },
  { name: 'Glute Bridge', dose: '12 slow', seconds: 45, areas: ['glutes', 'hamstrings'] },
];

/** Every pose with steps in the app. The flows below use all of them. */
export const YOGA_POSES = [
  'Mountain Pose', 'Cat-Cow', 'Thread the Needle', 'Downward-Facing Dog', 'Low Lunge', 'Cobra Pose',
  'Standing Forward Fold', "Child's Pose", 'Warrior II', 'Triangle Pose', 'Chair Pose', 'Seated Twist',
  'Puppy Pose', 'Camel Pose', 'Boat Pose', 'Seated Forward Fold', 'Supine Twist',
] as const;

/** Three flows of 5 minutes. They take turns, one day each, so it is not always the same. */
export const YOGA_FLOWS: readonly (readonly WarmupMove[])[] = [[
  // From the hands and knees up to standing.
  { name: 'Cat-Cow', dose: '45 sec', seconds: 45 },
  { name: 'Thread the Needle', dose: '30 sec each side', seconds: 60 },
  { name: 'Downward-Facing Dog', dose: '45 sec', seconds: 45 },
  { name: 'Low Lunge', dose: '30 sec each side', seconds: 60 },
  { name: 'Cobra Pose', dose: '30 sec', seconds: 30 },
  { name: 'Standing Forward Fold', dose: '30 sec', seconds: 30 },
  { name: 'Mountain Pose', dose: '30 sec', seconds: 30 },
], [
  // From the back, to a seat, to the knees, and up.
  { name: 'Supine Twist', dose: '30 sec each side', seconds: 60 },
  { name: 'Boat Pose', dose: '30 sec', seconds: 30 },
  { name: 'Seated Forward Fold', dose: '45 sec', seconds: 45 },
  { name: 'Cat-Cow', dose: '45 sec', seconds: 45 },
  { name: 'Puppy Pose', dose: '45 sec', seconds: 45 },
  { name: 'Camel Pose', dose: '30 sec', seconds: 30 },
  { name: 'Downward-Facing Dog', dose: '45 sec', seconds: 45 },
], [
  // Standing first, then down to a seat and the floor.
  { name: 'Chair Pose', dose: '30 sec', seconds: 30 },
  { name: 'Standing Forward Fold', dose: '45 sec', seconds: 45 },
  { name: 'Warrior II', dose: '30 sec each side', seconds: 60 },
  { name: 'Triangle Pose', dose: '30 sec each side', seconds: 60 },
  { name: 'Seated Twist', dose: '30 sec each side', seconds: 60 },
  { name: "Child's Pose", dose: '45 sec', seconds: 45 },
]];

/** Three short lines a move, in the order they show while it runs (tipAt). The full steps: lib/exerciseSteps.ts. */
export const WARMUP_TIPS: Record<string, readonly [string, string, string]> = {
  'March in Place': ['Lift one knee, then the other', 'Swing the other arm forward', 'Land softly, keep an easy pace'],
  'Jumping Jacks': ['Jump your feet apart, arms up', 'Land softly', 'Keep your knees loose'],
  'Arm Circles': ['Start with small circles', 'Halfway, turn the circles around', 'Keep your shoulders down'],
  'Arm Swings': ['Swing your arms across in a hug', 'Open them wide again', 'Change which arm is on top'],
  'Ankle Rocks': ['Push your knee over your toes', 'Keep your heel on the floor', 'Go slowly, there and back'],
  'Standing Knee Hug': ['Pull one knee to your chest', 'Stand tall for a moment', 'Lower it with control'],
  'Leg Swings': ['Start small, like a pendulum', 'Swing a little higher', 'Keep your body tall and still'],
  'Bodyweight Squat': ['Sit down between your hips', 'Keep your heels on the floor', 'Push the floor away, go slowly'],
  'Leg Circles': ['Draw slow, small circles', 'Make them a little bigger', 'Keep your hips level'],
  'Side Lunge': ['Sit back over one foot', 'Keep the other leg straight', 'Keep both feet flat'],
  Inchworm: ['Fold and walk your hands out', 'Make one straight line', 'Walk your feet up, then stand'],
  "World's Greatest Stretch": ['Take a long step into a lunge', 'Reach one arm to the ceiling', 'Look up at your hand'],
  'Scapular Push-up': ['Keep your arms straight', 'Let your chest sink', 'Push until your upper back is round'],
  'Kneeling Back Rotation': ['Open one arm to the ceiling', 'Follow your hand with your eyes', 'Keep your hips still'],
  'Bird Dog': ['Reach one arm and the other leg', 'Keep your back flat', 'Hold for a moment, then lower'],
  'Glute Bridge': ['Push through your heels', 'Squeeze your glutes at the top', 'Lower slowly'],
  'Mountain Pose': ['Breathe in and reach up', 'Keep your shoulders down', 'Breathe out, lower your arms'],
  'Cat-Cow': ['Breathe in and lift your chest', 'Breathe out, round your back', 'Move with your breath'],
  'Thread the Needle': ['Slide one arm under the other', 'Rest your shoulder on the floor', 'Keep your hips over your knees'],
  'Downward-Facing Dog': ['Push the floor away', 'Keep your knees a little bent', 'Press one heel down, then the other'],
  'Low Lunge': ['Let your hips sink forward', 'Keep your knee over the ankle', 'Lift your chest'],
  'Cobra Pose': ['Lift your chest slowly', 'Keep your elbows bent', 'Shoulders away from your ears'],
  'Standing Forward Fold': ['Fold from your hips', 'Keep your knees soft', 'Let your head hang'],
  "Child's Pose": ['Sit back to your heels', 'Rest your forehead on the floor', 'Breathe slowly into your back'],
  'Warrior II': ['Bend the front knee over the ankle', 'Reach both arms out level', 'Look over your front hand'],
  'Triangle Pose': ['Keep both legs straight', 'Rest your hand on your shin', 'Open your chest to the side'],
  'Chair Pose': ['Sit back as if there is a chair', 'Keep your heels down', 'Lift your chest'],
  'Seated Twist': ['Sit tall', 'Breathe in and grow', 'Breathe out and turn a little more'],
  'Puppy Pose': ['Let your chest sink', 'Keep your hips over your knees', 'Breathe into your upper back'],
  'Camel Pose': ['Lift your chest up', 'Push your hips forward', 'Stop if your lower back pinches'],
  'Boat Pose': ['Keep your chest lifted', 'Bend your knees if it is hard', 'Keep breathing'],
  'Seated Forward Fold': ['Reach forward along your legs', 'Let your head relax', 'Breathe out and fold a little more'],
  'Supine Twist': ['Let your knees sink to one side', 'Keep both shoulders down', 'Breathe and let go'],
};

/** What the app's muscle groups mean here, the finer custom ones too ("Upper Chest", "Lats"). First match wins. */
const AREA_WORDS: [RegExp, Area][] = [
  [/chest/i, 'chest'],
  [/tricep|bicep|brachi|forearm|wrist|grip/i, 'arms'],
  [/delt|shoulder|neck/i, 'shoulders'],
  [/hamstring/i, 'hamstrings'],
  [/quad|hip flexor|adductor/i, 'quads'],
  [/glute/i, 'glutes'],
  [/calves|calf|gastro|soleus|tibialis/i, 'calves'],
  [/core|abs|oblique/i, 'core'],
  [/back|lats|traps/i, 'back'],
];

const areaOf = (group: string | null | undefined): Area | null =>
  (group && AREA_WORDS.find(([re]) => re.test(group))?.[1]) || null;

/** Nothing known about the session (a blank workout): a bit of everything. */
const WHOLE_BODY: Area[] = ['quads', 'glutes', 'hamstrings', 'back', 'chest', 'shoulders', 'core'];

/**
 * The moves for a session: one that gets the body warm, then the ones that
 * cover the most trained areas, each area counting less once it is covered.
 * Four when the session trains one or two areas, else five.
 * Moves that do the same job take turns: the first listed wins on even days, the last on odd ones.
 */
export function pickWarmup(muscleGroups: readonly (string | null | undefined)[], day = 0): WarmupMove[] {
  const need = new Map<Area, number>();
  for (const g of muscleGroups) {
    const a = areaOf(g);
    if (a) need.set(a, (need.get(a) ?? 0) + 1);
  }
  if (need.size === 0) WHOLE_BODY.forEach((a) => need.set(a, 1));
  const want = need.size <= 2 ? 4 : 5;

  const list = day % 2 ? [...WARMUP_MOVES].reverse() : WARMUP_MOVES;
  const score = (m: PickMove) => m.areas.reduce((n, a) => n + (need.get(a) ?? 0), 0);
  const best = (from: readonly PickMove[]) => from.reduce((top, m) => (score(m) > score(top) ? m : top));
  const picked = new Set<PickMove>([best(list.filter((m) => m.raise))]);
  while (picked.size < want) {
    const next = best(list.filter((m) => !m.raise && !picked.has(m)));
    picked.add(next);
    for (const a of next.areas) if (need.has(a)) need.set(a, need.get(a)! / 3);
  }
  return WARMUP_MOVES.filter((m) => picked.has(m)).map(({ name, dose, seconds }) => ({ name, dose, seconds }));
}

export const warmupMinutes = (moves: readonly WarmupMove[]): number =>
  Math.max(1, Math.round(moves.reduce((n, m) => n + m.seconds, 0) / 60));

/**
 * The running workout's warm-up. It rides the crash snapshot
 * (lib/activeWorkoutPersistence), so it is still there after a restart.
 *   open     the block shows, with Done and Skip
 *   off      the person does not want it: one quiet line offers it
 *   done     saved with the workout
 *   skipped  gone for this workout
 */
export interface WarmupState {
  kind: WarmupKind;
  moves: WarmupMove[];
  status: 'open' | 'off' | 'done' | 'skipped';
  /** Names of the moves ticked one by one. Absent = none (older snapshots lack it). */
  ticked?: string[];
}

/** Ticks one move, or takes the tick off. The last tick finishes the warm-up. */
export function tickMove(w: WarmupState, name: string, on = !w.ticked?.includes(name)): WarmupState {
  const ticked = w.moves.map((m) => m.name).filter((n) => (n === name ? on : w.ticked?.includes(n)));
  return { ...w, ticked, status: ticked.length === w.moves.length ? 'done' : w.status };
}

/** One part of the timer: a moment to get in place, or the move itself. */
export interface TimerStep {
  move: WarmupMove;
  kind: 'ready' | 'go';
  seconds: number;
  /** Only for a move done on one side first, then on the other. */
  side?: 'First side' | 'Other side';
  /** The move is over when this part ends. */
  last: boolean;
}

/** Its clip shows both sides by itself, so it runs as one countdown. */
const BOTH_SIDES_IN_CLIP = new Set(['Side Lunge']);

/** True for a move whose clip shows one side only: the timer runs it side by side, and mirrors the clip for the second. */
export const oneSided = (move: WarmupMove): boolean =>
  /each side/.test(move.dose) && !BOTH_SIDES_IN_CLIP.has(move.name);

/** The moves as the timer runs them: 5 s to get in place, and 3 s to change sides. */
export function timerSteps(moves: readonly WarmupMove[]): TimerStep[] {
  return moves.flatMap((move): TimerStep[] => {
    if (!oneSided(move)) {
      return [{ move, kind: 'ready', seconds: 5, last: false }, { move, kind: 'go', seconds: move.seconds, last: true }];
    }
    const seconds = move.seconds / 2;
    return [
      { move, kind: 'ready', seconds: 5, side: 'First side', last: false },
      { move, kind: 'go', seconds, side: 'First side', last: false },
      { move, kind: 'ready', seconds: 3, side: 'Other side', last: false },
      { move, kind: 'go', seconds, side: 'Other side', last: true },
    ];
  });
}

/**
 * True when the clip is turned around, to show the other side. A march changes legs at every
 * step, so it stays one countdown, and the second half shows the other leg. The clip is 4 s and
 * starts with the 5 s of getting ready: one second past the middle he stands still, so the turn is calm.
 */
export const mirrored = (step: TimerStep, left: number): boolean =>
  step.side === 'Other side' || (step.move.name === 'March in Place' && step.kind === 'go' && left <= step.seconds / 2 - 1);

/** The one line under the clip: what to do now, then the move's three tips, each for a third of the hold. */
export function tipAt(step: TimerStep, left: number): string {
  if (step.kind === 'ready') return step.side === 'Other side' ? 'Change sides' : 'Get in place';
  return WARMUP_TIPS[step.move.name]?.[Math.min(2, Math.floor((1 - left / step.seconds) * 3))] ?? '';
}

/** How much of the move at `at` is done, 0 to 1, both sides together. The getting ready does not count. */
export function moveFill(steps: readonly TimerStep[], at: number, left: number): number {
  const { move } = steps[at];
  const done = steps.reduce((n, x, i) => (
    x.move !== move || x.kind !== 'go' || i > at ? n : n + x.seconds - (i === at ? left : 0)), 0);
  return done / move.seconds;
}

/** Where Previous goes: the start of this move, or of the one before when this one has not begun. */
export function previousStep(steps: readonly TimerStep[], at: number): number {
  const startOf = (i: number) => steps.findIndex((x) => x.move === steps[i].move);
  const start = startOf(at);
  return at > start || at === 0 ? start : startOf(at - 1);
}

/** Where Next goes: the start of the move after this one; steps.length after the last one. */
export function nextStep(steps: readonly TimerStep[], at: number): number {
  const i = steps.findIndex((x, n) => n > at && x.move !== steps[at].move);
  return i < 0 ? steps.length : i;
}

/**
 * The warm-up a new workout starts with. null = none: a session that is all
 * cardio starts easy by itself, and a yoga session needs no yoga first.
 */
export function newWarmup(
  exercises: readonly { name?: string | null; muscle_group?: string | null }[],
  opts: { on: boolean; yoga: boolean; now?: Date },
): WarmupState | null {
  if (exercises.length > 0 && exercises.every((e) => e.muscle_group === 'Cardio' || /\byoga\b/i.test(e.name ?? ''))) return null;
  const d = opts.now ?? new Date();
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
  // Yoga was asked for by name, so it shows also for someone who turned the block off.
  return opts.yoga
    ? { kind: 'yoga', moves: [...YOGA_FLOWS[Math.abs(day) % YOGA_FLOWS.length]], status: 'open' }
    : { kind: 'moves', moves: pickWarmup(exercises.map((e) => e.muscle_group), day), status: opts.on ? 'open' : 'off' };
}

/** What the saved workout keeps. Only a finished warm-up is worth a word. */
export const warmupToSave = (w: WarmupState | null | undefined): WarmupKind | null =>
  w?.status === 'done' ? w.kind : null;

/** The moves that were done, when it was only some of them. null = all, or no warm-up. */
export const warmupMovesToSave = (w: WarmupState | null | undefined): string[] | null =>
  w?.status === 'done' && w.ticked?.length && w.ticked.length < w.moves.length ? w.ticked : null;

/** History's line for a saved one, with the moves when only some were done; null for a workout without it. */
export const warmupLabel = (saved: unknown, moves?: readonly string[] | null): string | null => {
  const name = saved === 'yoga' ? 'Yoga warm-up' : saved === 'moves' ? 'Warm-up' : null;
  return name && (moves?.length ? `${name}: ${moves.join(', ')}` : `${name} done`);
};

/** Skipped this many workouts in a row: stop opening with it. */
export const SKIPS_TO_STOP = 3;

/** Counts one more skipped workout. `stop` = turn the block off, and the count starts again. */
export function countSkip(skips: number): { skips: number; stop: boolean } {
  const n = skips + 1;
  return n >= SKIPS_TO_STOP ? { skips: 0, stop: true } : { skips: n, stop: false };
}
