/**
 * The live workout card's content, and what its buttons do to a workout whose screen is
 * not open. Two callers: components/workout/WorkoutGlance.tsx, on the running workout, and
 * `runCardAlone`, on the saved one, when Android runs this for a button with the app closed.
 */
import { Platform } from 'react-native';
import { readPreferences } from '@/hooks/usePreferences';
import { readTheme } from '@/hooks/useTheme';
import {
  getActiveWorkoutSnapshot, hydrateActiveWorkout, persistActiveWorkout, snapshotSessionId,
  type ActiveWorkoutCapture, type ActiveWorkoutSnapshot,
} from '@/lib/activeWorkoutPersistence';
import { track } from '@/lib/analytics';
import { metricTypeOf } from '@/lib/exercises';
import { card, type CardAction } from '@/lib/glance';
import { setRestOver } from '@/lib/notifications';
import { liftTextIn } from '@/lib/unitPrefs';
import { loadUnits } from '@/lib/unitStore';
import { workoutCardStore, type LoggerState } from '@/lib/workoutCardStore';
import { draftsInUnits, knownWeights, type InputUnits } from '@/lib/workoutUnits';
import {
  buildAfterLog, buildCardState, dueSetKey, logDueSet, restAddedSeconds, restOverNote, seedInputs, startNextExercise,
  type CardInput, type CardState, type GlanceSession,
} from '@/lib/workoutGlance';

/** A tap on the card, or on the widget while a workout runs (lib/widgetLinks). */
export const LIVE_URL = 'overload:///(app)?today=live';

/** What is typed in the logger, when it is for the set that is due. */
export function typedFor(s: GlanceSession): Pick<CardInput, 'inputs' | 'screenOnly' | 'warmup'> {
  const saved = workoutCardStore.logger();
  const logger = saved?.setKey === dueSetKey(s) ? saved : null;
  return { inputs: logger?.inputs ?? null, screenOnly: logger?.screenOnly, warmup: logger?.warmup };
}

/** The card as the phone takes it (lib/glance card.sync). */
export function cardContent(now: CardInput, sessionId: string, workoutName: string) {
  const after = buildAfterLog(now);
  const state = buildCardState(now);
  return {
    state,
    json: JSON.stringify({ sessionId, workoutName, url: LIVE_URL, state }),
    afterJson: after ? JSON.stringify(after) : null,
  };
}

/** "Rest is over". Android: our own module gives it, so it comes with the app closed and "+15 s" moves it. */
export function noteRestOver(state: CardState | null, on: boolean): Promise<void> {
  const note = state && on ? restOverNote(state) : null;
  return Platform.OS === 'android' ? card.restNote(note) : setRestOver(note);
}

/** The workout an action changes: the running one (useWorkout), or a saved one. */
export interface WorkoutHands {
  updateExercises(exercises: GlanceSession['exercises']): void;
  setExerciseStarted(started: boolean[]): void;
  setExerciseFinished(finished: boolean[]): void;
  setCurrentIdx(i: number): void;
  setCaptureState(capture: ActiveWorkoutCapture): void;
}

/** What the workout screen reads back when it opens. Numbers typed on other exercises stay. */
function captureOf(
  units: InputUnits,
  exercises: GlanceSession['exercises'],
  typed: { weight: string; reps: string; exId: string } | null,
): ActiveWorkoutCapture {
  const saved = getActiveWorkoutSnapshot()?.capture;
  // One unit is written for every text here, so older drafts move into it first.
  const was = saved?.inputUnits ?? { lift: 'kg' as const, distance: 'km' as const };
  return {
    pendingFirst: null, sideEntering: 'left', firstSide: 'left', activeUnilateral: false, stopwatchSeconds: 0,
    inputDrafts: saved?.inputDrafts && draftsInUnits(saved.inputDrafts, was, units, exercises),
    inputUnits: units,
    ...(typed && { inputWeight: typed.weight, inputReps: typed.reps, editedForExId: typed.exId }),
  };
}

