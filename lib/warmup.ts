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
import { isYoga, YOGA_POSES } from '../supabase/functions/_shared/yogaPoses.ts';

export type WarmupKind = 'moves' | 'yoga';

export interface WarmupMove {
  name: string;
  /** How much, as the person reads it. */
  dose: string;
  /** The whole dose in seconds, both sides together. */
  seconds: number;
}

/** Every warm-up move. No kit, easy for a beginner. Which session gets which: SESSION_WARMUPS. */
const MOVES = {
  // Gets the body warm. Every warm-up opens with one of these two.
  'March in Place': ['60 sec', 60],
  'Jumping Jacks': ['45 sec', 45],
  // Standing
  'Wrist Circles': ['10 each way', 30],
  'Arm Circles': ['15 each way', 45],
  'Arm Swings': ['20 swings', 40],
  'Chest Opener': ['10 slow', 40],
  'Overhead Reach': ['10 slow', 40],
  'Side Bend': ['6 each side', 40],
  'Torso Twist': ['8 each side', 40],
  'Toe Touch': ['10 slow', 45],
  'Knee Circles': ['10 each way', 40],
  'Standing Knee Hug': ['8 each side', 50],
  'Leg Swings': ['10 each side', 60],
  'Leg Circles': ['8 each side', 50],
  'Hip Hinge': ['12 slow', 45],
  'Bodyweight Squat': ['12 slow', 45],
  'Side Lunge': ['6 each side', 50],
  'High Knees': ['30 sec', 30],
  'Butt Kicks': ['30 sec', 30],
  'Pogo Hops': ['20 small hops', 30],
  // On the floor
  'Ankle Rocks': ['10 each side', 60],
  Inchworm: ['6 slow', 60],
  "World's Greatest Stretch": ['4 each side', 75],
  'Scapular Push-up': ['10 slow', 40],
  'Shoulder Taps': ['16 taps', 40],
  'Kneeling Back Rotation': ['8 each side', 60],
  'Bird Dog': ['8 each side', 60],
  'Fire Hydrant': ['10 each side', 50],
  'Glute Bridge': ['12 slow', 45],
  'Floor Y Raise': ['10 slow', 40],
} satisfies Record<string, [dose: string, seconds: number]>;
type MoveName = keyof typeof MOVES;

const moveOf = (name: MoveName): WarmupMove => ({ name, dose: MOVES[name][0], seconds: MOVES[name][1] });
export const WARMUP_MOVES: readonly WarmupMove[] = (Object.keys(MOVES) as MoveName[]).map(moveOf);

export type SessionKind = 'legs' | 'push' | 'pull' | 'upper' | 'core' | 'full' | 'run' | 'cardio';

/**
 * The warm-up of each kind of session, in the order it is done: get warm,
 * loosen the joints the session uses, then wake up the muscles it trains.
 * Two moves in one place do the same job and take turns: the first on even days.
 */
export const SESSION_WARMUPS: Record<SessionKind, readonly (MoveName | [MoveName, MoveName])[]> = {
  legs: ['March in Place', 'Knee Circles', ['Leg Swings', 'Standing Knee Hug'], 'Hip Hinge', ['Bodyweight Squat', 'Side Lunge'], ['Fire Hydrant', 'Glute Bridge']],
  push: ['Jumping Jacks', 'Wrist Circles', 'Arm Circles', ['Chest Opener', 'Arm Swings'], 'Scapular Push-up', 'Shoulder Taps'],
  pull: ['Jumping Jacks', 'Overhead Reach', 'Side Bend', ['Toe Touch', 'Inchworm'], 'Kneeling Back Rotation', ['Floor Y Raise', 'Bird Dog']],
  upper: ['Jumping Jacks', 'Arm Circles', 'Torso Twist', ['Chest Opener', 'Arm Swings'], 'Inchworm', 'Scapular Push-up'],
  core: ['March in Place', 'Torso Twist', 'Side Bend', ['Inchworm', 'Glute Bridge'], 'Bird Dog'],
  full: ['March in Place', 'Torso Twist', 'Bodyweight Squat', ["World's Greatest Stretch", 'Side Lunge'], 'Inchworm'],
  // The quick steps come last, so the run starts warm.
  run: ['March in Place', 'Ankle Rocks', 'Leg Swings', 'High Knees', 'Butt Kicks', 'Pogo Hops'],
  cardio: ['March in Place', 'Knee Circles', 'Leg Circles', 'Torso Twist', 'Bodyweight Squat'],
};

