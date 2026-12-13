/**
 * Keeps the live workout card (Lock Screen + Dynamic Island) in step with the
 * workout, and does what its buttons ask. Renders nothing.
 *
 * Lives at the root, not in the workout screen: the card must go on when the
 * screen is minimized, and after iOS starts the closed app for a button press.
 * With the screen open, the screen does the action itself (its own logger and
 * rest clock); else the same step runs here, on the workout alone.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useRouter } from 'expo-router';
import { useUnits } from '@/hooks/useBasicInfo';
import { usePreferences } from '@/hooks/usePreferences';
import { useTheme } from '@/hooks/useTheme';
import { useWorkout } from '@/hooks/useWorkout';
import { getActiveWorkoutSnapshot, onActiveWorkoutCleared, type ActiveWorkoutCapture } from '@/lib/activeWorkoutPersistence';
import { track } from '@/lib/analytics';
import { metricTypeOf } from '@/lib/exercises';
import { card, glanceAvailable, updateWidgets, type CardAction } from '@/lib/glance';
import { addNotificationTapListener, setRestOver } from '@/lib/notifications';
import { liftTextIn } from '@/lib/unitPrefs';
import { workoutCardStore } from '@/lib/workoutCardStore';
import { draftsInUnits, knownWeights, type InputUnits } from '@/lib/workoutUnits';
import {
  buildAfterLog, buildCardState, dueSetKey, logDueSet, restAddedSeconds, restOverNote, seedInputs, startNextExercise,
  type CardInput, type CardState, type GlanceSession,
} from '@/lib/workoutGlance';

/** A tap on the card, or on the widget while a workout runs (lib/widgetLinks). */
const LIVE_URL = 'overload:///(app)?today=live';

export function WorkoutGlance() {
  return glanceAvailable() ? <Bridge /> : null;
}

