import { HeroWash } from '@/components/ui/HeroWash';
import { keyboardCover } from '@/hooks/keyboardCover';
import { PageSheet } from '@/components/ui/PageSheet';
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  View, Text, TouchableOpacity, TextInput, ScrollView, FlatList,
  StyleSheet, Pressable, BackHandler,
  Keyboard, Platform, useWindowDimensions, AppState,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { Icon } from '@/components/ui/Icon';
import Animated, {
  FadeIn, FadeOut, FadeInDown, ZoomIn, SlideInRight, SlideInLeft, Easing,
  useSharedValue, useAnimatedStyle, withTiming, withRepeat, withSpring, runOnJS,
} from 'react-native-reanimated';
import { Gesture, GestureDetector, ScrollView as GHScrollView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, FontSize, FontWeight, Spacing, Shadow, colorWithAlpha } from '@/constants/theme';
import { track } from '@/lib/analytics';
import { useTheme } from '@/hooks/useTheme';
import { readPreferences, usePreferences, REST_BETWEEN_SIDES_SECONDS } from '@/hooks/usePreferences';
import { useWorkout } from '@/hooks/useWorkout';
import { isSupabaseConfigured, useSupabaseClient } from '@/lib/supabase';
import { findGuestRoutine, addGuestWorkout, addGuestRoutine, getGuestRoutines, updateGuestRoutine, getPreviousPerformance, getPreviousPerformanceForExerciseName, getGuestAllTimeBestWeight } from '@/lib/guestStore';
import { getActiveWorkoutSnapshot, clearActiveWorkout, takeResumeCapture, type ActiveWorkoutCapture, type InputDraft } from '@/lib/activeWorkoutPersistence';
import { findCatalogExerciseByName, resolveExerciseRow } from '@/lib/exerciseResolve';
import { enqueueWorkout, newClientId, type PendingWorkout } from '@/lib/syncQueue';
import { takeCardioStart } from '@/lib/cardioLog';
import { clearDayWorkoutStart, peekDayWorkoutStart } from '@/lib/dayWorkout';
import { applySessionSwaps, canSwapLive, clearSessionSwaps, peekSessionSwaps, swapLiveSlot } from '@/lib/sessionSwaps';
import { useSwapCatalog, type SwapCatalogRow } from '@/hooks/useSwapCatalog';
import type { SwapTier } from '@/lib/exerciseSwaps';
import { ExerciseSwapSheet } from '@/components/workout/ExerciseSwapSheet';
import { ExerciseClipThumb, FormLinkMark, openExerciseDetails } from '@/components/exercises/ExerciseClip';
import { ExercisePillStrip, type ExercisePillStripHandle } from '@/components/workout/ExercisePillStrip';
import { moveExercise } from '@/lib/exerciseOrder';
import { enqueueRoutine, applyRoutineToCache, type PendingRoutine } from '@/lib/routineQueue';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { getLocalPreviousPerformance, getLocalAllTimeBestWeight } from '@/lib/previousPerformance';
import {
  exerciseNoteKey,
  hydrateExerciseNotes,
  getAllExerciseNotes,
  setExerciseNote,
  attachExerciseNoteId,
  flushExerciseNotes,
  refreshExerciseNotesFromServer,
} from '@/lib/exerciseNotes';
import { useServerGuide, useSpotlightComplete, useSpotlightTarget, useSpotlightTour } from '@/components/spotlight/SpotlightProvider';
import { useSync } from '@/components/SyncProvider';
import type { ActiveWorkoutExercise, ActiveSet, SetType } from '@/lib/types';
import { groupWithPartners, dissolveGroupAt, nextSupersetStep, normalizeSupersetGroups } from '@/lib/supersets';
import { widgetWorkoutDone, type CardAction } from '@/lib/glance';
import { workoutCardStore } from '@/lib/workoutCardStore';
import { dueSetKey, restAddedSeconds, startNextExercise } from '@/lib/workoutGlance';
import { SetTypeBadge, countsAsWorkingSet } from '@/components/workout/SetTypeBadge';
import { SetTypeSheet } from '@/components/workout/SetTypeSheet';
import { SupersetSheet } from '@/components/workout/SupersetSheet';
import { RpePickerSheet } from '@/components/workout/RpePickerSheet';
import { StartTimeEditor } from '@/components/workout/StartTimeEditor';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { useToast } from '@/components/ui/Toast';
import { openMusicApp } from '@/lib/musicLinks';
import { startRestEndCue, endRestEndCue } from '@/lib/restCue';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { haptics } from '@/lib/haptics';
import { askForReview, noteWorkoutSaved } from '@/lib/storeReview';
import { hasSavedPr } from '@/lib/reviewPrompt';
import { roundVolume, abbreviateNumber, formatDuration, parseDuration } from '@/lib/format';
import { useUnits } from '@/hooks/useBasicInfo';
import { UnitSwitch } from '@/components/ui/UnitSwitch';
import {
  distanceNum, distanceTextIn, liftInput, liftTextIn, loadableKg, parseDistance, parseLift, stepLift, typedNumber, weightIn, weightNum, weightText,
  type DistanceUnit, type WeightUnit,
} from '@/lib/unitPrefs';
import { fitNumber } from '@/lib/fitNumber';
import { draftsInUnits, knownDistances, knownWeights, type InputUnits } from '@/lib/workoutUnits';
import { metricTypeOf, metricTypeDef, usesReps } from '@/lib/exercises';
import {
  nextSetInputs,
  readRoutineTargets,
  slotTargetLabel,
  targetColumns,
  targetsFor,
  withoutTargetColumns,
  writeWithTargetFallback,
  type RoutineTargets,
} from '@/lib/routineTargets';
import { setVolumeKg } from '@/lib/sets';
import { handWeightHint, weightsHeld } from '@/supabase/functions/_shared/handWeights';
import type { ExerciseDef, MetricAxis } from '@/lib/exercises';
import { ExercisePickerSheet, type CustomExerciseDetails } from '@/components/routines/ExercisePickerSheet';
import { ShareSheet } from '@/components/share/ShareSheet';
import { RecapShareCard } from '@/components/share/RecapShareCard';
import { isShareAvailable } from '@/lib/share/captureAndShare';
import { WorkoutSettingsSheet } from '@/components/workout/WorkoutSettingsSheet';
import { WarmupBlock } from '@/components/workout/WarmupBlock';
import { newWarmup, tickMove, warmupMovesToSave, warmupToSave, type WarmupState } from '@/lib/warmup';
import { warmupDone, warmupSkipped, warmupStoreRead, yogaOnToday } from '@/lib/warmupStore';
import { AICoachModal } from '@/components/ai/AICoachModal';
import { buildWorkoutCoachContext, type WorkoutCoachContext } from '@/lib/workoutCoach';
import {
  planCoachWorkoutEdit,
  type CoachEditApplyResult,
  type CoachWorkoutEditOp,
} from '@/lib/workoutCoachEdit';
import { DronaMark } from '@/components/coach/DronaMark';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { SheetHandle } from '@/components/ui/SheetHandle';

// Paused-state colour now lives in Colors.paused (constants/theme.ts).

// Letters past which the exercise name drops one text size, so a long name is
// still about two lines. It wraps in full at either size.
const LONG_EXERCISE_NAME = 34;

// The - and + beside an open value in the active set row, and the room both take.
const MINI_STEP_W = 28;
const MINI_STEP_GAP = 4;
const MINI_STEPS_W = 2 * (MINI_STEP_W + MINI_STEP_GAP);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Does this exercise belong in the saved workout?
 *
 * Normally that means it has at least one completed set — an exercise you
 * opened and walked away from isn't part of the record. A session note is the
 * exception: "shoulders felt sore so I skipped this" is exactly the kind of
 * thing worth reading back later, and it only exists because the user typed it.
 * So a note keeps the exercise (with zero sets) in the workout, contributing
 * nothing to volume, set count, or XP, purely so history has something to hang
 * the note off. History renders these note-only rows without pills or a best.
 */
const keepInSavedWorkout = (e: ActiveWorkoutExercise): boolean =>
  e.sets.some((s) => s.completed) || !!e.sessionNote?.trim();

/** The targets a session slot hands to a routine row: only the keys that are
 *  set, and only for the axes the exercise logs. */
function sessionTargets(ex: ActiveWorkoutExercise): Partial<RoutineTargets> {
  return targetColumns(targetsFor(ex.exercise.metric_type, {
    target_duration_seconds: ex.targetDurationSeconds,
    target_distance_m: ex.targetDistanceM,
  }));
}

/**
 * The per-set target after "3 sets" in the exercise header: " × 0:45" for a
 * timed slot with a target, " × 8-12 reps" for a rep slot, and nothing for a
 * timed slot without one (its stored 8-12 reps is only the table default).
 */
function headerTarget(ex: ActiveWorkoutExercise, unit: DistanceUnit): string {
  const target = slotTargetLabel(ex.exercise.metric_type, {
    target_duration_seconds: ex.targetDurationSeconds ?? null,
    target_distance_m: ex.targetDistanceM ?? null,
  }, unit);
  if (target) return ` × ${target}`;
  if (!usesReps(ex.exercise.metric_type)) return '';
  return ` × ${ex.repsMin === ex.repsMax ? ex.repsMin : `${ex.repsMin}-${ex.repsMax}`} reps`;
}

// The member the pager WILL hop to after the current set on `fromIdx` is logged —
// for a predictive "up next" cue in the banner. Mirrors nextSupersetStep but
// simulates the current set as already logged (done(fromIdx)+1), so "up next" on a
// pair shows the OTHER member, and the round-closing set shows the next round's
// first member. Returns null when fromIdx isn't in a 2+ group or the group finishes
// on this set (nothing to hop to).
function predictNextMember(exs: ActiveWorkoutExercise[], fromIdx: number, finished: boolean[]): number | null {
  const g = exs[fromIdx]?.supersetGroup;
  if (g == null) return null;
  const members = exs.map((e, i) => (e.supersetGroup === g ? i : -1)).filter((i) => i >= 0);
  if (members.length < 2) return null;
  const doneSim = (i: number) => exs[i].sets.filter((s) => s.completed).length + (i === fromIdx ? 1 : 0);
  const target = (i: number) => exs[i].targetSets ?? 0;
  const rotation = members.filter((i) => doneSim(i) < target(i) && !finished[i]);
  if (rotation.length === 0) return null;
  const minDone = Math.min(...rotation.map(doneSim));
  return rotation.find((i) => doneSim(i) === minDone) ?? rotation[0];
}

