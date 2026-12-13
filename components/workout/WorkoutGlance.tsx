/**
 * Keeps the live workout card (Lock Screen + Dynamic Island; on Android a notification)
 * in step with the workout, and does what its buttons ask. Renders nothing.
 *
 * Lives at the root, not in the workout screen: the card must go on when the
 * screen is minimized, and after iOS starts the closed app for a button press.
 * With the screen open, the screen does the action itself (its own logger and
 * rest clock); else the same step runs here, on the workout alone (lib/workoutAlone).
 * Android starts a closed app with no screens at all: then only lib/workoutAlone runs.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useRouter } from 'expo-router';
import { useUnits } from '@/hooks/useBasicInfo';
import { usePreferences } from '@/hooks/usePreferences';
import { useTheme } from '@/hooks/useTheme';
import { useWorkout } from '@/hooks/useWorkout';
import { getActiveWorkoutSnapshot, onActiveWorkoutCleared } from '@/lib/activeWorkoutPersistence';
import { track } from '@/lib/analytics';
import { card, glanceAvailable, updateWidgets } from '@/lib/glance';
import { hostGlance } from '@/lib/glanceHosts';
import { addNotificationTapListener } from '@/lib/notifications';
import { cardContent, LIVE_URL, noteRestOver, runAlone, typedFor } from '@/lib/workoutAlone';
import { workoutCardStore } from '@/lib/workoutCardStore';
import { buildCardState, restOverNote, type CardInput, type CardState, type GlanceSession } from '@/lib/workoutGlance';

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
    return {
      session: s, theme: live.current.theme, units: live.current.units, startMs, pausedElapsed,
      ...typedFor(s),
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
    return noteRestOver(state, live.current.buzz);
  };

  // The last card iOS took. The same content again is not sent.
  const sent = useRef('');
  const sync = useCallback(async () => {
    const w = live.current.workout;
    if (!w.isActive || waits()) return;
    const { state, json, afterJson } = cardContent(input(), w.timerAnchor().sessionId, w.routineName);
    const rests = noteRest(state);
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
  const running = useRef<Promise<void> | null>(null);
  const runActions = useCallback((): Promise<void> => {
    // No workout yet: the app just started for this press, and the saved one is
    // on its way (ResumeWorkoutPrompt). The action waits for it.
    if (!live.current.workout.isActive) return Promise.resolve();
    running.current ??= (async () => {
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
    })().finally(() => { running.current = null; });
    return running.current;
  }, [input, sync]);
  useEffect(() => card.onAction(() => void runActions()), [runActions]);
  // Android waits for this one: the saved workout needs a moment to come back first.
  useEffect(() => hostGlance('workout', async () => {
    const until = Date.now() + 10_000;
    while (!live.current.workout.isActive && getActiveWorkoutSnapshot() && card.pending().length && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 100));
    }
    await runActions();
  }), [runActions]);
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