function Bridge() {
  const workout = useWorkout();
  const { theme } = useTheme();
  const units = useUnits();
  const { prefs } = usePreferences();
  const buzz = prefs.restEndCue;
  const live = useRef({ workout, theme, units, buzz });
  live.current = { workout, theme, units, buzz };
  const [loggerTick, setLoggerTick] = useState(0);
  useEffect(() => workoutCardStore.subscribe(() => setLoggerTick((t) => t + 1)), []);

  const session = (): GlanceSession => {
    const w = live.current.workout;
    return { exercises: w.exercises, started: w.exerciseStarted, finished: w.exerciseFinished, currentIdx: w.currentIdx };
  };

  const input = useCallback((): CardInput => {
    const s = session();
    const { startMs, pausedElapsed } = live.current.workout.timerAnchor();
    const saved = workoutCardStore.logger();
    const logger = saved?.setKey === dueSetKey(s) ? saved : null;
    return {
      session: s, theme: live.current.theme, units: live.current.units, startMs, pausedElapsed,
      inputs: logger?.inputs ?? null, screenOnly: logger?.screenOnly, warmup: logger?.warmup,
      rest: workoutCardStore.rest(), nowMs: Date.now(),
    };
  }, []);

  // Presses this run has taken. One that still waits has already changed the card on
  // its own: our older numbers must not draw over it.
  const seen = useRef(new Set<string>());
  const waits = () => card.pending().some((a) => !seen.current.has(a.id));

  // "Rest is over", for a phone that is locked or in another app.
  const noted = useRef('');
  const noteRest = (state: CardState | null): Promise<void> => {
    const note = state && live.current.buzz ? restOverNote(state) : null;
    const key = JSON.stringify(note);
    if (noted.current === key) return Promise.resolve();
    noted.current = key;
    return setRestOver(note);
  };

  // The last card iOS took. The same content again is not sent.
  const sent = useRef('');
  const sync = useCallback(async () => {
    const w = live.current.workout;
    if (!w.isActive || waits()) return;
    const now = input();
    const after = buildAfterLog(now);
    const state = buildCardState(now);
    const rests = noteRest(state);
    const json = JSON.stringify({
      sessionId: w.timerAnchor().sessionId, workoutName: w.routineName, url: LIVE_URL, state,
    });
    const afterJson = after ? JSON.stringify(after) : null;
    if (sent.current !== json + afterJson && await card.sync(json, afterJson)) sent.current = json + afterJson;
    await rests;
  }, [input]);

  // ── The workout changed: send the new card, after the typing stops. ─────────
  const { isActive, isPaused, exercises, exerciseStarted, exerciseFinished, currentIdx, routineName } = workout;
  useEffect(() => {
    if (!isActive) return;
    const t = setTimeout(() => void sync(), 200);
    return () => clearTimeout(t);
  }, [isActive, isPaused, exercises, exerciseStarted, exerciseFinished, currentIdx, theme, units, buzz, loggerTick, sync]);

  useEffect(() => { updateWidgets({ theme }); }, [theme]);
  useEffect(() => {
    if (!isActive) { updateWidgets({ live: null }); return; }
    const { startMs, pausedElapsed } = live.current.workout.timerAnchor();
    updateWidgets({ live: { name: routineName || 'Workout', startedAt: startMs / 1000, pausedElapsed, url: LIVE_URL } });
  }, [isActive, isPaused, routineName]);

  // ── The workout is over (finished, or thrown away): so is its card. ─────────
  useEffect(() => {
    const end = () => { sent.current = ''; void noteRest(null); workoutCardStore.clear(); void card.end(); };
    // A card with no workout behind it, from a run that iOS ended.
    if (!getActiveWorkoutSnapshot()) end();
    return onActiveWorkoutCleared(end);
  }, []);

  // ── The card's buttons. ────────────────────────────────────────────────────
  const busy = useRef(false);
  const runActions = useCallback(async () => {
    // No workout yet: the app just started for this press, and the saved one is
    // on its way (ResumeWorkoutPrompt). The action waits for it.
    if (busy.current || !live.current.workout.isActive) return;
    busy.current = true;
    try {
      for (;;) {
        const action = card.pending().find((a) => !seen.current.has(a.id));
        if (!action) break;
        seen.current.add(action.id);
        try {
          const due = buildCardState(input());
          const mine = action.sessionId === live.current.workout.timerAnchor().sessionId;
          // Buttons that name a set: that set must still be the one that is due.
          const current = !action.setKey || action.setKey === due.setKey;
          if (mine && current) {
            const screen = workoutCardStore.handler();
            track('workout_card_action', { kind: action.kind, screen_open: !!screen });
            if (screen) screen(action);
            else runAlone(action, input(), live.current.workout);
            await new Promise((r) => setTimeout(r, 60)); // React commits the change
            // Saved before iOS stops the app.
            await Promise.all([live.current.workout.flushCapture(), workoutCardStore.flush()]);
          }
        } catch (e) {
          // The card goes back to the truth below, and the presses after this one still run.
          console.warn('[workoutCard] press failed', action.kind, e);
        }
        sent.current = ''; // The button drew its own card: send the true one.
        await sync().catch(() => {});
        card.ack(action.id);
      }
    } finally {
      busy.current = false;
    }
  }, [input, sync]);
  useEffect(() => card.onAction(() => void runActions()), [runActions]);
  useEffect(() => { if (isActive) void runActions(); }, [isActive, runActions]);

  // A tap on "Rest is over" goes back to the workout, when its screen is not open already.
  const router = useRouter();
  useEffect(() => addNotificationTapListener((data) => {
    const w = live.current.workout;
    if (data.type !== 'rest_over' || !w.isActive || workoutCardStore.handler()) return;
    router.push(`/workout/${w.routineId ?? 'new'}` as never);
  }), [router]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', () => {
      void sync(); // leaving: the card must hold the last typed number. Back: iOS may refuse a card from the background.
      void runActions();
    });
    return () => sub.remove();
  }, [sync, runActions]);

  return null;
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
function runAlone(action: CardAction, now: CardInput, w: ReturnType<typeof useWorkout>) {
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
      const { session: next, set, restSeconds } = logDueSet(session, { ...numbers, reps: String(action.value) }, { warmup: now.warmup });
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
