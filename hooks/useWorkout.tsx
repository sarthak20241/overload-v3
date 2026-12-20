import React, { createContext, useContext, useState, useRef, useEffect, useCallback, useMemo, ReactNode, Dispatch, SetStateAction } from 'react';
import { AppState } from 'react-native';
import type { ActiveWorkoutExercise } from '@/lib/types';
import type { WarmupState } from '@/lib/warmup';
import { track, consumeWorkoutSource } from '@/lib/analytics';
import { consumeRecommendationStart, recordRecommendationVisit } from '@/lib/todayRecommendationHistory';
import { supabase } from '@/lib/supabase';
import { holdWorkoutPush } from '@/lib/pushPrefsApi';
import { workoutCardStore } from '@/lib/workoutCardStore';
import { createClock, type Clock } from '@/lib/clock';
import {
  persistActiveWorkout,
  clearActiveWorkout,
  snapshotSessionId,
  type ActiveWorkoutSnapshot,
  type ActiveWorkoutCapture,
} from '@/lib/activeWorkoutPersistence';

/** Identity metadata stamped onto a persisted session, set at start time. */
type WorkoutOwnerMeta = {
  ownerId: string | null;
  isGuestSession: boolean;
  /** Set when the session is a day's own workout from Drona (lib/dayWorkout): its day. */
  dayWorkout?: string | null;
};

/** What a new session starts with, beside its exercises. */
type StartMeta = WorkoutOwnerMeta & { warmup?: WarmupState | null };

interface WorkoutContextType {
  isActive: boolean;
  isPaused: boolean;
  routineId: string | null;
  routineName: string;
  /**
   * The seconds so far, outside React state: in here it redrew every reader of
   * this context (dashboard, tab bar, the whole workout screen) once a second.
   * Show it with <ClockText>, read it once with `elapsedClock.get()`.
   */
  elapsedClock: Clock;
  exercises: ActiveWorkoutExercise[];
  /** The warm-up at the top of the session, or null for one without (lib/warmup). */
  warmup: WarmupState | null;
  setWarmup: (warmup: WarmupState) => void;
  // Per-exercise "started" / "finished" flags, parallel to `exercises`. These
  // live in the context (not the workout screen) so they survive the screen
  // unmounting when the user switches tabs mid-session — otherwise completed
  // exercises would revert from green to grey on return.
  exerciseStarted: boolean[];
  exerciseFinished: boolean[];
  setExerciseStarted: Dispatch<SetStateAction<boolean[]>>;
  setExerciseFinished: Dispatch<SetStateAction<boolean[]>>;
  // Index of the exercise currently open in the workout screen. Kept here so
  // returning to the screen after a tab switch reopens the same exercise
  // instead of snapping back to the first one.
  currentIdx: number;
  setCurrentIdx: Dispatch<SetStateAction<number>>;
  startWorkout: (
    routineId: string,
    routineName: string,
    exercises: ActiveWorkoutExercise[],
    meta?: StartMeta,
  ) => void;
  finishWorkout: () => void;
  /**
   * True when the live session is a day's own workout from Drona. Read from the
   * start meta, so it survives a crash resume (it rides the snapshot): finishing
   * such a session never offers to update the saved routine.
   */
  isDayWorkout: () => boolean;
  /** Restore a persisted session after a crash / OS-kill / swipe-away. */
  hydrateFromSnapshot: (snap: ActiveWorkoutSnapshot) => void;
  /**
   * Mirror the workout screen's transient per-set capture (mid-unilateral side,
   * inline stopwatch, typed-but-not-logged weight/reps) into the next snapshot, so
   * an OS-kill mid-set doesn't lose a half-logged set — and so minimizing the
   * workout, which unmounts the screen and all of that local state with it, doesn't
   * lose a number the user typed but hadn't committed. Writes a ref only (no
   * re-render). A capture-only change doesn't touch a context field, so it rides the
   * on-background save (the kill-safety net) plus whatever debounced write the next
   * context change triggers — not a debounce of its own.
   */
  setCaptureState: (capture: ActiveWorkoutCapture | null) => void;
  /**
   * Persist the snapshot NOW, cancelling the pending debounced write. Call before
   * deliberately tearing the workout screen down: an in-app navigation fires no
   * AppState transition, so minimizing otherwise leaves the last ~800ms of typing
   * unwritten, and a quick reopen inside that window reads (and consumes) the
   * pre-edit snapshot. Cheap and idempotent — captureRef is already up to date the
   * moment setCaptureState runs; only the write was deferred.
   */
  flushCapture: () => Promise<void>;
  /**
   * The live session's clock and id, for the workout card on the Lock Screen.
   * The id is the moment it started, so it is the same after a crash resume and
   * a pause. `startMs` has the paused time taken out.
   */
  timerAnchor: () => { sessionId: string; startMs: number; pausedElapsed: number | null };
  updateExercises: (
    exercisesOrUpdater:
      | ActiveWorkoutExercise[]
      | ((prev: ActiveWorkoutExercise[]) => ActiveWorkoutExercise[])
  ) => void;
  pauseWorkout: () => void;
  resumeWorkout: () => void;
  togglePause: () => void;
}

