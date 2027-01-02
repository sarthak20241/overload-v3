// What the live workout card says (Lock Screen + Dynamic Island), and what its
// buttons do to the workout. Pure: no React, no native code.
//
// The app builds the card's whole content here and hands it over as JSON
// (components/workout/WorkoutGlance.tsx -> modules/glance -> the widget in
// targets/widget). Two cards are made each time: the one for now, and the one
// for right after "log", so a tap on a locked phone shows its result at once.
import { weightsHeld } from '../supabase/functions/_shared/handWeights.ts';
import { metricTypeDef, metricTypeOf } from '@/lib/exercises';
import { formatDuration } from '@/lib/format';
import { nextSetInputs } from '@/lib/routineTargets';
import { pairedAfter } from '@/lib/restTime';
import { nextSupersetStep } from '@/lib/supersets';
import { distanceNum, liftInput, parseLift, typedNumber, type WeightUnit } from '@/lib/unitPrefs';
import { knownWeights, type InputUnits } from '@/lib/workoutUnits';
import type { ActiveSet, ActiveWorkoutExercise } from '@/lib/types';
import { dec, lc, tr } from './i18n.ts';

/** The parts of the workout the card reads and changes. */
export interface GlanceSession {
  exercises: ActiveWorkoutExercise[];
  started: boolean[];
  finished: boolean[];
  currentIdx: number;
}

/** The numbers waiting in the logger for the set that is due. */
export interface GlanceInputs {
  weight: string;
  reps: string;
  /** The unit `weight` was typed or seeded in. The person can switch after. */
  unit: WeightUnit;
}

/** A rest that runs. `seconds` is the full rest, not what is left. */
export interface GlanceRest {
  startMs: number;
  seconds: number;
}

/** WorkoutActivityAttributes.ContentState in targets/widget/_shared/WorkoutActivity.swift. */
export interface CardState {
  phase: 'lift' | 'rest' | 'next' | 'done' | 'paused';
  theme: string;
  setKey: string;
  exercise: string;
  setLabel: string;
  weight: string;
  reps: number;
  measure: string;
  canLog: boolean;
  setsDone: number;
  setsPlanned: number;
  afterRest: 'lift' | 'next' | 'done';
  startedAt: number;
  pausedElapsed: number | null;
  restStart: number | null;
  restEnd: number | null;
}

export interface AfterLog {
  forKey: string;
  restSeconds: number;
  state: CardState;
}

const doneSets = (ex: ActiveWorkoutExercise) => ex.sets.filter((s) => s.completed).length;
const hasAxis = (ex: ActiveWorkoutExercise, ...names: string[]) =>
  metricTypeDef(metricTypeOf(ex.exercise)).axes.some((a) => names.includes(a));
const usesWeight = (ex: ActiveWorkoutExercise) => hasAxis(ex, 'weight', 'added_weight', 'assist_weight');
const countsReps = (ex: ActiveWorkoutExercise) => hasAxis(ex, 'reps');

/** All planned sets are logged. A blank workout plans none, so it never is. */
const atTarget = (ex: ActiveWorkoutExercise) => (ex.targetSets ?? 0) > 0 && doneSets(ex) >= ex.targetSets;
const isOver = (s: GlanceSession, i: number) => !!s.finished[i] || atTarget(s.exercises[i]);

/** Names the set that is due, so a late or double tap never logs a second one. */
export function dueSetKey(s: GlanceSession): string {
  const ex = s.exercises[s.currentIdx];
  return ex ? `${s.currentIdx}:${ex.exercise.id}:${doneSets(ex)}` : 'none';
}

/** The numbers the logger opens with: last time's same set, else the set before. The same rule as the workout screen. */
export function seedInputs(ex: ActiveWorkoutExercise, unit: WeightUnit): GlanceInputs {
  // previousSets leaves warm-ups out, so they must not move its index.
  const worked = ex.sets.filter((s) => s.completed && s.set_type !== 'warmup').length;
  const last = ex.sets.filter((s) => s.completed).pop();
  const from = ex.previousSets?.[worked] ?? (worked > 0 ? last : undefined) ?? ex.previousSets?.[0];
  return from
    ? { weight: liftInput(from.weight_kg, unit), reps: String(from.reps), unit }
    : { weight: '0', reps: String(ex.sets[0]?.reps || 10), unit };
}

/** The exercise to go to when the open one is over: the next one down the list, else one left behind. Null: all done. */
export function nextExerciseIdx(s: GlanceSession): number | null {
  const order = s.exercises.map((_, i) => i);
  const later = [...order.slice(s.currentIdx + 1), ...order.slice(0, s.currentIdx)];
  return later.find((i) => !isOver(s, i)) ?? null;
}

