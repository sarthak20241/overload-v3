/**
 * Crash-safe persistence for the *active* workout.
 *
 * The active session in `hooks/useWorkout.tsx` lives in React memory, so a
 * crash, OS-kill, or accidental swipe-away mid-set used to lose the whole
 * workout — independent of network. This stores a single snapshot of that
 * session to AsyncStorage so it can be resumed on the next launch.
 *
 * Same pattern as `lib/guestStore.ts`: module-scoped in-memory value plus a
 * `void persist()` after each mutation, hydrated once at boot. There is only
 * ever one active workout, so this is a single object (not a list) and uses a
 * single AsyncStorage key. Nothing here touches Supabase.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ActiveWorkoutExercise } from '@/lib/types';
import type { WarmupState } from '@/lib/warmup';

const ACTIVE_WORKOUT_KEY = 'active_workout_v1';
const SCHEMA_VERSION = 1 as const;

/**
 * A hand-typed set of logger inputs, banked under its exercise's id while some
 * other exercise borrows the shared input fields (the screen's `inputDraftsRef`).
 *
 * Only the axes an exercise's metric type actually renders are banked, so a
 * weight_reps exercise never carries a stray duration and a treadmill never
 * carries a stray resistance. Every non-weight field is optional for that reason
 * AND so snapshots written before they existed stay valid — same additive rule as
 * ActiveWorkoutCapture below.
 */
export interface InputDraft {
  weight: string;
  reps: string;
  /** 'm:ss' as typed. Present only for exercises whose metric type times a set. */
  duration?: string;
  /**
   * Seconds behind `duration` when the inline stopwatch was in play. Restored as
   * the stopwatch's base (paused), so ▶ resumes from it rather than from zero.
   */
  stopwatchSeconds?: number;
  /** As typed, in the capture's `inputUnits.distance` (km when absent). */
  distance?: string;
  /** Machine level as typed. */
  resistance?: string;
}

/**
 * Transient capture state that lives in the workout SCREEN (not the context), so
 * it would otherwise be lost on an OS-kill mid-set — or on the far more ordinary
 * unmount of minimizing the workout and reopening it from the mini bar. Optional
 * + additive, so old snapshots without it stay valid (no schema bump); the fields
 * added after the first release are individually optional for the same reason.
 */
export interface ActiveWorkoutCapture {
  /** Mid-unilateral "L+R": the first side logged but not yet committed to a set. */
  pendingFirst: { side: 'left' | 'right'; weight_kg: number; reps: number; rpe: number | null } | null;
  sideEntering: 'left' | 'right';
  firstSide: 'left' | 'right';
  /** Whether the open exercise is being logged one-side-at-a-time. */
  activeUnilateral: boolean;
  /** Inline duration stopwatch elapsed for the open set (restored paused — dead
   * time while killed isn't training time). 0 when unused. */
  stopwatchSeconds: number;
  /**
   * Hand-typed inputs banked per exercise id (the screen's `inputDraftsRef`) — a
   * number the user entered on an exercise they then navigated away from, without
   * logging it.
   */
  inputDrafts?: Record<string, InputDraft>;
  /** The units the weight and distance texts here were typed in. Absent on older snapshots: kg and km. */
  inputUnits?: { lift: 'kg' | 'lbs'; distance: 'km' | 'mi' };
  /**
   * The shared logger's live values for the open exercise. Duration rides
   * `stopwatchSeconds` above when the inline timer was used; `inputDuration` covers
   * the manual mm:ss field, which leaves the stopwatch at zero.
   */
  inputWeight?: string;
  inputReps?: string;
  inputDuration?: string;
  inputDistance?: string;
  inputResistance?: string;
  /**
   * Which exercise the live weight/reps above were TYPED for (`editedForExRef`),
   * or null when they're an auto-seeded value. Only a typed value is worth
   * restoring; a seeded one recomputes on arrival, which keeps late-resolving
   * previous performance in play.
   */
  editedForExId?: string | null;
  /** The effort score they picked on the finish sheet before going back to the workout. Absent: none picked. */
  effort?: number;
}