const WorkoutContext = createContext<WorkoutContextType>({
  isActive: false,
  isPaused: false,
  routineId: null,
  routineName: '',
  elapsedClock: createClock(),
  exercises: [],
  warmup: null,
  setWarmup: () => {},
  exerciseStarted: [],
  exerciseFinished: [],
  setExerciseStarted: () => {},
  setExerciseFinished: () => {},
  currentIdx: 0,
  setCurrentIdx: () => {},
  startWorkout: () => {},
  finishWorkout: () => {},
  isDayWorkout: () => false,
  hydrateFromSnapshot: () => {},
  setCaptureState: () => {},
  flushCapture: async () => {},
  timerAnchor: () => ({ sessionId: '', startMs: 0, pausedElapsed: null }),
  updateExercises: () => {},
  pauseWorkout: () => {},
  resumeWorkout: () => {},
  togglePause: () => {},
});

export function WorkoutProvider({ children }: { children: ReactNode }) {
  const [isActive, setIsActive] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [routineId, setRoutineId] = useState<string | null>(null);
  const [routineName, setRoutineName] = useState('');
  const [elapsedClock] = useState(() => createClock());
  const setElapsed = elapsedClock.set;
  const [exercises, setExercises] = useState<ActiveWorkoutExercise[]>([]);
  const [warmup, setWarmup] = useState<WarmupState | null>(null);
  const [exerciseStarted, setExerciseStarted] = useState<boolean[]>([]);
  const [exerciseFinished, setExerciseFinished] = useState<boolean[]>([]);
  const [currentIdx, setCurrentIdx] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startTimeRef = useRef(0);
  const pausedElapsedRef = useRef(0);
  const sessionIdRef = useRef('');
  // Identity stamped at start, carried into every persisted snapshot. Lets the
  // resume flow tell whose session it is (guest vs a specific signed-in user).
  const metaRef = useRef<WorkoutOwnerMeta>({ ownerId: null, isGuestSession: false });
  // Latest transient per-set capture from the workout screen (mid-unilateral side,
  // inline stopwatch, typed-but-not-logged weight/reps). A ref so the screen's 200ms
  // stopwatch tick doesn't re-render the whole context; buildSnapshot reads it.
  const captureRef = useRef<ActiveWorkoutCapture | null>(null);
  const captureSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const setCaptureState = useCallback((c: ActiveWorkoutCapture | null) => {
    captureRef.current = c;
    // Give capture the same ~800ms debounced safety write the committed sets get
    // (the debounced auto-persist below keys off context state, which a buffered
    // first side / stopwatch tick doesn't change). Guarded by isActiveRef on both
    // ends so a late fire after finish can't resurrect a cleared snapshot.
    // buildSnapshotRef / isActiveRef are assigned just below — referenced here via
    // closure, so they're set by the time this callback runs.
    if (!isActiveRef.current) return;
    if (captureSaveRef.current) clearTimeout(captureSaveRef.current);
    captureSaveRef.current = setTimeout(() => {
      if (isActiveRef.current) persistActiveWorkout(buildSnapshotRef.current());
    }, 800);
  }, []);

  // Write the pending capture immediately (see the interface doc). Guarded by
  // isActiveRef so a flush racing a finish/discard can't rewrite a snapshot that
  // was just cleared.
  const flushCapture = useCallback(async () => {
    if (captureSaveRef.current) {
      clearTimeout(captureSaveRef.current);
      captureSaveRef.current = null;
    }
    if (isActiveRef.current) await persistActiveWorkout(buildSnapshotRef.current());
  }, []);

  const startWorkout = useCallback((id: string, name: string, exs: ActiveWorkoutExercise[], startMeta?: StartMeta) => {
    const { warmup: startWarmup, ...owner } = startMeta ?? { ownerId: null, isGuestSession: false };
    const meta: WorkoutOwnerMeta = owner;
    const now = Date.now();
    startTimeRef.current = now;
    pausedElapsedRef.current = 0;
    sessionIdRef.current = `w-${now}`;
    // An older session that was never resumed leaves no typed numbers or rest to this one.
    workoutCardStore.clear();
    // Fresh session: don't inherit a prior session's half-set or its typed-but-unlogged
    // numbers. The screen clears its own copies in load(); this is the persisted side.
    captureRef.current = null;
    metaRef.current = meta;
    setRoutineId(id);
    setRoutineName(name);
    setExercises(exs);
    setWarmup(startWarmup ?? null);
    setExerciseStarted(exs.map(() => false));
    setExerciseFinished(exs.map(() => false));
    setCurrentIdx(0);
    setElapsed(0);
    setIsPaused(false);
    setIsActive(true);
    // Every entry point (routine card, today's pick, freestyle, resume from
    // history) funnels through here, so this is the one honest "a session
    // began" signal.
    const source = consumeWorkoutSource();
    const recommendation = consumeRecommendationStart(source, id, meta?.ownerId ?? null);
    if (recommendation && !meta?.isGuestSession) void recordRecommendationVisit(supabase, recommendation, 'started');
    track('workout_started', {
      exercise_count: exs.length,
      is_guest: !!meta?.isGuestSession,
      from_routine: !!id,
      // Stamped by whichever surface pushed the workout route (today card,
      // routine card, start modal, program). 'unknown' when nothing did.
      source,
    });
    if (!meta?.isGuestSession) holdWorkoutPush();
  }, []);

  // Rebuild the WorkoutContext from a persisted snapshot. Restoring the timer
  // anchor (not `elapsed`) keeps the clock exact — time the app spent killed
  // counts as elapsed, same as a tab switch. The running-timer effect below
  // takes over from here when the session isn't paused.
  const hydrateFromSnapshot = useCallback((snap: ActiveWorkoutSnapshot) => {
    // "Session survived an app kill": the resume prompt and the silent
    // cold-open restore both land here, so this fires once per restore.
    track('workout_restored', {
      exercise_count: snap.exercises.length,
      completed_sets: snap.exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0),
      was_paused: snap.isPaused,
      is_guest: snap.isGuestSession,
      gap_seconds: Math.max(0, Math.round((Date.now() - snap.savedAt) / 1000)),
    });
    startTimeRef.current = snap.startTimeEpochMs;
    pausedElapsedRef.current = snap.pausedElapsedSeconds;
    sessionIdRef.current = snapshotSessionId(snap);
    // A set logged from the Lock Screen card writes a snapshot before the workout
    // screen opens: keep the typed numbers in it.
    captureRef.current = snap.capture ?? null;
    metaRef.current = { ownerId: snap.ownerId, isGuestSession: snap.isGuestSession, dayWorkout: snap.dayWorkout ?? null };
    setRoutineId(snap.routineId);
    setRoutineName(snap.routineName);
    setExercises(snap.exercises);
    setWarmup(snap.warmup ?? null);
    setExerciseStarted(snap.exerciseStarted);
    setExerciseFinished(snap.exerciseFinished);
    setCurrentIdx(snap.currentIdx);
    setIsPaused(snap.isPaused);
    setElapsed(snap.isPaused
      ? snap.pausedElapsedSeconds
      : Math.floor((Date.now() - snap.startTimeEpochMs) / 1000));
    setIsActive(true);
  }, []);

  const finishWorkout = useCallback(() => {
    setIsActive(false);
    setIsPaused(false);
    setRoutineId(null);
    setRoutineName('');
    setElapsed(0);
    setExercises([]);
    setWarmup(null);
    setExerciseStarted([]);
    setExerciseFinished([]);
    setCurrentIdx(0);
    if (timerRef.current) clearInterval(timerRef.current);
    // Drop the crash-recovery snapshot — this session is done (saved or cancelled).
    clearActiveWorkout();
  }, []);

  const updateExercises = useCallback((
    input:
      | ActiveWorkoutExercise[]
      | ((prev: ActiveWorkoutExercise[]) => ActiveWorkoutExercise[])
  ) => setExercises(input), []);

  const pauseWorkout = useCallback(() => {
    pausedElapsedRef.current = Math.floor((Date.now() - startTimeRef.current) / 1000);
    track('workout_paused', { elapsed_seconds: pausedElapsedRef.current });
    setIsPaused(true);
  }, []);

  const resumeWorkout = useCallback(() => {
    track('workout_resumed', { elapsed_seconds: pausedElapsedRef.current });
    startTimeRef.current = Date.now() - pausedElapsedRef.current * 1000;
    setIsPaused(false);
  }, []);

  const togglePause = useCallback(() => {
    if (isPaused) {
      resumeWorkout();
    } else {
      pauseWorkout();
    }
  }, [isPaused, pauseWorkout, resumeWorkout]);

  // Build a crash-recovery snapshot from current state + the timer refs.
  // Recreated whenever a persisted field changes, which retriggers the
  // debounced auto-persist effect below. Reads `routineId` as the resume route
  // param (it equals the workout screen's `[id]`: a routine id or 'new').
  const buildSnapshot = useCallback((): ActiveWorkoutSnapshot => ({
    schema: 1,
    ownerId: metaRef.current.ownerId,
    isGuestSession: metaRef.current.isGuestSession,
    dayWorkout: metaRef.current.dayWorkout ?? null,
    workoutScreenId: routineId ?? 'new',
    routineId,
    routineName,
    warmup,
    exercises,
    exerciseStarted,
    exerciseFinished,
    currentIdx,
    startTimeEpochMs: startTimeRef.current,
    isPaused,
    pausedElapsedSeconds: pausedElapsedRef.current,
    sessionId: sessionIdRef.current,
    capture: captureRef.current,
    savedAt: Date.now(),
  }), [routineId, routineName, warmup, exercises, exerciseStarted, exerciseFinished, currentIdx, isPaused]);

  // Always keep a ref to the latest snapshot builder so the once-mounted
  // AppState listener can persist current state without re-subscribing.
  const timerAnchor = useCallback(() => ({
    sessionId: sessionIdRef.current,
    startMs: startTimeRef.current,
    pausedElapsed: isPausedRef.current ? pausedElapsedRef.current : null,
  }), []);
  const isDayWorkout = useCallback(() => !!metaRef.current.dayWorkout, []);
  const buildSnapshotRef = useRef(buildSnapshot);
  buildSnapshotRef.current = buildSnapshot;
  const isPausedRef = useRef(isPaused);
  isPausedRef.current = isPaused;
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;

  // Debounced auto-persist while a workout is active. Fires ~800ms after the
  // last change to any logged field (sets, flags, current exercise, pause).
  // The elapsed time is not in it: the timer anchor carries it.
  useEffect(() => {
    if (!isActive) return;
    const t = setTimeout(() => persistActiveWorkout(buildSnapshot()), 800);
    return () => clearTimeout(t);
  }, [isActive, buildSnapshot]);

  // Kill-safety save: persist immediately when the app backgrounds, before the
  // OS can reclaim it. This is the write that survives a swipe-away mid-set.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if ((state === 'background' || state === 'inactive') && isActiveRef.current) {
        persistActiveWorkout(buildSnapshotRef.current());
      }
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (isActive && !isPaused) {
      timerRef.current = setInterval(() => {
        setElapsed(Math.floor((Date.now() - startTimeRef.current) / 1000));
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [isActive, isPaused]);

  const value = useMemo(() => ({
    isActive, isPaused, routineId, routineName, elapsedClock, exercises, warmup, setWarmup,
    exerciseStarted, exerciseFinished, setExerciseStarted, setExerciseFinished,
    currentIdx, setCurrentIdx,
    startWorkout, finishWorkout, isDayWorkout, hydrateFromSnapshot, setCaptureState, flushCapture, timerAnchor, updateExercises,
    pauseWorkout, resumeWorkout, togglePause,
  }), [
    isActive, isPaused, routineId, routineName, elapsedClock, exercises, warmup, setWarmup,
    exerciseStarted, exerciseFinished, currentIdx,
    startWorkout, finishWorkout, isDayWorkout, hydrateFromSnapshot, setCaptureState, flushCapture, timerAnchor, updateExercises,
    pauseWorkout, resumeWorkout, togglePause,
  ]);

  return (
    <WorkoutContext.Provider value={value}>
      {children}
    </WorkoutContext.Provider>
  );
}

export function useWorkout() {
  return useContext(WorkoutContext);
}
