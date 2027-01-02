import { useTheme } from '@/hooks/useTheme';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRouter } from 'expo-router';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { useWorkout } from '@/hooks/useWorkout';
import { useClerkUser } from '@/hooks/useClerkUser';
import { Colors } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { card } from '@/lib/glance';
import { openedFromLiveCard } from '@/lib/widgetLinks';
import { workoutCardStore } from '@/lib/workoutCardStore';
import { loggerFrom } from '@/lib/workoutAlone';
import {
  getActiveWorkoutSnapshot,
  clearActiveWorkout,
  snapshotSessionId,
  type ActiveWorkoutSnapshot,
} from '@/lib/activeWorkoutPersistence';
import { tr } from '@/lib/i18n';

// Whether the question is on screen, for the dashboard: its guide shows once in
// a lifetime, so it must not start under this.
let asking = false;
const listeners = new Set<() => void>();
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
const readAsking = () => asking;
function setAsking(on: boolean) {
  if (asking === on) return;
  asking = on;
  for (const l of [...listeners]) l();
}
export const useResumeAsking = () => useSyncExternalStore(subscribe, readAsking, readAsking);

/**
 * Offers to resume a workout that was interrupted by a crash, OS-kill, or
 * swipe-away. The snapshot is hydrated at boot (app/_layout.tsx); this reads it
 * once on entering the app and prompts when there's no live session. A snapshot
 * left behind by a different (now signed-out) account is dropped rather than
 * offered, so one user never resumes another's session.
 *
 * Mounted once in app/(app)/_layout.tsx, which only renders after Clerk has
 * loaded, so the owner comparison below sees a stable user id.
 */
export function ResumeWorkoutPrompt() {
  const { C } = useTheme();
  const router = useRouter();
  const workout = useWorkout();
  const { user } = useClerkUser();
  const [snap, setSnap] = useState<ActiveWorkoutSnapshot | null>(null);
  const evaluated = useRef(false);
  const live = useRef({ workout, ownerId: user?.id ?? null });
  live.current = { workout, ownerId: user?.id ?? null };

  const takeUp = (saved: ActiveWorkoutSnapshot) => {
    const typed = loggerFrom(saved);
    if (typed) workoutCardStore.setLogger(typed);
    live.current.workout.hydrateFromSnapshot(saved);
    setSnap(null);
  };
  const pressedFor = (saved: ActiveWorkoutSnapshot) => card.pending().some((a) => a.sessionId === snapshotSessionId(saved));

  // The question is open, or was closed with no answer, and they press a button on the
  // workout's card: that is a yes. WorkoutGlance then does the press.
  useEffect(() => card.onAction(() => {
    const saved = getActiveWorkoutSnapshot();
    if (!saved || live.current.workout.isActive || saved.ownerId !== live.current.ownerId) return;
    if (pressedFor(saved)) takeUp(saved);
  }), []);

  useEffect(() => {
    if (evaluated.current) return;
    evaluated.current = true;
    const saved = getActiveWorkoutSnapshot();
    if (!saved || workout.isActive) return;
    if (saved.ownerId !== (user?.id ?? null)) {
      // Belongs to a different account — don't leak it into this session.
      clearActiveWorkout();
      return;
    }
    // They came from the workout's own card on the Lock Screen: a button there
    // started the app, or a tap opened it. That is a yes, so no question.
    if (pressedFor(saved) || openedFromLiveCard()) {
      takeUp(saved);
      return;
    }
    track('workout_resume_prompted', {
      exercise_count: saved.exercises.length,
      completed_sets: saved.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.completed).length, 0),
      gap_seconds: Math.max(0, Math.round((Date.now() - saved.savedAt) / 1000)),
      is_guest: saved.isGuestSession,
    });
    setSnap(saved);
  }, []);

  const open = !!snap;
  useEffect(() => {
    setAsking(open);
    return () => setAsking(false);
  }, [open]);

  if (!snap) return null;

  const exerciseCount = snap.exercises.length;
  const setCount = snap.exercises.reduce(
    (n, ex) => n + ex.sets.filter((s) => s.completed).length,
    0,
  );
  const label =
    snap.routineName && snap.routineName !== 'New Workout'
      ? snap.routineName
      : tr('your workout');

  const resume = () => {
    workout.hydrateFromSnapshot(snap);
    setSnap(null);
    router.push(`/workout/${snap.workoutScreenId}` as any);
  };

  const discard = () => {
    // The third discard path (next to cancel and switched_routine): same event
    // name so every abandonment shows in one funnel.
    track('workout_discarded', {
      reason: 'resume_prompt',
      duration_seconds: snap.pausedElapsedSeconds,
      exercise_count: exerciseCount,
      completed_sets: setCount,
    });
    clearActiveWorkout();
    setSnap(null);
  };

  return (
    <ThemedAlert
      visible={!!snap}
      icon="rotate-ccw"
      iconColor={C.primary}
      title={tr('Resume your workout?')}
      message={tr('Looks like {label} is still going. Everything you logged is saved.', { label })}
      stats={[
        { label: tr('Sets logged'), value: String(setCount) },
        { label: tr('Exercises'), value: String(exerciseCount) },
      ]}
      buttons={[
        { text: tr('Discard'), style: 'destructive', onPress: discard },
        { text: tr('Resume'), style: 'primary', onPress: resume },
      ]}
      onClose={() => setSnap(null)}
    />
  );
}