/** Every pose with steps in the app. The flows below use all of them. */
export { YOGA_POSES };

/** Flows of 5 minutes. They take turns, one day each, so it is not always the same. */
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
], [
  // Hips: two standing poses, then down to the floor.
  { name: 'Warrior I', dose: '30 sec each side', seconds: 60 },
  { name: 'Tree Pose', dose: '30 sec each side', seconds: 60 },
  { name: 'Pigeon Pose', dose: '30 sec each side', seconds: 60 },
  { name: 'Butterfly Pose', dose: '40 sec', seconds: 40 },
  { name: 'Wide-Leg Seated Fold', dose: '20 sec each side', seconds: 40 },
  { name: 'Knee to Chest', dose: '20 sec each side', seconds: 40 },
], [
  // Back: from standing down to the back.
  { name: 'Mountain Pose', dose: '30 sec', seconds: 30 },
  { name: 'Standing Forward Fold', dose: '30 sec', seconds: 30 },
  { name: 'Downward-Facing Dog', dose: '45 sec', seconds: 45 },
  { name: 'Upward-Facing Dog', dose: '30 sec', seconds: 30 },
  { name: "Child's Pose", dose: '45 sec', seconds: 45 },
  { name: 'Thread the Needle', dose: '30 sec each side', seconds: 60 },
  { name: 'Supine Twist', dose: '30 sec each side', seconds: 60 },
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
  'Wrist Circles': ['Make slow, full circles', 'Turn them the other way', 'Keep your arms still'],
  'Chest Opener': ['Open your arms wide', 'Feel your chest stretch', 'Bring your hands together again'],
  'Overhead Reach': ['Swing both arms up', 'Reach tall at the top', 'Let them fall back down'],
  'Side Bend': ['Reach one arm over your head', 'Bend straight to the side', 'Keep both feet flat'],
  'Torso Twist': ['Hands on your hips', 'Turn your chest to one side', 'Keep your feet still'],
  'Toe Touch': ['Reach up tall', 'Fold down toward your toes', 'Keep your knees soft'],
  'Knee Circles': ['Feet together, knees bent', 'Draw small circles with your knees', 'Turn the circles around'],
  'Hip Hinge': ['Push your hips back', 'Keep your back flat', 'Stand tall and squeeze your glutes'],
  'High Knees': ['Run on the spot', 'Lift your knees to hip height', 'Stay tall, land softly'],
  'Butt Kicks': ['Kick your heels to your glutes', 'Keep your knees pointing down', 'Swing your arms, light feet'],
  'Pogo Hops': ['Hop low with both feet', 'Bounce from your ankles', 'Quick and light on your toes'],
  'Shoulder Taps': ['Tap one shoulder, then the other', 'Keep your hips still', 'Feet wide makes it easier'],
  'Fire Hydrant': ['Lift your bent knee to the side', 'Keep your back flat', 'Lower it slowly'],
  'Floor Y Raise': ['Arms in a Y, thumbs up', 'Lift them with your upper back', 'Look down, neck long'],
  'Warrior I': ['Bend the front knee', 'Reach both arms up', 'Press the back heel down'],
  'Tree Pose': ['Foot on the thigh, not the knee', 'Look at one point to stay steady', 'Hold a wall if you need it'],
  'Pigeon Pose': ['Keep your hips level', 'Fold over your front leg', 'Ease off if your knee hurts'],
  'Butterfly Pose': ['Soles together, sit tall', 'Let your knees sink', 'Do not push them down'],
  'Wide-Leg Seated Fold': ['Legs wide, toes up', 'Reach along one leg', 'Breathe out and fold a little more'],
  'Knee to Chest': ['Hug one knee in', 'Keep the other leg long', 'Shoulders stay on the floor'],
  'Upward-Facing Dog': ['Press your hands down', 'Lift your chest and your hips', 'Shoulders away from your ears'],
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
const SIDE_WORDS: [RegExp, 'legs' | 'push' | 'pull' | 'core'][] = [
  [/quad|hamstring|glute|calf|calves|gastro|soleus|tibialis|adductor|abductor|hip|leg/i, 'legs'],
  [/rear delt|back|lats|traps|bicep|brachi|forearm|wrist|grip/i, 'pull'],
  [/chest|pec|tricep|delt|shoulder/i, 'push'],
  [/core|abs|oblique/i, 'core'],
];

const RUN = /\b(run|jog|sprint|treadmill)/i;
type SessionExercise = { name?: string | null; muscle_group?: string | null };

/**
 * What kind of session these exercises make. One side of the body is the kind
 * when it has at least 3 of 4 exercises; core work and cardio at the end do
 * not count. Nothing known (a blank workout) is the whole body.
 */
export function sessionKind(exercises: readonly SessionExercise[]): SessionKind {
  if (exercises.length > 0 && exercises.every((e) => e.muscle_group === 'Cardio')) {
    return exercises.some((e) => RUN.test(e.name ?? '')) ? 'run' : 'cardio';
  }
  const n = { legs: 0, push: 0, pull: 0, core: 0 };
  for (const { muscle_group } of exercises) {
    const side = muscle_group && SIDE_WORDS.find(([re]) => re.test(muscle_group))?.[1];
    if (side) n[side]++;
  }
  const top = n.push + n.pull;
  if (n.legs + top === 0) return n.core ? 'core' : 'full';
  const most = (part: number, all: number) => part >= all * 0.75;
  if (most(n.legs, n.legs + top)) return 'legs';
  if (!most(top, n.legs + top)) return 'full';
  return most(n.push, top) ? 'push' : most(n.pull, top) ? 'pull' : 'upper';
}

/** The moves for a kind of session, on one day. */
export const pickWarmup = (kind: SessionKind, day = 0): WarmupMove[] =>
  SESSION_WARMUPS[kind].map((m) => moveOf(typeof m === 'string' ? m : m[Math.abs(day) % 2]));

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
  /** What it warms up for, kind 'moves' only. Older snapshots lack it. */
  session?: SessionKind;
  status: 'open' | 'off' | 'done' | 'skipped';
  /** Names of the moves ticked one by one. Absent = none (older snapshots lack it). */
  ticked?: string[];
}