/** The kg behind the numbers in the logger. A weight shown as it was logged stays that exact kg. */
const kgOf = (ex: ActiveWorkoutExercise, inputs: GlanceInputs) => parseLift(inputs.weight, inputs.unit, knownWeights(ex));

function weightLabel(ex: ActiveWorkoutExercise, kg: number, unit: WeightUnit): string {
  if (!usesWeight(ex) || kg <= 0) return '';
  const sign = hasAxis(ex, 'added_weight') ? '+' : hasAxis(ex, 'assist_weight') ? '−' : '';
  return `${sign}${dec(liftInput(kg, unit))} ${unit}`;
}

/** "0:45", "5 km" or "3.11 mi", for work that is not counted in reps. */
function measureText(ex: ActiveWorkoutExercise, units: InputUnits): string {
  if (countsReps(ex)) return '';
  const next = nextSetInputs({
    metricType: ex.exercise.metric_type,
    targetDurationSeconds: ex.targetDurationSeconds,
    targetDistanceM: ex.targetDistanceM,
    sets: ex.sets,
  });
  if (next.distanceM) return `${distanceNum(next.distanceM, units.distance)} ${units.distance}`;
  return next.durationSeconds ? formatDuration(next.durationSeconds) : '';
}

/** The weight on a lift with no weight yet and no history: the person must set it in the app first. */
const needsWeight = (ex: ActiveWorkoutExercise, kg: number) =>
  hasAxis(ex, 'weight') && kg <= 0 && !ex.previousSets?.length && doneSets(ex) === 0;

export interface CardInput {
  session: GlanceSession;
  theme: string;
  /** What the person reads weights and distances in. */
  units: InputUnits;
  /** Epoch ms; with the pause taken out. */
  startMs: number;
  pausedElapsed: number | null;
  /** What the logger holds now. Null: the workout screen is closed, use the seeded numbers. */
  inputs: GlanceInputs | null;
  /** The set is logged side by side, or is half logged: only the screen can do that. */
  screenOnly?: boolean;
  warmup?: boolean;
  rest: GlanceRest | null;
  nowMs: number;
}

export function buildCardState(input: CardInput): CardState {
  const { session: s, rest } = input;
  const base = {
    theme: input.theme,
    startedAt: input.startMs / 1000,
    pausedElapsed: input.pausedElapsed,
    restStart: null,
    restEnd: null,
  };
  const open = s.exercises[s.currentIdx];
  if (!open) {
    return {
      ...base, phase: input.pausedElapsed != null ? 'paused' : 'lift', setKey: 'none',
      exercise: tr('Your workout'), setLabel: tr('Add your first exercise'), weight: '', reps: 0, measure: '',
      canLog: false, setsDone: 0, setsPlanned: 0, afterRest: 'lift',
    };
  }

  // Which exercise the card is about, and what to do when no rest runs.
  let due: CardState['afterRest'] = 'lift';
  let ex = open;
  let inputs = input.inputs;
  if (isOver(s, s.currentIdx)) {
    const next = nextExerciseIdx(s);
    due = next == null ? 'done' : 'next';
    if (next != null) {
      ex = s.exercises[next];
      inputs = null;
    }
  }

  const numbers = inputs ?? seedInputs(ex, input.units.lift);
  const kg = kgOf(ex, numbers);
  const count = countsReps(ex) ? Math.max(0, Math.round(typedNumber(numbers.reps))) : 0;
  const done = doneSets(ex);
  const planned = ex.targetSets ?? 0;
  const warmup = due === 'lift' && !!input.warmup;
  const setLabel = due === 'next'
    ? `${tr('Next exercise')}${planned > 0 ? ` · ${planned === 1 ? tr('{n} set', { n: planned }) : tr('{n} sets', { n: planned })}` : ''}`
    : `${warmup ? tr('Warm-up, set') : tr('Set')} ${done + 1}${planned > 0 ? tr(' of {n}', { n: Math.max(planned, done + 1) }) : ''}`;
  const text = {
    ...base,
    setKey: dueSetKey(s),
    exercise: due === 'done' ? tr('All sets done') : ex.exercise.name,
    setLabel: due === 'done' ? '' : setLabel,
    weight: due === 'done' ? '' : weightLabel(ex, kg, input.units.lift),
    reps: due === 'done' ? 0 : count,
    measure: due === 'done' ? '' : measureText(ex, input.units),
    canLog: due === 'lift' && !input.screenOnly && count > 0 && !needsWeight(ex, kg),
    setsDone: done,
    setsPlanned: planned,
    afterRest: due,
  };
  if (input.pausedElapsed != null) return { ...text, phase: 'paused' };
  const end = rest ? rest.startMs + rest.seconds * 1000 : 0;
  if (rest && rest.seconds > 0 && end > input.nowMs) {
    return { ...text, phase: 'rest', restStart: rest.startMs / 1000, restEnd: end / 1000 };
  }
  return { ...text, phase: due };
}