export interface ActiveWorkoutSnapshot {
  schema: typeof SCHEMA_VERSION;
  /** Clerk user id at start, or null for a guest session. */
  ownerId: string | null;
  /** Which save path this session is on (guest store vs Supabase). */
  isGuestSession: boolean;
  /** The day, when the session is a day's own workout from Drona (lib/dayWorkout). Optional: older snapshots lack it. */
  dayWorkout?: string | null;
  /** The `[id]` route param the workout opened with ('new' or a routine id). */
  workoutScreenId: string;
  routineId: string | null;
  routineName: string;
  /** The warm-up block (lib/warmup). Beside the exercises, never one of them. Optional: older snapshots lack it. */
  warmup?: WarmupState | null;
  exercises: ActiveWorkoutExercise[];
  exerciseStarted: boolean[];
  exerciseFinished: boolean[];
  currentIdx: number;
  /**
   * The timer anchor: `startTimeRef.current` (absolute epoch ms). Elapsed is
   * always recomputed as `Date.now() - startTimeEpochMs`, so restoring this one
   * value restores the timer exactly — time spent killed counts as elapsed,
   * matching how the timer already behaves across a tab switch.
   */
  startTimeEpochMs: number;
  isPaused: boolean;
  /** `pausedElapsedRef.current` — frozen elapsed seconds while paused. */
  pausedElapsedSeconds: number;
  /** Names the session for its Lock Screen card. Optional: older snapshots lack it. */
  sessionId?: string;
  /** Transient per-set capture state from the workout screen (see above). */
  capture?: ActiveWorkoutCapture | null;
  /** When this snapshot was written (epoch ms), for debugging/staleness. */
  savedAt: number;
}

let _snapshot: ActiveWorkoutSnapshot | null = null;

async function persist() {
  try {
    if (_snapshot) {
      await AsyncStorage.setItem(ACTIVE_WORKOUT_KEY, JSON.stringify(_snapshot));
    } else {
      await AsyncStorage.removeItem(ACTIVE_WORKOUT_KEY);
    }
  } catch {
    // Persistence failures shouldn't break the in-memory flow.
  }
}

/** Save (overwrite) the current active-workout snapshot. */
export function persistActiveWorkout(snap: ActiveWorkoutSnapshot): Promise<void> {
  _snapshot = snap;
  return persist();
}

/** The session's id; an older snapshot takes it from its start. */
export function snapshotSessionId(snap: ActiveWorkoutSnapshot): string {
  return snap.sessionId || `w-${snap.startTimeEpochMs}`;
}

const _onCleared = new Set<() => void>();
/** Hear when a session ends, however it ended: saved, discarded, or thrown away at launch. */
export function onActiveWorkoutCleared(cb: () => void): () => void {
  _onCleared.add(cb);
  return () => { _onCleared.delete(cb); };
}

/** Drop the snapshot — call when a workout is finished or cancelled. */
export function clearActiveWorkout() {
  _snapshot = null;
  _onCleared.forEach((cb) => cb());
  void persist();
}

/** The last-known active-workout snapshot, or null when there's nothing to resume. */
export function getActiveWorkoutSnapshot(): ActiveWorkoutSnapshot | null {
  return _snapshot;
}

// One-shot guard so the resume restore applies a given snapshot's transient
// capture AT MOST once — a workout-screen re-mount during the same session (tab
// switch, mini-bar re-entry) must not re-stomp a half-set the user has moved past.
let _resumeConsumedAt: number | null = null;
/**
 * Read a snapshot's transient capture for resume, at most once per snapshot
 * (keyed on `savedAt`). Returns null if there's no capture or this snapshot's
 * capture was already consumed.
 */
export function takeResumeCapture(snap: ActiveWorkoutSnapshot): ActiveWorkoutCapture | null {
  if (!snap.capture) return null;
  if (snap.savedAt === _resumeConsumedAt) return null;
  _resumeConsumedAt = snap.savedAt;
  return snap.capture;
}

// Hydrate the snapshot from AsyncStorage. Call once at app boot before the
// WorkoutProvider mounts. Idempotent — safe to call multiple times.
let _hydrated = false;
let _hydratePromise: Promise<void> | null = null;
export function hydrateActiveWorkout(): Promise<void> {
  if (_hydrated) return Promise.resolve();
  if (_hydratePromise) return _hydratePromise;
  _hydratePromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(ACTIVE_WORKOUT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as ActiveWorkoutSnapshot;
        // Discard anything from a different schema or shape rather than risk a
        // malformed resume — a lost draft is recoverable, a crash on launch is
        // not. Only adopt disk state if nothing newer was written in memory
        // first (defensive against any pre-hydration write race).
        const valid =
          parsed?.schema === SCHEMA_VERSION &&
          Array.isArray(parsed.exercises) &&
          parsed.exercises.every((ex: any) => ex && Array.isArray(ex.sets)) &&
          Array.isArray(parsed.exerciseStarted) &&
          Array.isArray(parsed.exerciseFinished) &&
          typeof parsed.startTimeEpochMs === 'number' &&
          Number.isFinite(parsed.startTimeEpochMs) &&
          typeof parsed.currentIdx === 'number';
        if (valid && _snapshot === null) {
          _snapshot = parsed;
        } else if (!valid) {
          await AsyncStorage.removeItem(ACTIVE_WORKOUT_KEY);
        }
      }
    } catch {
      // First launch / corrupt data → nothing to resume.
    } finally {
      _hydrated = true;
    }
  })();
  return _hydratePromise;
}