const SESSION_TITLES: Partial<Record<SessionKind, string>> = {
  legs: 'Leg warm-up', push: 'Push warm-up', pull: 'Pull warm-up', upper: 'Upper body warm-up', core: 'Core warm-up', run: 'Run warm-up',
};
/** The name over the moves. */
export const warmupTitle = (w: WarmupState): string =>
  w.kind === 'yoga' ? 'Yoga warm-up' : (w.session && SESSION_TITLES[w.session]) ?? 'Warm-up';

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
 * The warm-up a new workout starts with. null = none: a yoga session needs
 * nothing first, and an all-cardio one gets no yoga (ask again with
 * `yoga: false` for the moves that fit a run or a ride).
 */
export function newWarmup(
  exercises: readonly SessionExercise[],
  opts: { on: boolean; yoga: boolean; now?: Date },
): WarmupState | null {
  if (exercises.length > 0) {
    if (exercises.every((e) => isYoga(e.name))) return null;
    if (opts.yoga && exercises.every((e) => e.muscle_group === 'Cardio' || isYoga(e.name))) return null;
  }
  const d = opts.now ?? new Date();
  const day = Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
  // Yoga was asked for by name, so it shows also for someone who turned the block off.
  if (opts.yoga) return { kind: 'yoga', moves: [...YOGA_FLOWS[Math.abs(day) % YOGA_FLOWS.length]], status: 'open' };
  const session = sessionKind(exercises);
  return { kind: 'moves', session, moves: pickWarmup(session, day), status: opts.on ? 'open' : 'off' };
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