function fmt(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Post-save offer to bring the source routine in line with what the session
// actually contained (exercises added or removed mid-workout). Built by
// buildDbRoutineSyncOffer / buildGuestRoutineSyncOffer after the workout
// saves; applied by applyRoutineSync if the user accepts.
/**
 * One exercise the session added that the routine doesn't have yet.
 *
 * `exerciseId` is null while the session's copy is still on a temp id (a
 * mid-session add whose background reconcile hasn't landed). Resolving is
 * deferred to applyRoutineSync rather than excluding it here: mid-session adds
 * are the main thing this feature exists to catch, so dropping the unresolved
 * ones silently disabled the offer in exactly the common case.
 */
interface RoutineSyncAdd {
  def: ExerciseDef;
  exerciseId: string | null;
  sets: number;
  reps_min: number;
  reps_max: number;
  rest_seconds: number;
  order: number;
  /** Time / distance target the session slot carried (only the axes it logs). */
  targets: Partial<RoutineTargets>;
}

interface RoutineSyncOffer {
  mode: 'db' | 'guest';
  routineId: string;
  routineName: string;
  addedNames: string[];
  /**
   * Names to drop from the routine. Names rather than row PKs: the offer can be
   * built from the local cache, whose rows carry synthetic ids that match
   * nothing on the server. applyRoutineSync re-reads the real rows at write time
   * and maps these back to PKs.
   */
  removedNames: string[];
  /** mode 'db': exercises to append (ids resolved at write time). */
  added: RoutineSyncAdd[];
  /** mode 'guest': full replacement routine_exercises for the guest store. */
  guestExercises: any[] | null;
}

/**
 * Everything the recap share card needs, snapshotted at save time. The active
 * workout is cleared the moment we finish, so the card can't read from it.
 */
interface WorkoutRecap {
  name: string;
  startedAt: string;
  durationSeconds: number;
  totalVolumeKg: number;
  setCount: number;
  exerciseCount: number;
  counts: Record<string, number>;
  /** Drives which body silhouette the card draws; null falls back to male. */
  gender: string | null;
}

// Human copy for the routine sync prompt — reads like a coach suggestion, not
// a data diff. e.g. "You added Cable Fly this session. Want it in “Shoulder”
// for next time?"
function buildRoutineSyncMessage(offer: RoutineSyncOffer): string {
  const list = (names: string[]) =>
    names.length <= 1
      ? names[0] ?? ''
      : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const { routineName, addedNames, removedNames } = offer;
  if (addedNames.length > 0 && removedNames.length === 0) {
    return `You added ${list(addedNames)} this session. Want ${addedNames.length === 1 ? 'it' : 'them'} in “${routineName}” for next time?`;
  }
  if (removedNames.length > 0 && addedNames.length === 0) {
    return `You skipped ${list(removedNames)} this session. Take ${removedNames.length === 1 ? 'it' : 'them'} out of “${routineName}” too?`;
  }
  return `Make “${routineName}” match today's workout? We'll add ${list(addedNames)} and remove ${list(removedNames)}.`;
}

export default function ActiveWorkoutScreen() {
  const { C } = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width: winW, height: winH, fontScale } = useWindowDimensions();
  // One value column of the active set row, measured: all of them are the same width.
  const [valueColW, setValueColW] = useState(0);
  const workout = useWorkout();
  const { user, isLoaded: clerkLoaded } = useClerkUser();
  // Guests (no Clerk session) hit Supabase as the anon role, where RLS rejects
  // every write - route all their reads/writes to the local guest store.
  const isGuestSession = useIsGuestSession();
  const supabase = useSupabaseClient();
  const toast = useToast();
  const { flushNow } = useSync();
  const { prefs, ready: prefsReady, setPreference } = usePreferences();
  const [kbHeight, setKbHeight] = useState(0);

  // A different routine was requested while a session is already live. Every
  // "start workout" entry point does a bare router.push('/workout/<id>'), but
  // this screen renders from the workout context (not the route param), so
  // without this guard the picked routine is silently ignored and the old
  // session is shown under the new URL. Blank sessions carry routineId 'new',
  // so starting a routine over one still counts as a switch.
  const isSwitchAttempt =
    workout.isActive && workout.routineId != null && workout.routineId !== id;

  // Hold the spinner (rather than flashing the old session) until the switch
  // prompt below resolves.
  const [loading, setLoading] = useState(!workout.isActive || isSwitchAttempt);
  const [inputWeight, setInputWeight] = useState('0');
  const [inputReps, setInputReps] = useState('10');
  // Previous performance can resolve after an exercise is already on screen.
  // Track direct edits so that late data never replaces a value the user chose:
  // this holds the id of the exercise whose inputs were typed into, or null.
  // Keyed by exercise rather than index because the two come apart in both
  // directions — a superset reorder moves the SAME exercise to a new index (the
  // guard has to survive), and removing an exercise slides a DIFFERENT one under
  // an unchanged index (the guard must not carry over to it). markEdited() below
  // is how every input writes it; reconcile migrates it across the temp→real id
  // swap so late previous-performance data still can't overwrite a typed value.
  const editedForExRef = useRef<string | null>(null);
  // Every logger input below is ONE shared field, reused by whichever exercise is
  // open. Glancing at another exercise mid-rest therefore reseeds them for THAT
  // exercise, and a hand-typed value would be gone on the way back. Bank the typed
  // inputs under their exercise's id as we navigate away and hand them back on
  // return. Keyed by id, not index, so a superset reorder can't point a draft at
  // the wrong exercise. Only edited values are banked — anything auto-seeded is
  // recomputed on arrival, which keeps late-resolving history in play.
  const inputDraftsRef = useRef<Record<string, InputDraft>>({});
  // Weights are kept in kg and distances in metres; the boxes hold the number
  // in the person's own unit. This is the unit that text is in right now.
  const units = useUnits();
  const inputUnitsRef = useRef<InputUnits>({ lift: units.lift, distance: units.distance });
  // Phase A — non-weight/rep axes. inputDuration is "m:ss"; inputDistance is in units.distance.
  // Each is only rendered when the exercise's metric_type uses that axis.
  const [inputDuration, setInputDuration] = useState('0:00');
  const [inputDistance, setInputDistance] = useState('');
  const [inputResistance, setInputResistance] = useState('');
  // Inline stopwatch for duration exercises (gated on prefs.inlineTimerForDuration).
  // swElapsed is the live seconds; it's the source of truth for the logged set
  // while running, falling back to the typed inputDuration when stopped/manual.
  const [swElapsed, setSwElapsed] = useState(0);
  const [swRunning, setSwRunning] = useState(false);
  // Briefly true after logging a weight PR, to flash the celebration badge.
  const [prCelebrate, setPrCelebrate] = useState(false);
  // Which field in the active set row is "open" for adjustment. Null = the row
  // is a clean glance-and-confirm row; tapping a number opens that one field's
  // −/+ (and focuses it for optional typing), leaving the other a plain number.
  const [editField, setEditField] = useState<null | 'weight' | 'reps' | 'duration' | 'distance' | 'resistance' | 'rpe'>(null);
  // Phase B — the not-yet-logged set's type + intensity, and which set's badge
  // opened the Set Type sheet (-1 = the active set; >=0 = a done set's real index).
  const [activeSetType, setActiveSetType] = useState<SetType>('normal');
  const [inputRpe, setInputRpe] = useState<number | null>(null);
  const [setTypeSheetIdx, setSetTypeSheetIdx] = useState<number | null>(null);
  // Ad-hoc supersets: the partner-picker sheet (create / extend / break a group).
  const [showSupersetSheet, setShowSupersetSheet] = useState(false);
  // Swap the open exercise for a like-for-like one (lib/exerciseSwaps ranks
  // the list). Signed-in only: guests have no catalog with swap tags.
  const [showSwapSheet, setShowSwapSheet] = useState(false);
  const swapCatalog = useSwapCatalog(!isGuestSession, showSwapSheet);
  // Unilateral "L+R" (migration 0056/0059). The active set logs one side then the
  // other into ONE row. activeUnilateral persists across the exercise's sets (reset
  // on exercise change); firstSide is which side you log first (swappable via the ⇄);
  // sideEntering tracks which side the inputs currently hold; pendingFirst buffers the
  // first-logged side (its own weight/reps/rpe) between the two ✓ taps.
  const [activeUnilateral, setActiveUnilateral] = useState(false);
  const [firstSide, setFirstSide] = useState<'left' | 'right'>('left');
  const [sideEntering, setSideEntering] = useState<'left' | 'right'>('left');
  const [pendingFirst, setPendingFirst] = useState<{ side: 'left' | 'right'; weight_kg: number; reps: number; rpe: number | null } | null>(null);
  // When set, the rest timer counts toward this (shorter, inter-side) target
  // instead of the exercise's restSeconds. Cleared on a normal between-sets rest.
  const [restOverrideTarget, setRestOverrideTarget] = useState<number | null>(null);
  // Supersets: the pinned round-end rest target. Survives the pager auto-advancing
  // to the next round's first member (a normal rest isn't torn down on index change),
  // so the countdown/buzz stays correct even though currentEx hops. null = no group rest.
  const [restGroupTarget, setRestGroupTarget] = useState<number | null>(null);
  // Which superset group the pinned round rest belongs to. Lets the index-change
  // effect keep the rest while hopping WITHIN the group but tear it down the moment
  // the user navigates to a different group / a solo exercise.
  const [restGroupId, setRestGroupId] = useState<number | null>(null);
  const [showRpeSheet, setShowRpeSheet] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAddExercise, setShowAddExercise] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [exerciseTimer, setExerciseTimer] = useState(0);
  const [restTimer, setRestTimer] = useState(0);
  // True from the moment a set is logged until the user either logs the next
  // set or taps "Skip rest". Drives the dedicated rest card so rest can be
  // ended without being forced to log a set just to clear the timer.
  const [isResting, setIsResting] = useState(false);
  // Per-exercise started/finished flags and the open exercise index live in
  // the workout context so they persist when this screen unmounts on tab
  // switches (previously local state, which reset completed exercises back to
  // grey and snapped the view back to the first exercise on return).
  const { exerciseStarted, exerciseFinished, setExerciseStarted, setExerciseFinished, currentIdx, setCurrentIdx } = workout;
  // Alert states
  const [showCancelAlert, setShowCancelAlert] = useState(false);
  const [showNoSetsAlert, setShowNoSetsAlert] = useState(false);
  const [showErrorAlert, setShowErrorAlert] = useState('');
  const finishingRef = useRef(false);
  // Prompt shown when a second routine is requested mid-session (see
  // isSwitchAttempt). `reloadKey` bumps to re-run the load effect after the user
  // discards the current session, so the requested routine loads in place.
  const [showSwitchAlert, setShowSwitchAlert] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [finishSetCount, setFinishSetCount] = useState(0);
  // Save Workout sheet for routine and blank workouts with logged sets.
  // Lets the user set the title, backdate the start, add notes, see a summary,
  // review with Coach, and (blank workouts only) save the session as a routine.
  const [showFinishSheet, setShowFinishSheet] = useState(false);
  // Bumped on every open. The sheet's text inputs are uncontrolled and
  // useSheetSlide holds `mounted` true through the ~200ms slide-out, so
  // reopening inside that window would not remount them and their defaultValue
  // would not reapply — the fields would still show the last open's text.
  // Keying them on this forces the fresh mount that defaultValue relies on.
  const [finishOpenId, setFinishOpenId] = useState(0);
  const [finishName, setFinishName] = useState('');
  // Workout-level reflection, written only at finish (saved to workouts.notes,
  // shown in history). Local to the sheet — there is no mid-session session
  // note anymore; the only in-workout note is the per-exercise sticky note.
  const [finishNotes, setFinishNotes] = useState('');
  const [saveAsRoutine, setSaveAsRoutine] = useState(false);
  const [routineNameInput, setRoutineNameInput] = useState('');
  // Phase B.5 — editable start (backdating) shown in the save sheet. Defaults to
  // start = now - elapsed when the sheet opens.
  const [finishStartedAt, setFinishStartedAt] = useState<Date>(() => new Date());
  // Post-save offer to sync the source routine when the session's exercise
  // list deviated from it. Non-null renders the "Update Routine?" alert;
  // navigation to history is deferred until the user answers.
  const [routineSync, setRoutineSync] = useState<RoutineSyncOffer | null>(null);
  // Recap of the session we just saved, shown as a share card before we leave
  // for history. Built while the active workout is still populated (finishWorkout
  // clears it), parked in a ref so the routine-sync answer can pick it up after.
  const pendingRecapRef = useRef<WorkoutRecap | null>(null);
  const [shareRecap, setShareRecap] = useState<WorkoutRecap | null>(null);
  // Whether the session just saved earned a store rating ask (lib/storeReview).
  // Asked only after the share card is gone, never on top of it.
  const reviewDueRef = useRef<Promise<boolean> | null>(null);
  // Whether the workout as saved holds a PR (hasSavedPr), set at save time
  // because finishWorkout() empties the exercises before the review ask runs.
  const savedPrRef = useRef(false);
  // PRs hit this session, reported on workout_completed. Screen-local: the
  // screen unmounts after a finish, so it resets with the next session.
  const prCountRef = useRef(0);

  // Keep the screen awake during a workout when the user has opted in. Tied to
  // this screen's lifetime: activates on mount (or when the pref flips on) and
  // always releases the lock on unmount / when the pref is turned off.
  useEffect(() => {
    if (!prefs.keepAwake) return;
    activateKeepAwakeAsync('workout');
    return () => { deactivateKeepAwake('workout'); };
  }, [prefs.keepAwake]);
  // In-workout coach. `coachContext` is a snapshot of the live session taken
  // when the user opens the coach (see openCoach), kept stable for that chat.
  const [coachOpen, setCoachOpen] = useState(false);
  const [coachContext, setCoachContext] = useState<WorkoutCoachContext | null>(null);
  // Measured height of the bottom progress bar so the floating Coach button can
  // sit just above it (the bar only renders when there are exercises).
  const [bottomBarH, setBottomBarH] = useState(0);

  const exerciseTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const restTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const swTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const swStartRef = useRef<number | null>(null); // wall-clock ms at the current run's start
  const swBaseRef = useRef(0);                     // seconds accumulated before the current run
  // Mirrors swElapsed for readers that must not re-run on every 200ms tick — the
  // index-change effect banks the live value without taking it as a dependency.
  const swElapsedRef = useRef(0);
  const exerciseStartTimeRef = useRef<number | null>(null);
  const lastSetTimeRef = useRef<number | null>(null);
  const pillStripRef = useRef<ExercisePillStripHandle>(null);
  // A resume's transient capture (half-logged unilateral side + inline stopwatch),
  // applied by the restore effect once currentIdx settles on the resumed index — so
  // the index-change reset effect can't wipe it (it runs first; the restore effect,
  // declared after it, wins the same commit).
  const resumePendingRef = useRef<{ idx: number; cap: ActiveWorkoutCapture } | null>(null);
  const mainScrollRef = useRef<ScrollView>(null);
  // Which keyboard-sensitive input on the main scroll is focused — gates the
  // keyboard-show auto-scroll so the finish sheet / picker inputs don't
  // trigger it. 'logger' scrolls to the measured input card position;
  // 'notes' is the last content, so scrollToEnd is exact for it.
  const kbScrollTargetRef = useRef<'logger' | 'notes' | null>(null);
  const inputCardRef = useRef<View>(null);
  const scrollYRef = useRef<number>(0);

  const exercises = workout.exercises;
  const currentEx = exercises[currentIdx];

  // Any sheet, alert or the coach over the logger: hints wait until it closes
  // (else the lit hole would sit on the sheet, not on the set row).
  const overlayOpen = setTypeSheetIdx !== null || showSupersetSheet || showRpeSheet || showAddExercise
    || showSettings || showCancelAlert || showNoSetsAlert || !!showErrorAlert || showSwitchAlert
    || showFinishSheet || coachOpen || showSwapSheet;

  // First-visit hint: light the active set row in the user's first workout.
  useSpotlightTarget('active_set', inputCardRef);
  // Sets already logged anywhere in this workout: "Log your first set" only
  // makes sense before the first one.
  const loggedInWorkout = exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0);
  const setHintUsed = useSpotlightTour(
    'workout_set',
    // Started: before Start Exercise the set row is not drawn, and the tap
    // that starts it must re-trigger the try.
    !loading && !!currentEx && !!exerciseStarted[currentIdx] && !exerciseFinished[currentIdx] && !overlayOpen
      && loggedInWorkout === 0,
  );
  // Before the exercise starts: the swap button (it works until the first
  // logged set). The first-set hint above takes over once it starts.
  // The header scrolls with the page: back to the top before it is measured.
  const liveSwapTarget = useSpotlightTarget('live_swap', undefined, () => mainScrollRef.current?.scrollTo({ y: 0, animated: false }));
  // Shown or not: someone who opens the swap list does not need the tip.
  const swapHintUsed = useSpotlightComplete('workout_swap');
  useSpotlightTour(
    'workout_swap',
    !loading && !!currentEx && swapCatalog.available && canSwapLive(currentEx, !!exerciseFinished[currentIdx])
      && !exerciseStarted[currentIdx] && !overlayOpen,
  );
  // Once a set is logged in this exercise, light the set number (warm-up,
  // drop set, failure).
  const setTypeTarget = useSpotlightTarget('set_type');
  const loggedHere = currentEx?.sets.filter((s) => s.completed).length ?? 0;
  const setTypesUsed = useSpotlightTour(
    'set_types',
    !loading && !!currentEx && !!exerciseStarted[currentIdx] && !exerciseFinished[currentIdx] && loggedHere >= 1 && !overlayOpen,
  );
  // A guide we wrote on the server for this account (lib/spotlightServer.ts).
  // A step whose control is not drawn yet (the set row before Start) is skipped.
  useServerGuide('workout', !loading && !!currentEx && !overlayOpen);
  // Every logger input calls this, stamping the open exercise onto the edit
  // guard. Effects compare editedForExRef against their own exercise's id.
  const markEdited = () => { editedForExRef.current = currentEx?.exercise.id ?? null; };

  // ── Sticky per-exercise note (user_exercise_notes) ──────────────────────────
  // A personal reminder shown under the exercise header every session ("seat
  // at 4", "elbows tucked"). Keyed by normalized exercise NAME because ad-hoc
  // adds carry a temp id until reconcile lands (lib/exerciseNotes attaches the
  // real id). Every keystroke mirrors to the local store, so the note survives
  // a discarded workout; a debounced flush pushes signed-in edits to Supabase.
  // Gated on clerkLoaded: during Clerk hydration user?.id is still undefined,
  // so isGuestSession briefly reads true for a signed-in user — an edit in
  // that window would be filed under the guest bucket and look lost once the
  // owner flips. Null owner makes every note effect and edit a no-op instead.
  const notesOwner = !clerkLoaded ? null : isGuestSession ? 'guest' : user?.id;
  const [stickyNotes, setStickyNotes] = useState<Record<string, string>>({});
  const stickyFlushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Which of the two note editors at the foot of the page is open, if either.
  // One piece of state rather than two booleans so opening one closes the other
  // — two autoFocus inputs mounted at once would fight over the keyboard.
  //   'today'  — how this exercise went in THIS session (workout_exercise_notes).
  //   'sticky' — the reminder that follows the exercise everywhere.
  const [editingNote, setEditingNote] = useState<'today' | 'sticky' | null>(null);

  // Local-first load, then reconcile with the server: push edits a previous
  // session couldn't deliver, pull edits from other devices (dirty wins).
  useEffect(() => {
    if (!notesOwner) return;
    let cancelled = false;
    (async () => {
      await hydrateExerciseNotes(notesOwner);
      if (cancelled) return;
      setStickyNotes(getAllExerciseNotes(notesOwner));
      if (notesOwner === 'guest' || !isSupabaseConfigured) return;
      await flushExerciseNotes(supabase, notesOwner);
      const merged = await refreshExerciseNotesFromServer(supabase, notesOwner);
      // Re-read the store at apply time: it already holds any keystrokes typed
      // while the refresh was in flight, so this can't roll them back.
      if (!cancelled && merged) setStickyNotes(() => getAllExerciseNotes(notesOwner));
    })();
    return () => { cancelled = true; };
  }, [notesOwner, supabase]);

  // Attach real DB ids to note entries once ad-hoc adds resolve (temp → uuid),
  // so those notes can flush too.
  useEffect(() => {
    if (!notesOwner) return;
    for (const e of exercises) {
      if (!e.exercise.id.startsWith('temp-')) {
        attachExerciseNoteId(notesOwner, e.exercise.name, e.exercise.id);
      }
    }
  }, [notesOwner, exercises]);

  // Collapse the note editor when the pager moves to another exercise or a new
  // session starts (the screen instance is reused across workouts, so stale
  // edit state would otherwise leak into the next session's first exercise).
  useEffect(() => { setEditingNote(null); }, [currentIdx, workout.routineId]);

  // Flush any pending note edit when leaving the screen.
  useEffect(() => () => {
    if (stickyFlushTimer.current) clearTimeout(stickyFlushTimer.current);
    if (notesOwner && notesOwner !== 'guest' && isSupabaseConfigured) {
      void flushExerciseNotes(supabase, notesOwner);
    }
  }, [notesOwner, supabase]);

  const handleStickyNoteChange = (text: string) => {
    if (!notesOwner || !currentEx) return;
    setStickyNotes(prev => ({ ...prev, [exerciseNoteKey(currentEx.exercise.name)]: text }));
    const id = currentEx.exercise.id.startsWith('temp-') ? null : currentEx.exercise.id;
    setExerciseNote(notesOwner, currentEx.exercise.name, id, text);
    if (notesOwner === 'guest' || !isSupabaseConfigured) return;
    if (stickyFlushTimer.current) clearTimeout(stickyFlushTimer.current);
    stickyFlushTimer.current = setTimeout(() => { void flushExerciseNotes(supabase, notesOwner); }, 1200);
  };

  // The session note is plain session state, so it needs none of the sticky
  // note's local-store machinery: it rides the workout's own snapshot (so an
  // OS-kill mid-session keeps it) and is written to workout_exercise_notes at
  // finish. Discarding the workout discards the note, which is the point.
  const handleSessionNoteChange = (text: string) => {
    workout.updateExercises(prev =>
      prev.map((e, i) => (i === currentIdx ? { ...e, sessionNote: text } : e)),
    );
  };

  // Snapshot the live session and open the coach. Taking the snapshot here
  // (rather than passing live state) keeps the chat's context stable for the
  // session — reopening after logging more sets refreshes it.
  const openCoachWith = useCallback((kind: 'live' | 'review') => {
    Keyboard.dismiss();
    setCoachContext(buildWorkoutCoachContext({
      routineName: workout.routineName,
      elapsedSeconds: workout.elapsed,
      exercises: workout.exercises,
      currentIdx,
      finished: exerciseFinished,
      kind,
    }));
    setCoachOpen(true);
  }, [workout.routineName, workout.elapsed, workout.exercises, currentIdx, exerciseFinished]);
  // Quick mid-set help (top bar + rest card).
  const openCoach = useCallback(() => openCoachWith('live'), [openCoachWith]);
  // End-of-session review (finish confirmation). Opens the coach and lets it
  // auto-review the workout; the session stays active so any advice can still
  // be acted on before the user actually saves.
  const openCoachReview = useCallback(() => openCoachWith('review'), [openCoachWith]);

  // Track keyboard height for the whole screen. Two consumers:
  // - The finish sheet renders via <Portal> (the app's own window), which
  //   isn't auto-resized for the keyboard, so it lifts via marginBottom and
  //   caps its height by this amount.
  // - The set logger's weight/reps inputs: Android edge-to-edge disables the
  //   old adjustResize behavior, so the window does NOT shrink and the
  //   focused input stays buried under the IME. We pad the main scroll
  //   content by the keyboard height and scroll the input card (the last
  //   content in the started view) into view ourselves. iOS is covered by
  //   automaticallyAdjustKeyboardInsets on the ScrollView instead.
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      setKbHeight(keyboardCover(e));
      // Wait a tick so the padding from setKbHeight is laid out, then bring
      // the focused input above the keyboard.
      const target = kbScrollTargetRef.current;
      const kbTop = e.endCoordinates?.screenY ?? 0;
      if (Platform.OS === 'android' && target) {
        setTimeout(() => {
          const scroll = mainScrollRef.current;
          if (!scroll) return;
          if (target === 'notes') {
            // Notes are the last content — end of scroll is exact.
            scroll.scrollToEnd({ animated: true });
            return;
          }
          // Set logger: measure the card in absolute window coordinates and
          // scroll just far enough to lift it above the keyboard. (Layout
          // offsets are relative to the card's parent wrapper, not the scroll
          // content, so they can't be used directly.)
          inputCardRef.current?.measureInWindow((_x, y, _w, h) => {
            const overlap = y + h + 12 - kbTop;
            if (overlap > 0) {
              scroll.scrollTo({ y: scrollYRef.current + overlap, animated: true });
            }
          });
        }, 80);
      }
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setKbHeight(0));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  // <Portal> has no onRequestClose (unlike RN <Modal>), so route the Android
  // hardware back button to close the finish sheet instead of letting it fall
  // through and leave the workout. The add-exercise picker handles its own
  // back button internally.
  useEffect(() => {
    if (!showFinishSheet) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setShowFinishSheet(false);
      return true;
    });
    return () => sub.remove();
  }, [showFinishSheet]);

  // Transform-driven slide for the finish sheet — Reanimated's entering/exiting
  // would pin its frame and swallow the keyboard lift. See useSheetSlide.
  const { mounted: finishSheetMounted, slideStyle: finishSlideStyle } =
    useSheetSlide(showFinishSheet, 350, 200);

  // Load routine on mount
  useEffect(() => {
    if (workout.isActive) {
      // A second routine was requested while a session is live. Prompt to
      // finish or discard the current one instead of silently keeping it (the
      // old bug); discarding re-runs this effect via reloadKey once isActive is
      // false. Don't reset the in-context started/finished flags here.
      if (workout.routineId != null && workout.routineId !== id) {
        setShowSwitchAlert(true);
        setLoading(false);
        return;
      }
      // Returning to the same active session. This is the PRIMARY resume path:
      // ResumeWorkoutPrompt flips isActive on (and seeds currentIdx) BEFORE pushing
      // this screen, so we mount here, not in the cold branch below. Started/finished
      // flags live in the context and are already in sync — don't reset them or
      // completed exercises revert to grey.
      const resumeSnap = getActiveWorkoutSnapshot();
      if (resumeSnap && resumeSnap.workoutScreenId === id
          && Date.now() - (resumeSnap.savedAt ?? 0) < 3 * 60 * 60 * 1000) {
        // One-shot (keyed on savedAt) so a tab-switch / mini-bar re-entry doesn't
        // re-stomp a half-set the user has moved past. currentIdx is already settled
        // here, so the restore effect applies it on this same mount.
        const cap = takeResumeCapture(resumeSnap);
        if (cap) resumePendingRef.current = { idx: resumeSnap.currentIdx, cap };
      }
      setLoading(false);
      return;
    }
    // Wait for Clerk to hydrate before deciding guest vs signed-in. During
    // hydration user?.id is still undefined, so isGuestSession reads true and
    // a signed-in user's deep link / cold open would look up their Supabase
    // routine in the guest store, miss, and bounce out with "Routine not
    // found". The effect re-runs when clerkLoaded flips; the spinner from the
    // initial `loading` state covers the gap.
    if (!clerkLoaded) return;

    // Crash recovery: if a persisted in-progress session exists for this exact
    // route and user, resume it instead of fetching a fresh routine — otherwise
    // the sets logged before the crash would be silently overwritten. The
    // explicit discard choice lives in the launch-time ResumeWorkoutPrompt.
    const snap = getActiveWorkoutSnapshot();
    const snapMatches = !!snap && snap.workoutScreenId === id && snap.ownerId === (user?.id ?? null);
    // Only auto-resume a RECENT snapshot. A stale one (e.g. a session abandoned
    // hours ago) should not silently resume with last session's sets and a wildly
    // inflated timer when the user taps the routine for a fresh start; drop it.
    const snapFresh = !!snap && Date.now() - (snap.savedAt ?? 0) < 3 * 60 * 60 * 1000;
    if (snapMatches && snapFresh) {
      workout.hydrateFromSnapshot(snap!);
      // Stash the transient capture (half-logged unilateral side + inline stopwatch)
      // for the restore effect to apply once currentIdx settles on the resumed index.
      // Applying it here would be wiped: hydrate's setCurrentIdx lands on a later
      // commit, where the index-change reset effect fires and clears it.
      const cap = takeResumeCapture(snap!);
      if (cap) resumePendingRef.current = { idx: snap!.currentIdx, cap };
      // Restart the open exercise's sub-timer so its ELAPSED readout counts up
      // instead of sitting frozen at 0 (sub-timers aren't in the snapshot).
      if (snap!.exerciseStarted[snap!.currentIdx] && !snap!.exerciseFinished[snap!.currentIdx]) {
        startExerciseTimer();
      }
      setLoading(false);
      return;
    }
    if (snapMatches && !snapFresh) {
      clearActiveWorkout();
    }

    // Both choices are on the phone. Right after a cold start they may not be read yet.
    const warmupFor = async (exs: ActiveWorkoutExercise[]) => {
      await warmupStoreRead;
      const { warmupBlock } = prefsReady ? prefs : await readPreferences();
      return newWarmup(exs.map((e) => e.exercise), { on: warmupBlock, yoga: yogaOnToday(user?.id) });
    };

    const load = async () => {
      // Starting a session over a discarded one reuses this screen (reloadKey
      // re-runs the effect without a remount), so drop the previous workout's
      // typed drafts + edit guard — an exercise common to both would otherwise
      // open with last session's number. Those drafts now also ride the crash
      // snapshot, so drop the un-applied resume capture with them: the discard
      // cleared the snapshot itself (finishWorkout → clearActiveWorkout), but a
      // capture already pulled out of it would still be sitting here waiting for
      // its index, and the new session's index 0 could be the one it's waiting for.
      inputDraftsRef.current = {};
      editedForExRef.current = null;
      resumePendingRef.current = null;
      // Today's own workout from Drona, handed over by the TODAY preview
      // (lib/dayWorkout): built like a routine below, the saved routine untouched.
      // Used up here, whatever happens next: a load that fails, or a later plain
      // start of the same routine, must not pick it up.
      const dayStart = peekDayWorkoutStart(id ?? '');
      clearDayWorkoutStart();
      if (id === 'new' && !dayStart) {
        // "Start cardio" from the dashboard hands over one exercise (one-shot,
        // lib/cardioLog). A fallback row without an id resolves like a library
        // add: temp id now, the real row in the background.
        const cardio = takeCardioStart();
        if (cardio) {
          const exId = cardio.id ?? `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const def: ExerciseDef = { name: cardio.name, muscle_group: 'Cardio', category: cardio.category, metric_type: cardio.metric_type };
          workout.startWorkout('new', cardio.name, [{
            exercise: { id: exId, ...def },
            sets: [{ weight_kg: 0, reps: 0, completed: false }],
            targetSets: 1,
            repsMin: 0,
            repsMax: 0,
            restSeconds: 90,
          }], { ownerId: user?.id ?? null, isGuestSession });
          if (!cardio.id) void reconcileExerciseRow(def, exId);
          setLoading(false);
          return;
        }
        workout.startWorkout('new', 'New Workout', [], { ownerId: user?.id ?? null, isGuestSession, warmup: await warmupFor([]) });
        setLoading(false);
        return;
      }
      try {
        let routine: any = dayStart;
        if (!routine && isGuestSession) {
          routine = findGuestRoutine(id!);
        } else if (!routine) {
          // Starting a workout must not wait on (or hang on) the network. If the
          // routine is cached (the Routines tab / Start modal cache it), use it
          // immediately — its structure rarely changes mid-session. Only hit the
          // network when it isn't cached, bounded so offline can't hang forever.
          await hydrateCache(user?.id);
          const cachedRoutine =
            readCache<any[]>('routines', user?.id)?.find((r) => r.id === id) ?? null;
          if (cachedRoutine) {
            routine = cachedRoutine;
          } else {
            routine = await Promise.race([
              (async () => {
                try {
                  const { data } = await supabase
                    .from('routines')
                    .select('*, routine_exercises(*, exercises(*))')
                    .eq('id', id)
                    .single();
                  return data;
                } catch {
                  return null;
                }
              })(),
              sleep(8000).then(() => null),
            ]);
          }
        }

        if (!routine) {
          setShowErrorAlert("Couldn't load this routine. You may be offline.");
          return;
        }

        // Exercises swapped in the Today preview, for this session only. The
        // routine row is untouched; the swapped slots carry the new exercise,
        // so prefill and bests below read that exercise's own history.
        // Read, not used up: cleared only once the workout below has started.
        const swaps = peekSessionSwaps(routine.id);
        if (swaps) {
          routine = { ...routine, routine_exercises: applySessionSwaps(routine.routine_exercises || [], swaps) };
        }

        // Previous-performance prefill, computed from LOCAL data only (cached
        // workouts + the pending queue) so the workout starts instantly with no
        // network on the critical path. The data is already on the device and
        // kept fresh by the dashboard/history screens; a just-finished session
        // is reflected immediately via the pending queue.
        let prevPerf: Record<string, { weight_kg: number; reps: number }[]> = {};
        let allTimeBests: Record<string, number> = {};
        const names = (routine.routine_exercises || [])
          .map((re: any) => re.exercises?.name)
          .filter(Boolean);
        if (isGuestSession) {
          prevPerf = getPreviousPerformance(routine.id);
          allTimeBests = getGuestAllTimeBestWeight(names);
        } else {
          prevPerf = getLocalPreviousPerformance(user?.id, names);
          allTimeBests = getLocalAllTimeBestWeight(user?.id, names);
        }

        const activeExs: ActiveWorkoutExercise[] = (routine.routine_exercises || [])
          .sort((a: any, b: any) => a.order - b.order)
          .map((re: any) => {
            const prev = prevPerf[re.exercises?.name];
            const target = readRoutineTargets(re);
            return {
              exercise: re.exercises,
              sets: Array.from({ length: re.sets }, (_, i) => ({
                // A weight Drona set for today's own workout leads; else last time's.
                weight_kg: typeof re.target_weight_kg === 'number' && re.target_weight_kg > 0
                  ? loadableKg(re.target_weight_kg, inputUnitsRef.current.lift)
                  : prev?.[i]?.weight_kg ?? 0,
                reps: prev?.[i]?.reps ?? re.reps_min,
                completed: false,
              })),
              coachNote: typeof re.note === 'string' && re.note.length > 0 ? re.note : undefined,
              previousSets: prev || undefined,
              allTimeBestWeight: allTimeBests[re.exercises?.name],
              targetSets: re.sets,
              repsMin: re.reps_min,
              repsMax: re.reps_max,
              targetDurationSeconds: target.target_duration_seconds,
              targetDistanceM: target.target_distance_m,
              restSeconds: re.rest_seconds ?? 90,
              supersetGroup: typeof re.superset_group === 'number' ? re.superset_group : null,
              // Swapped in the Today preview: the plan's exercise, to go back to.
              swappedFrom: re.swapped_from
                ? { exercise: re.swapped_from.exercise, coachNote: re.swapped_from.coachNote ?? null }
                : null,
            };
          });

        // startWorkout seeds the started/finished flags (all false) in context.
        // A day's own workout carries its day in the session meta, which rides
        // the crash snapshot, so a resumed session still never offers to update
        // the saved routine (workout.isDayWorkout at finish).
        workout.startWorkout(routine.id, routine.name, activeExs, {
          ownerId: user?.id ?? null,
          isGuestSession,
          dayWorkout: dayStart ? dayStart.day_workout : null,
          warmup: await warmupFor(activeExs),
        });
        clearSessionSwaps();
        if (dayStart) {
          // Exercises the device did not know start on temp ids; find or make
          // their rows by name, as a library add does.
          for (const ex of activeExs) {
            const exId = ex.exercise?.id;
            if (typeof exId === 'string' && exId.startsWith('temp-')) {
              const { id: _drop, ...def } = ex.exercise as any;
              void reconcileExerciseRow(def as ExerciseDef, exId);
            }
          }
        }

        if (activeExs.length > 0 && activeExs[0].previousSets?.[0]) {
          seedWeight(activeExs[0].previousSets[0].weight_kg);
          setInputReps(String(activeExs[0].previousSets[0].reps));
        }
      } catch {
        setShowErrorAlert('Failed to load routine');
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [id, clerkLoaded, reloadKey]);

  // ── The warm-up block (lib/warmup) ─────────────────────────────────────────
  const { warmup, setWarmup } = workout;
  // Two quick ticks can land before the screen draws again: the second builds on the first.
  const warmupNow = useRef(warmup);
  warmupNow.current = warmup;
  const finishWarmup = (done: WarmupState) => {
    haptics.success();
    track('warmup_done', { kind: done.kind, moves: warmupMovesToSave(done)?.length ?? done.moves.length });
    setWarmup({ ...done, status: 'done' });
  };
  const skipWarmup = async (how: 'button' | 'started') => {
    if (!warmup) return;
    // Some moves were ticked: those were done, so it is no skip.
    if (warmup.ticked?.length) { finishWarmup(warmup); return; }
    setWarmup({ ...warmup, status: 'skipped' });
    const stop = await warmupSkipped(user?.id);
    track('warmup_skipped', { kind: warmup.kind, how, turned_off: stop });
    if (!stop) return;
    setPreference('warmupBlock', false);
    toast.success('No more warm-ups. Turn them on in Workout settings.', { durationMs: 4000 });
  };
  // The first exercise is never held up: starting one is the same as Skip. It counts
  // toward the 3 on purpose: a block that is always passed by is one nobody wants.
  const anyStarted = exerciseStarted.some(Boolean);
  useEffect(() => {
    if (anyStarted && warmup?.status === 'open') void skipWarmup('started');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyStarted, warmup?.status]);
  const renderWarmup = () => (warmup && !anyStarted ? (
    <WarmupBlock
      warmup={warmup}
      cue={prefs.restEndCue}
      onDone={() => finishWarmup(warmup)}
      onTick={(name, on) => {
        const next = tickMove(warmupNow.current ?? warmup, name, on);
        warmupNow.current = next;
        if (next.status === 'done') finishWarmup(next);
        else { haptics.selection(); setWarmup(next); }
      }}
      onSkip={() => { haptics.selection(); void skipWarmup('button'); }}
      onOpen={() => {
        // Asked for again: workouts open with it from now on too.
        if (warmup.status === 'off') setPreference('warmupBlock', true);
        setWarmup({ ...warmup, status: 'open' });
      }}
    />
  ) : null);

  // Exercise timer
  const startExerciseTimer = useCallback(() => {
    if (exerciseTimerRef.current) clearInterval(exerciseTimerRef.current);
    exerciseStartTimeRef.current = Date.now();
    setExerciseTimer(0);
    exerciseTimerRef.current = setInterval(() => {
      if (exerciseStartTimeRef.current) {
        setExerciseTimer(Math.floor((Date.now() - exerciseStartTimeRef.current) / 1000));
      }
    }, 1000);
  }, []);

  const stopExerciseTimer = useCallback(() => {
    if (exerciseTimerRef.current) clearInterval(exerciseTimerRef.current);
    exerciseTimerRef.current = null;
    exerciseStartTimeRef.current = null;
  }, []);

  // Rest timer. overrideTarget (seconds) drives a shorter inter-side rest for
  // unilateral sets; omit it for the normal between-sets rest (restSeconds).
  // `target` is analytics only: the real target is derived from state (see
  // restTarget), which this callback cannot read without going stale.
  const startRestTimer = useCallback((overrideTarget?: number | null, target?: { kind: 'superset_round' | 'between_sets'; seconds: number | null }) => {
    track('rest_started', {
      kind: overrideTarget != null ? 'between_sides' : (target?.kind ?? 'between_sets'),
      target_seconds: overrideTarget ?? target?.seconds ?? null,
    });
    if (restTimerRef.current) clearInterval(restTimerRef.current);
    lastSetTimeRef.current = Date.now();
    setRestOverrideTarget(overrideTarget ?? null);
    setRestTimer(0);
    setIsResting(true);
    restTimerRef.current = setInterval(() => {
      if (lastSetTimeRef.current) {
        setRestTimer(Math.floor((Date.now() - lastSetTimeRef.current) / 1000));
      }
    }, 1000);
  }, []);

  const stopRestTimer = useCallback(() => {
    if (restTimerRef.current) clearInterval(restTimerRef.current);
    restTimerRef.current = null;
    lastSetTimeRef.current = null;
    setRestOverrideTarget(null);
    setRestGroupTarget(null);
    setRestGroupId(null);
    setRestTimer(0);
    setIsResting(false);
  }, []);

  // Inline duration stopwatch (timestamp-based so it never drifts on a slow tick).
  const startStopwatch = useCallback(() => {
    if (swTimerRef.current) clearInterval(swTimerRef.current);
    swStartRef.current = Date.now();
    setSwRunning(true);
    swTimerRef.current = setInterval(() => {
      if (swStartRef.current != null) {
        setSwElapsed(swBaseRef.current + (Date.now() - swStartRef.current) / 1000);
      }
    }, 200);
  }, []);

  const pauseStopwatch = useCallback(() => {
    if (swTimerRef.current) clearInterval(swTimerRef.current);
    swTimerRef.current = null;
    if (swStartRef.current != null) {
      const total = swBaseRef.current + (Date.now() - swStartRef.current) / 1000;
      swBaseRef.current = total;
      swStartRef.current = null;
      setSwElapsed(total);
      setInputDuration(formatDuration(total)); // keep the typed field / commit value in sync
    }
    setSwRunning(false);
  }, []);

  useEffect(() => { swElapsedRef.current = swElapsed; }, [swElapsed]);

  const resetStopwatch = useCallback(() => {
    if (swTimerRef.current) clearInterval(swTimerRef.current);
    swTimerRef.current = null;
    swStartRef.current = null;
    swBaseRef.current = 0;
    setSwElapsed(0);
    setSwRunning(false);
  }, []);

  useEffect(() => {
    return () => {
      if (exerciseTimerRef.current) clearInterval(exerciseTimerRef.current);
      if (restTimerRef.current) clearInterval(restTimerRef.current);
      if (swTimerRef.current) clearInterval(swTimerRef.current);
    };
  }, []);

  // A light tick whenever the active exercise changes (chip tap, swipe pager, or
  // auto-advance). Seeded with the initial index so it doesn't fire on mount.
  const prevIdxRef = useRef(currentIdx);
  // Which exercise was open when this effect last settled. The reset below belongs
  // to the EXERCISE, not to the slot, and the index alone can't see the two come
  // apart: removing the open exercise slides a different one into the same index,
  // so nothing reset and its stopwatch, duration, distance, resistance, set type,
  // RPE, unilateral side and rest override all carried onto the replacement.
  // reconcile migrates this across the temp→real id swap, so that reads as the
  // same exercise (it is).
  const prevExIdRef = useRef<string | null>(exercises[currentIdx]?.exercise.id ?? null);
  // One-shot: skip the input-prefill effect on a superset reorder where the OPEN
  // exercise only changed index (prevIdxRef suppresses the reset effect, but the
  // prefill effect below would still stomp typed weight/reps — including a
  // half-logged unilateral side's seeded values).
  const skipPrefillRef = useRef(false);
  useEffect(() => {
    const curId = exercises[currentIdx]?.exercise.id ?? null;
    const indexChanged = prevIdxRef.current !== currentIdx;
    const exerciseChanged = prevExIdRef.current !== curId;
    // A superset reorder is neither: it pre-sets prevIdxRef, and the exercise it
    // moved is the same one. Duplicates of one exercise are caught by the index.
    if (!indexChanged && !exerciseChanged) return;
    if (indexChanged) {
      // Bank the outgoing exercise's hand-typed inputs before the prefill effect
      // below reseeds the shared fields for the incoming one. Skipped when the same
      // exercise sits in the workout twice: there's nothing unique to key on, so
      // those fall back to the recomputed seed rather than risk handing one twin
      // the other's number. Only on an index change — when the list shifted under a
      // fixed index the outgoing exercise is already gone from it, and this slot now
      // reads as the one that replaced it.
      const leaving = exercises[prevIdxRef.current];
      const leavingId = leaving?.exercise.id;
      if (leavingId && editedForExRef.current === leavingId
          && exercises.filter(e => e.exercise.id === leavingId).length === 1) {
        // Only the axes this exercise renders — see InputDraft. The stopwatch is
        // banked from the ref so a running timer's live value is caught without
        // this effect having to tick along with it.
        const leavingAxes = metricTypeDef(metricTypeOf(leaving.exercise)).axes;
        const sw = swElapsedRef.current;
        inputDraftsRef.current[leavingId] = {
          weight: inputWeight,
          reps: inputReps,
          // While the stopwatch runs, the mm:ss field holds a stale value (it's
          // only resynced on pause), so read the clock for the text too.
          ...(leavingAxes.includes('duration') && {
            duration: swRunning ? formatDuration(sw) : inputDuration,
            stopwatchSeconds: sw,
          }),
          ...(leavingAxes.includes('distance') && { distance: inputDistance }),
          ...(leavingAxes.includes('resistance') && { resistance: inputResistance }),
        };
      }
      haptics.selection();
    }
    // The guard names the exercise whose typed value is IN the inputs, and the
    // prefill effect below is about to reseed them for the incoming exercise.
    // That typed value now lives in the draft, so release the guard — leaving
    // it set would make the effect skip its own restore on the way back.
    // A superset reorder never reaches here (it pre-sets prevIdxRef), so the
    // guard survives there, which is the point: same exercise, new index.
    editedForExRef.current = null;
    prevIdxRef.current = currentIdx;
    prevExIdRef.current = curId;
    // The stopwatch and the non-weight fields belong to one exercise's active
    // set — clear them so they never bleed into the next exercise. The leaving
    // exercise's own in-flight values were just banked above, and the prefill
    // effect hands them back when it comes round again. Unconditional, not gated
    // on indexChanged: an exercise replacing another under a fixed index must not
    // open holding its distance or machine level any more than its duration.
    resetStopwatch();
    setInputDuration('0:00');
    setInputDistance('');
    setInputResistance('');
    // Per-set type + intensity are per-set; don't bleed across exercises.
    setActiveSetType('normal');
    setInputRpe(null);
    // Unilateral is per-exercise; reset to bilateral and drop any half-entered
    // left side so it can't carry into the next exercise.
    setActiveUnilateral(false);
    setFirstSide('left');
    setSideEntering('left');
    setPendingFirst(null);
    // A short inter-side rest started for the first side must not bleed its 20s
    // target onto the next exercise's rest; tear it down (a normal between-sets
    // rest, override null, is left running).
    if (restOverrideTarget != null) stopRestTimer();
    // A pinned superset round rest survives auto-advancing WITHIN its group, but if
    // the user manually navigates to a different group / a solo exercise, tear it
    // down so its target can't bleed onto the new exercise's rest strip.
    else if (restGroupId != null && exercises[currentIdx]?.supersetGroup !== restGroupId) stopRestTimer();
  }, [currentIdx, resetStopwatch, restOverrideTarget, stopRestTimer, restGroupId, exercises,
      inputWeight, inputReps, inputDuration, inputDistance, inputResistance, swRunning]);

  // kg -> lbs or km -> mi while numbers sit in the boxes: turn those numbers
  // into the new unit, so the switch never changes what is about to be logged.
  // Declared before the restore and prefill effects: they write in the new unit.
  useEffect(() => {
    const was = inputUnitsRef.current;
    const now = { lift: units.lift, distance: units.distance };
    if (was.lift === now.lift && was.distance === now.distance) return;
    inputUnitsRef.current = now;
    setInputWeight((t) => liftTextIn(t, was.lift, now.lift, [...knownWeights(currentEx), pendingFirst?.weight_kg]));
    setInputDistance((t) => distanceTextIn(t, was.distance, now.distance, knownDistances(currentEx)));
    inputDraftsRef.current = draftsInUnits(inputDraftsRef.current, was, now, exercises);
    // Only the units: the rest is read as it stands when the unit changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [units.lift, units.distance]);

  // Apply a resume's transient capture once currentIdx settles on the resumed
  // index. Declared AFTER the index-change reset effect so, on the commit where the
  // index lands, this runs last and wins: the reset effect clears pendingFirst /
  // the stopwatch, then we restore them. Restored PAUSED — time spent killed isn't
  // training time. resumePendingRef is consumed (one-shot) so it applies exactly once.
  useEffect(() => {
    const pend = resumePendingRef.current;
    if (!pend || pend.idx !== currentIdx) return;
    resumePendingRef.current = null;
    const { cap } = pend;
    setActiveUnilateral(cap.activeUnilateral);
    setFirstSide(cap.firstSide);
    setSideEntering(cap.sideEntering);
    setPendingFirst(cap.pendingFirst);
    if (cap.stopwatchSeconds > 0) {
      swBaseRef.current = cap.stopwatchSeconds;
      setSwElapsed(cap.stopwatchSeconds);
      setInputDuration(formatDuration(cap.stopwatchSeconds));
    }
    // Typed-but-not-logged weight/reps. Merged rather than assigned so a draft
    // banked since this mount (possible when the snapshot's index lagged the live
    // one, leaving the capture pending until the user navigated here) isn't dropped.
    // The unit may have changed since they were typed (Profile, or a switch on
    // another screen while the workout was minimized). Older captures are metric.
    const was = cap.inputUnits ?? { lift: 'kg' as const, distance: 'km' as const };
    const now = inputUnitsRef.current;
    if (cap.inputDrafts) {
      inputDraftsRef.current = {
        ...inputDraftsRef.current,
        ...draftsInUnits(cap.inputDrafts, was, now, exercises),
      };
    }
    // The live inputs are only worth handing back when the open exercise is the one
    // they were typed for: an auto-seeded value recomputes on arrival anyway, and a
    // mismatch means the capture belongs to some other exercise (its number is in
    // the drafts above, and it gets it back on arrival). The guard is a REF, so it
    // lands synchronously — the prefill effect is declared after this one and runs
    // on this same commit, and reading the restored guard is what stops it reseeding
    // the value we just restored.
    if (cap.editedForExId && cap.editedForExId === currentEx?.exercise.id) {
      editedForExRef.current = cap.editedForExId;
      if (cap.inputWeight != null) setInputWeight(liftTextIn(cap.inputWeight, was.lift, now.lift, knownWeights(currentEx)));
      if (cap.inputReps != null) setInputReps(cap.inputReps);
      // Duration only when the stopwatch wasn't in play — the branch above already
      // set the field from stopwatchSeconds, which is the more authoritative of the
      // two (a running timer leaves the mm:ss text stale until it's paused).
      if (!cap.stopwatchSeconds && cap.inputDuration != null) setInputDuration(cap.inputDuration);
      if (cap.inputDistance != null) setInputDistance(distanceTextIn(cap.inputDistance, was.distance, now.distance, knownDistances(currentEx)));
      if (cap.inputResistance != null) setInputResistance(cap.inputResistance);
    }
    // currentEx is read above but deliberately not a dependency: this fires on the
    // commit where the index settles, where currentEx is already the resumed
    // exercise (hydrateFromSnapshot batches exercises + currentIdx together).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentIdx]);

  // Mirror the transient per-set capture into the crash snapshot so an OS-kill
  // mid-set survives: a half-logged unilateral side (buffered in pendingFirst, not
  // yet a committed set), the inline duration stopwatch, and the typed-but-not-yet-
  // logged weight/reps. All of it is screen-local, so it also dies on the ordinary
  // unmount of minimizing the workout — this snapshot is what the restore effect
  // above reads back. setCaptureState is a stable ref write (no context re-render);
  // the on-background persist in useWorkout reads it live, so it lands on the same
  // save that survives a swipe-away.
  const setCaptureState = workout.setCaptureState;
  useEffect(() => {
    setCaptureState({
      pendingFirst, sideEntering, firstSide, activeUnilateral, stopwatchSeconds: swElapsed,
      // The bank and the edit guard are refs, so they can't be dependencies. The
      // deps below stand in for them: every input writes markEdited() alongside a
      // setInput*, the index-change effect banks a draft as currentIdx moves, and
      // reconcile re-keys both from a temp id to the resolved one as it swaps the
      // exercise — which is why `exercises` is a dependency even though nothing
      // here reads it. Without it that swap lands in a ref nothing is watching,
      // and the capture keeps naming an id the workout no longer has: on restore
      // the id comparison fails and the typed value is dropped.
      // Copied, not aliased: the ref keeps mutating.
      inputDrafts: { ...inputDraftsRef.current },
      inputUnits: { ...inputUnitsRef.current },
      inputWeight,
      inputReps,
      // The non-weight axes ride along for the same reason: they're the same shared
      // fields, so minimizing loses a typed distance or machine level exactly the way
      // it lost a weight. Duration is carried by stopwatchSeconds above whenever the
      // inline timer was used; inputDuration covers the manual mm:ss field, where the
      // stopwatch stays at zero and there'd otherwise be nothing to restore from.
      inputDuration,
      inputDistance,
      inputResistance,
      editedForExId: editedForExRef.current,
    });
  }, [setCaptureState, pendingFirst, sideEntering, firstSide, activeUnilateral, swElapsed,
      inputWeight, inputReps, inputDuration, inputDistance, inputResistance, currentIdx, exercises,
      units.lift, units.distance]);

  // A success buzz the moment a rest period crosses its target (rest done).
  const restDoneFiredRef = useRef(false);
  useEffect(() => {
    const target = restOverrideTarget ?? restGroupTarget ?? (exercises[currentIdx]?.restSeconds ?? 0);
    if (isResting && target > 0 && restTimer >= target) {
      if (!restDoneFiredRef.current) {
        haptics.success();
        restDoneFiredRef.current = true;
      }
    } else {
      restDoneFiredRef.current = false;
    }
  }, [restTimer, isResting, currentIdx, exercises, restOverrideTarget, restGroupTarget]);

  // Rest-ending heads-up (final 3s, same window as the pulse below): a soft
  // chime through a duckOthers session, so the user's music dips + a buzz. The
  // duck is released the moment the window ends (rest done, rest skipped, or a
  // set logged), which is what brings the music back to full volume.
  const restCueFiredRef = useRef(false);
  useEffect(() => {
    const target = restOverrideTarget ?? restGroupTarget ?? (exercises[currentIdx]?.restSeconds ?? 0);
    const remaining = target - restTimer;
    const inWindow = isResting && target > 0 && remaining > 0 && remaining <= 3;
    if (inWindow) {
      if (!restCueFiredRef.current && prefs.restEndCue) {
        restCueFiredRef.current = true;
        startRestEndCue();
      }
    } else {
      restCueFiredRef.current = false;
      endRestEndCue();
    }
  }, [restTimer, isResting, currentIdx, exercises, restOverrideTarget, restGroupTarget, prefs.restEndCue]);
  // Never leave the music ducked if the screen unmounts mid-window.
  useEffect(() => () => { endRestEndCue(); }, []);
  // …or if the app backgrounds mid-cue. The music-shortcut button (openMusicApp)
  // sends the user to Spotify/Apple Music from the same top bar, so a tap during
  // the final-3s window would background us. JS timers suspend on background, so
  // the rest effect above can't run to release the duck — on Android the user's
  // music could stay dipped until they return. AppState 'change' still fires on
  // the transition, so force-end the cue there (and clear the fired flag so it
  // can re-arm if they come back with rest still running).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        restCueFiredRef.current = false;
        endRestEndCue();
      }
    });
    return () => sub.remove();
  }, []);

  // A gentle pulse on the rest timer as it nears zero (final 3s), building
  // anticipation before the done color-flip + success buzz.
  const restPulse = useSharedValue(1);
  useEffect(() => {
    const target = restOverrideTarget ?? restGroupTarget ?? (exercises[currentIdx]?.restSeconds ?? 0);
    const remaining = target - restTimer;
    const nearDone = isResting && target > 0 && remaining > 0 && remaining <= 3;
    restPulse.value = nearDone
      ? withRepeat(withTiming(1.08, { duration: 450, easing: Easing.inOut(Easing.quad) }), -1, true)
      : withTiming(1, { duration: 200 });
  }, [restTimer, isResting, currentIdx, exercises, restOverrideTarget, restGroupTarget]);
  const restPulseStyle = useAnimatedStyle(() => ({ transform: [{ scale: restPulse.value }] }));

  // Pause/resume per-exercise and rest timers in sync with the workout-level pause.
  // On pause: clear the intervals and remember each elapsed offset.
  // On resume: shift each start-time ref forward by the paused duration so the
  // displayed timer continues from where it stopped instead of jumping.
  const exercisePausedOffsetRef = useRef<number | null>(null);
  const restPausedOffsetRef = useRef<number | null>(null);
  useEffect(() => {
    if (workout.isPaused) {
      if (exerciseTimerRef.current) {
        clearInterval(exerciseTimerRef.current);
        exerciseTimerRef.current = null;
        if (exerciseStartTimeRef.current != null) {
          exercisePausedOffsetRef.current = Date.now() - exerciseStartTimeRef.current;
        }
      }
      if (restTimerRef.current) {
        clearInterval(restTimerRef.current);
        restTimerRef.current = null;
        if (lastSetTimeRef.current != null) {
          restPausedOffsetRef.current = Date.now() - lastSetTimeRef.current;
        }
      }
    } else {
      if (exercisePausedOffsetRef.current != null) {
        exerciseStartTimeRef.current = Date.now() - exercisePausedOffsetRef.current;
        exercisePausedOffsetRef.current = null;
        exerciseTimerRef.current = setInterval(() => {
          if (exerciseStartTimeRef.current) {
            setExerciseTimer(Math.floor((Date.now() - exerciseStartTimeRef.current) / 1000));
          }
        }, 1000);
      }
      if (restPausedOffsetRef.current != null) {
        lastSetTimeRef.current = Date.now() - restPausedOffsetRef.current;
        restPausedOffsetRef.current = null;
        restTimerRef.current = setInterval(() => {
          if (lastSetTimeRef.current) {
            setRestTimer(Math.floor((Date.now() - lastSetTimeRef.current) / 1000));
          }
        }, 1000);
      }
    }
  }, [workout.isPaused]);

  // The next set's time / distance into the logger's fields: the last logged
  // set's value when there is one ("held 50s on a 45s target, the next set
  // shows 50s"), else the routine target (lib/routineTargets nextSetInputs).
  // The stopwatch is left alone: pressing ▶ still times the hold from zero,
  // and logging without it records the value as typed.
  const seedWeight = (kg: number) => setInputWeight(liftInput(kg, inputUnitsRef.current.lift));
  const seedTargetInputs = (ex: ActiveWorkoutExercise) => {
    const next = nextSetInputs({
      metricType: ex.exercise.metric_type,
      targetDurationSeconds: ex.targetDurationSeconds,
      targetDistanceM: ex.targetDistanceM,
      sets: ex.sets,
    });
    if (next.durationSeconds) setInputDuration(formatDuration(next.durationSeconds));
    if (next.distanceM) setInputDistance(distanceNum(next.distanceM, inputUnitsRef.current.distance));
  };

  // Seed the shared inputs for whichever exercise is now open — on arrival
  // (navigation, a superset hop, a remount after minimizing) and when its
  // previous performance resolves in the background. This runs for exercises
  // already under way too, not just the start gate: a mid-session exercise must
  // get ITS numbers back rather than keep whatever the last one seeded. Editing
  // still wins over asynchronous data.
  useEffect(() => {
    // A superset reorder moved the OPEN exercise to a new index — same exercise,
    // same in-flight inputs; consuming the prefill here would stomp them.
    if (skipPrefillRef.current) { skipPrefillRef.current = false; return; }
    if (!currentEx || editedForExRef.current === currentEx.exercise.id) return;
    // Back on an exercise we typed into: hand those values back, and restore the
    // edited guard with them so late data still can't overwrite them.
    const draft = inputDraftsRef.current[currentEx.exercise.id];
    if (draft) {
      delete inputDraftsRef.current[currentEx.exercise.id];
      setInputWeight(draft.weight);
      setInputReps(draft.reps);
      if (draft.duration != null) setInputDuration(draft.duration);
      // A timed hold comes back PAUSED holding the seconds it had on the way out —
      // the same deal the resume capture above offers, and for the same reason: the
      // time spent on another exercise isn't time under tension. ▶ picks it up from
      // there because the base is what the stopwatch resumes on.
      if (draft.stopwatchSeconds) {
        swBaseRef.current = draft.stopwatchSeconds;
        setSwElapsed(draft.stopwatchSeconds);
      }
      if (draft.distance != null) setInputDistance(draft.distance);
      if (draft.resistance != null) setInputResistance(draft.resistance);
      editedForExRef.current = currentEx.exercise.id;
      return;
    }
    // previousSets excludes warmups, so warmups must not advance its index.
    const completedCount = currentEx.sets
      .filter(s => s.completed && s.set_type !== 'warmup').length;
    const prev = currentEx.previousSets;
    if (prev && prev[completedCount]) {
      seedWeight(prev[completedCount].weight_kg);
      setInputReps(String(prev[completedCount].reps));
    } else if (completedCount > 0) {
      const last = currentEx.sets.filter(s => s.completed).pop();
      if (last) {
        seedWeight(last.weight_kg);
        setInputReps(String(last.reps));
      }
    } else if (prev && prev[0]) {
      seedWeight(prev[0].weight_kg);
      setInputReps(String(prev[0].reps));
    } else {
      setInputWeight('0');
      setInputReps(String(currentEx.sets[0]?.reps || 10));
    }
    // The last logged time / distance, or the routine's target ("hold 45s",
    // "run 5 km"), seeds the fields the index-change effect just cleared. Only the axes this exercise
    // logs, so a slot swapped from a stretch to a lift ignores its old time.
    // Never over a typed value: typing or starting the stopwatch calls
    // markEdited, and the guard at the top of this effect then returns before
    // any seeding, including a late previous-performance re-run.
    seedTargetInputs(currentEx);
    // exercise.id, so a session restored from a snapshot (or an ad-hoc exercise
    // whose real row resolves late) seeds once its exercise actually lands —
    // currentIdx alone can stay 0 across that whole transition.
  }, [currentIdx, currentEx?.exercise.id, currentEx?.previousSets]);

  // Navigate exercises
  const goTo = (idx: number) => {
    if (idx === currentIdx || idx < 0 || idx >= exercises.length) return;
    setCurrentIdx(idx);
  };

  // Start exercise
  const handleStartExercise = () => {
    haptics.tap();
    track('exercise_started', {
      exercise_index: currentIdx,
      in_superset: (exercises[currentIdx]?.supersetGroup ?? null) != null,
      had_previous_performance: (currentEx?.previousSets?.length ?? 0) > 0,
      target_sets: currentEx?.sets.length ?? 0,
      metric_type: currentEx ? metricTypeOf(currentEx.exercise) : null,
      muscle_group: currentEx?.exercise.muscle_group ?? null,
    });
    // An exercise added mid-workout resolves its previous performance in the
    // background. The preview updates when that finishes, but the logger inputs
    // are separate local state, so seed the first editable set at the start gate.
    const nextSetIndex = currentEx?.sets
      .filter(s => s.completed && s.set_type !== 'warmup').length ?? 0;
    const previousSet = currentEx?.previousSets?.[nextSetIndex];
    if (previousSet && editedForExRef.current !== currentEx?.exercise.id) {
      seedWeight(previousSet.weight_kg);
      setInputReps(String(previousSet.reps));
    }
    // Supersets: starting one member starts the whole group — you train them back to
    // back, so auto-advancing to a sibling must land on its logger, not the start gate.
    const g = exercises[currentIdx]?.supersetGroup ?? null;
    setExerciseStarted(prev => {
      const next = [...prev];
      next[currentIdx] = true;
      if (g != null) exercises.forEach((e, i) => { if (e.supersetGroup === g) next[i] = true; });
      return next;
    });
    startExerciseTimer();
    stopRestTimer();
  };

  // Log a set
  // `cardReps`: the reps chosen on the Lock Screen card, which win over the field.
  const handleLogSet = (cardReps?: number) => {
    if (!currentEx) return;
    const axes = metricTypeDef(metricTypeOf(currentEx.exercise)).axes;
    const usesWeight = axes.some(a => a === 'weight' || a === 'added_weight' || a === 'assist_weight');
    const usesReps = axes.includes('reps');
    const usesDuration = axes.includes('duration');
    const usesDistance = axes.includes('distance');
    const usesResistance = axes.includes('resistance');
    const weight = usesWeight ? parseLift(inputWeight, inputUnitsRef.current.lift, knownWeights(currentEx)) : 0;
    const reps = usesReps ? (cardReps ?? typedNumber(inputReps)) : 0;
    if (cardReps != null) setInputReps(String(cardReps));

    // All-time weight PR: this set beats the best weight ever logged for this
    // exercise (all cached history + earlier sets today). allTimeBestWeight is
    // pre-computed from the full local cache at workout start; fall back to
    // previousSets (last session) if the all-time data isn't available.
    const prevBest = Math.max(
      0,
      currentEx.allTimeBestWeight ?? 0,
      ...(currentEx.previousSets ?? []).map(s => s.weight_kg),
      ...currentEx.sets.filter(s => s.completed && countsAsWorkingSet(s.set_type))
        .flatMap(s => [s.weight_kg, s.is_unilateral ? (s.weight_kg_right ?? s.weight_kg) : 0]),
    );
    const enteringFirstSide = activeUnilateral && pendingFirst === null;
    const prWeight = activeUnilateral && pendingFirst ? Math.max(weight, pendingFirst.weight_kg) : weight;

    const hasPriorData = (currentEx.allTimeBestWeight ?? 0) > 0
      || (currentEx.previousSets?.length ?? 0) > 0;
    const isPR = prWeight > 0 && countsAsWorkingSet(activeSetType)
      && hasPriorData && prWeight > prevBest;
    if (isPR && !enteringFirstSide) {
      prCountRef.current += 1;
      haptics.success();
      setPrCelebrate(true);
      setTimeout(() => setPrCelebrate(false), 2200);
    } else {
      haptics.tap(); // set logged (or first side captured)
    }

    const sessionRpe = prefs.intensityTrackingEnabled ? inputRpe : null;

    // FIRST side of a unilateral set: buffer it (with its own weight), flip to the
    // other side, seed that side's weight + reps from the first as a starting point
    // (both editable), and optionally start a short inter-side rest. Nothing is
    // written yet — the whole L+R round becomes ONE row when the second side is
    // logged below (so it counts as one set).
    if (enteringFirstSide) {
      setPendingFirst({ side: sideEntering, weight_kg: weight, reps, rpe: sessionRpe });
      setSideEntering(sideEntering === 'left' ? 'right' : 'left');
      if (usesWeight) seedWeight(weight);
      setInputReps(String(reps));
      if (prefs.restBetweenSides) startRestTimer(REST_BETWEEN_SIDES_SECONDS);
      return;
    }

    const updated = [...exercises];
    const ex = { ...updated[currentIdx] };
    // Duration prefers the live stopwatch (running or paused-with-value); falls
    // back to the typed mm:ss field when the stopwatch was never used (manual mode).
    const durationSecs =
      swRunning || swElapsed > 0 ? Math.round(swElapsed) : parseDuration(inputDuration);
    // For a unilateral set, combine the buffered first side with the current (second)
    // inputs, then map them to left/right by their tagged side. Each side keeps its
    // own weight + reps + rpe. Non-unilateral: a plain single-side set.
    let leftW = weight, leftReps = reps, leftRpe = sessionRpe;
    let rightW: number | null = null, rightReps: number | null = null, rightRpe: number | null = null;
    if (activeUnilateral && pendingFirst) {
      const current = { side: sideEntering, weight_kg: weight, reps, rpe: sessionRpe };
      const L = pendingFirst.side === 'left' ? pendingFirst : current;
      const R = pendingFirst.side === 'right' ? pendingFirst : current;
      leftW = L.weight_kg; leftReps = L.reps; leftRpe = L.rpe;
      rightW = R.weight_kg; rightReps = R.reps; rightRpe = R.rpe;
    }
    const newSet: ActiveSet = {
      weight_kg: leftW,
      reps: leftReps,
      completed: true,
      duration_seconds: usesDuration ? durationSecs : null,
      distance_m: usesDistance ? parseDistance(inputDistance, inputUnitsRef.current.distance, knownDistances(currentEx)) : null,
      resistance: usesResistance ? typedNumber(inputResistance) : null,
      set_type: activeSetType,
      rpe: leftRpe,
      is_unilateral: activeUnilateral,
      reps_right: activeUnilateral ? rightReps : null,
      rpe_right: activeUnilateral ? rightRpe : null,
      weight_kg_right: activeUnilateral ? rightW : null,
      weights_held: activeUnilateral ? 1 : weightsHeld(currentEx.exercise),
    };

    // Find first incomplete set or add new
    const incompleteIdx = ex.sets.findIndex(s => !s.completed);
    if (incompleteIdx !== -1) {
      ex.sets = [...ex.sets];
      ex.sets[incompleteIdx] = newSet;
    } else {
      ex.sets = [...ex.sets, newSet];
    }
    updated[currentIdx] = ex;
    workout.updateExercises(updated);
    // The first-set hint is used once a set is really saved (not on the first
    // side of an L+R set, which returns above).
    setHintUsed();

    // The core loop's heartbeat. Placed after the unilateral first-side early
    // return above, so one L+R round is one event, not two.
    track('set_logged', {
      set_type: activeSetType,
      set_index: incompleteIdx !== -1 ? incompleteIdx : ex.sets.length - 1,
      was_extra_set: incompleteIdx === -1,
      is_pr: isPR,
      is_unilateral: activeUnilateral,
      has_rpe: sessionRpe != null,
      weight_kg: weight,
      reps,
      duration_seconds: durationSecs || null,
      metric_type: metricTypeOf(currentEx.exercise),
      muscle_group: currentEx.exercise.muscle_group ?? null,
      in_superset: currentEx.supersetGroup != null,
      exercise_index: currentIdx,
      workout_elapsed_seconds: workout.elapsed,
    });

    // Next unilateral set starts fresh on the configured first side.
    if (activeUnilateral) {
      setPendingFirst(null);
      setSideEntering(firstSide);
    }

    // Supersets (migration 0060): decide the next step within the group. For a normal
    // (non-grouped) set this is 'solo' and the behaviour is exactly as before.
    const step = nextSupersetStep(updated, currentIdx, exerciseFinished);
    const willAdvance = step.kind === 'advance' || (step.kind === 'round' && step.idx !== currentIdx);

    if (step.kind === 'advance') {
      // Mid-round: hop to the next behind member with NO rest. End any running rest
      // (logging a set ends the round rest from the previous round).
      stopRestTimer();
    } else if (step.kind === 'round') {
      // Round complete: a pinned round rest that survives the hop to the next round's
      // first member (a normal rest isn't torn down on the index change). Tag it with
      // the group so manual navigation OUT of the group tears it down.
      setRestGroupTarget(step.restTarget);
      setRestGroupId(updated[currentIdx]?.supersetGroup ?? null);
      startRestTimer(undefined, { kind: 'superset_round', seconds: step.restTarget });
    } else {
      // Solo or whole group finished: the normal between-sets rest.
      setRestGroupTarget(null);
      setRestGroupId(null);
      startRestTimer(undefined, { kind: 'between_sets', seconds: currentEx.restSeconds ?? null });
    }

    // Zero the duration stopwatch + field so the next set times from scratch. Done
    // BEFORE the pager hop below, not only on the stay-put path: the index-change
    // effect banks the leaving exercise's in-flight duration, and the time just
    // committed to a set is not that — leaving it would hand this exercise back a
    // pre-loaded clock next round, which then logs itself into the next set.
    if (usesDuration) {
      resetStopwatch();
      setInputDuration('0:00');
    }
    // The next set opens on the time just logged (or the target): back into
    // the cleared field. `ex` already holds the set that was just logged.
    seedTargetInputs(ex);

    if (willAdvance) {
      // Hop the pager to the next member; the index-change effects prefill the new
      // exercise's inputs + reset its per-set state, so skip the manual reset below.
      setCurrentIdx(step.idx);
      return;
    }

    // Advance input to next set's previous performance (solo / group-done / round-stay).
    const nextIdx = ex.sets.filter(s => s.completed && s.set_type !== 'warmup').length;
    const prev = currentEx.previousSets;
    if (prev && prev[nextIdx]) {
      seedWeight(prev[nextIdx].weight_kg);
      setInputReps(String(prev[nextIdx].reps));
    }
    // Per-set type + intensity reset to defaults for the next set.
    setActiveSetType('normal');
    setInputRpe(null);
  };

  // Finish current exercise
  const handleFinishExercise = () => {
    haptics.success();
    track('exercise_finished', {
      exercise_index: currentIdx,
      sets_completed: currentEx?.sets.filter((s) => s.completed).length ?? 0,
      exercise_count: exercises.length,
    });
    setExerciseFinished(prev => {
      const next = [...prev];
      next[currentIdx] = true;
      // Compute next-unfinished from the post-update array, not the stale closure value.
      const nextIdx = next.findIndex((f, i) => i > currentIdx && !f);
      if (nextIdx !== -1) {
        setTimeout(() => setCurrentIdx(nextIdx), 300);
      }
      return next;
    });
    stopExerciseTimer();
    stopRestTimer();
  };

  // End the current rest period early. Lets the user signal "ready for the next
  // set" without having to log a set just to clear the running rest timer.
  const handleSkipRest = () => {
    haptics.tap();
    track('rest_skipped', { rest_elapsed_seconds: restTimer });
    stopRestTimer();
  };

  // ── The live workout card (Lock Screen + Dynamic Island) ───────────────────
  // This screen holds the typed numbers and the rest clock, so it tells the card
  // (lib/workoutCardStore -> components/workout/WorkoutGlance) and, while it is
  // open, does the card's button presses with its own handlers.
  useEffect(() => {
    if (!currentEx) { workoutCardStore.setLogger(null); return; }
    workoutCardStore.setLogger({
      setKey: dueSetKey({ exercises, started: exerciseStarted, finished: exerciseFinished, currentIdx }),
      inputs: { weight: inputWeight, reps: inputReps, unit: inputUnitsRef.current.lift },
      screenOnly: activeUnilateral || pendingFirst != null,
      warmup: activeSetType === 'warmup',
    });
  }, [currentEx, exercises, exerciseStarted, exerciseFinished, currentIdx, inputWeight, inputReps, activeUnilateral, pendingFirst, activeSetType, units.lift]);

  // A rest that was still running when the workout was minimized goes on.
  // Declared before the effect below, which would otherwise clear it first.
  useEffect(() => {
    const rest = workoutCardStore.rest();
    if (!rest || rest.startMs + rest.seconds * 1000 <= Date.now()) return;
    lastSetTimeRef.current = rest.startMs;
    const tick = () => { if (lastSetTimeRef.current) setRestTimer(Math.floor((Date.now() - lastSetTimeRef.current) / 1000)); };
    tick();
    setRestGroupTarget(rest.seconds);
    setRestGroupId(rest.group);
    setIsResting(true);
    if (restTimerRef.current) clearInterval(restTimerRef.current);
    restTimerRef.current = setInterval(tick, 1000);
  }, []);
  const firstRestPublish = useRef(true);
  useEffect(() => {
    if (firstRestPublish.current) { firstRestPublish.current = false; return; }
    const seconds = restOverrideTarget ?? restGroupTarget ?? (currentEx?.restSeconds ?? 0);
    const startMs = lastSetTimeRef.current;
    workoutCardStore.setRest(isResting && startMs != null && seconds > 0 ? { startMs, seconds, group: restGroupId } : null);
    // `exercises`: a set logged during a rest starts a new one with the same target.
  }, [isResting, restOverrideTarget, restGroupTarget, restGroupId, currentEx?.restSeconds, exercises, workout.isPaused]);

  const handleCardAction = (a: CardAction) => {
    switch (a.kind) {
      case 'log':
        if (!exerciseStarted[currentIdx]) handleStartExercise();
        handleLogSet(a.value);
        break;
      case 'reps':
        markEdited();
        setInputReps(String(a.value));
        break;
      case 'restAdd': {
        if (!isResting) break;
        const seconds = restOverrideTarget ?? restGroupTarget ?? (currentEx?.restSeconds ?? 0);
        const target = restAddedSeconds({ startMs: lastSetTimeRef.current ?? a.at * 1000, seconds }, a.value, a.at * 1000);
        if (restOverrideTarget != null) setRestOverrideTarget(target);
        else setRestGroupTarget(target); // pinned for this rest only
        break;
      }
      case 'next': {
        const next = startNextExercise({ exercises, started: exerciseStarted, finished: exerciseFinished, currentIdx });
        if (!next) break;
        stopRestTimer();
        setExerciseStarted(next.started);
        setExerciseFinished(next.finished);
        setCurrentIdx(next.currentIdx);
        startExerciseTimer();
        break;
      }
    }
  };
  const cardActionRef = useRef(handleCardAction);
  cardActionRef.current = handleCardAction;
  const isThisWorkout = workout.isActive && workout.routineId === id;
  useEffect(() => {
    if (!isThisWorkout) return;
    workoutCardStore.setHandler((a) => cardActionRef.current(a));
    return () => workoutCardStore.setHandler(null);
  }, [isThisWorkout]);

  // Delete a set
  const handleDeleteSet = (setIdx: number) => {
    haptics.tap();
    const updated = [...exercises];
    const ex = { ...updated[currentIdx] };
    track('set_deleted', {
      set_index: setIdx,
      set_type: ex.sets[setIdx]?.set_type ?? null,
      was_completed: !!ex.sets[setIdx]?.completed,
    });
    ex.sets = ex.sets.filter((_, i) => i !== setIdx);
    updated[currentIdx] = ex;
    workout.updateExercises(updated);
  };

  // Look up the most recent finished workout that contained this exercise and return its sets in order.
  // Mirrors the per-routine prefetch in the load effect, but for a single exercise added ad-hoc (e.g. a
  // blank workout where there's no routine to prefetch from).
  const fetchPreviousSetsForExercise = async (
    resolvedId: string | null,
    name: string
  ): Promise<{ weight_kg: number; reps: number }[] | undefined> => {
    if (!isSupabaseConfigured || !resolvedId || resolvedId.startsWith('temp-')) {
      return getPreviousPerformanceForExerciseName(name);
    }
    // Local-first: use the on-device history first (pending queue + cached
    // workouts); only hit the network when we have nothing locally for it.
    const local = getLocalPreviousPerformance(user?.id, [name])[name];
    if (local && local.length > 0) return local;
    try {
      const { data: rows } = await supabase
        .from('workout_sets')
        .select('weight_kg, reps, "order", set_type, workout_id, workouts!inner(finished_at)')
        .eq('exercise_id', resolvedId)
        .not('workouts.finished_at', 'is', null);
      if (!rows || rows.length === 0) return undefined;
      // Warmups never seed prefill / PR comparison.
      const working = (rows as any[]).filter(r => r.set_type !== 'warmup');
      if (working.length === 0) return undefined;
      // Sort client-side by workouts.finished_at DESC. PostgREST's
      // .order('finished_at', { foreignTable: 'workouts' }) silently no-ops
      // (workout_sets has no finished_at column), so trusting rows[0] would
      // return whichever workout Postgres happened to scan first — usually
      // the OLDEST one. Sorting locally guarantees most-recent first.
      const sorted = working.slice().sort((a, b) => {
        const af = String(a.workouts?.finished_at ?? '');
        const bf = String(b.workouts?.finished_at ?? '');
        return bf.localeCompare(af);
      });
      const firstWorkoutId = sorted[0].workout_id;
      const filtered = sorted
        .filter(r => r.workout_id === firstWorkoutId)
        .map((r, i) => ({
          weight_kg: Number(r.weight_kg),
          reps: r.reps as number,
          order: r.order ?? i,
        }))
        .sort((a, b) => a.order - b.order);
      return filtered.length > 0
        ? filtered.map(({ weight_kg, reps }) => ({ weight_kg, reps }))
        : undefined;
    } catch {
      return undefined;
    }
  };

  // resolveExerciseRow now lives in lib/exerciseResolve.ts so the background sync
  // flusher can reuse it (resolving temp exercises at sync time). It takes the
  // Supabase client as an argument since it's no longer a closure.

  // Add exercise from library
  const addExercise = (ex: ExerciseDef) => {
    haptics.tap();
    track('exercise_added', {
      source: 'library',
      position: exercises.length,
      muscle_group: ex.muscle_group ?? null,
      metric_type: ex.metric_type ?? null,
      workout_elapsed_seconds: workout.elapsed,
    });
    // Optimistic: add immediately with a temp id and default sets, close modal.
    // Real exercise row + previous-set defaults are fetched in the background
    // by reconcileExerciseRow.
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const targetSets = 3;
    const newEx: ActiveWorkoutExercise = {
      exercise: { id: tempId, name: ex.name, muscle_group: ex.muscle_group, category: ex.category, metric_type: ex.metric_type },
      sets: Array.from({ length: targetSets }, () => ({ weight_kg: 0, reps: 10, completed: false })),
      targetSets,
      repsMin: 8,
      repsMax: 12,
      restSeconds: 90,
    };
    workout.updateExercises(prev => [...prev, newEx]);
    setExerciseStarted(prev => [...prev, false]);
    setExerciseFinished(prev => [...prev, false]);
    setShowAddExercise(false);
    setTimeout(() => setCurrentIdx(exercises.length), 100);

    void reconcileExerciseRow(ex, tempId);
  };

  // Create a custom exercise (def + set/rep/rest targets from the picker's
  // custom form) and add it to the workout
  const addCustomExercise = (def: ExerciseDef, details: CustomExerciseDetails) => {
    track('custom_exercise_created', {
      source: 'in_workout',
      muscle_group: def.muscle_group ?? null,
      metric_type: def.metric_type ?? null,
      sets: details.sets,
      is_guest: isGuestSession,
    });
    // Optimistic: temp id + default sets, close modal instantly. Reconcile fetches
    // the real exercise row and previous-set defaults in the background.
    const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const newEx: ActiveWorkoutExercise = {
      exercise: { id: tempId, name: def.name, muscle_group: def.muscle_group, category: def.category, metric_type: def.metric_type },
      sets: Array.from({ length: details.sets }, () => ({ weight_kg: 0, reps: details.repsMin, completed: false })),
      targetSets: details.sets,
      repsMin: details.repsMin,
      repsMax: details.repsMax,
      restSeconds: details.restSeconds,
    };
    workout.updateExercises(prev => [...prev, newEx]);
    setExerciseStarted(prev => [...prev, false]);
    setExerciseFinished(prev => [...prev, false]);
    setShowAddExercise(false);
    setTimeout(() => setCurrentIdx(exercises.length), 100);

    void reconcileExerciseRow(def, tempId);
  };

  // Background: swap the temp-id placeholder for the real DB row once resolved,
  // and pre-populate sets with the user's previous performance for this exercise
  // (a feature from PR #6). Only overwrites the sets if the user hasn't started
  // recording yet — checked via `completed: false` on every set. Already-started
  // exercises keep their in-progress values untouched.
  //
  // On resolve failure (offline) the exercise keeps its temp id; its sets are
  // NOT lost — the finish queues them with the exercise def, and the flusher
  // resolves it at sync time (and parks the entry with an error if it ever
  // genuinely can't resolve, rather than dropping the sets silently).
  const reconcileExerciseRow = async (def: ExerciseDef, tempId: string) => {
    if (isGuestSession) {
      const prev = await fetchPreviousSetsForExercise(null, def.name);
      const guestBests = getGuestAllTimeBestWeight([def.name]);
      if (!prev || prev.length === 0) {
        if (guestBests[def.name] !== undefined) {
          workout.updateExercises(prevExs => prevExs.map(e => {
            if (e.exercise.id !== tempId) return e;
            return { ...e, allTimeBestWeight: guestBests[def.name] };
          }));
        }
        return;
      }
      workout.updateExercises(prevExs => prevExs.map(e => {
        if (e.exercise.id !== tempId) return e;
        const userStarted = e.sets.some(s => s.completed);
        if (userStarted) return { ...e, previousSets: prev, allTimeBestWeight: guestBests[def.name] };
        return {
          ...e,
          previousSets: prev,
          allTimeBestWeight: guestBests[def.name],
          sets: e.sets.map((s, i) => ({
            weight_kg: prev[i]?.weight_kg ?? s.weight_kg,
            reps: prev[i]?.reps ?? s.reps,
            completed: false,
          })),
        };
      }));
      return;
    }

    const resolved = await resolveExerciseRow(supabase, def);
    if (!resolved) {
      return;
    }
    const prev = await fetchPreviousSetsForExercise(resolved.id, def.name);
    const localBests = getLocalAllTimeBestWeight(user?.id, [def.name]);
    // This swaps the exercise's id below, and both the edit guard and the input
    // drafts are keyed by it — carry them across so a weight typed before the
    // real row landed isn't orphaned under the dead temp id. The draft only
    // moves when the resolved id is still unique in the workout: two ad-hoc
    // copies of one exercise resolve to the SAME row id, and a shared key would
    // hand the second copy the first one's numbers.
    if (editedForExRef.current === tempId) editedForExRef.current = resolved.id;
    // Same for the reset effect's identity: this is the SAME exercise wearing a
    // new id, so it must not read as the exercise having changed underneath the
    // open slot — that would wipe a running stopwatch or a half-entered side the
    // moment the real row landed.
    if (prevExIdRef.current === tempId) prevExIdRef.current = resolved.id;
    const tempDraft = inputDraftsRef.current[tempId];
    delete inputDraftsRef.current[tempId];
    const collides = exercisesRef.current.some(
      e => e.exercise.id === resolved.id && e.exercise.id !== tempId);
    // Two copies resolve one at a time, so the collision only appears when the
    // SECOND one lands — by which point the first has already banked a draft
    // under the shared id. Drop it rather than hand it to whichever copy opens
    // next; both fall back to the recomputed seed.
    if (collides) delete inputDraftsRef.current[resolved.id];
    else if (tempDraft) inputDraftsRef.current[resolved.id] = tempDraft;
    workout.updateExercises(prevExs => prevExs.map(e => {
      if (e.exercise.id !== tempId) return e;
      const userStarted = e.sets.some(s => s.completed);
      const nextSets = !userStarted && prev && prev.length > 0
        ? e.sets.map((s, i) => ({
            weight_kg: prev[i]?.weight_kg ?? s.weight_kg,
            reps: prev[i]?.reps ?? s.reps,
            completed: false,
          }))
        : e.sets;
      return {
        ...e,
        exercise: resolved,
        sets: nextSets,
        previousSets: prev || undefined,
        allTimeBestWeight: localBests[def.name],
      };
    }));
  };

  // Swap the open exercise, before its first logged set. The slot keeps its
  // sets, reps, rest and superset; the new exercise's own last session fills
  // the numbers at once from this device, and reconcileExerciseRow refreshes
  // them from the server a moment later. The workout still counts as its
  // routine's session; the end-of-session routine question offers to keep it.
  const swapCurrentExercise = (row: SwapCatalogRow, tier: SwapTier | 'back') => {
    const slot = exercises[currentIdx];
    if (!slot || !canSwapLive(slot, !!exerciseFinished[currentIdx])) return;
    const def: ExerciseDef = {
      name: row.name,
      muscle_group: row.muscle_group,
      category: row.category,
      metric_type: (row.metric_type ?? undefined) as ExerciseDef['metric_type'],
    };
    const to = { id: row.id, name: row.name, muscle_group: row.muscle_group, category: row.category, metric_type: def.metric_type };
    const key = row.name.trim().toLowerCase();
    const prev = getLocalPreviousPerformance(user?.id, [row.name]);
    const prevSets = prev[row.name] ?? prev[key];
    const best = getLocalAllTimeBestWeight(user?.id, [row.name])[row.name];
    track('workout_exercise_swapped', {
      tier,
      exercise_index: currentIdx,
      done_before: !!prevSets?.length,
      tagged: !!row.swap_pattern,
      workout_elapsed_seconds: workout.elapsed,
    });
    haptics.selection();
    // The old exercise's timers, typed numbers and edit guard belong to it.
    stopExerciseTimer();
    stopRestTimer();
    delete inputDraftsRef.current[slot.exercise.id];
    if (editedForExRef.current === slot.exercise.id) editedForExRef.current = null;
    workout.updateExercises(prevExs => prevExs.map((e, i) => (i === currentIdx
      ? swapLiveSlot(e, to, { previousSets: prevSets, allTimeBestWeight: best }) as typeof e
      : e)));
    setExerciseStarted(prevS => prevS.map((v, i) => (i === currentIdx ? false : v)));
    setShowSwapSheet(false);
    void reconcileExerciseRow(def, row.id);
  };

  // Remove exercise. Removing the last one is allowed — the screen falls back
  // to its "No exercises yet" empty state, where the user can add another or
  // cancel out. (Blocking the delete with no feedback just dead-ends them.)
  const removeExercise = () => {
    if (exercises.length === 0) return;
    haptics.warning();
    track('exercise_removed', {
      exercise_index: currentIdx,
      had_completed_sets: !!exercises[currentIdx]?.sets.some((s) => s.completed),
      remaining_count: exercises.length - 1,
    });
    // Stop the local exercise/rest timers before the list shifts, so they don't
    // leak into whatever exercise slides into this index.
    stopExerciseTimer();
    stopRestTimer();
    const updated = exercises.filter((_, i) => i !== currentIdx);
    const newStarted = exerciseStarted.filter((_, i) => i !== currentIdx);
    const newFinished = exerciseFinished.filter((_, i) => i !== currentIdx);
    // Removing a member can leave a superset with one member — normalize dissolves it.
    workout.updateExercises(normalizeSupersetGroups(updated));
    setExerciseStarted(newStarted);
    setExerciseFinished(newFinished);
    if (currentIdx >= updated.length) setCurrentIdx(Math.max(0, updated.length - 1));
  };

  // ── Coach edits to the live session ─────────────────────────────────────────
  // Coach Drona's edit_active_workout, landed. The coach proposes, the user taps
  // Apply in the chat, and this is where it becomes real. Everything the coach
  // sends has already been through planCoachWorkoutEdit, which resolves each
  // operation against the CURRENT list by name (not the coach's index) and
  // refuses to swap or drop an exercise with logged sets, so what arrives here
  // is a list of steps that are safe to run in order.
  //
  // Reuses the same machinery as a manual add: temp id now, real row and
  // previous-session numbers filled in by reconcileExerciseRow a moment later.
  const applyCoachWorkoutEdit = useCallback((ops: CoachWorkoutEditOp[]): CoachEditApplyResult => {
    const { steps, skipped } = planCoachWorkoutEdit(
      exercises.map((e) => ({
        name: e.exercise.name,
        hasLoggedSets: e.sets.some((s) => s.completed),
      })),
      ops,
    );
    if (steps.length === 0) return { applied: 0, skipped };

    // Build the whole result locally, then commit once — a half-applied list
    // with mismatched started/finished arrays would be worse than no change.
    const items = exercises.slice();
    const started = exerciseStarted.slice();
    const finished = exerciseFinished.slice();
    const pendingReconcile: { def: ExerciseDef; tempId: string }[] = [];
    // The pager must keep pointing at the same exercise when inserts and
    // removals shift the list under it.
    let nextIdx = currentIdx;
    // Whether the exercise the user is actually looking at changed identity —
    // its timers and per-set input state belong to the old movement.
    let currentReplaced = false;
    let applied = 0;

    for (const step of steps) {
      const { op } = step;
      if (step.action === 'remove') {
        items.splice(step.index, 1);
        started.splice(step.index, 1);
        finished.splice(step.index, 1);
        if (step.index < nextIdx) nextIdx -= 1;
        else if (step.index === nextIdx) currentReplaced = true;
        applied += 1;
        continue;
      }

      if (step.action === 'update') {
        const ex = items[step.index];
        const targetSets = op.sets ?? ex.targetSets;
        const repsMin = op.repsMin ?? ex.repsMin;
        const repsMax = Math.max(op.repsMax ?? ex.repsMax, repsMin);
        // Never drop a set the user has already logged: trimming stops just
        // past the LAST completed one. Counting completed sets instead would
        // cut a logged set loose whenever the completed ones aren't the
        // leading run (a set edited out of order leaves exactly that shape).
        const lastCompleted = ex.sets.reduce((last, s, i) => (s.completed ? i : last), -1);
        const finalSets = Math.max(targetSets, lastCompleted + 1);
        const sets = ex.sets.slice(0, finalSets);
        while (sets.length < finalSets) sets.push({ weight_kg: 0, reps: repsMin, completed: false });
        items[step.index] = {
          ...ex,
          sets,
          targetSets: finalSets,
          repsMin,
          repsMax,
          restSeconds: op.restSeconds ?? ex.restSeconds,
          coachNote: op.note ?? ex.coachNote,
        };
        applied += 1;
        continue;
      }

      // replace / add — both bring a new movement into the session.
      const name = op.exerciseName;
      if (!name) continue;
      // Prefer the catalog's own spelling and metadata; fall back to the
      // coach's string, which resolveExerciseRow will create as a new row.
      const def: ExerciseDef = findCatalogExerciseByName(name, user?.id)
        ?? { name, muscle_group: 'Other', category: 'Other' };
      const outgoing = step.action === 'replace' ? items[step.index] : null;
      // Unstated targets carry over from the exercise being replaced: a swap is
      // a change of movement, not a change of prescription.
      const targetSets = op.sets ?? outgoing?.targetSets ?? 3;
      const repsMin = op.repsMin ?? outgoing?.repsMin ?? 8;
      const repsMax = Math.max(op.repsMax ?? outgoing?.repsMax ?? 12, repsMin);
      const tempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newEx: ActiveWorkoutExercise = {
        exercise: {
          id: tempId,
          name: def.name,
          muscle_group: def.muscle_group,
          category: def.category,
          metric_type: def.metric_type,
        },
        sets: Array.from({ length: targetSets }, () => ({ weight_kg: 0, reps: repsMin, completed: false })),
        targetSets,
        repsMin,
        repsMax,
        restSeconds: op.restSeconds ?? outgoing?.restSeconds ?? 90,
        coachNote: op.note ?? undefined,
        // A swap inherits its slot's superset membership, so replacing one
        // half of a paired round leaves the pairing intact.
        supersetGroup: outgoing?.supersetGroup ?? null,
      };

      if (step.action === 'replace') {
        items[step.index] = newEx;
        started[step.index] = false;
        finished[step.index] = false;
        if (step.index === nextIdx) currentReplaced = true;
      } else {
        items.splice(step.index, 0, newEx);
        started.splice(step.index, 0, false);
        finished.splice(step.index, 0, false);
        if (step.index <= nextIdx) nextIdx += 1;
      }
      pendingReconcile.push({ def, tempId });
      applied += 1;
    }

    if (applied === 0) return { applied: 0, skipped };

    // The reset effect below fires its own selection buzz when the open
    // exercise changes, so only speak up here when it won't.
    if (!currentReplaced) haptics.success();
    // The open exercise is a different movement now: its stopwatch, set type,
    // RPE and half-logged unilateral side all belonged to the old one. The
    // index hasn't changed, so nudge the index-change reset effect into
    // running (it re-runs on `exercises`, and fires when prevIdx disagrees).
    if (currentReplaced) {
      stopExerciseTimer();
      stopRestTimer();
      prevIdxRef.current = -1;
      // Was `inputEditedRef.current = false` before the shared-draft rework
      // (51677ad) replaced that boolean with an exercise-id ref. The rename
      // missed this one call site, leaving a reference to a name that no
      // longer exists: a ReferenceError the moment a coach edit replaces the
      // open exercise. Same clear as the index-change reset path does.
      editedForExRef.current = null;
    }
    // A removal can leave a superset holding one member; normalize dissolves it.
    workout.updateExercises(normalizeSupersetGroups(items));
    setExerciseStarted(started);
    setExerciseFinished(finished);
    const clamped = Math.max(0, Math.min(nextIdx, items.length - 1));
    if (clamped !== currentIdx) setCurrentIdx(clamped);

    for (const { def, tempId } of pendingReconcile) void reconcileExerciseRow(def, tempId);

    return { applied, skipped };
  }, [exercises, exerciseStarted, exerciseFinished, currentIdx, user?.id, workout, stopExerciseTimer, stopRestTimer]);

  // What the coach sheet calls. The sheet closes itself on any success, so the
  // toast is the only thing telling the user the change landed on the screen
  // they're now looking at. Anything refused stays in the chat card instead.
  const handleCoachWorkoutEdit = useCallback((ops: CoachWorkoutEditOp[]): CoachEditApplyResult => {
    const result = applyCoachWorkoutEdit(ops);
    track('coach_workout_edit_applied', {
      ops_count: ops.length,
      applied: result.applied,
      skipped: result.skipped.length,
    });
    if (result.applied > 0) {
      toast.success(result.applied === 1 ? 'Workout updated' : `${result.applied} changes applied`);
    }
    return result;
  }, [applyCoachWorkoutEdit, toast]);

  // Ad-hoc supersets: group / ungroup the open exercise with its neighbour mid-workout.
  // The grouping rides ActiveWorkoutExercise.supersetGroup, so the interleave kicks in on
  // the next logged set and the group is stamped onto every set at finish (live + past).
  const clearGroupRest = () => {
    // Grouping changed: a pinned round-rest belongs to the OLD group shape. Stop the
    // whole rest when one is running — merely unpinning would silently retarget the
    // countdown to the open exercise's (often shorter) rest and could fire an instant
    // spurious "rest done" buzz. A plain between-sets rest (no pin) is left to run.
    if (restGroupTarget != null) stopRestTimer();
    else {
      setRestGroupTarget(null);
      setRestGroupId(null);
    }
  };
  const applySupersetPicks = (picked: number[]) => {
    // Pair the open exercise with the picked ones: they MOVE to sit right after it
    // (contiguity is the invariant), extending its group when it already has one.
    const res = groupWithPartners(exercises, currentIdx, picked);
    if (res.items === exercises) return; // no valid picks
    haptics.selection();
    track('superset_created', {
      partner_count: picked.length,
      extended_existing: currentEx?.supersetGroup != null,
      mid_workout: !!exerciseStarted[currentIdx],
    });
    const map = res.indexMap;
    const newIdx = map[currentIdx];
    const gAfter = res.items[newIdx]?.supersetGroup ?? null;
    // If ANY member of the new group is already being trained, start them all — you
    // can't half-start a back-to-back superset, and the interleave hops into the
    // members. (Any-member, not just the open one: picking a started exercise from
    // an unstarted one would otherwise leave the group half-started and the auto-hop
    // would land on the Start gate mid-round.)
    commitReorder(res.items, map, (newStarted) => {
      if (gAfter == null) return newStarted;
      const anyStarted = res.items.some((e, i) => e.supersetGroup === gAfter && newStarted[i]);
      if (!anyStarted) return newStarted;
      // The open exercise may have just flipped live — bring up its sub-timer the
      // way handleStartExercise would.
      if (!exerciseStarted[currentIdx]) startExerciseTimer();
      return newStarted.map((st, i) => (res.items[i]?.supersetGroup === gAfter ? true : st));
    });
    clearGroupRest();
  };
  // Commit a new exercise order. `map` is old index -> new index; the started /
  // finished flags follow their exercise, and the OPEN exercise stays open.
  const commitReorder = (
    items: ActiveWorkoutExercise[],
    map: number[],
    adjustStarted?: (started: boolean[]) => boolean[],
  ) => {
    const remap = <V,>(arr: V[]): V[] => {
      const out = arr.slice();
      map.forEach((ni, oi) => { out[ni] = arr[oi]; });
      return out;
    };
    const newIdx = map[currentIdx];
    const newStarted = remap(exerciseStarted);
    workout.updateExercises(items);
    setExerciseStarted(adjustStarted ? adjustStarted(newStarted) : newStarted);
    setExerciseFinished(remap(exerciseFinished));
    if (newIdx !== currentIdx) {
      // Same exercise, new position. Move the pager WITHOUT letting the index-keyed
      // effects treat it as navigation: prevIdxRef gates the reset effect (stopwatch,
      // half-logged side), skipPrefillRef gates the input-prefill effect (typed
      // weight/reps). Move the strip in the same beat so the reordered pager doesn't
      // paint one frame at the old offset and then teleport (the currentIdx sync
      // effect re-asserts the value).
      prevIdxRef.current = newIdx;
      skipPrefillRef.current = true;
      scrollX.value = -newIdx * winW;
      setCurrentIdx(newIdx);
    }
  };
  // Pill row drag: hold a pill to unlock reorder mode, then drag it (see
  // ExercisePillStrip). The rules for supersets live in lib/exerciseOrder.
  const [pillReorderMode, setPillReorderMode] = useState(false);
  const handleMoveExercise = (from: number, to: number) => {
    const res = moveExercise(exercises, from, to);
    if (res.items === exercises) return;
    track('exercise_reordered', {
      exercise_count: exercises.length,
      moved_open_exercise: from === currentIdx,
      superset_changed: res.groupsChanged,
      mid_workout: exerciseStarted.some(Boolean),
    });
    commitReorder(res.items, res.indexMap);
    // A pinned round rest belongs to the old superset shape.
    if (res.groupsChanged) clearGroupRest();
  };
  const breakSuperset = () => {
    if (currentEx?.supersetGroup == null) return;
    clearGroupRest();
    const g = currentEx.supersetGroup;
    track('superset_broken', { group_size: exercises.filter((e) => e.supersetGroup === g).length });
    // Members that grouping auto-started but the user never trained (zero completed
    // sets) go back behind the Start gate; the open exercise keeps its state. Read
    // membership BEFORE dissolveGroupAt nulls the group ids.
    setExerciseStarted((prev) => prev.map((st, i) =>
      st && i !== currentIdx
        && exercises[i]?.supersetGroup === g
        && !exercises[i].sets.some((s) => s.completed)
        ? false : st));
    workout.updateExercises(dissolveGroupAt(exercises, currentIdx));
  };

  // Leave the workout screen. After a reload/deep-link this screen can be the
  // only route in the stack, where router.back() dispatches GO_BACK with no
  // target (a dev warning, and a no-op close in production). Fall back to the
  // dashboard when there's nothing to go back to.
  const leaveWorkout = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/(app)');
  };

  // Cancel workout
  const handleCancel = () => {
    // The logger keyboard may still be up; the confirm drawer has no inputs,
    // so drop it rather than let the drawer open underneath it.
    Keyboard.dismiss();
    setShowCancelAlert(true);
  };

  // Minimize — leave the screen with the session still live. The tab layout's
  // mini workout bar is the way back in.
  const handleMinimize = () => {
    Keyboard.dismiss();
    track('workout_minimized', {
      elapsed_seconds: workout.elapsed,
      completed_sets: exercises.reduce((n, e) => n + e.sets.filter((s) => s.completed).length, 0),
      exercise_index: currentIdx,
    });
    // This unmounts the screen and every draft living in it, and an in-app
    // navigation fires no AppState transition, so the debounced write is the only
    // thing that would have saved the last ~800ms of typing. Reopening inside that
    // window would read the pre-edit snapshot AND consume it, so the later write
    // couldn't rescue it either. Flush before leaving. Deliberately not done in an
    // unmount cleanup: cancelling races the provider re-render that clears
    // isActive, and a flush landing first would resurrect a discarded session.
    workout.flushCapture();
    leaveWorkout();
  };

  const finishWithoutSaving = (reason: 'cancelled' | 'no_sets') => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    track('workout_discarded', {
      reason,
      duration_seconds: workout.elapsed,
      exercise_count: workout.exercises.length,
    });
    workout.finishWorkout();
    leaveWorkout();
  };

  const confirmCancel = () => {
    haptics.warning();
    setShowCancelAlert(false);
    finishWithoutSaving('cancelled');
  };

  const confirmFinishWithoutSaving = () => {
    setShowNoSetsAlert(false);
    finishWithoutSaving('no_sets');
  };

  // Switch guard (see isSwitchAttempt): the user tapped "start" on a different
  // routine while one was already in progress.
  // Keep — abandon the errant push and return to where they were; the active
  // session stays live in the mini bar. Fall back to its full screen when
  // there's nothing to go back to (e.g. a cold deep link).
  const keepCurrentWorkout = useCallback(() => {
    setShowSwitchAlert(false);
    if (router.canGoBack()) router.back();
    else router.replace(`/workout/${workout.routineId}` as any);
  }, [router, workout.routineId]);

  // Discard — drop the in-progress session, then re-run the load effect (now
  // that isActive is false) to fetch and start the requested routine in place.
  const discardAndSwitch = useCallback(() => {
    setShowSwitchAlert(false);
    setLoading(true);
    // Stop the local timers before the screen reloads into the new routine.
    stopExerciseTimer();
    stopRestTimer();
    track('workout_discarded', {
      reason: 'switched_routine',
      duration_seconds: workout.elapsed,
      exercise_count: workout.exercises.length,
    });
    workout.finishWorkout();
    // The screen reloads in place, so the PR counter does not reset by unmount.
    prCountRef.current = 0;
    setReloadKey((k) => k + 1);
  }, [stopExerciseTimer, stopRestTimer, workout.finishWorkout]);

  // Suggest a legible default name for a blank workout from what was actually
  // trained, so even a no-edit save reads well in history ("Chest & Back"
  // instead of "New Workout"). Falls back to time of day when muscle groups
  // are unknown.
  const suggestWorkoutName = () => {
    const groups = Array.from(new Set(
      exercises
        .filter(e => e.sets.some(s => s.completed))
        .map(e => e.exercise.muscle_group)
        .filter((g): g is string => !!g && g !== 'Other')
    ));
    const hour = new Date().getHours();
    const timeOfDay = hour < 12 ? 'Morning' : hour < 17 ? 'Afternoon' : 'Evening';
    if (groups.length === 1) return `${groups[0]} Day`;
    if (groups.length === 2) return `${groups[0]} & ${groups[1]}`;
    if (groups.length === 3) return `${groups[0]}, ${groups[1]} & ${groups[2]}`;
    if (groups.length >= 4) return 'Full Body';
    return `${timeOfDay} Workout`;
  };

  // Finish workout
  const handleFinishWorkout = () => {
    // Same as cancel: don't let the finish sheet/alert open under a keyboard
    // left up by the set logger.
    Keyboard.dismiss();
    const count = exercises.flatMap(e => e.sets.filter(s => s.completed)).length;
    const hasNotes = exercises.some(e => !!e.sessionNote?.trim());
    track('workout_finish_opened', {
      set_count: count,
      has_notes: hasNotes,
      elapsed_seconds: workout.elapsed,
    });
    if (count === 0) {
      setShowNoSetsAlert(true);
      return;
    }
    setFinishSetCount(count);
    // Default to the routine or suggested name and the session's start time.
    setFinishStartedAt(new Date(Date.now() - workout.elapsed * 1000));
    setFinishName(workout.routineId === 'new' ? suggestWorkoutName() : workout.routineName);
    setFinishNotes('');
    setSaveAsRoutine(false);
    setRoutineNameInput('');
    setFinishOpenId(n => n + 1);
    setShowFinishSheet(true);
  };

  // The routine name input is deliberately not pre-filled: while it stays
  // empty it tracks the workout name (live placeholder + fallback at save),
  // so renaming the workout after enabling the toggle still names the routine
  // correctly. Pre-filling froze the suggestion and dropped later renames.
  const toggleSaveAsRoutine = () => setSaveAsRoutine(v => !v);

  // Create a routine from the exercises performed this session: sets = what was
  // actually completed, rep range = the min/max reps logged, rest carried over.
  // Returns the new routine id (so the workout can link to it) or null on
  // failure — callers treat failure as non-fatal so the workout itself still saves.
  const createRoutineFromSession = async (name: string): Promise<string | null> => {
    const performed = exercises.filter(e => e.sets.some(s => s.completed));
    if (performed.length === 0) return null;
    track('routine_created', { mode: 'create', source: 'workout_finish', exercise_count: performed.length, is_guest: isGuestSession });
    const buildRow = (ex: ActiveWorkoutExercise) => {
      const reps = ex.sets.filter(s => s.completed).map(s => s.reps);
      return {
        sets: reps.length,
        reps_min: Math.min(...reps),
        reps_max: Math.max(...reps),
        rest_seconds: ex.restSeconds ?? 90,
        // A slot that came from a routine with a time / distance target keeps it.
        ...sessionTargets(ex),
      };
    };

    // Branch on the same guest test confirmFinish uses for the workout itself,
    // so the routine id handed back always matches the store the workout saves
    // to (a guest-r id must never reach Postgres).
    const clerkId = user?.id;
    if (isGuestSession) {
      const routineId = `guest-r-${Date.now()}`;
      addGuestRoutine({
        id: routineId,
        user_id: 'guest',
        name,
        description: 'Saved from a logged workout',
        color: undefined as any,
        created_at: new Date().toISOString(),
        routine_exercises: performed.map((ex, i) => ({
          id: `gre-${Date.now()}-${i}`,
          exercise_id: ex.exercise.id,
          order: i,
          ...buildRow(ex),
          exercises: {
            id: ex.exercise.id,
            name: ex.exercise.name,
            muscle_group: ex.exercise.muscle_group || 'Other',
            category: ex.exercise.category || 'Custom',
            ...(ex.exercise.metric_type ? { metric_type: ex.exercise.metric_type } : {}),
          },
        })),
      } as any);
      return routineId;
    }

    if (!clerkId) return null;
    // Local-first: build the routine from the session, optimistically cache it,
    // and enqueue it. The workout links to its client-generated id; SyncProvider
    // flushes routines before workouts so the FK resolves. temp exercises are
    // kept (resolved by name at flush) rather than dropped.
    const routineId = newClientId();
    const entry: PendingRoutine = {
      schema: 1,
      routineId,
      ownerId: clerkId,
      name,
      description: 'Saved from a logged workout',
      color: null,
      createdAtIso: new Date().toISOString(),
      exercises: performed.map((ex, i) => {
        const r = buildRow(ex);
        return {
          def: {
            name: ex.exercise.name,
            muscle_group: ex.exercise.muscle_group || 'Other',
            category: ex.exercise.category || 'Custom',
            ...(ex.exercise.metric_type ? { metric_type: ex.exercise.metric_type } : {}),
          },
          resolvedExerciseId: String(ex.exercise.id).startsWith('temp-') ? null : ex.exercise.id,
          order: i,
          sets: r.sets,
          reps_min: r.reps_min,
          reps_max: r.reps_max,
          rest_seconds: r.rest_seconds,
          target_duration_seconds: r.target_duration_seconds ?? null,
          target_distance_m: r.target_distance_m ?? null,
          note: null,
          // Carry the superset grouping into the saved routine (migration 0060).
          superset_group: ex.supersetGroup ?? null,
        };
      }),
      phase: 'queued',
      attempts: 0,
      nextAttemptAt: 0,
      createdAt: Date.now(),
    };
    applyRoutineToCache(clerkId, entry);
    await enqueueRoutine(clerkId, entry);
    return routineId;
  };

  // ---- Post-save routine sync -------------------------------------------
  // When a workout started from a routine, the user may have added or removed
  // exercises mid-session. After the workout saves, diff the final session
  // list against the routine and offer to update the routine to match.
  // Comparison is by exercise name (case-insensitive): re-adding the same
  // movement under a different DB row or an unresolved temp id shouldn't
  // read as a change.

  const normExName = (s: string) => s.trim().toLowerCase();

  // Session exercises deduped by name — the same movement added twice still
  // maps to a single routine entry.
  const dedupeSessionExercises = (exs: ActiveWorkoutExercise[]) => {
    const seen = new Set<string>();
    return exs.filter(e => {
      const key = normExName(e.exercise.name);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  // Sets for a routine entry created from a session exercise: what was
  // actually performed when sets were logged, else the configured target.
  const sessionSetCount = (ex: ActiveWorkoutExercise) => {
    const done = ex.sets.filter(s => s.completed).length;
    return done > 0 ? done : ex.targetSets;
  };

  const buildGuestRoutineSyncOffer = (): RoutineSyncOffer | null => {
    const rid = workout.routineId;
    if (!rid || rid === 'new') return null;
    // Hardcoded sample routines are read-only; only user-created guest
    // routines can be updated in place.
    if (!getGuestRoutines().some(r => r.id === rid)) return null;
    const routine = findGuestRoutine(rid);
    if (!routine) return null;

    const sessionExs = dedupeSessionExercises(exercises);
    const sessionNames = new Set(sessionExs.map(e => normExName(e.exercise.name)));
    const routineNames = new Set(routine.routine_exercises.map(re => normExName(re.exercises?.name || '')));

    const added = sessionExs.filter(e => !routineNames.has(normExName(e.exercise.name)));
    const kept = routine.routine_exercises.filter(re => sessionNames.has(normExName(re.exercises?.name || '')));
    const removed = routine.routine_exercises.filter(re => !sessionNames.has(normExName(re.exercises?.name || '')));
    if (added.length === 0 && removed.length === 0) return null;

    const nextOrder = routine.routine_exercises.reduce((m, re) => Math.max(m, (re.order ?? 0) + 1), 0);
    const guestExercises = [
      ...kept,
      ...added.map((ex, i) => ({
        id: `gre-${Date.now()}-${i}`,
        order: nextOrder + i,
        sets: sessionSetCount(ex),
        reps_min: ex.repsMin,
        reps_max: ex.repsMax,
        rest_seconds: ex.restSeconds ?? 90,
        ...sessionTargets(ex),
        exercises: {
          id: ex.exercise.id,
          name: ex.exercise.name,
          muscle_group: ex.exercise.muscle_group || 'Other',
          category: ex.exercise.category || 'Custom',
          ...(ex.exercise.metric_type ? { metric_type: ex.exercise.metric_type } : {}),
        },
      })),
    ];

    return {
      mode: 'guest',
      routineId: rid,
      routineName: routine.name,
      addedNames: added.map(e => e.exercise.name),
      removedNames: removed.map(re => re.exercises?.name || 'Unknown'),
      added: [],
      guestExercises,
    };
  };

  const buildDbRoutineSyncOffer = async (): Promise<RoutineSyncOffer | null> => {
    const rid = workout.routineId;
    if (!rid || rid === 'new') return null;
    // Re-fetch the routine as it exists right now — it may have been edited
    // (or deleted) since the workout started. Bounded so a degraded connection
    // can't stall the finish navigation; on timeout we just skip the offer.
    const fetched = await Promise.race([
      (async () => {
        try {
          const { data } = await supabase
            .from('routines')
            .select('id, name, routine_exercises(id, "order", exercises(id, name))')
            .eq('id', rid)
            .maybeSingle();
          return data;
        } catch {
          return null;
        }
      })(),
      sleep(3000).then(() => null),
    ]);
    // Fall back to the cached routine (the same copy the start path loaded this
    // session from) rather than bailing. A slow or offline re-fetch used to drop
    // the offer entirely and it was never rebuilt, so the routine update was
    // silently lost on exactly the connections this app is built to tolerate.
    const routineRow =
      fetched ?? readCache<any[]>('routines', user?.id)?.find(r => r.id === rid) ?? null;
    if (!routineRow) return null;

    const routineExs: any[] = (routineRow as any).routine_exercises || [];
    // Temp-id exercises stay IN the diff. They're mid-session adds whose
    // background reconcile hasn't landed (or routine rows from a still-pending
    // routine edit, which carry `temp-routine-` ids). Excluding them both hid
    // the offer for the feature's main use case and, worse, made the session's
    // own exercises look "removed" from the routine.
    const sessionExs = dedupeSessionExercises(exercises);
    const sessionNames = new Set(sessionExs.map(e => normExName(e.exercise.name)));
    const routineNames = new Set(routineExs.map(re => normExName(re.exercises?.name || '')));

    const added = sessionExs.filter(e => !routineNames.has(normExName(e.exercise.name)));
    const removed = routineExs.filter(re => !sessionNames.has(normExName(re.exercises?.name || '')));
    if (added.length === 0 && removed.length === 0) return null;

    const nextOrder = routineExs.reduce((m, re) => Math.max(m, (re.order ?? 0) + 1), 0);

    return {
      mode: 'db',
      routineId: rid,
      routineName: (routineRow as any).name || workout.routineName,
      addedNames: added.map(e => e.exercise.name),
      removedNames: removed.map(re => re.exercises?.name || 'Unknown'),
      added: added.map((ex, i) => ({
        def: {
          name: ex.exercise.name,
          muscle_group: ex.exercise.muscle_group || 'Other',
          category: ex.exercise.category || 'Custom',
          metric_type: ex.exercise.metric_type,
        },
        exerciseId: String(ex.exercise.id).startsWith('temp-') ? null : ex.exercise.id,
        sets: sessionSetCount(ex),
        reps_min: ex.repsMin,
        reps_max: ex.repsMax,
        rest_seconds: ex.restSeconds ?? 90,
        order: nextOrder + i,
        targets: sessionTargets(ex),
      })),
      guestExercises: null,
    };
  };

  const applyRoutineSync = async (offer: RoutineSyncOffer) => {
    if (offer.mode === 'guest') {
      const routine = findGuestRoutine(offer.routineId);
      if (!routine || !offer.guestExercises) throw new Error('Routine not found');
      const ok = updateGuestRoutine({ ...routine, routine_exercises: offer.guestExercises });
      if (!ok) throw new Error('Routine is read-only');
      return;
    }
    // Targeted row ops (rather than the editor's delete-all + reinsert) so
    // untouched entries keep their coach notes, targets and ordering — and so a
    // column this screen doesn't know about can't be clobbered. That's also why
    // this doesn't go through routineQueue, which replaces a routine wholesale.
    //
    // Both ops are derived from a fresh read rather than from ids baked into the
    // offer. That makes apply idempotent (a Retry after a lost response re-runs
    // safely instead of duplicating rows) and lets a cache-built offer apply
    // correctly, since cached rows carry synthetic ids the server won't match.
    const { data: currentRows, error: readErr } = await supabase
      .from('routine_exercises')
      .select('id, exercise_id, exercises(id, name)')
      .eq('routine_id', offer.routineId);
    if (readErr) throw readErr;
    const current: any[] = currentRows ?? [];

    const removeNames = new Set(offer.removedNames.map(normExName));
    const removeIds = current
      .filter((re) => removeNames.has(normExName(re.exercises?.name || '')))
      .map((re) => re.id);
    if (removeIds.length > 0) {
      const { error } = await supabase.from('routine_exercises').delete().in('id', removeIds);
      if (error) throw error;
    }

    // Resolve any add still on a temp id (find-or-insert by name), the same way
    // the sync flusher does. Done here, at write time, so a slow mid-session
    // reconcile delays the id lookup instead of cancelling the whole offer.
    const resolved = await Promise.all(
      offer.added.map(async (a) => {
        if (a.exerciseId) return a;
        const row = await resolveExerciseRow(supabase, a.def);
        return { ...a, exerciseId: row?.id ?? null };
      }),
    );
    if (resolved.some((a) => !a.exerciseId)) {
      // Don't half-apply: a name we couldn't link is a transient failure, so
      // surface it and let the Retry action rerun the whole offer.
      throw new Error("Couldn't link every exercise");
    }
    const alreadyPresent = new Set(current.map((re) => re.exercise_id));
    const toInsert = resolved.filter((a) => !alreadyPresent.has(a.exerciseId));
    if (toInsert.length > 0) {
      const rows = toInsert.map((a) => ({
        routine_id: offer.routineId,
        exercise_id: a.exerciseId,
        sets: a.sets,
        reps_min: a.reps_min,
        reps_max: a.reps_max,
        rest_seconds: a.rest_seconds,
        order: a.order,
        ...a.targets,
      }));
      // A database from before the target columns: keep the exercises, drop
      // the targets (same fallback as the routine queue).
      const error = await writeWithTargetFallback((cols) =>
        supabase.from('routine_exercises').insert(cols ? rows : rows.map(withoutTargetColumns)));
      if (error) throw error;
    }

    // Mirror the change into the local 'routines' cache. The Routines tab and
    // the workout start path both read that cache first, so skipping this made
    // an accepted update look like it hadn't applied until the next revalidate.
    const cached = readCache<any[]>('routines', user?.id);
    if (cached) {
      const addedExerciseIds = new Set(resolved.map((a) => a.exerciseId));
      writeCache(
        'routines',
        user?.id,
        cached.map((r) =>
          r.id !== offer.routineId
            ? r
            : {
                ...r,
                routine_exercises: [
                  // Drop what was removed, and anything we're about to re-add, so
                  // a stale cached row can't leave a duplicate behind.
                  ...(r.routine_exercises ?? []).filter(
                    (re: any) =>
                      !removeNames.has(normExName(re.exercises?.name || '')) &&
                      !addedExerciseIds.has(re.exercise_id),
                  ),
                  ...resolved.map((a) => ({
                    id: `local-re-${offer.routineId}-${a.order}`,
                    routine_id: offer.routineId,
                    exercise_id: a.exerciseId,
                    order: a.order,
                    sets: a.sets,
                    reps_min: a.reps_min,
                    reps_max: a.reps_max,
                    rest_seconds: a.rest_seconds,
                    ...a.targets,
                    note: null,
                    superset_group: null,
                    exercises: {
                      id: a.exerciseId,
                      name: a.def.name,
                      muscle_group: a.def.muscle_group,
                      category: a.def.category,
                      ...(a.def.metric_type ? { metric_type: a.def.metric_type } : {}),
                    },
                  })),
                ],
              },
        ),
      );
    }
  };

  // Runs after navigating away, so completion is reported via global toasts
  // (same pattern as the routine editor's save).
  const runRoutineSync = (offer: RoutineSyncOffer) => {
    toast.info(`Updating “${offer.routineName}”…`);
    applyRoutineSync(offer)
      .then(() => toast.success(`“${offer.routineName}” updated`))
      .catch(() => {
        toast.error(`Couldn't update “${offer.routineName}”`, {
          action: { label: 'Retry', onPress: () => runRoutineSync(offer) },
        });
      });
  };

  // Ask for a store rating once the finish flow is gone, if the save earned it.
  const askIfDue = useCallback(() => {
    const due = reviewDueRef.current;
    reviewDueRef.current = null;
    void due?.then((yes) => { if (yes) askForReview(); });
  }, []);

  /**
   * Last step of finishing: show the recap card, or go straight to history when
   * there's nothing to show (sharing unsupported, or no recap was built). Every
   * successful exit from the finish flow goes through here. A save that threw
   * does not: confirmFinish's catch shows the error and stays put, so the
   * review ask below only ever counts saved workouts.
   */
  const leaveAfterFinish = useCallback(() => {
    // Once per finish: a second call before askIfDue must not count the
    // workout twice.
    if (!reviewDueRef.current) reviewDueRef.current = noteWorkoutSaved(savedPrRef.current ? 1 : 0);
    const recap = pendingRecapRef.current;
    if (recap && isShareAvailable()) {
      track('workout_share_opened', {
        set_count: recap.setCount,
        exercise_count: recap.exerciseCount,
        duration_seconds: recap.durationSeconds,
      });
      setShareRecap(recap);
      return;
    }
    pendingRecapRef.current = null;
    router.replace('/(app)/history');
    askIfDue();
  }, [router]);

  const dismissShareRecap = useCallback(() => {
    setShareRecap(null);
    pendingRecapRef.current = null;
    router.replace('/(app)/history');
    askIfDue();
  }, [router]);

  const confirmRoutineSync = () => {
    const offer = routineSync;
    if (!offer) return;
    track('routine_sync_answered', { accepted: true });
    setRoutineSync(null);
    leaveAfterFinish();
    runRoutineSync(offer);
  };

  const declineRoutineSync = () => {
    track('routine_sync_answered', { accepted: false });
    setRoutineSync(null);
    leaveAfterFinish();
  };

  // Save from the finish sheet (all workouts — routine and blank).
  const handleSheetSave = () => {
    if (saving) return;
    const name = finishName.trim();
    if (!name) return;
    void confirmFinish({
      name,
      notes: finishNotes,
      startedAtIso: finishStartedAt.toISOString(),
      routineNameToSave: saveAsRoutine ? (routineNameInput.trim() || name) : undefined,
    });
  };

  const confirmFinish = async (opts?: { name?: string; notes?: string; routineNameToSave?: string; startedAtIso?: string }) => {
    // Synchronous re-entry guard: setSaving is async, so a fast double-tap on
    // the confirm alert's Finish button (which has no disabled state during its
    // exit animation) could otherwise enqueue the same workout twice with two
    // different clientIds and double-save it.
    if (finishingRef.current) return;
    finishingRef.current = true;
    haptics.success(); // workout complete
    setShowFinishSheet(false);
    Keyboard.dismiss();
    setSaving(true);
    toast.info('Saving workout…');
    try {
      const workoutName = opts?.name?.trim() || workout.routineName;
      // The saved note is the session reflection alone. Per-exercise notes are
      // no longer folded in here — they're sticky personal reminders that live
      // in user_exercise_notes (lib/exerciseNotes), not part of this session's
      // record.
      const workoutNotes = opts?.notes?.trim() || null;
      const allCompleted = exercises.flatMap(e => e.sets.filter(s => s.completed));
      // Warmups are saved as rows but excluded from total_volume_kg, to match the
      // live display + the server recompute (migration 0053). allCompleted stays
      // unfiltered for the set-count + per-set inserts below.
      const vol = roundVolume(allCompleted.reduce((sum, s) => sum + setVolumeKg(s), 0));

      // Create the routine first (when requested) so the workout row can link
      // to it — that link is what feeds "previous session" the next time the
      // routine is started. Failure here is non-fatal: the workout still saves.
      let linkedRoutineId = workout.routineId === 'new' ? null : workout.routineId;
      let routineCreated = false;
      let routineFailed = false;
      if (opts?.routineNameToSave) {
        // Bounded so an offline create can't hang the finish — if it doesn't
        // resolve quickly we treat it as failed; the workout still saves.
        const createdId = await Promise.race([
          createRoutineFromSession(opts.routineNameToSave),
          sleep(2500).then(() => null),
        ]);
        if (createdId) {
          linkedRoutineId = createdId;
          routineCreated = true;
        } else {
          routineFailed = true;
        }
      }
      const finishToast = () => {
        if (routineCreated) toast.success('Workout saved · routine created');
        else if (routineFailed) toast.error("Workout saved, but the routine couldn't be created");
        else toast.success('Workout saved');
      };

      // Backdated start (from the save sheet) parsed once and guarded: a
      // malformed ISO would make Date.parse return NaN and the derived
      // finished_at throw / persist an Invalid Date into the sync queue. Fall
      // back to now - elapsed when we can't trust the passed value.
      const parsedStartMs = opts?.startedAtIso ? Date.parse(opts.startedAtIso) : NaN;
      const startedAtMs = Number.isNaN(parsedStartMs) ? null : parsedStartMs;

      // Snapshot the recap now, while exercises is still the live session —
      // finishWorkout() below empties it. Muscle counts mirror the analytics
      // heatmap: completed sets per muscle group, warmups included (they're
      // work the body did, even though they don't count toward volume).
      const savedExercises = exercises.filter(keepInSavedWorkout);
      savedPrRef.current = hasSavedPr(savedExercises.map((e) => ({
        allTimeBestWeight: e.allTimeBestWeight,
        previousSets: e.previousSets,
        sets: e.sets.map((s) => ({
          completed: s.completed,
          working: countsAsWorkingSet(s.set_type),
          weight_kg: s.weight_kg,
          is_unilateral: s.is_unilateral,
          weight_kg_right: s.weight_kg_right,
        })),
      })));
      const recapCounts: Record<string, number> = {};
      savedExercises.forEach((e) => {
        const group = e.exercise.muscle_group;
        if (!group) return;
        const done = e.sets.filter(s => s.completed).length;
        if (done > 0) recapCounts[group] = (recapCounts[group] || 0) + done;
      });
      pendingRecapRef.current = {
        name: workoutName,
        startedAt: startedAtMs != null
          ? new Date(startedAtMs).toISOString()
          : new Date(Date.now() - workout.elapsed * 1000).toISOString(),
        durationSeconds: workout.elapsed,
        totalVolumeKg: vol,
        setCount: allCompleted.length,
        exerciseCount: savedExercises.length,
        counts: recapCounts,
        gender: readCache<{ profile: { gender?: string | null } | null }>('profile', user?.id)
          ?.profile?.gender ?? null,
      };

      widgetWorkoutDone(pendingRecapRef.current);
      if (warmupToSave(warmup)) void warmupDone(user?.id);

      // The activation event. Fired once per saved session, from the one place
      // both the guest and signed-in save paths pass through, using the recap
      // numbers so the event can never disagree with what the user just saw.
      track('workout_completed', {
        duration_seconds: workout.elapsed,
        set_count: allCompleted.length,
        exercise_count: savedExercises.length,
        volume_kg: Math.round(vol),
        is_guest: isGuestSession,
        from_routine: !!linkedRoutineId,
        has_notes: !!workoutNotes,
        warmup: warmupToSave(warmup),
        backdated: startedAtMs != null,
        pr_count: prCountRef.current,
        superset_count: new Set(savedExercises.map((e) => e.supersetGroup).filter((g) => g != null)).size,
      });

      if (isGuestSession) {
        addGuestWorkout({
          id: `guest-w-${Date.now()}`,
          name: workoutName,
          started_at: startedAtMs != null ? new Date(startedAtMs).toISOString() : new Date(Date.now() - workout.elapsed * 1000).toISOString(),
          finished_at: startedAtMs != null
            ? new Date(startedAtMs + workout.elapsed * 1000).toISOString()
            : new Date().toISOString(),
          duration_seconds: workout.elapsed,
          total_volume_kg: vol,
          routine_id: linkedRoutineId,
          notes: workoutNotes ?? undefined,
          warmup: warmupToSave(warmup),
          warmup_moves: warmupMovesToSave(warmup),
          workout_sets: allCompleted.map((_, i) => ({ id: `gs-${Date.now()}-${i}` })),
          exercises: exercises
            .filter(keepInSavedWorkout)
            .map(e => ({
              name: e.exercise.name,
              muscle_group: e.exercise.muscle_group,
              category: e.exercise.category,
              metric_type: metricTypeOf(e.exercise),
              superset_group: e.supersetGroup ?? null,
              note: e.sessionNote?.trim() || null,
              sets: e.sets.filter(s => s.completed).map(s => ({
                // Only completed sets get here, but the flag has to be written
                // out: history reads these objects as-is and filters on it.
                completed: true,
                weight_kg: s.weight_kg, reps: s.reps,
                duration_seconds: s.duration_seconds ?? null, distance_m: s.distance_m ?? null,
                resistance: s.resistance ?? null,
                set_type: s.set_type ?? 'normal', rpe: s.rpe ?? null,
                is_unilateral: s.is_unilateral ?? false, reps_right: s.reps_right ?? null, rpe_right: s.rpe_right ?? null,
                weight_kg_right: s.weight_kg_right ?? null, weights_held: s.weights_held ?? 1,
              })),
            })),
        });
        // Built before finishWorkout() clears the active session.
        const guestOffer = workout.isDayWorkout() ? null : buildGuestRoutineSyncOffer();
        workout.finishWorkout();
        finishToast();
        if (guestOffer) {
          setRoutineSync(guestOffer);
          return;
        }
        leaveAfterFinish();
        return;
      }

      const clerkId = user?.id;
      if (!clerkId) throw new Error('Not signed in');
      // Editable start (backdating) from the save sheet; defaults to start = now - elapsed.
      // The flusher derives finished_at = started_at + duration, so this is the only override needed.
      const startedAtIso = startedAtMs != null
        ? new Date(startedAtMs).toISOString()
        : new Date(Date.now() - workout.elapsed * 1000).toISOString();

      // Save locally first, sync in the background. The finished workout is
      // written to the pending-sync queue and the SyncProvider pushes it to
      // Supabase — now if we're online, or whenever connectivity returns. This
      // is what makes finishing on bad gym wifi instant and lossless.
      //
      // Exercises still on a temp id are kept (with their library def) instead
      // of dropped: the flusher resolves them to real rows at sync time, so
      // their sets survive even when the in-workout resolve failed offline.
      const pendingExercises = exercises
        .filter(keepInSavedWorkout)
        .map(e => ({
          def: {
            name: e.exercise.name,
            muscle_group: e.exercise.muscle_group || 'Other',
            category: e.exercise.category || 'Custom',
            metric_type: e.exercise.metric_type,
          },
          resolvedExerciseId: String(e.exercise.id).startsWith('temp-') ? null : e.exercise.id,
          supersetGroup: e.supersetGroup ?? null,
          note: e.sessionNote?.trim() || null,
          sets: e.sets
            .filter(s => s.completed)
            .map((s, idx) => ({
              weight_kg: s.weight_kg,
              reps: s.reps,
              order: idx,
              duration_seconds: s.duration_seconds ?? null,
              distance_m: s.distance_m ?? null,
              resistance: s.resistance ?? null,
              set_type: s.set_type ?? 'normal',
              rpe: s.rpe ?? null,
              is_unilateral: s.is_unilateral ?? false,
              reps_right: s.reps_right ?? null,
              rpe_right: s.rpe_right ?? null,
              weight_kg_right: s.weight_kg_right ?? null, weights_held: s.weights_held ?? 1,
            })),
        }));

      const entry: PendingWorkout = {
        schema: 1,
        clientId: newClientId(),
        ownerId: clerkId,
        name: workoutName,
        notes: workoutNotes,
        startedAtIso,
        durationSeconds: workout.elapsed,
        totalVolumeKg: vol,
        linkedRoutineId,
        warmup: warmupToSave(warmup),
        warmupMoves: warmupMovesToSave(warmup),
        exercises: pendingExercises,
        phase: 'queued',
        serverWorkoutId: null,
        attempts: 0,
        nextAttemptAt: 0,
        createdAt: Date.now(),
      };
      await enqueueWorkout(clerkId, entry);

      // Best-effort immediate push, bounded so an offline finish never hangs.
      await Promise.race([flushNow(), sleep(2500)]);

      // Built before finishWorkout() clears routineId.
      //
      // This deliberately does NOT gate on the workout having reached the server
      // first. That check ("is my entry still in the pending queue?") was unsound
      // in two ways: flushNow() no-ops when a flush is already in flight, and
      // flushQueue snapshots the queue before this entry joined it — so the entry
      // was still queued and the offer was dropped even though nothing was wrong.
      // A slow-but-fine flush hit the same path. The offer was never rebuilt, so
      // the routine update was lost for good. Updating the routine doesn't depend
      // on the workout row anyway; the two writes are independent.
      let syncOffer: RoutineSyncOffer | null = null;
      try {
        syncOffer = workout.isDayWorkout() ? null : await buildDbRoutineSyncOffer();
      } catch {
        syncOffer = null;
      }

      workout.finishWorkout();
      finishToast();
      if (syncOffer) {
        setRoutineSync(syncOffer);
        return;
      }
      leaveAfterFinish();
    } catch (err: any) {
      pendingRecapRef.current = null;
      setShowErrorAlert(err?.message || 'Failed to save workout');
      toast.hide();
    } finally {
      setSaving(false);
      finishingRef.current = false;
    }
  };

  // Computed
  const completedSets = exercises.flatMap(e => e.sets.filter(s => s.completed)).length;
  // Warmups are excluded from working volume to match the server recompute
  // (migration 0053), so the optimistic total stays consistent with the trigger.
  const totalVolume = roundVolume(exercises
    .flatMap(e => e.sets.filter(s => s.completed).map(s => setVolumeKg(s)))
    .reduce((a, b) => a + b, 0));
  // One decimal in kg; in lbs the number is twice as long, so whole.
  const shownVolume = units.lift === 'kg' ? totalVolume : Math.round(weightIn(totalVolume, units.lift));
  const finishedCount = exerciseFinished.filter(Boolean).length;

  // Rest timer: `restTimer` counts up since the last logged set. We present it
  // as a countdown against the exercise's recommended rest (restSeconds). A
  // restSeconds of 0 means "no target", so we just show elapsed rest instead.
  const restTarget = restOverrideTarget ?? restGroupTarget ?? (currentEx?.restSeconds ?? 0);
  const restRemaining = restTarget - restTimer;
  const restDone = restTarget > 0 && restRemaining <= 0;
  const restPct = restTarget > 0 ? Math.min(100, Math.round((restTimer / restTarget) * 100)) : 0;
  const restDisplay = restTarget > 0
    ? (restRemaining > 0 ? fmt(restRemaining) : `+${fmt(restTimer - restTarget)}`)
    : fmt(restTimer);

  // ---- Horizontal exercise pager ------------------------------------------
  // Drag-follow swipe between exercises. `scrollX` (the strip's translateX, in
  // px) is the SOLE driver of page position and lives on the UI thread, so a
  // swipe never waits on React. Committing a swipe only moves `currentIdx` to
  // re-target which page is interactive; it does NOT move the strip (the commit
  // writes the same offset the release animation already settled on), so the
  // hand-off is positionally seamless with no flash. Only the centered page is
  // interactive — the neighbours render the identical body read-only so they
  // look the same as they slide in.
  const exercisesRef = useRef(exercises);
  exercisesRef.current = exercises;
  const scrollX = useSharedValue(-currentIdx * winW);
  const startX = useSharedValue(0);
  const countSV = useSharedValue(exercises.length);
  useEffect(() => { countSV.value = exercises.length; }, [exercises.length]);
  // Keep the strip aligned with currentIdx for every NON-gesture change (pill /
  // arrow taps, auto-advance on finishing an exercise, add / remove). After a
  // swipe commit this writes the exact offset the release animation already
  // landed on, so it's a no-op there. Re-aligns on width change (rotation) too.
  useEffect(() => { scrollX.value = -currentIdx * winW; }, [currentIdx, winW]);

  // ---- Active-pill reveal (top exercise nav strip) -------------------------
  // Keep the top exercise-pill strip in sync with the open exercise. As the
  // current index changes (swipe, arrows, or a pill tap) we scroll the strip
  // just enough to bring the active pill fully into view with a little margin —
  // a minimal reveal rather than always re-centring, so stepping through
  // exercises one at a time doesn't make the whole row crawl sideways. The
  // measuring and the scroll live in ExercisePillStrip.
  // Index whose reveal has already been issued, so the currentIdx effect skips a
  // redundant scroll for a swipe that pre-revealed its target alongside the page
  // snap (see the gesture's onEnd).
  const lastRevealedPillRef = useRef(currentIdx);
  const revealActivePill = useCallback((idx: number) => {
    lastRevealedPillRef.current = idx;
    pillStripRef.current?.reveal(idx);
  }, []);
  // Reveal on index change for arrow / pill-tap navigation. Swipes pre-reveal in
  // the gesture's onEnd (coupled with the page snap) and set lastRevealedPillRef,
  // so this skips them. On first mount it no-ops (ref seeded to currentIdx); the
  // per-pill onLayout reveals the initial / resumed exercise once measured.
  useEffect(() => {
    if (lastRevealedPillRef.current === currentIdx) return;
    revealActivePill(currentIdx);
  }, [currentIdx, revealActivePill]);

  const commitSwipe = useCallback((target: number) => {
    setCurrentIdx(() => {
      const max = exercisesRef.current.length - 1;
      return Math.min(Math.max(target, 0), max);
    });
  }, [setCurrentIdx]);

  // Where a touch on the exercise name began (see the name's onPress).
  const nameTouch = useRef({ x: 0, y: 0 });
  const pagerPan = useMemo(() => Gesture.Pan()
    // On iOS a recognizer cancels touches in native children by default. Keep
    // number inputs/buttons responsive even if a tap contains a little drift.
    .cancelsTouchesInView(false)
    // Claim only clearly-horizontal drags; vertical ones fall through to the
    // page's own ScrollView.
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onStart(() => { startX.value = scrollX.value; })
    .onUpdate((e) => {
      const W = winW;
      const minX = -(countSV.value - 1) * W;
      let next = startX.value + e.translationX;
      // Rubber-band past the first / last exercise.
      if (next > 0) next = next * 0.28;
      else if (next < minX) next = minX + (next - minX) * 0.28;
      scrollX.value = next;
    })
    .onEnd((e) => {
      const W = winW;
      const startIdx = Math.round(-startX.value / W);
      const dragged = scrollX.value - startX.value;
      const last = countSV.value - 1;
      const dist = W * 0.22;       // commit once dragged past ~22% of the width
      const fling = 550;           // …or on a fast flick
      let target = startIdx;
      if ((dragged <= -dist || e.velocityX <= -fling) && startIdx < last) target = startIdx + 1;
      else if ((dragged >= dist || e.velocityX >= fling) && startIdx > 0) target = startIdx - 1;
      if (target !== startIdx) {
        // Glide the pill strip in sync with the page snap (rather than after the
        // swipe commits 230ms later) so the two motions read as one.
        runOnJS(revealActivePill)(target);
        scrollX.value = withTiming(-target * W, { duration: 230, easing: Easing.out(Easing.cubic) }, (fin) => {
          if (fin) runOnJS(commitSwipe)(target);
        });
      } else {
        // Snap back to the current page.
        scrollX.value = withSpring(-startIdx * W, { damping: 22, stiffness: 220, mass: 0.6, overshootClamping: true });
      }
    }),
  [winW, commitSwipe, revealActivePill]);

  const stripStyle = useAnimatedStyle(() => ({ transform: [{ translateX: scrollX.value }] }));

  // Renders one exercise page. `interactive` is true only for the centered
  // page (live timers / rest card / input wiring); neighbours render the
  // same markup read-only so the slide-in looks identical.
  const renderExerciseBody = (idx: number, interactive: boolean) => {
    const currentEx = exercises[idx];
    if (!currentEx) return null;
    const isStarted = exerciseStarted[idx];
    const isFinished = exerciseFinished[idx];
    const prevSets = currentEx.previousSets;
    // Done sets paired with their REAL index in currentEx.sets, so the type-badge
    // tap + delete target the right set even if an incomplete row sits earlier.
    // workNum is the working-set ordinal: only `normal` sets get a number; warmup/
    // drop/etc. show their letter, so [1][D][D][2] reads like Hevy (the next normal
    // set after drops is 2, not 4).
    let _workN = 0;
    const doneSets = currentEx.sets
      .map((s, realIdx) => ({ s, realIdx }))
      .filter((x) => x.s.completed)
      .map((x) => {
        // Warmups (W) + drop sets (D) don't take a number; every other type counts
        // as a working set (failure included) and shows its working number — with a
        // small type letter for non-normal types. So [1][D][D][2] and [1][2·F][3].
        const counts = countsAsWorkingSet(x.s.set_type);
        if (counts) _workN += 1;
        return { ...x, workNum: counts ? _workN : null };
      });
    const completedWorking = _workN; // active counting set's number = completedWorking + 1
    const completed = currentEx.sets.filter(s => s.completed);
    const doneCount = completed.length;

    // Phase B — intensity column (RPE/RIR), shown only when the pref is on.
    const showIntensity = prefs.intensityTrackingEnabled;
    const rpeScale = prefs.intensityScale;
    const dispRpe = (r: number | null | undefined): string =>
      r == null ? '' : String(rpeScale === 'rir' ? 10 - r : r);

    // Phase A — the set table is driven by the exercise's measurement type.
    const axes = metricTypeDef(metricTypeOf(currentEx.exercise)).axes;
    const handHint = handWeightHint(currentEx.exercise);
    const axisHeader = (a: MetricAxis): string =>
      a === 'weight' ? units.lift.toUpperCase()
      : a === 'added_weight' ? `+${units.lift.toUpperCase()}`
      : a === 'assist_weight' ? `−${units.lift.toUpperCase()}`
      : a === 'reps' ? 'REPS'
      : a === 'duration' ? 'TIME'
      : a === 'resistance' ? 'LEVEL'
      : units.distance.toUpperCase();
    const axisUnit = (a: MetricAxis): 'lift' | 'distance' | null =>
      a === 'weight' || a === 'added_weight' || a === 'assist_weight' ? 'lift' : a === 'distance' ? 'distance' : null;
    // A unilateral set reads as left/right per cell: reps "8/7", and weight "40/35"
    // only when the two sides used different loads (else the shared weight).
    const uniWeightDiffers = (s: ActiveSet) =>
      !!s.is_unilateral && s.weight_kg_right != null && s.weight_kg_right !== s.weight_kg;
    const axisDoneValue = (a: MetricAxis, s: ActiveSet): string =>
      a === 'reps' ? (s.is_unilateral ? `${s.reps}/${s.reps_right ?? 0}` : String(s.reps))
      : a === 'duration' ? formatDuration(s.duration_seconds)
      : a === 'distance' ? distanceNum(s.distance_m, units.distance)
      : a === 'resistance' ? String(s.resistance ?? 0)
      : uniWeightDiffers(s) ? `${weightNum(s.weight_kg, units.lift)}/${weightNum(s.weight_kg_right as number, units.lift)}` : weightNum(s.weight_kg, units.lift);

    // One input cell per axis in the active row. Weight-ish axes share the
    // inputWeight/editField='weight' state (a type never uses two of them);
    // reps/duration/distance each own their field.
    const renderAxisInput = (a: MetricAxis) => {
      // Duration with the inline-stopwatch preference on: a tap-to-start timer
      // instead of a manual mm:ss field. swElapsed is the live value; logging the
      // set reads it (see handleLogSet) and zeroes it for the next set.
      if (a === 'duration' && prefs.inlineTimerForDuration) {
        const hasValue = swElapsed > 0;
        // Typing the time is always allowed (the stopwatch is just a shortcut):
        // editing the field sets the stopwatch base so ▶ resumes from it and the
        // logged set reads the same value.
        const onTimeChange = (t: string) => {
          markEdited();
          setInputDuration(t);
          const secs = parseDuration(t);
          swBaseRef.current = secs;
          setSwElapsed(secs);
        };
        return (
          <View key={a} style={[styles.colVal, styles.swCell]}>
            <TouchableOpacity
              // Running the clock is this exercise's value being entered, same as
              // typing it — mark it, or the bank skips a hold started the usual way
              // (press ▶, never touch the field) and navigating away loses it.
              onPress={() => { haptics.tick(); markEdited(); if (swRunning) { pauseStopwatch(); } else { startStopwatch(); } }}
              style={[styles.swBtn, { backgroundColor: swRunning ? C.muted : C.primary }]}
              hitSlop={6}
              accessibilityLabel={swRunning ? 'Pause timer' : 'Start timer'}
            >
              <Icon name={swRunning ? 'pause' : 'play'} size={13} color={swRunning ? C.foreground : C.primaryFg} />
            </TouchableOpacity>
            {swRunning ? (
              <Text style={[styles.swTime, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{formatDuration(swElapsed)}</Text>
            ) : (
              <TextInput
                value={inputDuration}
                onChangeText={onTimeChange}
                keyboardType={Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default'}
                style={[styles.swTime, styles.swTimeInput, { color: C.foreground, backgroundColor: C.muted }]}
                selectTextOnFocus
                accessibilityLabel="Edit time"
                onFocus={() => { setEditField('duration'); kbScrollTargetRef.current = 'logger'; }}
                onBlur={() => { setEditField((p) => (p === 'duration' ? null : p)); kbScrollTargetRef.current = null; }}
              />
            )}
            {/* Reset moved OUT of the cell — it lives on its own line below the set
                row (see resetTimerBtn), so it can never collide with the commit ✓
                on a stopwatch + second-axis row (the bug it used to cause). */}
          </View>
        );
      }
      const isWeight = a === 'weight' || a === 'added_weight' || a === 'assist_weight';
      const field: typeof editField = isWeight ? 'weight' : (a as 'reps' | 'duration' | 'distance' | 'resistance');
      const open = editField === field;
      const cellStyle = [styles.colVal, open && styles.activeCellRow];
      const inputStyle = [open ? styles.activeInput : styles.activeInputPlain, { color: C.foreground }, open && { backgroundColor: C.muted }];

      // value + setter + keypad + ± step behavior per axis.
      const cfg = isWeight
        ? {
            value: inputWeight,
            onChangeText: (value: string) => { markEdited(); setInputWeight(value); },
            keyboardType: 'decimal-pad' as const,
            dec: () => { markEdited(); setInputWeight(stepLift(inputWeight, units.lift, -1)); },
            inc: () => { markEdited(); setInputWeight(stepLift(inputWeight, units.lift, 1)); },
          }
        : a === 'reps'
        ? {
            // decimal-pad so a partial rep (e.g. 8.5) can be typed; ± steps stay whole.
            value: inputReps,
            onChangeText: (value: string) => { markEdited(); setInputReps(value); },
            keyboardType: 'decimal-pad' as const,
            dec: () => { markEdited(); setInputReps(String(Math.max(0, typedNumber(inputReps) - 1))); },
            inc: () => { markEdited(); setInputReps(String(typedNumber(inputReps) + 1)); },
          }
        : a === 'duration'
        ? {
            value: inputDuration,
            onChangeText: (value: string) => { markEdited(); setInputDuration(value); },
            keyboardType: (Platform.OS === 'ios' ? 'numbers-and-punctuation' : 'default') as 'numbers-and-punctuation' | 'default',
            dec: () => { markEdited(); setInputDuration(formatDuration(Math.max(0, parseDuration(inputDuration) - 15))); },
            inc: () => { markEdited(); setInputDuration(formatDuration(parseDuration(inputDuration) + 15)); },
          }
        : a === 'distance'
        ? {
            value: inputDistance,
            onChangeText: (value: string) => { markEdited(); setInputDistance(value); },
            keyboardType: 'decimal-pad' as const,
            dec: () => { markEdited(); setInputDistance(String(Math.max(0, Math.round((typedNumber(inputDistance) - 0.5) * 100) / 100))); },
            inc: () => { markEdited(); setInputDistance(String(Math.round((typedNumber(inputDistance) + 0.5) * 100) / 100)); },
          }
        : {
            value: inputResistance,
            onChangeText: (value: string) => { markEdited(); setInputResistance(value); },
            keyboardType: 'number-pad' as const,
            dec: () => { markEdited(); setInputResistance(String(Math.max(0, typedNumber(inputResistance) - 1))); },
            inc: () => { markEdited(); setInputResistance(String(typedNumber(inputResistance) + 1)); },
          };

      return (
        <View
          key={a}
          style={cellStyle}
          onLayout={interactive ? (e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            setValueColW((p) => (p === w ? p : w));
          } : undefined}
        >
          {open && (
            <TouchableOpacity onPress={() => { haptics.tick(); cfg.dec(); }} style={[styles.miniStep, { backgroundColor: C.muted }]} hitSlop={6}>
              <Text style={[styles.miniStepText, { color: C.mutedFg }]}>−</Text>
            </TouchableOpacity>
          )}
          <TextInput
            value={cfg.value}
            onChangeText={cfg.onChangeText}
            keyboardType={cfg.keyboardType}
            accessibilityLabel={`${axisHeader(a)} value`}
            placeholder={a === 'duration' ? '0:00' : '0'}
            placeholderTextColor={C.textMuted}
            // "132.3" does not fit between - and + at full size (lib/fitNumber.ts).
            style={[inputStyle, { fontSize: fitNumber(cfg.value, valueColW - (open ? MINI_STEPS_W : 0), FontSize.xl, fontScale) }]}
            selectTextOnFocus
            onFocus={() => { setEditField(field); kbScrollTargetRef.current = 'logger'; }}
            onBlur={() => { setEditField((p) => (p === field ? null : p)); kbScrollTargetRef.current = null; }}
          />
          {open && (
            <TouchableOpacity onPress={() => { haptics.tick(); cfg.inc(); }} style={[styles.miniStep, { backgroundColor: C.muted }]} hitSlop={6}>
              <Text style={[styles.miniStepText, { color: C.mutedFg }]}>+</Text>
            </TouchableOpacity>
          )}
        </View>
      );
    };

    const details = { muscleGroup: currentEx.exercise.muscle_group, cue: currentEx.coachNote, from: 'workout' as const };

    return (
          <>
            {idx === 0 ? renderWarmup() : null}

            {/* Exercise Header */}
            <View style={styles.exerciseHeader}>
              {/* The form clip's still; a tap opens the loop over the workout.
                  With no clip, a plain tile opens the form links. */}
              <ExerciseClipThumb
                exercise={currentEx.exercise}
                subject={details}
                size={52}
                // Only the centred page plays; its neighbours show the still.
                live={interactive}
                style={{ marginRight: Spacing.md }}
                fallback={
                  // No clip (custom, or an exercise Drona made up): a plain
                  // tile that opens the YouTube and Google form links.
                  <View style={[styles.noClipTile, { backgroundColor: C.muted }]}>
                    <Icon name="play-circle" size={16} color={C.textMuted} />
                    <FormLinkMark />
                  </View>
                }
              />
              <View style={{ flex: 1 }}>
                {/* The buttons share this short line, so the name below has the
                    whole width and wraps in full: a name is never cut here. */}
                <View style={styles.exerciseTopRow}>
                  <Text style={[styles.muscleLabel, { color: C.textDim }]} numberOfLines={1}>
                    {currentEx.exercise.muscle_group || 'Exercise'}
                  </Text>
                  {swapCatalog.available && canSwapLive(currentEx, !!exerciseFinished[currentIdx]) ? (
                    <TouchableOpacity
                      // Only the page on screen: every exercise page draws this header.
                      ref={interactive ? liveSwapTarget : undefined}
                      onPress={() => { swapHintUsed(); haptics.selection(); setShowSwapSheet(true); }}
                      style={[styles.removeBtn, { backgroundColor: currentEx.swappedFrom ? C.primaryMuted : C.muted }]}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={`Swap ${currentEx.exercise.name}`}
                    >
                      <Icon name="shuffle" size={12} color={currentEx.swappedFrom ? C.accentText : C.textDim} />
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity
                    onPress={removeExercise}
                    style={[styles.removeBtn, { backgroundColor: C.muted }]}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${currentEx.exercise.name}`}
                  >
                    <Icon name="trash-2" size={12} color={C.textDim} />
                  </TouchableOpacity>
                </View>
                {/* The name opens the same drawer as the tile: the clip, the
                    coach's tip, the steps. None of that text is on this page. */}
                <Pressable
                  // The pager leaves touches alive during a swipe (cancelsTouchesInView
                  // is off), so a swipe or a scroll that starts on the name is not a tap.
                  onPressIn={(e) => { nameTouch.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY }; }}
                  onPress={(e) => {
                    const { pageX, pageY } = e.nativeEvent;
                    if (Math.abs(pageX - nameTouch.current.x) > 12 || Math.abs(pageY - nameTouch.current.y) > 12) return;
                    haptics.selection();
                    openExerciseDetails(currentEx.exercise, details);
                  }}
                  hitSlop={{ top: 2, bottom: 6 }}
                  style={({ pressed }) => [styles.exerciseNameRow, { opacity: pressed ? 0.6 : 1 }]}
                  accessibilityRole="button"
                  accessibilityLabel={currentEx.exercise.name}
                  accessibilityHint="Opens how to do it and the coach's tip"
                >
                  <Text
                    style={[
                      styles.exerciseName,
                      currentEx.exercise.name.length > LONG_EXERCISE_NAME && styles.exerciseNameLong,
                      { color: C.foreground },
                    ]}
                  >
                    {currentEx.exercise.name}
                  </Text>
                  <Icon name="chevron-right" size={16} color={C.textMuted} />
                </Pressable>
                {currentEx.swappedFrom ? (
                  <Text style={[styles.exerciseMeta, { color: C.accentText }]}>
                    Swapped from {currentEx.swappedFrom.exercise.name}
                  </Text>
                ) : null}
                <Text style={[styles.exerciseMeta, { color: C.textMuted }]}>
                  {currentEx.targetSets} sets{headerTarget(currentEx, units.distance)}{currentEx.restSeconds > 0 ? ` · ${currentEx.restSeconds}s rest` : ''}
                </Text>
                {(() => {
                  // Supersets: name the group + the members so the back-to-back flow is
                  // legible (the pager auto-hops between them; rest fires after the round).
                  const g = currentEx.supersetGroup;
                  if (g == null) return null;
                  const members = exercises.filter(e => e.supersetGroup === g);
                  if (members.length < 2) return null;
                  // Predict the hop so the auto-advance isn't a surprise: "up next: Row".
                  const nextIdx = predictNextMember(exercises, currentIdx, exerciseFinished);
                  const nextName = nextIdx != null ? exercises[nextIdx]?.exercise.name : null;
                  return (
                    <View style={styles.supersetBanner}>
                      <Icon name="repeat" size={11} color={C.accentText} />
                      <Text style={[styles.supersetBannerText, { color: C.accentText }]} numberOfLines={3}>
                        Superset · {members.map(m => m.exercise.name).join(' + ')}
                        {nextName ? <Text style={styles.supersetNext}>{`   ·   up next: ${nextName}`}</Text> : null}
                      </Text>
                    </View>
                  );
                })()}
                {(() => {
                  // Ad-hoc supersets: ONE entry point. The sheet handles create /
                  // extend / break, picking partners by NAME (they move adjacent).
                  const g = currentEx.supersetGroup;
                  const grouped = g != null && exercises.filter(e => e.supersetGroup === g).length >= 2;
                  const hasPartners = exercises.some((e, i) =>
                    i !== currentIdx && !exerciseFinished[i] && (g == null || e.supersetGroup !== g));
                  // Solo + finished (or nothing to pair with) → nothing to offer.
                  if (!grouped && (!hasPartners || exerciseFinished[currentIdx])) return null;
                  return (
                    <View style={styles.supersetActions}>
                      <TouchableOpacity
                        onPress={() => { haptics.selection(); setShowSupersetSheet(true); }}
                        style={[styles.supersetActionChip, { borderColor: grouped ? C.border : colorWithAlpha(C.accentText, 0.4) }]}
                        hitSlop={6}
                        accessibilityRole="button"
                        accessibilityLabel={grouped ? 'Edit superset' : 'Make a superset'}
                      >
                        <Icon name="link-2" size={10} color={grouped ? C.textMuted : C.accentText} />
                        <Text style={[styles.supersetActionText, { color: grouped ? C.textMuted : C.accentText }]}>
                          {grouped ? 'Edit superset' : 'Superset'}
                        </Text>
                      </TouchableOpacity>
                    </View>
                  );
                })()}
              </View>
            </View>

            {/* The per-exercise "elapsed" card was retired here: workout-elapsed
                lives in the top bar and rest lives in the bottom strip, so a
                third timer was just noise. */}

            {/* Rest now lives in the pinned bottom strip (see bottomBar) instead
                of a tall in-flow card, so it never inflates the scroll height or
                buries the input + footer. The input area stays mounted while
                resting, so the next set is always one tap away. */}

            {/* Previous Session */}
            {currentEx.previousSets && currentEx.previousSets.length > 0 && !isStarted && (
              <View style={styles.prevSection}>
                <Text style={[styles.sectionLabel, { color: C.textDim }]}>PREVIOUS SESSION</Text>
                <View style={[styles.prevTable, { borderColor: C.border }]}>
                  <View style={[styles.prevHeader, { backgroundColor: C.muted }]}>
                    <Text style={[styles.prevHeaderText, { flex: 1, color: C.textDim }]}>Set</Text>
                    <Text style={[styles.prevHeaderText, { flex: 1, textAlign: 'center', color: C.textDim }]}>Weight</Text>
                    <Text style={[styles.prevHeaderText, { flex: 1, textAlign: 'right', color: C.textDim }]}>Reps</Text>
                  </View>
                  {currentEx.previousSets.map((s, i) => (
                    <View key={i} style={[styles.prevRow, { borderTopColor: C.border, backgroundColor: C.elevated }]}>
                      <Text style={[styles.prevCell, { color: C.textMuted, flex: 1 }]}>{i + 1}</Text>
                      <Text style={[styles.prevCellBold, { color: C.foreground, flex: 1, textAlign: 'center' }]}>
                        {weightNum(s.weight_kg, units.lift)} <Text style={{ color: C.textDim }}>{units.lift}</Text>
                      </Text>
                      <Text style={[styles.prevCellBold, { color: C.foreground, flex: 1, textAlign: 'right' }]}>
                        {s.reps}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {/* The set table — one grid, three states (header · done · active).
                Done sets recede into history; the active set is the bright, tall,
                tappable row with inline steppers, and its ✓ commits the set.
                Replaces the old "LOGGED list + separate input card", which read as
                two different components and inflated the screen height. */}
            {isStarted && (
              <View style={styles.setTable}>
                {prCelebrate && (
                  <Animated.View
                    entering={ZoomIn.duration(260)}
                    exiting={FadeOut.duration(200)}
                    style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 5, backgroundColor: C.primary, paddingHorizontal: 12, paddingVertical: 5, borderRadius: Radius.full, marginBottom: 10 }}
                  >
                    <Icon name="award" size={13} color={C.primaryFg} />
                    <Text style={{ fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: C.primaryFg }}>New PR</Text>
                  </Animated.View>
                )}
                <View style={styles.setHeadRow}>
                  <Text style={[styles.setHeadCell, styles.colSet, { color: C.textDim }]}>SET</Text>
                  {showIntensity && (
                    <Text style={[styles.setHeadCell, styles.colRpe, { color: C.textDim }]}>{rpeScale === 'rir' ? 'RIR' : 'RPE'}</Text>
                  )}
                  {axes.map((a) => {
                    const unit = axisUnit(a);
                    // The unit above the numbers is the switch: kg to lbs, km to mi.
                    return unit ? (
                      <UnitSwitch
                        key={a} kind={unit} surface="workout" plain label={axisHeader(a)}
                        style={styles.colVal} textStyle={[styles.setHeadCell, { color: C.textDim }]}
                      />
                    ) : (
                      <Text key={a} style={[styles.setHeadCell, styles.colVal, { color: C.textDim }]}>{axisHeader(a)}</Text>
                    );
                  })}
                  <View style={styles.colCheck} />
                </View>

                {/* Dumbbells: people ask if 5 kg in each hand is 5 or 10. It is 5. */}
                {!isFinished && axes.includes('weight') && handHint && (
                  <Text style={[styles.handHint, { color: C.textMuted }]}>{handHint}</Text>
                )}

                {/* Done sets — settled history, receded. The set marker is the
                    type badge (tap to retype); warmups etc. read as W/D/F. */}
                {doneSets.map(({ s, realIdx, workNum }, i) => (
                  <Animated.View key={realIdx} entering={FadeInDown.duration(220)} style={[styles.setRowDone, { borderTopColor: C.borderSubtle }]}>
                    <TouchableOpacity style={styles.colSet} onPress={() => { if (!isFinished) setSetTypeSheetIdx(realIdx); }} hitSlop={6} disabled={isFinished} accessibilityLabel={`Set ${i + 1} type`}>
                      <SetTypeBadge type={s.set_type ?? 'normal'} num={workNum ?? undefined} numColor={C.textDim} />
                    </TouchableOpacity>
                    {showIntensity && (
                      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.doneVal, styles.colRpe, { color: C.textMuted }]}>
                        {s.is_unilateral && s.rpe_right != null
                          ? `${dispRpe(s.rpe) || '–'}/${dispRpe(s.rpe_right)}`
                          : (dispRpe(s.rpe) || '–')}
                      </Text>
                    )}
                    {axes.map((a) => (
                      <Text key={a} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={[styles.doneVal, styles.colVal, { color: C.textSecondary }]}>{axisDoneValue(a, s)}</Text>
                    ))}
                    {isFinished ? (
                      <View style={styles.colCheck}><Icon name="check" size={14} color={C.accentText} /></View>
                    ) : (
                      <TouchableOpacity onPress={() => handleDeleteSet(realIdx)} style={styles.colCheck} hitSlop={6} accessibilityLabel={`Delete set ${i + 1}`}>
                        <Icon name="x" size={12} color={Colors.danger} />
                      </TouchableOpacity>
                    )}
                  </Animated.View>
                ))}

                {/* Active set — the one bright row asking for a tap. */}
                {!isFinished && (
                  <>
                    {/* Unilateral (L+R): which side this tap logs. On the first side the
                        ⇄ swaps the order; the second side prefills from the first (editable). */}
                    {activeUnilateral && (
                      pendingFirst === null ? (
                        <TouchableOpacity
                          style={styles.sideHint}
                          onPress={() => { haptics.selection(); const next = firstSide === 'left' ? 'right' : 'left'; setFirstSide(next); setSideEntering(next); }}
                          hitSlop={8}
                          accessibilityLabel="Swap which side you log first"
                        >
                          <Icon name="repeat" size={12} color={C.accentText} />
                          <Text style={[styles.sideHintText, { color: C.accentText }]}>
                            {sideEntering === 'left' ? 'Left side first' : 'Right side first'} · tap to swap
                          </Text>
                        </TouchableOpacity>
                      ) : (
                        <View style={styles.sideHint}>
                          <Icon name="corner-down-right" size={12} color={C.accentText} />
                          <Text style={[styles.sideHintText, { color: C.accentText }]}>
                            Now {sideEntering} side · carried over, edit if different
                          </Text>
                        </View>
                      )
                    )}
                    <View
                      ref={interactive ? inputCardRef : undefined}
                      // Measured for the first-set hint: never flattened away on Android.
                      collapsable={false}
                      style={[styles.setRowActive, { backgroundColor: C.primaryMuted }]}
                    >
                      {/* Set marker — tap to set the type (warmup/drop/failure/...). The
                          chevron makes the otherwise-plain number read as a tappable picker. */}
                      <TouchableOpacity
                        ref={interactive ? (setTypeTarget as any) : undefined}
                        style={styles.colSet}
                        // Using the set-types hint (before the sheet opens and pauses it).
                        onPress={() => { setTypesUsed(); setSetTypeSheetIdx(-1); }}
                        hitSlop={6}
                        accessibilityLabel="Set type"
                      >
                        <SetTypeBadge type={activeSetType} num={countsAsWorkingSet(activeSetType) ? completedWorking + 1 : undefined} numColor={C.accentText} />
                        <Icon name="chevron-down" size={9} color={C.textMuted} style={{ marginTop: 1 }} />
                      </TouchableOpacity>

                      {/* Intensity (RPE / RIR) — a tappable value that opens the picker. */}
                      {showIntensity && (
                        <TouchableOpacity
                          style={styles.colRpe}
                          onPress={() => { Keyboard.dismiss(); setEditField(null); if (inputRpe == null) setInputRpe(8); setShowRpeSheet(true); }}
                          hitSlop={6}
                          accessibilityLabel={rpeScale === 'rir' ? 'Set RIR' : 'Set RPE'}
                        >
                          <Text numberOfLines={1} style={[styles.rpeVal, { color: inputRpe == null ? C.textMuted : C.foreground }]}>{inputRpe == null ? '+' : dispRpe(inputRpe)}</Text>
                        </TouchableOpacity>
                      )}

                      {/* One input cell per measurement axis. A plain bright value
                          until tapped; tapping focuses it (keypad) and reveals its −/+. */}
                      {axes.map((a) => renderAxisInput(a))}

                      <TouchableOpacity onPress={() => { Keyboard.dismiss(); handleLogSet(); setEditField(null); }} style={[styles.colCheck, [styles.commitBtn, { backgroundColor: C.primary }]]} accessibilityLabel={`Log set ${doneCount + 1}`}>
                        <Icon name="check" size={18} color={C.primaryFg} />
                      </TouchableOpacity>
                    </View>

                    {/* Reset stopwatch — on its own full-width line so it never
                        crowds the commit ✓ (any stopwatch type, paused with a value). */}
                    {prefs.inlineTimerForDuration && axes.includes('duration') && !swRunning && swElapsed > 0 && (
                      <TouchableOpacity
                        onPress={() => { haptics.tick(); resetStopwatch(); setInputDuration('0:00'); }}
                        style={styles.resetTimerBtn}
                        accessibilityLabel="Reset timer"
                      >
                        <Icon name="rotate-ccw" size={13} color={C.textMuted} />
                        <Text style={[styles.resetTimerText, { color: C.textMuted }]}>Reset timer</Text>
                      </TouchableOpacity>
                    )}

                    {/* Always present so the layout never collapses under the
                        active row. Falls back in Drona's voice once you've gone
                        past last session's set count (or it's a brand-new lift). */}
                    <Text style={[styles.lastTime, { color: C.textMuted }]}>
                      {(() => {
                        const usesWeightAxis = axes.some(a => a === 'weight' || a === 'added_weight' || a === 'assist_weight');
                        const usesRepsAxis = axes.includes('reps');
                        const prev = prevSets && prevSets[doneCount];
                        if (prev && usesWeightAxis && usesRepsAxis) return `Last time: ${weightText(prev.weight_kg, units.lift, ' ')} × ${prev.reps}`;
                        if (prev && usesRepsAxis && !usesWeightAxis) return `Last time: ${prev.reps} reps`;
                        if (prevSets && prevSets.length > 0) return 'Past your last session. Keep going.';
                        return usesWeightAxis ? 'First time on this one. Find a weight you own.' : 'First time on this one. Set your baseline.';
                      })()}
                    </Text>

                    {doneCount > 0 && (
                      <TouchableOpacity onPress={handleFinishExercise} style={[styles.finishExBtn, { backgroundColor: C.muted }]}>
                        <Text style={[styles.finishExBtnText, { color: C.mutedFg }]}>Finish exercise</Text>
                      </TouchableOpacity>
                    )}
                  </>
                )}
              </View>
            )}

            {/* Start Exercise Button (when not started) */}
            {!isStarted && !isFinished && (
              <View style={styles.startArea}>
                <TouchableOpacity onPress={handleStartExercise} style={[styles.startBtn, { backgroundColor: C.accent }]}>
                  <Icon name="play" size={18} color={C.primaryFg} />
                  <Text style={[styles.startBtnText, { color: C.primaryFg }]}>Start Exercise</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Finished badge */}
            {isFinished && (
              <View style={styles.finishedBadge}>
                <View style={[styles.finishedIcon, { backgroundColor: C.primarySubtle, borderWidth: 1, borderColor: C.primaryBorder }]}>
                  <Icon name="check" size={28} color={C.accentText} />
                </View>
                <Text style={[styles.finishedText, { color: C.foreground }]}>Done</Text>
                <Text style={[styles.finishedSub, { color: C.textMuted }]}>
                  {currentEx.sets.filter(s => s.completed).length} sets · {abbreviateNumber(weightIn(currentEx.sets.filter(s => s.completed).reduce((a, s) => a + setVolumeKg(s), 0), units.lift))} {units.lift} total volume
                </Text>
                <TouchableOpacity
                  onPress={() => {
                    setExerciseFinished(prev => {
                      const next = [...prev];
                      next[currentIdx] = false;
                      return next;
                    });
                    startExerciseTimer();
                  }}
                  style={[styles.addMoreSetsBtn, { backgroundColor: C.muted }]}
                >
                  <Text style={[styles.addMoreSetsBtnText, { color: C.textMuted }]}>+ Add More Sets</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* The two exercise notes, at the foot of the page. Both are quiet
                one-line rows that expand into an editor with an explicit Done;
                only one can be open at a time (editingNote). Order is
                today-then-always, so the row you write during the set sits
                closest to the sets.

                  today  — how it went THIS session ("shoulders felt sore").
                           Session state; saves with the workout, shows in
                           history, dies with a discarded session.
                  sticky — the reminder that follows the exercise into every
                           routine and session (user_exercise_notes). Saves on
                           every keystroke, independent of the workout.

                Editors render only on the interactive pager page: all pages
                mounting autoFocus inputs at once would steal focus. */}
            {([
              {
                kind: 'today' as const,
                icon: 'message-square' as const,
                label: 'HOW TODAY WENT',
                empty: 'How did this one feel today?',
                editorPlaceholder: 'Shoulders felt sore on the last two sets',
                a11y: 'session note',
                value: currentEx.sessionNote ?? '',
                onChange: handleSessionNoteChange,
              },
              {
                kind: 'sticky' as const,
                icon: 'bookmark' as const,
                label: 'EXERCISE NOTE',
                empty: 'Add a note that stays with this exercise',
                // A worked example, not an explanation. The label and the
                // collapsed row already say what this note is for, so the
                // placeholder's job is to show the shape of a good one.
                editorPlaceholder: 'Incline at 45 degrees',
                a11y: 'exercise note',
                value: stickyNotes[exerciseNoteKey(currentEx.exercise.name)] ?? '',
                onChange: handleStickyNoteChange,
              },
            ]).map((n, i) => {
              // Only the first row carries the gap off the sets above it; the
              // second tucks up under the first as a pair.
              const marginTop = i === 0 ? Spacing.xl : Spacing.xs;
              if (editingNote === n.kind && interactive) {
                return (
                  <View key={n.kind} style={[styles.stickyNoteEditor, { marginTop }]}>
                    <View style={styles.stickyNoteEditorHead}>
                      <Text style={[styles.stickyNoteEditorLabel, { color: C.textDim }]}>{n.label}</Text>
                      <TouchableOpacity
                        onPress={() => {
                          haptics.selection();
                          Keyboard.dismiss();
                          track('exercise_note_saved', { kind: n.kind, char_count: n.value.trim().length });
                          setEditingNote(null);
                        }}
                        style={styles.stickyNoteDone}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={`Save ${n.a11y}`}
                      >
                        <Icon name="check" size={13} color={C.primary} />
                        <Text style={[styles.stickyNoteDoneText, { color: C.primary }]}>Done</Text>
                      </TouchableOpacity>
                    </View>
                    <TextInput
                      value={n.value}
                      onChangeText={n.onChange}
                      onSubmitEditing={() => { Keyboard.dismiss(); setEditingNote(null); }}
                      placeholder={n.editorPlaceholder}
                      placeholderTextColor={C.textMuted}
                      multiline
                      autoFocus
                      maxLength={1000}
                      style={[styles.stickyNoteInput, { backgroundColor: C.muted, color: C.mutedFg }]}
                      onFocus={() => { kbScrollTargetRef.current = 'notes'; }}
                      onBlur={() => { kbScrollTargetRef.current = null; }}
                    />
                  </View>
                );
              }
              const hasNote = n.value.trim().length > 0;
              return (
                <TouchableOpacity
                  key={n.kind}
                  onPress={() => { haptics.selection(); setEditingNote(n.kind); }}
                  style={[styles.stickyNoteRow, { marginTop }]}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={hasNote ? `Edit ${n.a11y}` : `Add ${n.a11y}`}
                >
                  <Icon name={hasNote ? n.icon : 'plus'} size={10} color={C.textMuted} />
                  <Text
                    numberOfLines={1}
                    style={[styles.stickyNoteText, { color: hasNote ? C.mutedFg : C.textMuted }]}
                  >
                    {hasNote ? n.value.trim() : n.empty}
                  </Text>
                </TouchableOpacity>
              );
            })}
            {renderSettingsLink()}
          </>
    );
  };

  // Quiet, low-emphasis entry to workout settings. Lives at the foot of the
  // session content (and the empty state) rather than the top bar, so it reads
  // as a secondary aside and never competes with cancel / timer / Finish.
  const renderSettingsLink = () => (
    <TouchableOpacity
      onPress={() => setShowSettings(true)}
      style={styles.settingsLink}
      accessibilityLabel="Workout settings"
    >
      <Icon name="sliders" size={13} color={C.textMuted} />
      <Text style={[styles.settingsLinkText, { color: C.textMuted }]}>Workout settings</Text>
    </TouchableOpacity>
  );

  if (loading) {
    return (
      <View style={[styles.loadingContainer, { paddingTop: insets.top, backgroundColor: C.background }]}>
        <OrbLoader size="large" state="searching" />
      </View>
    );
  }

  return (
    <View
      style={[styles.container, { backgroundColor: C.background }]}
      // A touch anywhere but the pill row ends reorder mode. The touch still
      // does its own job (the row's onTouchStart runs first and marks its own).
      // The handler is always set: a prop that comes and goes with the mode
      // changes the native view under a finger that is already down.
      onTouchStart={() => { const inRow = pillStripRef.current?.touchedInside(); if (pillReorderMode && !inRow) setPillReorderMode(false); }}
    >
      <HeroWash />
      {/* TOP BAR */}
      <View style={[styles.topBar, { paddingTop: insets.top + 8 }]}>
        <View style={styles.topCluster}>
          {/* Minimize — the workout keeps running (context + mini bar); this
              replaced the always-visible BottomNav, which cost 64px of every
              workout for a tab switch that happens maybe once a session. */}
          <TouchableOpacity
            onPress={handleMinimize}
            style={[styles.topRoundBtn, { backgroundColor: C.muted }]}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Minimize workout"
          >
            <Icon name="chevron-down" size={16} color={C.mutedFg} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleCancel}
            style={styles.cancelBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Cancel workout"
          >
            <Icon name="x" size={14} color={Colors.danger} />
          </TouchableOpacity>
        </View>

        <View style={styles.topCenter}>
          <Text style={[styles.routineName, { color: C.foreground }]} numberOfLines={1}>
            {workout.routineName}
          </Text>
          <View style={styles.timerRow}>
            <Icon name="clock" size={11} color={workout.isPaused ? Colors.paused : C.textDim} />
            <Text style={[styles.timerText, { color: workout.isPaused ? Colors.paused : C.textMuted }]}>{fmt(workout.elapsed)}</Text>
            {workout.isPaused && (
              <View style={styles.pausedBadge}>
                <Text style={styles.pausedBadgeText}>PAUSED</Text>
              </View>
            )}
          </View>
        </View>

        <View style={styles.topCluster}>
          {/* Music shortcut (off by default, picked in settings) — a one-tap
              jump to the user's music app, Lyfta-style. No playback UI here;
              the lock screen already does that better. */}
          {prefs.musicApp !== 'off' && (
            <TouchableOpacity
              onPress={() => { haptics.selection(); track('music_app_opened', { app: prefs.musicApp, workout_elapsed_seconds: workout.elapsed }); void openMusicApp(prefs.musicApp); }}
              style={[styles.topRoundBtn, { backgroundColor: C.muted }]}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Open your music app"
            >
              <Icon name="music" size={13} color={C.mutedFg} />
            </TouchableOpacity>
          )}
          <TouchableOpacity
            onPress={handleFinishWorkout}
            disabled={saving}
            hitSlop={6}
            style={[[styles.finishBtn, { backgroundColor: C.accent }], saving && { opacity: 0.6 }]}
          >
            {saving ? (
              <OrbLoader size="small" color={C.primaryFg} />
            ) : (
              <>
                <Icon name="check" size={12} color={C.primaryFg} />
                <Text style={[styles.finishBtnText, { color: C.primaryFg }]}>Finish</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>

      {/* EXERCISE NAV PILLS */}
      {exercises.length > 0 && (
        <ExercisePillStrip
          ref={pillStripRef}
          exercises={exercises}
          currentIdx={currentIdx}
          finished={exerciseFinished}
          reorderMode={pillReorderMode}
          onReorderModeChange={setPillReorderMode}
          onSelect={goTo}
          onMove={handleMoveExercise}
          onAdd={() => { Keyboard.dismiss(); setShowAddExercise(true); }}
        />
      )}

      {/* The sheet: the same page shape as the main tabs. The top bar and the
          exercise pills sit on the sky; the work itself sits on the sheet. */}
      <PageSheet style={styles.workSheet}>
      {/* MAIN CONTENT — horizontal exercise pager (see renderExerciseBody) */}
      {exercises.length === 0 ? (
        <ScrollView
          keyboardDismissMode="on-drag"
          style={styles.mainScroll}
          contentContainerStyle={styles.mainContent}
          showsVerticalScrollIndicator={false}
        >
          {renderWarmup()}
          <View style={styles.emptyState}>
            <View style={[styles.emptyIcon, { backgroundColor: C.muted }]}>
              <Icon name="target" size={28} color={C.textDim} />
            </View>
            <Text style={[styles.emptyTitle, { color: C.foreground }]}>No exercises yet</Text>
            <Text style={[styles.emptySub, { color: C.textMuted }]}>Pick your first move and let's get to work.</Text>
            <TouchableOpacity onPress={() => setShowAddExercise(true)} style={[styles.addExerciseBtn, { backgroundColor: C.accent }]}>
              <Icon name="plus" size={15} color={C.primaryFg} />
              <Text style={[styles.addExerciseBtnText, { color: C.primaryFg }]}>Add Exercise</Text>
            </TouchableOpacity>
            {renderSettingsLink()}
          </View>
        </ScrollView>
      ) : (
        <GestureDetector gesture={pagerPan}>
          <View style={styles.pager}>
            <Animated.View style={[styles.pagerStrip, stripStyle]}>
              {exercises.map((pageEx, i) => {
                const isCur = i === currentIdx;
                return (
                  <Animated.View
                    key={`${pageEx.exercise.id}-${i}`}
                    style={[styles.pagerPage, { width: winW, left: i * winW }]}
                    pointerEvents={isCur ? 'auto' : 'none'}
                  >
                    {/* gesture-handler ScrollView so the inner vertical scroll
                        coordinates with the horizontal pager Pan under the New
                        Architecture (RN core ScrollView loses the touch handoff
                        once the pager gesture fails on a vertical drag). */}
                    <GHScrollView
                      ref={isCur ? mainScrollRef : undefined}
                      style={styles.mainScroll}
                      contentContainerStyle={[
                        styles.mainContent,
                        Platform.OS === 'android' && isCur && kbHeight > 0 && { paddingBottom: kbHeight },
                      ]}
                      showsVerticalScrollIndicator={false}
                      scrollEnabled={isCur}
                      onScroll={isCur ? (e) => { scrollYRef.current = e.nativeEvent.contentOffset.y; } : undefined}
                      scrollEventThrottle={16}
                      keyboardShouldPersistTaps="handled"
                      canCancelContentTouches={false}
                      automaticallyAdjustKeyboardInsets={isCur}
                    >
                      {renderExerciseBody(i, isCur)}
                    </GHScrollView>
                  </Animated.View>
                );
              })}
            </Animated.View>
          </View>
        </GestureDetector>
      )}

      </PageSheet>

      {/* BOTTOM PROGRESS BAR — sits above nav bar */}
      {exercises.length > 0 && (
        <View
          onLayout={(e) => setBottomBarH(e.nativeEvent.layout.height)}
          style={[styles.bottomBar, { paddingBottom: 8 + insets.bottom, backgroundColor: C.background, borderTopColor: C.borderSubtle }]}
        >
          <TouchableOpacity
            onPress={() => goTo(currentIdx - 1)}
            disabled={currentIdx === 0}
            hitSlop={4}
            style={[styles.navArrow, { backgroundColor: C.muted }, currentIdx === 0 && { opacity: 0.2 }]}
          >
            <Icon name="chevron-left" size={18} color={C.mutedFg} />
          </TouchableOpacity>

          {isResting && exerciseStarted[currentIdx] && !exerciseFinished[currentIdx] ? (
            /* RESTING — the bottom bar morphs into a slim rest strip. Same row,
               nav arrows still flank it, no tall card stealing the screen. */
            <View style={styles.restStrip}>
              <Icon name="clock" size={14} color={restDone ? C.primary : C.accentText} />
              <Animated.Text style={[styles.restStripTime, { color: restDone ? C.primary : C.foreground }, restPulseStyle]}>{restDisplay}</Animated.Text>
              <View style={[styles.restStripTrack, { backgroundColor: C.muted }]}>
                <View style={{ flex: restPct, backgroundColor: restDone ? C.primary : C.accentText }} />
                <View style={{ flex: 100 - restPct }} />
              </View>
              <TouchableOpacity onPress={handleSkipRest} hitSlop={8}>
                <Text style={[styles.restStripSkip, { color: restDone ? C.primary : C.textMuted }]}>
                  {restDone ? 'Done' : 'Skip'}
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.bottomStats}>
              <View style={styles.bottomStatItem}>
                <Text style={[styles.bottomStatValue, { color: C.foreground }]}>{completedSets}</Text>
                <Text style={[styles.bottomStatLabel, { color: C.textDim }]}>Sets</Text>
              </View>
              <View style={styles.bottomStatItem}>
                <Text style={[styles.bottomStatValue, { color: C.foreground }]}>
                  {finishedCount}<Text style={{ color: C.textDim, fontWeight: FontWeight.regular }}>/{exercises.length}</Text>
                </Text>
                <Text style={[styles.bottomStatLabel, { color: C.textDim }]}>Done</Text>
              </View>
              <View style={styles.bottomStatItem}>
                <Text style={[styles.bottomStatValue, { color: C.foreground }]}>
                  {shownVolume}<Text style={[styles.bottomStatUnit, { color: C.textDim }]}>{units.lift}</Text>
                </Text>
                <Text style={[styles.bottomStatLabel, { color: C.textDim }]}>Vol</Text>
              </View>
            </View>
          )}

          <TouchableOpacity
            onPress={() => goTo(currentIdx + 1)}
            disabled={currentIdx >= exercises.length - 1}
            hitSlop={4}
            style={[styles.navArrow, { backgroundColor: C.muted }, currentIdx >= exercises.length - 1 && { opacity: 0.2 }]}
          >
            <Icon name="chevron-right" size={18} color={C.mutedFg} />
          </TouchableOpacity>
        </View>
      )}

      {/* ADD EXERCISE — the shared bottom-sheet picker (same surface as the
          routine editor): search, muscle filter pills, and the custom-exercise
          form. Custom creations come back with set/rep/rest targets via the
          second onSelect argument. */}
      <ExercisePickerSheet
        visible={showAddExercise}
        onClose={() => setShowAddExercise(false)}
        onSelect={(ex, custom) => (custom ? addCustomExercise(ex, custom) : addExercise(ex))}
        selectedNames={exercises.map((e) => e.exercise.name)}
      />

      <WorkoutSettingsSheet visible={showSettings} onClose={() => setShowSettings(false)} />

      <SetTypeSheet
        visible={setTypeSheetIdx !== null}
        currentType={
          setTypeSheetIdx === null ? 'normal'
          : setTypeSheetIdx < 0 ? activeSetType
          : (currentEx?.sets[setTypeSheetIdx]?.set_type ?? 'normal')
        }
        canRemove={setTypeSheetIdx !== null && setTypeSheetIdx >= 0}
        onSelect={(t) => {
          if (setTypeSheetIdx === null) return;
          track('set_type_changed', { to_type: t, scope: setTypeSheetIdx < 0 ? 'active_set' : 'logged_set' });
          if (setTypeSheetIdx < 0) { setActiveSetType(t); return; }
          const idx = setTypeSheetIdx;
          workout.updateExercises(prev => prev.map((e, ei) =>
            ei !== currentIdx ? e : { ...e, sets: e.sets.map((s, si) => si === idx ? { ...s, set_type: t } : s) }
          ));
        }}
        unilateral={activeUnilateral}
        onUnilateralChange={
          // Unilateral is chosen at capture time, so the toggle only appears for
          // the active (not-yet-logged) set. It's also gated to reps-bearing metric
          // types — only reps/rpe/weight have per-side storage, so on a pure
          // duration/distance/resistance exercise it would silently drop the first
          // side's primary metric. Turning it off mid-round drops any half-entered
          // side and cancels a running inter-side rest.
          setTypeSheetIdx !== null && setTypeSheetIdx < 0 && currentEx
          && metricTypeDef(metricTypeOf(currentEx.exercise)).axes.includes('reps')
            ? (v: boolean) => {
                setActiveUnilateral(v);
                if (v) {
                  setSideEntering(firstSide);
                } else {
                  setPendingFirst(null);
                  setSideEntering(firstSide);
                  if (restOverrideTarget != null) stopRestTimer();
                }
              }
            : undefined
        }
        onRemove={() => { if (setTypeSheetIdx !== null && setTypeSheetIdx >= 0) handleDeleteSet(setTypeSheetIdx); }}
        onClose={() => setSetTypeSheetIdx(null)}
      />

      {currentEx && swapCatalog.available ? (
        <ExerciseSwapSheet
          visible={showSwapSheet}
          from={swapCatalog.exercises.find((e) => e.id === currentEx.exercise.id) ?? currentEx.exercise}
          original={currentEx.swappedFrom
            ? (swapCatalog.exercises.find((e) => e.id === currentEx.swappedFrom!.exercise.id) ?? currentEx.swappedFrom.exercise)
            : null}
          exercises={swapCatalog.exercises}
          doneIds={swapCatalog.doneIds}
          kit={swapCatalog.kit}
          excludeIds={new Set(exercises.map((e) => e.exercise.id))}
          onPick={(row, tier) => swapCurrentExercise(row, tier)}
          onRestore={() => {
            const plan = currentEx.swappedFrom?.exercise;
            if (!plan) return;
            const row = swapCatalog.exercises.find((e) => e.id === plan.id)
              ?? { ...plan, metric_type: plan.metric_type ?? null };
            swapCurrentExercise(row as SwapCatalogRow, 'back');
          }}
          onClose={() => setShowSwapSheet(false)}
        />
      ) : null}

      {currentEx && (
        <SupersetSheet
          visible={showSupersetSheet}
          onClose={() => setShowSupersetSheet(false)}
          exerciseName={currentEx.exercise.name}
          members={(() => {
            const g = currentEx.supersetGroup;
            if (g == null) return [];
            const names = exercises.filter((e) => e.supersetGroup === g).map((e) => e.exercise.name);
            return names.length >= 2 ? names : [];
          })()}
          options={exercises
            .map((e, i) => ({ e, i }))
            .filter(({ e, i }) =>
              i !== currentIdx && !exerciseFinished[i]
              && (currentEx.supersetGroup == null || e.supersetGroup !== currentEx.supersetGroup))
            .map(({ e, i }) => ({
              idx: i,
              name: e.exercise.name,
              muscleGroup: e.exercise.muscle_group,
              // Picking a member of ANOTHER superset pulls it out (and can dissolve
              // what's left) — say so on the row instead of doing it silently.
              pairedWith: e.supersetGroup != null
                ? exercises
                    .filter((x, j) => j !== i && x.supersetGroup === e.supersetGroup)
                    .map((x) => x.exercise.name)
                    .join(' + ') || undefined
                : undefined,
            }))}
          onConfirm={applySupersetPicks}
          onBreak={breakSuperset}
        />
      )}

      <RpePickerSheet
        visible={showRpeSheet}
        scale={prefs.intensityScale}
        value={inputRpe}
        onChange={(r) => setInputRpe(r)}
        onClose={() => setShowRpeSheet(false)}
      />

      {/* SAVE WORKOUT SHEET (Phase B.5) — shown on every finish. Rendered via the
          root <Portal> like the other sheets. Title (pre-filled), editable start
          (backdating), notes, summary, Review with Coach, and — for blank
          sessions only — one-tap save the performed exercises as a reusable routine. */}
      <Portal>
        {finishSheetMounted && (
        <View style={styles.modalBackdrop} pointerEvents={showFinishSheet ? 'auto' : 'none'}>
          {/* Backdrop tracks `showFinishSheet`, so the dim clears the moment the
              sheet is dismissed instead of lingering through the slide-out. */}
          {showFinishSheet && (
            <Pressable
              style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
              onPress={() => setShowFinishSheet(false)}
            />
          )}
          <Animated.View
            style={[
              styles.modalSheet,
              finishSlideStyle,
              {
                backgroundColor: C.elevated,
                // Same keyboard handling as the custom-exercise sheet: <Portal>
                // windows aren't auto-resized for the IME, so lift and cap.
                marginBottom: kbHeight,
                maxHeight: (winH - kbHeight) * 0.9,
              },
            ]}
          >
            <Pressable style={{ flexShrink: 1 }}>
              <SheetHandle style={[styles.handle, { backgroundColor: C.handle }]} onClose={() => setShowFinishSheet(false)} />
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: C.foreground }]}>Finish Workout</Text>
                <TouchableOpacity
                  onPress={() => setShowFinishSheet(false)}
                  style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Close finish workout"
                >
                  <Icon name="x" size={15} color={C.foreground} />
                </TouchableOpacity>
              </View>

              <ScrollView
                keyboardDismissMode="on-drag"
                style={{ flexGrow: 0, flexShrink: 1 }}
                contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: Spacing.lg }}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                canCancelContentTouches={false}
              >
                {/* Session summary */}
                <View style={styles.finishStatsRow}>
                  {[
                    { label: 'Sets', value: String(finishSetCount) },
                    { label: 'Duration', value: `${Math.floor(workout.elapsed / 60)}m` },
                    { label: 'Volume', value: `${shownVolume}${units.lift}` },
                  ].map((s) => (
                    <View key={s.label} style={[styles.finishStatCard, { backgroundColor: C.muted }]}>
                      <Text style={[styles.finishStatValue, { color: C.foreground }]}>{s.value}</Text>
                      <Text style={[styles.finishStatLabel, { color: C.textMuted }]}>{s.label}</Text>
                    </View>
                  ))}
                </View>

                {/* Workout name — pre-filled suggestion, selectTextOnFocus so
                    replacing it is a single tap + type */}
                {/* SheetTextInput + autocorrect off, same reasoning as the
                    custom-exercise field in ExercisePickerSheet; the per-second
                    `elapsed` re-render gives this sheet the most to lose.
                    Prefill runs before setShowFinishSheet mounts it. */}
                <Text style={[styles.formLabel, { color: C.textDim }]}>WORKOUT NAME</Text>
                <SheetTextInput
                  key={`name-${finishOpenId}`}
                  defaultValue={finishName}
                  onChangeText={setFinishName}
                  autoCorrect={false}
                  spellCheck={false}
                  autoCapitalize="words"
                  placeholder="e.g. Push Day"
                  placeholderTextColor={C.textMuted}
                  selectTextOnFocus
                  returnKeyType="done"
                  style={[styles.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                />

                {/* Notes — a workout-level reflection written at finish. Saved
                    to workouts.notes and shown in history. */}
                <Text style={[styles.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>NOTES (OPTIONAL)</Text>
                <SheetTextInput
                  key={`notes-${finishOpenId}`}
                  defaultValue={finishNotes}
                  onChangeText={setFinishNotes}
                  placeholder="How did it go?"
                  placeholderTextColor={C.textMuted}
                  multiline
                  maxLength={1000}
                  style={[styles.formInput, styles.finishNotesInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                />

                {/* Started — editable for backdating a forgotten workout */}
                <Text style={[styles.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>STARTED</Text>
                <StartTimeEditor value={finishStartedAt} onChange={setFinishStartedAt} />

                {/* Save as routine — only for blank workouts; routine workouts are already routines */}
                {workout.routineId === 'new' && (
                <>
                <TouchableOpacity
                  onPress={toggleSaveAsRoutine}
                  activeOpacity={0.8}
                  style={[
                    styles.routineToggle,
                    {
                      backgroundColor: saveAsRoutine ? C.primarySubtle : C.muted,
                      borderColor: saveAsRoutine ? C.primaryBorder : C.border,
                    },
                  ]}
                >
                  <View style={[styles.routineToggleIcon, { backgroundColor: saveAsRoutine ? C.primary : C.elevated }]}>
                    <Icon name="repeat" size={14} color={saveAsRoutine ? C.primaryFg : C.textMuted} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.routineToggleTitle, { color: C.foreground }]}>Save as routine</Text>
                    <Text style={[styles.routineToggleSub, { color: C.textMuted }]}>
                      Repeat this workout anytime from Routines
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.routineCheckbox,
                      {
                        borderColor: saveAsRoutine ? C.primary : C.border,
                        backgroundColor: saveAsRoutine ? C.primary : 'transparent',
                      },
                    ]}
                  >
                    {saveAsRoutine && <Icon name="check" size={12} color={C.primaryFg} />}
                  </View>
                </TouchableOpacity>

                {saveAsRoutine && (
                  <Animated.View entering={FadeIn.duration(200)}>
                    <Text style={[styles.formLabel, { color: C.textDim, marginTop: Spacing.lg }]}>ROUTINE NAME</Text>
                    <SheetTextInput
                      key={`routine-${finishOpenId}`}
                      defaultValue={routineNameInput}
                      onChangeText={setRoutineNameInput}
                      autoCorrect={false}
                      spellCheck={false}
                      autoCapitalize="words"
                      placeholder={finishName.trim() || 'Routine name'}
                      placeholderTextColor={C.textMuted}
                      selectTextOnFocus
                      returnKeyType="done"
                      style={[styles.formInput, { backgroundColor: C.muted, color: C.foreground, borderColor: C.border }]}
                    />
                  </Animated.View>
                )}
                </>
                )}
              </ScrollView>

              <View style={[styles.formFooter, { borderTopColor: C.borderSubtle, paddingBottom: Math.max(insets.bottom, Spacing.xl) }]}>
                <TouchableOpacity
                  onPress={handleSheetSave}
                  disabled={!finishName.trim() || saving}
                  style={[
                    styles.formSaveBtn,
                    { backgroundColor: C.accent, opacity: finishName.trim() && !saving ? 1 : 0.4 },
                  ]}
                >
                  {saving ? (
                    <OrbLoader size="small" color={C.primaryFg} />
                  ) : (
                    <>
                      <Icon name="check" size={15} color={C.primaryFg} />
                      <Text style={[styles.formSaveBtnText, { color: C.primaryFg }]}>
                        {saveAsRoutine ? 'Save Workout & Routine' : 'Save Workout'}
                      </Text>
                    </>
                  )}
                </TouchableOpacity>
                {/* Same affordance as the routine-workout finish alert, styled
                    to match its muted full-width button so both finish flows
                    present the coach review identically. */}
                <TouchableOpacity
                  onPress={() => { setShowFinishSheet(false); openCoachReview(); }}
                  style={[styles.reviewCoachBtn, { backgroundColor: C.muted }]}
                  activeOpacity={0.75}
                >
                  <Text style={[styles.reviewCoachBtnText, { color: C.foreground }]}>Review with Coach</Text>
                </TouchableOpacity>
              </View>
            </Pressable>
          </Animated.View>
        </View>
        )}
      </Portal>

      {/* Themed Alerts */}
      <ThemedAlert
        visible={showCancelAlert}
        icon="alert-triangle"
        iconColor={C.foreground}
        title="Cancel Workout?"
        message="Your progress won't be saved if you cancel now."
        buttons={[
          { text: 'Keep Going', onPress: () => setShowCancelAlert(false) },
          { text: 'Cancel Workout', style: 'destructive', onPress: confirmCancel },
        ]}
        onClose={() => setShowCancelAlert(false)}
      />

      <ThemedAlert
        visible={showNoSetsAlert}
        icon="info"
        iconColor={C.foreground}
        title="No Sets Logged"
        message="This workout won’t be saved."
        buttons={[
          { text: 'Keep Going', onPress: () => setShowNoSetsAlert(false) },
          { text: 'Finish Workout', style: 'primary', onPress: confirmFinishWithoutSaving },
        ]}
        onClose={() => setShowNoSetsAlert(false)}
      />

      {/* Switch guard: a different routine was requested mid-session (see
          isSwitchAttempt). Keep = return to the live session; Discard = drop it
          and load the requested routine here. Dismissing keeps the session — we
          never discard on an accidental tap. */}
      <ThemedAlert
        visible={showSwitchAlert}
        icon="alert-triangle"
        iconColor={C.foreground}
        title="Finish this one first?"
        message={`You're still in the middle of ${
          workout.routineName ? `“${workout.routineName}”` : 'a workout'
        }. Want to keep going, or drop it and start fresh?`}
        buttons={[
          { text: 'Keep Going', style: 'primary', onPress: keepCurrentWorkout },
          { text: 'Discard & Start New', style: 'destructive', onPress: discardAndSwitch },
        ]}
        onClose={keepCurrentWorkout}
      />

      {/* Post-save offer: the session's exercises deviated from the source
          routine, so offer to bring the routine in line with what was done.
          Shown after the workout is already saved; both answers land on
          history, accepting also applies the add/remove sync. */}
      <ThemedAlert
        visible={!!routineSync}
        icon="refresh-cw"
        iconColor={C.primary}
        title="Update Routine?"
        message={routineSync ? buildRoutineSyncMessage(routineSync) : ''}
        buttons={[
          { text: 'Update Routine', style: 'primary', onPress: confirmRoutineSync },
          { text: 'No Thanks', onPress: declineRoutineSync },
        ]}
        onClose={declineRoutineSync}
      />

      {/* Last beat of finishing: the session's recap as a shareable card. Closing
          it (share or dismiss) is what actually lands the user on history. */}
      {shareRecap && (
        <ShareSheet
          source="workout_recap"
          visible={!!shareRecap}
          onClose={dismissShareRecap}
          card={
            <RecapShareCard
              name={shareRecap.name}
              startedAt={shareRecap.startedAt}
              durationSeconds={shareRecap.durationSeconds}
              totalVolumeKg={shareRecap.totalVolumeKg}
              setCount={shareRecap.setCount}
              exerciseCount={shareRecap.exerciseCount}
              counts={shareRecap.counts}
              gender={shareRecap.gender}
            />
          }
        />
      )}

      <ThemedAlert
        visible={!!showErrorAlert}
        icon="alert-circle"
        iconColor={Colors.danger}
        title="Error"
        message={showErrorAlert}
        buttons={[{
          text: 'OK',
          style: 'primary',
          onPress: () => {
            setShowErrorAlert('');
            leaveWorkout();
          },
        }]}
        onClose={() => {
          setShowErrorAlert('');
          leaveWorkout();
        }}
      />

      {/* Floating Coach button — always present (independent of the exercise
          list, so it shows on blank workouts too) and thumb-reachable, without
          crowding the header. Sits just above the bottom progress bar when
          there are exercises, else above the nav. */}
      <TouchableOpacity
        onPress={openCoach}
        accessibilityLabel="Ask Drona AI about this workout"
        activeOpacity={0.85}
        style={[
          styles.coachFab,
          {
            bottom: insets.bottom + (exercises.length > 0 ? bottomBarH + 12 : 24),
            backgroundColor: C.primary,
          },
        ]}
      >
        <DronaMark size={15} color={C.primaryFg} state="static" />
        <Text style={[styles.coachFabText, { color: C.primaryFg }]}>Coach</Text>
      </TouchableOpacity>

      {/* In-workout AI coach — reuses the full Coach Drona sheet (access gate,
          streaming chat, citations) but opens straight to chat with the live
          session injected as context. */}
      <AICoachModal
        visible={coachOpen}
        onClose={() => setCoachOpen(false)}
        source="in_workout"
        initialScreen="chat"
        workoutContext={coachContext}
        onApplyWorkoutEdit={handleCoachWorkoutEdit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center' },

  // Top bar
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.md,
  },
  cancelBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: Colors.dangerBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCluster: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topRoundBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCenter: { flex: 1, alignItems: 'center', marginHorizontal: Spacing.md },
  routineName: { fontSize: FontSize.lg, fontWeight: FontWeight.black },
  timerRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  timerText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  pausedBadge: {
    backgroundColor: colorWithAlpha(Colors.paused, 0.12),
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    marginLeft: 2,
  },
  pausedBadgeText: {
    fontSize: 9,
    fontWeight: FontWeight.semibold,
    color: Colors.paused,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  finishBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: Colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.xl,
  },
  finishBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, color: Colors.primaryFg },
  // Floating Coach button — absolute, bottom-right, always present (independent
  // of the exercise list, so it shows on blank workouts too). Distinct elevated
  // pill so it reads as the AI assistant, not another lime action button.
  coachFab: {
    position: 'absolute',
    right: Spacing.xl,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: Radius.full,
    ...Shadow.elevated,
  },
  coachFabText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, color: Colors.primaryFg },

  // Main
  workSheet: { flex: 1, paddingTop: 8, marginTop: 6 },
  mainScroll: { flex: 1 },
  mainContent: { paddingHorizontal: Spacing.xl, paddingTop: Spacing.lg, paddingBottom: 180 },
  pager: { flex: 1, overflow: 'hidden' },
  pagerStrip: { flex: 1 },
  pagerPage: { position: 'absolute', top: 0, bottom: 0 },

  // Empty
  emptyState: { alignItems: 'center', justifyContent: 'center', paddingTop: 80 },
  emptyIcon: { width: 64, height: 64, borderRadius: Radius.xl, alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.lg },
  emptyTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold, marginBottom: 4 },
  emptySub: { fontSize: FontSize.xs, marginBottom: Spacing.xl },
  addExerciseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.xl,
    paddingVertical: 14,
    borderRadius: Radius.xl,
  },
  addExerciseBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.primaryFg },
  settingsLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: Spacing.md, marginTop: Spacing.xs },
  settingsLinkText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },

  // Exercise header
  noClipTile: { width: 52, height: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  exerciseHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: Spacing.xl },
  muscleLabel: { fontSize: 10, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.8, flex: 1 },
  exerciseTopRow: { flexDirection: 'row', alignItems: 'center', minHeight: 28, marginBottom: 2 },
  exerciseNameRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  exerciseName: { fontSize: FontSize.xxl, lineHeight: 26, fontWeight: FontWeight.black, letterSpacing: -0.5, flexShrink: 1 },
  exerciseNameLong: { fontSize: FontSize.xl, lineHeight: 22, letterSpacing: -0.3 },
  exerciseMeta: { fontSize: 11, marginTop: 4 },
  supersetBanner: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 5 },
  supersetBannerText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.3, flexShrink: 1 },
  // The "up next" tail on the superset banner — same lime, lighter weight so the
  // member list stays the headline and the hop preview reads as a quiet aside.
  supersetNext: { fontWeight: FontWeight.medium },
  // Ad-hoc superset action chips (group with next / break) under the exercise header.
  supersetActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 7 },
  supersetActionChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 9, borderRadius: Radius.full, borderWidth: 1 },
  supersetActionText: { fontSize: 11, fontWeight: FontWeight.semibold },
  removeBtn: { width: 28, height: 28, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', marginLeft: Spacing.sm },

  // Timers
  timersRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.xl,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 12,
    marginBottom: Spacing.xl,
    gap: Spacing.xl,
  },
  timerBlock: { alignItems: 'flex-start' },
  timerValue: { fontSize: FontSize.lg, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'] },
  timerLabel: { fontSize: 9, fontWeight: FontWeight.medium, textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 2 },

  // Rest timer card
  restCard: {
    borderRadius: Radius.xxl,
    borderWidth: 1,
    padding: 16,
    marginBottom: Spacing.xl,
  },
  restCardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  restCardLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 3 },
  restCardLabel: { fontSize: 10, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.6 },
  restCardValue: { fontSize: FontSize.xxxl, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'] },
  skipRestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radius.xl,
  },
  skipRestBtnText: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  restTrack: { height: 6, borderRadius: 3, marginTop: 14, overflow: 'hidden', flexDirection: 'row' },
  restHint: { fontSize: 11, marginTop: 10, lineHeight: 15 },
  restCoachBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  restCoachBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },

  // Previous session
  prevSection: { marginBottom: Spacing.xl },
  sectionLabel: { fontSize: 10, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 10 },
  prevTable: { borderRadius: Radius.xl, overflow: 'hidden', borderWidth: 1 },
  prevHeader: { flexDirection: 'row', paddingHorizontal: Spacing.lg, paddingVertical: 8 },
  prevHeaderText: { fontSize: 9, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.6 },
  prevRow: { flexDirection: 'row', paddingHorizontal: Spacing.lg, paddingVertical: 12, borderTopWidth: 1 },
  prevCell: { fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  prevCellBold: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },

  // Logged sets
  loggedSection: { marginBottom: Spacing.xl },
  loggedSet: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    marginBottom: 6,
    gap: 10,
  },
  setIdx: { fontSize: 10, fontWeight: FontWeight.bold, width: 20 },
  setValueBold: { fontSize: FontSize.sm, fontWeight: FontWeight.black },
  setUnit: { fontSize: 10, fontWeight: FontWeight.medium },
  setX: { fontSize: FontSize.sm },
  diffBadge: { fontSize: 10, fontWeight: FontWeight.semibold, marginRight: 8 },
  deleteSetBtn: {
    width: 24,
    height: 24,
    borderRadius: Radius.lg,
    backgroundColor: 'rgba(212,87,78,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 'auto',
  },

  // Input area
  inputArea: { marginBottom: Spacing.xl },
  inputCard: {
    borderRadius: Radius.xxl,
    borderWidth: 1,
    padding: 16,
    marginBottom: Spacing.lg,
  },
  inputRow: { flexDirection: 'row', gap: 0 },
  inputGroup: { flex: 1 },
  inputLabel: { fontSize: 10, fontWeight: FontWeight.semibold, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 8 },
  inputControls: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  inputDivider: { width: 1, alignSelf: 'stretch', marginHorizontal: 16, marginTop: 20 },
  inputStepBtn: { width: 36, height: 44, borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center' },
  stepBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  inputValue: { flex: 1, height: 44, textAlign: 'center', fontSize: FontSize.lg, fontWeight: FontWeight.black, borderRadius: Radius.lg },
  prevHint: { marginTop: 12, paddingVertical: 8, borderRadius: Radius.lg, alignItems: 'center' },
  prevHintText: { fontSize: 10, fontWeight: FontWeight.medium },

  logSetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    paddingVertical: 16,
    borderRadius: Radius.xl,
    marginBottom: Spacing.md,
  },
  logSetBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold, color: Colors.primaryFg },

  finishExBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: Radius.xl,
    marginTop: 18,
  },
  finishExBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.bold },

  // Start button
  startArea: { marginTop: Spacing.xl },
  startBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: Colors.primary,
    paddingVertical: 18,
    borderRadius: Radius.xl,
  },
  startBtnText: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, color: Colors.primaryFg },

  // Finished badge
  finishedBadge: { alignItems: 'center', paddingVertical: Spacing.xxxl },
  finishedIcon: { width: 64, height: 64, borderRadius: Radius.xl, alignItems: 'center', justifyContent: 'center', marginBottom: Spacing.lg },
  finishedText: { fontSize: FontSize.lg, fontWeight: FontWeight.black },
  finishedSub: { fontSize: FontSize.xs, marginTop: 4 },
  addMoreSetsBtn: {
    marginTop: 20,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: Radius.lg,
  },
  addMoreSetsBtnText: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold },
  // Sticky exercise note (header): quiet one-line row, expands to an editor.
  stickyNoteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 6,
  },
  stickyNoteText: { fontSize: 12, lineHeight: 16, flexShrink: 1 },
  stickyNoteEditor: { marginTop: 6 },
  stickyNoteEditorHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  stickyNoteEditorLabel: {
    fontSize: 10,
    fontWeight: FontWeight.semibold,
    letterSpacing: 0.6,
  },
  stickyNoteDone: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  stickyNoteDoneText: { fontSize: 12, fontWeight: FontWeight.semibold },
  stickyNoteInput: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: Radius.md,
    fontSize: 12,
    minHeight: 44,
    textAlignVertical: 'top',
  },

  // Bottom bar
  bottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
    paddingTop: 12,
    borderTopWidth: 1,
    ...Shadow.card,
  },
  navArrow: { width: 40, height: 40, borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center' },
  bottomStats: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 20 },
  restStrip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: Spacing.md },
  restStripTime: { fontSize: FontSize.xl, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'], minWidth: 56 },
  restStripTrack: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden', flexDirection: 'row' },
  restStripSkip: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  // Unified set table (header · done rows · active row) — one shared grid.
  setTable: { marginBottom: Spacing.xl },
  setHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6, paddingBottom: 8 },
  setHeadCell: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6, textAlign: 'center' },
  colSet: { width: 30, textAlign: 'center', alignItems: 'center', justifyContent: 'center' },
  colVal: { flex: 1, alignItems: 'center', minWidth: 0 },
  colCheck: { width: 44, alignItems: 'center', justifyContent: 'center' },
  // Phase B intensity column — fixed width so the axis columns keep their layout.
  // RPE column holds a single tappable value (the picker opens as a sheet), so a
  // narrow fixed width is enough and never wraps (numberOfLines={1}).
  colRpe: { width: 40, alignItems: 'center', justifyContent: 'center' },
  rpeVal: { fontSize: FontSize.lg, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'], textAlign: 'center' },
  setNum: { fontSize: FontSize.sm, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  setRowDone: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 9, borderTopWidth: StyleSheet.hairlineWidth },
  doneVal: { fontSize: FontSize.base, fontVariant: ['tabular-nums'], textAlign: 'center' },
  setRowActive: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 6, borderRadius: Radius.lg, marginTop: 14 },
  activeCellRow: { flexDirection: 'row', alignItems: 'center', gap: MINI_STEP_GAP, minWidth: 0 },
  activeInputPlain: { flex: 1, alignSelf: 'stretch', height: 44, textAlign: 'center', fontSize: FontSize.xl, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'] },
  activeInput: { flex: 1, height: 44, minWidth: 36, textAlign: 'center', fontSize: FontSize.xl, fontWeight: FontWeight.black, borderRadius: Radius.sm, fontVariant: ['tabular-nums'] },
  miniStep: { width: MINI_STEP_W, height: 30, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center' },
  miniStepText: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  // Inline duration stopwatch cell.
  swCell: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minWidth: 0 },
  swBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  swTime: { fontSize: FontSize.xl, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'], minWidth: 40, flexShrink: 1, textAlign: 'center' },
  swTimeInput: { flex: 1, height: 40, borderRadius: Radius.sm, paddingHorizontal: 6 },
  commitBtn: { backgroundColor: Colors.primary, borderRadius: Radius.md, alignSelf: 'stretch', minHeight: 48 },
  resetTimerBtn: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, marginTop: 10 },
  resetTimerText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  sideHint: { flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: 5, paddingVertical: 4, marginBottom: 2 },
  handHint: { fontSize: FontSize.xs, textAlign: 'center', paddingVertical: 4 },
  sideHintText: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, letterSpacing: 0.3 },
  lastTime: { fontSize: FontSize.sm, textAlign: 'center', marginTop: 12 },
  bottomStatItem: { alignItems: 'center' },
  bottomStatValue: { fontSize: FontSize.base, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'] as any },
  bottomStatLabel: { fontSize: 9, marginTop: 1 },
  bottomStatUnit: { fontSize: 9, fontWeight: FontWeight.medium },

  // Modal
  modalBackdrop: { flex: 1, justifyContent: 'flex-end' },
  modalSheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, maxHeight: '80%' },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 12, marginBottom: 4 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  modalTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  // Finish sheet form fields
  formLabel: {
    fontSize: 10,
    fontWeight: FontWeight.semibold,
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginBottom: 6,
  },
  formInput: {
    height: 44,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    fontSize: FontSize.base,
    fontWeight: FontWeight.semibold,
  },
  formFooter: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
  },
  formSaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 48,
    borderRadius: Radius.xl,
  },
  formSaveBtnText: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
    color: Colors.primaryFg,
  },

  // Finish sheet (blank workouts)
  finishStatsRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: Spacing.lg,
  },
  finishStatCard: {
    flex: 1,
    padding: 12,
    borderRadius: Radius.xl,
    alignItems: 'center',
  },
  finishStatValue: { fontSize: FontSize.lg, fontWeight: FontWeight.black },
  finishStatLabel: { fontSize: 10, marginTop: 2 },
  finishNotesInput: {
    height: undefined,
    minHeight: 64,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
  routineToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: Spacing.lg,
    borderRadius: Radius.xl,
    borderWidth: 1,
    marginTop: Spacing.xl,
  },
  routineToggleIcon: {
    width: 32,
    height: 32,
    borderRadius: Radius.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  routineToggleTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  routineToggleSub: { fontSize: FontSize.xs, marginTop: 2 },
  routineCheckbox: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Mirrors ThemedAlert's default (muted) action button so the coach-review
  // action looks the same in both finish flows; marginTop matches the alert's
  // 12px button gap.
  reviewCoachBtn: {
    paddingVertical: 14,
    borderRadius: Radius.xl,
    alignItems: 'center',
    marginTop: 12,
  },
  reviewCoachBtnText: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
});