/** The action with the workout screen closed. */
export function runAlone(action: CardAction, now: CardInput, w: WorkoutHands) {
  const { session } = now;
  const ex = session.exercises[session.currentIdx];
  const rest = workoutCardStore.rest();
  const apply = (next: GlanceSession) => {
    w.updateExercises(next.exercises);
    w.setExerciseStarted(next.started);
    w.setExerciseFinished(next.finished);
    w.setCurrentIdx(next.currentIdx);
    // The typed numbers were for the set that is now logged.
    w.setCaptureState(captureOf(now.units, next.exercises, null));
    workoutCardStore.setLogger(null);
  };
  switch (action.kind) {
    case 'log': {
      const numbers = now.inputs ?? seedInputs(ex, now.units.lift);
      const atSeconds = now.pausedElapsed ?? Math.max(0, Math.round(action.at - now.startMs / 1000));
      const { session: next, set, restSeconds } = logDueSet(session, { ...numbers, reps: String(action.value) }, { warmup: now.warmup, atSeconds });
      apply(next);
      workoutCardStore.setRest((restSeconds ?? 0) > 0 ? { startMs: action.at * 1000, seconds: restSeconds!, group: ex.supersetGroup ?? null } : null);
      track('set_logged', {
        set_type: set.set_type, weight_kg: set.weight_kg, reps: set.reps, is_unilateral: false,
        metric_type: metricTypeOf(ex.exercise), muscle_group: ex.exercise.muscle_group ?? null,
        in_superset: ex.supersetGroup != null, exercise_index: session.currentIdx, from_card: true,
      });
      break;
    }
    case 'reps': {
      const numbers = { ...(now.inputs ?? seedInputs(ex, now.units.lift)), reps: String(action.value) };
      workoutCardStore.setLogger({ setKey: action.setKey, inputs: numbers, screenOnly: false, warmup: !!now.warmup });
      // The workout screen opens with this number too, also after a restart.
      const weight = liftTextIn(numbers.weight, numbers.unit, now.units.lift, knownWeights(ex));
      w.setCaptureState(captureOf(now.units, session.exercises, { weight, reps: numbers.reps, exId: ex.exercise.id }));
      break;
    }
    case 'restAdd':
      if (rest) workoutCardStore.setRest({ ...rest, seconds: restAddedSeconds(rest, action.value, action.at * 1000) });
      break;
    case 'next': {
      const next = startNextExercise(session);
      if (!next) break;
      apply(next);
      workoutCardStore.setRest(null);
      break;
    }
  }
}

/** What the screen had typed when it closed, for the set that is due. */
export function loggerFrom(snap: ActiveWorkoutSnapshot): LoggerState | null {
  const setKey = dueSetKey(sessionOf(snap));
  // The card's own copy is the newest, and knows a warm-up.
  const saved = workoutCardStore.logger();
  if (saved?.setKey === setKey) return saved;
  const cap = snap.capture;
  if (cap?.inputWeight == null || cap.inputReps == null) return null;
  return {
    setKey,
    inputs: { weight: cap.inputWeight, reps: cap.inputReps, unit: cap.inputUnits?.lift ?? 'kg' },
    screenOnly: cap.activeUnilateral,
    warmup: false,
  };
}

const sessionOf = (s: ActiveWorkoutSnapshot): GlanceSession =>
  ({ exercises: s.exercises, started: s.exerciseStarted, finished: s.exerciseFinished, currentIdx: s.currentIdx });

let running: Promise<void> | null = null;
/** Android, with no screen: the card's presses go into the saved workout, and the true card goes back. */
export function runCardAlone(): Promise<void> {
  running ??= (async () => {
    if (!card.pending().length) return;
    const [theme, prefs, { units }] = await Promise.all([
      readTheme(), readPreferences(), loadUnits(), hydrateActiveWorkout(), workoutCardStore.hydrate(),
    ]);
    const first = getActiveWorkoutSnapshot();
    // A card with no workout behind it: its presses say nothing any more.
    if (!first) {
      for (const a of card.pending()) card.ack(a.id);
      return card.end();
    }
    const typed = loggerFrom(first);
    if (typed) workoutCardStore.setLogger(typed);

    const input = (s: ActiveWorkoutSnapshot): CardInput => ({
      session: sessionOf(s), theme, units, startMs: s.startTimeEpochMs, pausedElapsed: s.isPaused ? s.pausedElapsedSeconds : null,
      ...typedFor(sessionOf(s)), rest: workoutCardStore.rest(), nowMs: Date.now(),
    });
    const tried = new Set<string>();
    for (;;) {
      const action = card.pending().find((a) => !tried.has(a.id));
      // The workout can end while this runs: the app was opened.
      const snap = getActiveWorkoutSnapshot();
      if (!action || !snap) return;
      tried.add(action.id);
      const next = { ...snap };
      const sessionId = snapshotSessionId(snap);
      const now = input(snap);
      if (action.sessionId === sessionId && (!action.setKey || action.setKey === dueSetKey(now.session))) {
        track('workout_card_action', { kind: action.kind, screen_open: false });
        runAlone(action, now, {
          updateExercises: (v) => { next.exercises = v; },
          setExerciseStarted: (v) => { next.exerciseStarted = v; },
          setExerciseFinished: (v) => { next.exerciseFinished = v; },
          setCurrentIdx: (v) => { next.currentIdx = v; },
          setCaptureState: (v) => { next.capture = v; },
        });
        // Both on the phone before the press leaves the list.
        await Promise.all([persistActiveWorkout({ ...next, savedAt: Date.now() }), workoutCardStore.flush()]);
      }
      // A newer press has already drawn its own card: the true one goes out after the last.
      if (card.pending().every((a) => tried.has(a.id))) {
        const { state, json, afterJson } = cardContent(input(next), sessionId, next.routineName);
        await card.sync(json, afterJson);
        await noteRestOver(state, prefs.restEndCue);
      }
      card.ack(action.id);
    }
  })().finally(() => { running = null; });
  return running;
}