/** The length of a rest after "+15 s" on the card, the same sum as MoreRestIntent: late, it counts from the tap. */
export function restAddedSeconds(rest: { startMs: number; seconds: number }, add: number, atMs: number): number {
  return Math.max(rest.seconds, Math.round((atMs - rest.startMs) / 1000)) + add;
}

export interface RestOverNote { atMs: number; title: string; body: string }

/** The notification at the end of a rest, for a phone in a pocket (lib/notifications setRestOver). Null: none is due. */
export function restOverNote(card: CardState): RestOverNote | null {
  if (card.phase !== 'rest' || card.restEnd == null || card.afterRest === 'done') return null;
  const load = card.reps > 0 ? [card.weight, card.weight ? String(card.reps) : tr('{reps} reps', { reps: card.reps })].filter(Boolean).join(' × ') : card.measure;
  const label = card.setLabel && lc(card.setLabel[0]) + card.setLabel.slice(1);
  return {
    atMs: card.restEnd * 1000,
    title: tr('Rest is over'),
    body: card.afterRest === 'next' ? tr('Next up: {exercise}', { exercise: card.exercise }) : `${card.exercise}, ${label}${load ? `: ${load}` : ''}`,
  };
}

/**
 * Logs the due set, the way the workout screen does for a plain set: into the
 * first open slot, then on to the next superset member, or a rest. `rest` null
 * means no rest (the middle of a superset round).
 */
export function logDueSet(
  s: GlanceSession,
  inputs: GlanceInputs,
  opts?: { warmup?: boolean; atSeconds?: number },
): { session: GlanceSession; set: ActiveSet; restSeconds: number | null } {
  const ex = s.exercises[s.currentIdx];
  const set: ActiveSet = {
    weight_kg: usesWeight(ex) ? kgOf(ex, inputs) : 0,
    reps: countsReps(ex) ? typedNumber(inputs.reps) : 0,
    completed: true,
    duration_seconds: null,
    distance_m: null,
    resistance: null,
    set_type: opts?.warmup ? 'warmup' : 'normal',
    rpe: null,
    is_unilateral: false,
    reps_right: null,
    rpe_right: null,
    weight_kg_right: null,
    weights_held: weightsHeld(ex.exercise),
    logged_at_seconds: opts?.atSeconds ?? null,
    paired_after_seconds: pairedAfter(s.exercises, s.currentIdx),
  };
  const slot = ex.sets.findIndex((x) => !x.completed);
  const sets = slot === -1 ? [...ex.sets, set] : ex.sets.map((x, i) => (i === slot ? set : x));
  const exercises = s.exercises.map((e, i) => (i === s.currentIdx ? { ...e, sets } : e));
  const session = { ...s, exercises, started: markStarted(s, s.currentIdx) };
  const step = nextSupersetStep(exercises, s.currentIdx, s.finished);
  if (step.kind === 'advance') return { session: { ...session, currentIdx: step.idx }, set, restSeconds: null };
  if (step.kind === 'round') return { session: { ...session, currentIdx: step.idx }, set, restSeconds: step.restTarget };
  return { session, set, restSeconds: ex.restSeconds ?? 0 };
}

/** Starting one member of a superset starts them all: they are trained back to back. */
export function markStarted(s: GlanceSession, idx: number): boolean[] {
  const g = s.exercises[idx]?.supersetGroup ?? null;
  return s.exercises.map((e, i) => !!s.started[i] || i === idx || (g != null && e.supersetGroup === g));
}

/** "Start" on the card: the open exercise is over, go to the next one. Null: there is none. */
export function startNextExercise(s: GlanceSession): GlanceSession | null {
  const idx = nextExerciseIdx(s);
  if (idx == null) return null;
  const g = s.exercises[s.currentIdx]?.supersetGroup ?? null;
  const finished = s.exercises.map((e, i) =>
    !!s.finished[i] || i === s.currentIdx || (g != null && e.supersetGroup === g && atTarget(e)));
  return { ...s, finished, started: markStarted(s, idx), currentIdx: idx };
}

/** The card for right after "log". Null when the due set cannot be logged from the card. */
export function buildAfterLog(input: CardInput): AfterLog | null {
  const now = buildCardState(input);
  if (!now.canLog) return null;
  const { session, restSeconds } = logDueSet(input.session, input.inputs ?? seedInputs(input.session.exercises[input.session.currentIdx], input.units.lift), { warmup: input.warmup });
  const rests = (restSeconds ?? 0) > 0;
  const state = buildCardState({ ...input, session, inputs: null, warmup: false, rest: null });
  return {
    forKey: now.setKey,
    restSeconds: restSeconds ?? 0,
    // The button fills in the rest clock at the moment of the tap.
    state: rests ? { ...state, phase: 'rest' } : state,
  };
}
