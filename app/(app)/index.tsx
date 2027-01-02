import { useRenderCost } from '@/hooks/useRenderCost';
import { MicButton, useMicAvailable } from '@/components/voice/MicButton';
import { useMicDraft } from '@/components/voice/useMicDraft';
import { useState, useEffect, useMemo, useCallback, useRef, memo, type ReactNode } from 'react';
import {
  View, Text, TextInput, Image, ScrollView, TouchableOpacity, StyleSheet, AppState, Keyboard, Platform, useWindowDimensions,
  Animated as RNAnimated, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { useRouter } from 'expo-router';
import { RouteParam } from '@/components/ui/RouteParam';
import { useFocusDay, useFocusEffect } from '@/hooks/useFocusEffect';
import { FeedbackAsk } from '@/components/feedback/FeedbackAsk';
import { WorkoutReminderAsk } from '@/components/push/WorkoutReminderAsk';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/ui/Icon';
import { SolidGlyph, type SolidGlyphName } from '@/components/ui/SolidGlyph';
import { todayEditTopic } from '@/lib/coachTopic';
import { countsPair } from '@/lib/sets';
import Animated, { FadeInDown, useSharedValue, useAnimatedStyle, withTiming, runOnJS } from 'react-native-reanimated';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useIsFocused } from '@react-navigation/native';
import { unlessSame } from '@/lib/sameJson';
import { Colors, Spacing, Radius, FontSize, FontWeight, FontFamily, Shadow, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track, markWorkoutSource } from '@/lib/analytics';
import { useSupabaseClient } from '@/lib/supabase';
import { abbreviateNumber } from '@/lib/format';
import { metricTypeOf, supports1RM } from '@/lib/exercises';
import { setLabel, setBestValue, type DisplaySet } from '@/lib/setDisplay';
import { getGuestWorkoutsDetailed, getGuestRoutines, getGuestProfile } from '@/lib/guestStore';
import type { Workout } from '@/lib/types';
import { getLevelInfo, getXpForWorkout, isMaxLevel, tierDisplayColor } from '@/lib/xp';
import { ReadinessCard } from '@/components/ui/ReadinessCard';
import { activityToday, splitActivities } from '@/lib/activityView';
import { ActivityGoalsCard } from '@/components/program/ActivityGoalsCard';
import { AICoachModal } from '@/components/ai/AICoachModal';
import { dronaCardTopic, insightTopic, type CoachTopic } from '@/lib/coachTopic';
import { BuildSplitPrompt } from '@/components/program/BuildSplitPrompt';
import { NextPhaseCard } from '@/components/program/NextPhaseCard';
import { PhotoAsk } from '@/components/progress/PhotoAsk';
import { StartGuideCard } from '@/components/home/StartGuideCard';
import { HomeLogButton, HOME_LOG_BUTTON_ROOM } from '@/components/home/HomeLogButton';
import { useServerGuide, useSpotlightTarget, useSpotlightTour, useTourUp } from '@/components/spotlight/SpotlightProvider';
import { useResumeAsking } from '@/components/workout/ResumeWorkoutPrompt';
import { dashboardIntroReady } from '@/lib/spotlight';
import { START_GUIDE_ENABLED, type StartStepId } from '@/lib/startGuide';
import { readPhaseDraft } from '@/lib/phaseDraft';
import { hasCompletedOnboarding } from '@/lib/onboarding';
import { loadActiveProgram, peekActiveProgram, type ActiveProgram } from '@/lib/programData';
import { activityTargetsFrom, pickProgramFrom } from '@/lib/dashboardProgram';
import { InsightsStrip } from '@/components/insights/InsightsStrip';
import { MilestoneUpsellCard } from '@/components/insights/MilestoneUpsellCard';
import { detectInsights } from '@/lib/insights';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { FIRST_SCREEN_ENTITIES, hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { LinearGradient } from 'expo-linear-gradient';
import { TodaySuggestionCard } from '@/components/workout/TodaySuggestionCard';
import { TodayLine } from '@/components/workout/TodayLine';
import { useNamedActivities } from '@/hooks/useNamedActivities';
import { newWarmup } from '@/lib/warmup';
import { HologramHold } from '@/components/workout/BodyHologram';
import { bodyHeld, HERO_SETTLE_MS, HERO_TOUCH_MS } from '@/lib/heroScroll';
import { OrbRefreshControl, RefreshOrb, usePullRefresh } from '@/components/ui/OrbRefresh';
import { DronaCardPopup } from '@/components/coach/DronaCardPopup';
import { useToast } from '@/components/ui/Toast';
import { InboxBell } from '@/components/ui/InboxBell';
import {
  currentWeekStart, deferCard, movesFor, readCheckinCard, readDashboardCards, readMomentCard, requestWeeklyCard, setCardStatus,
  type SavedDronaCard,
} from '@/lib/dronaCard';
import { useWorkout } from '@/hooks/useWorkout';
import { actionTarget } from '@/lib/dronaRules';
import { patternReason, todayReason } from '@/lib/todayReason';
import { useUnits } from '@/hooks/useBasicInfo';
import { weightIn } from '@/lib/unitPrefs';
import { pickToday, pickUpNext, resolveToday, type PickProgram } from '@/lib/todayPick';
import { replanTopic, stillOpen } from '@/lib/stillOpen';
import { addDaysISO, REST_DAYS_BACK, restDaysOf } from '@/supabase/functions/_shared/plannedDays';
import { StillOpenCard } from '@/components/workout/StillOpenCard';
import { deviceTimeZone, localDayISO, readSavedSuggestion, requestSuggestion, type SavedSuggestion } from '@/lib/dailySuggestion';
import { armRecommendationStart, recordRecommendationVisit, type RecommendationVisit } from '@/lib/todayRecommendationHistory';
import { recommendationSnapshot } from '../../supabase/functions/_shared/todayRecommendationHistory';
import { onTodayPickChanged, onTodayPlanChanged } from '@/lib/todayPickBus';
import { dayWorkoutRoutine, setDayWorkoutStart, type DayWorkout, type DayWorkoutRoutine } from '@/lib/dayWorkout';
import { dismissSplitPrompt, readSplitPromptDismissed, saveHistorySplit, splitSignature, type HistorySplit } from '@/lib/historySplit';
import { mergePendingRoutines } from '@/lib/routineQueue';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { DoneTodaySheet, type DoneWorkout, type UpNext } from '@/components/workout/DoneTodaySheet';
import { groupSetsByExercise } from '@/lib/workoutSummary';
import { useTodayNutrition, useNutritionTargets } from '@/lib/dietData';
import { fuelOn } from '@/lib/fuelDays';
import type { RoutineRaw } from '@/components/routines/RoutineDetailSheet';
import { TodayPreview, type TodayPreviewHandle } from '@/components/routines/TodayPreview';
import { setSessionSwaps } from '@/lib/sessionSwaps';
import { useWidgetFuel } from '@/hooks/useWidgetFuel';
import { updateWidgets } from '@/lib/glance';
import { buildWidgetTraining } from '@/lib/widgetData';
import { getActiveWorkoutSnapshot } from '@/lib/activeWorkoutPersistence';
import { PressableScale } from '@/components/ui/PressableScale';
import { AnimatedNumber } from '@/components/ui/AnimatedNumber';
import { getPendingWorkouts } from '@/lib/syncQueue';
import { pendingToDashboardWorkout, pendingXp } from '@/lib/pendingAdapters';
import { applyEditsToDashboardRows } from '@/lib/editQueue';
import { useSync } from '@/components/SyncProvider';
import { DronaMark } from '@/components/coach/DronaMark';
import { MuscleThumb } from '@/components/ui/MuscleThumb';
import { fetchDashboardData } from '@/lib/dashboardData';
import { consumeCoachOpen } from '@/lib/coachLaunch';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { ConnectNudgeCard } from '@/components/ConnectNudgeCard';
import { locale, tr } from '@/lib/i18n';


function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "tomorrow", or "on Tuesday" for a day further out. Local calendar days. */
function whenFrom(day: Date, from: Date) {
  const n = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = Math.round((n(day) - n(from)) / 86400000);
  if (diff <= 0) return tr('today');
  if (diff === 1) return tr('tomorrow');
  return tr('on {toLocaleDateString}', { toLocaleDateString: day.toLocaleDateString(locale('en-US'), { weekday: 'long' }) });
}

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(locale('en-US'), { weekday: 'short', month: 'short', day: 'numeric' });
}

function StatCard({
  icon, label, value, caption, color,
}: {
  icon: IconName;
  label: string;
  value: string | number;
  caption: string;
  color: string;
}) {
  const { C } = useTheme();
  return (
    <View style={[styles.statCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      {/* Subtle radial glow */}
      <View style={[styles.statIconChip, { backgroundColor: `${color}22` }]}>
        <Icon name={icon} size={16} color={color} />
      </View>
      <Text style={[styles.statValue, { color: C.foreground }]}>{value}</Text>
      <Text style={[styles.statLabel, { color: C.textSecondary }]}>{label}</Text>
      <Text style={[styles.statCaption, { color: C.textDim }]}>{caption}</Text>
    </View>
  );
}


/**
 * The moment to keep in state after a read: never swap a moment under the
 * person while it is still waiting on screen (a newer one waits its turn); gone
 * on the server (acted on, expired): drop it. Used by the focus read and the
 * minute check alike.
 */
function keepWaitingMoment(prev: SavedDronaCard | null, next: SavedDronaCard | null): SavedDronaCard | null {
  if (prev?.id === next?.id) return prev;
  const prevWaiting = !!prev && prev.status === 'pending' && !prev.deferred_at;
  return next && prevWaiting ? prev : next;
}

// The few parts that must know whether the dashboard is in front (popups that
// float over other screens). Only they redraw when focus comes and goes; the
// dashboard itself does not.
function WhenFocused({ children }: { children: (focused: boolean) => ReactNode }) {
  const focused = useIsFocused();
  return <>{children(focused)}</>;
}

function DashboardScreen() {
  useRenderCost('index');
  const router = useRouter();
  const { C } = useTheme();
  const units = useUnits();
  useFocusDay(); // today's card, fuel and week are read from the clock at render
  const fuel = useTodayNutrition();
  // `reload` too: a calories card changes the targets underneath this ring,
  // and so does a chat with Drona on another screen. Re-read on every focus
  // and right after a card lands, or the ring keeps showing the old goal.
  // Today's own targets: a fuel day (long run, leg day) has more on top.
  const { targetsOn: fuelTargetsOn, fuelDays, reload: reloadFuel } = useNutritionTargets();
  const fuelTargets = fuelTargetsOn(new Date());
  const todayFuel = fuelOn(fuelDays, new Date().getDay());
  // Coach card uses the flat, on-brand lime signature. The purple/teal gradient +
  // glow orbs were removed in the design polish: the coach's own menu is flat/lime,
  // so the dashboard entry now matches the room it opens into (and survives light mode).
  const aiBorderColor = C.primaryBorder;
  const { user, isLoaded: clerkLoaded, getToken } = useClerkUser();
  const isGuestSession = useIsGuestSession();
  const supabase = useSupabaseClient();
  const { pendingCount, syncedTick, flushNow } = useSync();
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [routines, setRoutines] = useState<any[]>([]);
  // The active coach program, just enough to know today's phase. The TODAY
  // card picks from that phase's split. null = no program (or a guest).
  const [program, setProgram] = useState<PickProgram | null>(null);
  // The session-preview sheet opened from the "today" card (planned suggestion).
  const previewRecommendation = useRef<RecommendationVisit | null>(null);
  const recommendationCardRef = useRef<View>(null);
  // It keeps its own routine: opening it does not redraw this screen.
  const preview = useRef<TodayPreviewHandle>(null);
  const [previewUp, setPreviewUp] = useState(false);
  const previewCovers = useCallback(() => preview.current?.isOpen() ?? false, []);
  // The sheet opened from the "today" card once the day's session is done.
  // The feedback sheet the app opened by itself (components/feedback/FeedbackAsk).
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  // The offer of the workout reminder (components/push/WorkoutReminderAsk).
  const [reminderAskOpen, setReminderAskOpen] = useState(false);
  // The next phase's "ready" popup is up or waiting its turn (NextPhaseCard).
  const [nextPhasePopup, setNextPhasePopup] = useState(false);
  // The "still open" card: waiting for its turn, and on the screen.
  const [stillOpenWaiting, setStillOpenWaiting] = useState(false);
  const [stillOpenUp, setStillOpenUp] = useState(false);
  // Drona's ask for a progress photo is up (components/progress/PhotoAsk).
  const [photoAskUp, setPhotoAskUp] = useState(false);
  // The dashboard guide ran on this visit: the photo ask has the first turn after it,
  // and every other popup waits until it was answered or has nothing to ask.
  const [photoFirst, setPhotoFirst] = useState(false);
  const photoFirstDone = useCallback(() => setPhotoFirst(false), []);
  // One of the app's own Drona popups is up or waits: other asks stand back.
  const phasePopup = nextPhasePopup || stillOpenWaiting || photoAskUp || photoFirst;
  const [doneSheetOpen, setDoneSheetOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  // Bumped by a pull to refresh: re-reads the workouts, which otherwise only
  // reload when the sync queue moves.
  const [refreshTick, setRefreshTick] = useState(0);
  // Resolves the pull's promise once the workouts read it asked for lands, so
  // the orb stays for the real load and not a fixed time.
  const refreshDone = useRef<(() => void) | null>(null);
  // Set by a pull: the next workouts read skips the shared freshness window.
  const pullFresh = useRef(false);
  const settleRefresh = useCallback(() => {
    refreshDone.current?.();
    refreshDone.current = null;
  }, []);
  // Whether each input to the day's TODAY pick has had its SERVER read settle
  // (or failed offline) on this mount. The day's pick is only saved once all
  // three have: a pick saved from a stale cache would be held all day.
  const [settled, setSettled] = useState({ workouts: false, routines: false, program: false });
  const markSettled = useCallback((key: 'workouts' | 'routines' | 'program') => {
    setSettled((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);
  const [userXP, setUserXP] = useState(0);

  // Read at render, the hour only moved when something else redrew this tab,
  // which stays mounted: a simulator left on the dashboard all day still said
  // "Good morning" at 7 PM. A return to the app happens to redraw it today;
  // re-reading on focus and on foreground makes that a guarantee rather than a
  // side effect of other state. It does not cover a screen left on for hours.
  const [hour, setHour] = useState(() => new Date().getHours());
  useFocusEffect(useCallback(() => { setHour(new Date().getHours()); }, []));
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setHour(new Date().getHours());
    });
    return () => sub.remove();
  }, []);
  const greeting = hour < 12 ? tr('Good morning') : hour < 17 ? tr('Good afternoon') : tr('Good evening');
  const userName = user?.firstName || user?.fullName || user?.emailAddresses?.[0]?.emailAddress?.split('@')[0] || tr('Athlete');

  // Merge not-yet-synced workouts (saved locally, still in the flush queue) on
  // top of a base list, deduped against rows already on the server by
  // client_id. Returns the merged rows + the XP those pending workouts add.
  const withPending = useCallback((clerkId: string | undefined, base: any[]) => {
    const serverClientIds = new Set(
      base.map((w: any) => w?.client_id).filter(Boolean),
    );
    const pending = clerkId
      ? getPendingWorkouts(clerkId).filter((e) => !serverClientIds.has(e.clientId))
      : [];
    // Overlay not-yet-synced edits so an edited synced workout shows its new
    // volume/sets even after a background revalidate. (XP stays as-is until
    // the edit itself syncs, same as a pending new workout.)
    const rows = applyEditsToDashboardRows(clerkId, [
      ...pending.map(pendingToDashboardWorkout),
      ...base,
    ]);
    // Exclude entries already credited server-side (phase 'done', briefly
    // still in the queue) so we don't double-count their XP with the freshly
    // fetched server total.
    const xp = pending.reduce((sum, e) => sum + (e.phase === 'done' ? 0 : pendingXp(e)), 0);
    return { rows, xp };
  }, []);

  // The server read runs on mount and when a flush lands (syncedTick), not on
  // every change of the queue: a local save is merged on below with no read.
  useEffect(() => {
    // Mid-hydration Clerk has no user yet, so isGuestSession reads true and a
    // signed-in user would flash an empty guest dashboard on cold launch.
    // Hold the spinner until Clerk settles; the effect re-runs when it does.
    // A pull now has nothing to wait for, so its orb ends at once.
    if (!clerkLoaded) { settleRefresh(); return; }
    if (isGuestSession) {
      // Guests have no profile row, so derive XP from their logged workouts
      // with the same formula the backend uses.
      const guestWorkouts = getGuestWorkoutsDetailed();
      setWorkouts(guestWorkouts as any[]);
      setUserXP(guestWorkouts.reduce(
        (xp, w) => xp + getXpForWorkout(w.workout_sets.length, w.total_volume_kg), 0
      ));
      setLoading(false);
      markSettled('workouts');
      settleRefresh();
      return;
    }
    const clerkId = user?.id;
    let cancelled = false;

    (async () => {
      await hydrateCache(clerkId, FIRST_SCREEN_ENTITIES);
      // Cache-first paint so the dashboard renders last-known data instantly and
      // works with no signal. Merge pending even with no cache yet (fresh login),
      // so a just-finished offline workout shows immediately; but don't flash an
      // empty state for a fresh online user with nothing to show.
      const cachedW = readCache<any[]>('dashboardWorkouts', clerkId);
      const cachedXp = readCache<number>('profileXp', clerkId) ?? 0;
      const { rows: cachedRows, xp: cachedPendXp } = withPending(clerkId, cachedW ?? []);
      if (!cancelled) {
        if (cachedW || cachedRows.length > 0) {
          setWorkouts(cachedRows as any[]);
          setUserXP(cachedXp + cachedPendXp);
        }
        // Clear the spinner after the cache read regardless; the fetch below
        // revalidates in the background and must not hold the spinner (offline
        // it hangs, which left the dashboard spinning forever).
        setLoading(false);
      }

      // Server read + cache write live in lib/dashboardData so the /upgrade
      // success screen can warm the cache before this screen mounts. A
      // failed/unauthenticated request throws and must NOT overwrite the cache
      // (it would wipe the dashboard to empty); the catch keeps the cached view.
      try {
        const fresh = pullFresh.current;
        pullFresh.current = false;
        const { workouts: normalized, xp } = await fetchDashboardData(supabase, clerkId, { fresh });
        if (cancelled) return;
        const { rows, xp: pendXp } = withPending(clerkId, normalized);
        setWorkouts(rows as any[]);
        setUserXP(xp + pendXp);
        setLoading(false);
      } catch {
        // Offline / fetch failed — keep whatever the cache painted; never hang.
        if (!cancelled) setLoading(false);
      }
      if (!cancelled) {
        markSettled('workouts');
        settleRefresh();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, isGuestSession, clerkLoaded, syncedTick, refreshTick, withPending]);

  // A local save (the queue grew): merge it onto the last server rows with no
  // read, so a just-finished workout shows at once. A drop is a flush landing,
  // which bumps syncedTick and re-reads above.
  const lastPending = useRef(pendingCount);
  useEffect(() => {
    const rose = pendingCount > lastPending.current;
    lastPending.current = pendingCount;
    const clerkId = user?.id;
    if (!rose || !clerkLoaded || isGuestSession || !clerkId) return;
    const cachedW = readCache<any[]>('dashboardWorkouts', clerkId);
    const cachedXp = readCache<number>('profileXp', clerkId) ?? 0;
    const { rows, xp } = withPending(clerkId, cachedW ?? []);
    setWorkouts(rows as any[]);
    setUserXP(cachedXp + xp);
    // A queued routine: routines.tsx writes it into the shared cache at once.
    const cachedR = readCache<any[]>('routines', clerkId);
    if (cachedR) setRoutines(cachedR);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount]);

  // Bumped each time the dashboard comes BACK into focus, so routines and the
  // program reload after another screen changed them. The Goal screen builds a
  // phase's split with direct inserts that never touch the sync queue, so
  // pendingCount never moves and the TODAY card kept offering an old routine
  // until the app restarted. The first focus is the mount, which already loads.
  const [focusTick, setFocusTick] = useState(0);
  const toast = useToast();
  // The bell's share of server cards: the ones put off with Later.
  const [cardsWaiting, setCardsWaiting] = useState(0);
  // Bumped by a Later: a count read that started before it is stale, and
  // must not overwrite the +1 (the next read sees the deferred card). The
  // count itself comes with the cards' one read below.
  const countGenRef = useRef(0);
  // A refocus reloads the fuel targets by itself (useNutritionTargets has its
  // own focus effect); only a pull asks for them here.
  useEffect(() => {
    if (refreshTick > 0) reloadFuel({ fresh: true });
  }, [refreshTick, reloadFuel]);
  const hasFocusedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!hasFocusedOnce.current) {
        hasFocusedOnce.current = true;
        return;
      }
      setFocusTick((t) => t + 1);
    }, []),
  );
  // A pull re-reads what a refocus does (routines, program, cards, fuel) plus
  // the workouts, and holds the orb until the workouts land.
  const { refreshing, onRefresh } = usePullRefresh(useCallback(() => new Promise<void>((resolve) => {
    settleRefresh();
    refreshDone.current = resolve;
    pullFresh.current = true;
    setRefreshTick((t) => t + 1);
    setFocusTick((t) => t + 1);
  }), [settleRefresh]));

  // Load the user's saved routines so the "today's suggestion" card can pick a
  // planned session. Offline-first like the workouts fetch above, but READ-ONLY
  // on the shared 'routines' cache: routines.tsx owns the canonical (pending-
  // merged) write, so we don't clobber a not-yet-synced routine here.
  useEffect(() => {
    if (!clerkLoaded) return;
    const clerkId = user?.id;
    if (isGuestSession || !clerkId) {
      setRoutines(getGuestRoutines() as any[]);
      markSettled('routines');
      return;
    }
    let cancelled = false;
    (async () => {
      await hydrateCache(clerkId, FIRST_SCREEN_ENTITIES);
      const cached = readCache<any[]>('routines', clerkId);
      if (cached && !cancelled) setRoutines(unlessSame(cached));
      try {
        const { data, error } = await supabase
          .from('routines')
          .select('*, routine_exercises(*, exercises(*))')
          .eq('user_id', clerkId)
          .order('created_at', { ascending: false });
        if (error) throw error;
        // Pending creates ride along (a split saved from history a moment ago
        // is not on the server yet): without them TODAY would fall back to
        // history until the sync lands.
        if (!cancelled) setRoutines(unlessSame(mergePendingRoutines((data as any[]) || [], clerkId)));
      } catch {
        // Offline — keep the cached routines.
      }
      if (!cancelled) markSettled('routines');
    })();
    return () => { cancelled = true; };
  }, [user?.id, isGuestSession, clerkLoaded, syncedTick, focusTick]);

  // ── The phase 1 split prompt ────────────────────────────────────────────
  // Onboarding hands out the program and stops; the week of workouts is built
  // from the Goal screen, against a real user id.
  //
  // Re-read on EVERY focus, not once per identity. A fresh account can reach
  // this screen before its program exists (the pending-onboarding drain runs
  // beside the first render) and the paywall sits on top of it on the way
  // here, so a one-shot read could keep "no program" or "no routines" for the
  // life of the tab. A failed read keeps the last good state; before the first
  // good read that is null, which reads as "say nothing".
  const [splitState, setSplitState] = useState<
    { done: boolean; hasProgram: boolean; count: number | null; phaseId: string | null; hasDraft: boolean } | null
  >(null);
  // The full active program, for the next-phase card (the TODAY pick keeps its
  // own leaner read below).
  const [activeProgram, setActiveProgram] = useState<ActiveProgram | null>(null);
  // The prompt is a root-Portal overlay, so it would otherwise float above the
  // paywall. It is gated on this screen being in front where it is drawn
  // (WhenFocused). This ref is for the minute check below: a ref, so a visit
  // or a leave does not redraw the dashboard.
  const screenFocusedRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      if (!clerkLoaded) return () => { screenFocusedRef.current = false; };
      let cancelled = false;
      (async () => {
        const clerkId = isGuestSession ? null : user?.id ?? null;
        const done = await hasCompletedOnboarding(clerkId);
        if (cancelled) return;
        if (!done || !clerkId) {
          setSplitState(unlessSame({ done, hasProgram: false, count: null, phaseId: null, hasDraft: false }));
          setActiveProgram(null);
          return;
        }
        try {
          const program = await loadActiveProgram(supabase, clerkId);
          if (cancelled) return;
          const phase = program
            ? program.phases.find((ph) => ph.seq === program.currentPhaseSeq) ?? program.phases[0]
            : null;
          // This popup is about phase 1 only. A later phase that is running
          // unbuilt belongs to the next-phase card, which knows Pro from free.
          const isFirst = phase?.seq === 0;
          const hasDraft = phase && isFirst ? (await readPhaseDraft(phase.id)) != null : false;
          if (cancelled) return;
          // A visit that reads the same program redraws nothing.
          setActiveProgram(unlessSame(program));
          setSplitState(unlessSame({
            done: true,
            hasProgram: !!program,
            count: phase && isFirst ? phase.routines.length : null,
            phaseId: phase?.id ?? null,
            hasDraft,
          }));
        } catch {
          // Offline or RLS hiccup. Keep whatever was last read: on a first
          // load that is still null (say nothing), and on a refocus it is the
          // last good answer, so a blip cannot yank a popup mid-read.
        }
      })();
      return () => {
        cancelled = true;
        screenFocusedRef.current = false;
      };
    }, [clerkLoaded, isGuestSession, user?.id, supabase]),
  );

  // Load the active program's start date + phases for the TODAY pick. Offline-
  // first like routines: the cached shape is wrapped so "no program" (null) is
  // told apart from "nothing cached yet". A failed read keeps what we had.
  // The program is the one lib/programData shares with the split prompt above,
  // the movement-goals row and Goal & Plan, so a focus costs one read for all
  // of them (none inside its freshness window), not one each.
  useEffect(() => {
    if (!clerkLoaded) return;
    const clerkId = user?.id;
    if (isGuestSession || !clerkId) {
      setProgram(null);
      markSettled('program');
      return;
    }
    let cancelled = false;
    (async () => {
      await hydrateCache(clerkId, FIRST_SCREEN_ENTITIES);
      const cached = readCache<{ program: PickProgram | null }>('activeProgram', clerkId);
      if (cached && !cancelled) setProgram(unlessSame(cached.program));
      const inMemory = peekActiveProgram(clerkId);
      if (inMemory !== undefined && !cancelled) setProgram(unlessSame(pickProgramFrom(inMemory)));
      try {
        const next = pickProgramFrom(await loadActiveProgram(supabase, clerkId));
        if (cancelled) return;
        setProgram(unlessSame(next));
        writeCache('activeProgram', clerkId, { program: next });
      } catch {
        // Offline: keep the cached program.
      }
      if (!cancelled) markSettled('program');
    })();
    return () => { cancelled = true; };
  }, [user?.id, isGuestSession, clerkLoaded, syncedTick, focusTick]);

  // The day's saved TODAY pick. The daily-suggestion function makes it at the
  // user's local 00:00 so it is ready before the app opens. If it is missing,
  // or was made from a plan that has since changed (a new program, a split just
  // built, a workout that synced late), the app asks for a new one and the card
  // says it is setting up. Offline or on any failure, the phone picks itself.
  // The week's Drona card (P0: a request or a notice). Read once per week;
  // asked for only when the week has none, at most once per app run, and never
  // for a guest.
  const [weeklyCard, setWeeklyCard] = useState<SavedDronaCard | null>(null);
  // The calorie check-in: its own card a week (slot 'calories'), apart from the
  // weekly one. When it is waiting it pops up first; the weekly card follows.
  const [checkinCard, setCheckinCard] = useState<SavedDronaCard | null>(null);
  // A moment: a card about something that just happened (.planning/drona-moments.md).
  // Made on the server as soon as it is found; read on focus and every minute
  // while the dashboard is open, so it pops up without a restart.
  const [momentCard, setMomentCard] = useState<SavedDronaCard | null>(null);
  // Two popups must never stack: BuildSplitPrompt reports when it is up, and
  // the card waits. Later or a tap outside marks the card deferred, which is
  // what keeps it from coming straight back on the next focus.
  const [splitPromptShowing, setSplitPromptShowing] = useState(false);
  const { isActive: workoutActive, routineId: activeRoutineId } = useWorkout();
  const requestedWeeks = useRef(new Set<string>());
  // The check-in is asked for on its own guard: the weekly card can exist while
  // this week's check-in was never written.
  const requestedCheckins = useRef(new Set<string>());
  // drona_card_shown once per card per app run, and only for a card that can
  // pop up (pending, not put off with Later).
  const shownCards = useRef(new Set<string>());
  const [savedPick, setSavedPick] = useState<SavedSuggestion | null>(null);
  // Today's own workout from Drona (planned_days.workout), shown over the pick.
  const [dayPlan, setDayPlan] = useState<{ day: string; routine_id: string | null; workout: DayWorkout } | null>(null);
  // Rest set by hand on the days before today, and whether today itself was set by hand or by Drona.
  const [nearPlan, setNearPlan] = useState<{ day: string; restDays: string[]; todaySet: boolean } | null>(null);
  const [planTick, setPlanTick] = useState(0);
  const [savedRead, setSavedRead] = useState(false);
  const [requestingPick, setRequestingPick] = useState(false);
  const requestedBases = useRef(new Set<string>());
  useEffect(() => {
    if (!clerkLoaded) return;
    const clerkId = user?.id;
    if (isGuestSession || !clerkId) {
      setSavedPick(null);
      setSavedRead(true);
      return;
    }
    let cancelled = false;
    const day = localDayISO();
    (async () => {
      await hydrateCache(clerkId, FIRST_SCREEN_ENTITIES);
      const cached = readCache<{ row: SavedSuggestion | null }>('todayPick', clerkId);
      if (!cancelled && cached?.row?.day === day) setSavedPick(unlessSame(cached.row));
      // Today's own workout is cached beside the pick, so offline or on a cold
      // start the card and Start still open Drona's workout, not the routine.
      const cachedPlan = readCache<{ day: string; plan: { day: string; routine_id: string | null; workout: DayWorkout } | null; near?: { day: string; restDays: string[]; todaySet: boolean } }>('todayPlan', clerkId);
      if (!cancelled && cachedPlan?.day === day) {
        setDayPlan(unlessSame(cachedPlan.plan));
        if (cachedPlan.near) setNearPlan(unlessSame(cachedPlan.near));
      }
      const [row, planRows] = await Promise.all([
        readSavedSuggestion(supabase, clerkId, day),
        // Fail-soft: no table yet, or offline, keeps whatever is shown.
        Promise.resolve(supabase.from('planned_days').select('day, kind, source, routine_id, workout').eq('user_id', clerkId)
          .gte('day', addDaysISO(day, -REST_DAYS_BACK)).lte('day', day))
          .then(({ data, error }) => (error ? undefined : data), () => undefined),
      ]);
      if (cancelled) return;
      if (row !== undefined) {
        setSavedPick(unlessSame(row));
        writeCache('todayPick', clerkId, { row });
      }
      if (planRows != null) {
        const plan = planRows.find((p) => p.day === day);
        const near = { day, restDays: restDaysOf(planRows), todaySet: !!plan };
        setNearPlan(unlessSame(near));
        const next = plan && plan.workout ? { day: plan.day, routine_id: plan.routine_id ?? null, workout: plan.workout as DayWorkout } : null;
        setDayPlan(unlessSame(next));
        writeCache('todayPlan', clerkId, { day, plan: next, near });
      }
      setSavedRead(true);
    })();
    return () => { cancelled = true; };
  }, [user?.id, isGuestSession, clerkLoaded, focusTick, planTick]);

  // Drona's schedule card remade today's pick while the coach sheet sat over
  // this screen (no refocus). Take it as the saved pick at once; the sheet has
  // already written it to the cache.
  useEffect(() => onTodayPickChanged((row) => {
    if (row.day !== localDayISO()) return;
    track('today_pick_announced', { kind: row.kind });
    setSavedPick(row);
    setSavedRead(true);
    // A day's own workout may have come with it: read today's plan again.
    setPlanTick((t) => t + 1);
  }), []);
  // A day's own workout saved for today, with or without a new pick.
  useEffect(() => onTodayPlanChanged(() => setPlanTick((t) => t + 1)), []);

  // Today's own workout in the routine shape the card, the preview sheet and
  // the workout screen read. Exercises this device knows keep their ids.
  const knownExercise = useCallback((name: string) => {
    const own = readCache<{ id: string; name: string; muscle_group: string; category: string; metric_type?: string | null }[]>('exercises', user?.id) ?? [];
    return own.find((e) => typeof e.id === 'string' && !e.id.startsWith('local-ex-') && e.name.toLowerCase() === name.toLowerCase()) ?? null;
  }, [user?.id]);
  const dayRoutine = useMemo<DayWorkoutRoutine | null>(() => {
    const clerkId = user?.id;
    if (!clerkId || !dayPlan || dayPlan.day !== localDayISO()) return null;
    return dayWorkoutRoutine(dayPlan.day, dayPlan.workout, dayPlan.routine_id, clerkId, knownExercise);
  }, [dayPlan, user?.id, knownExercise]);

  // A day picked from the person's own sessions (no saved routine is it), in the
  // shape of a day's own workout: the card, the preview and Start read it like
  // one, so the session starts as a one-off named after the day ("Push 1"),
  // which keeps the rotation turning. Weights and reps are left to the workout
  // screen's last-time prefill, set by set.
  const historyRoutine = useCallback((split: HistorySplit) => {
    const day = split.days[0];
    const workout: DayWorkout = {
      name: day.workout.name,
      exercises: day.workout.exercises.map((e) => ({ ...e, weight_kg: null, note: null })),
    };
    return dayWorkoutRoutine(localDayISO(), workout, null, user?.id ?? 'guest', knownExercise);
  }, [user?.id, knownExercise]);

  const signedIn = !isGuestSession && !!user?.id;
  const restDays = signedIn ? nearPlan?.restDays : undefined;
  const today = useMemo(
    () => resolveToday({
      routines,
      workouts: workouts as any,
      program,
      restDays,
      saved: signedIn ? savedPick : null,
      dataReady: signedIn && savedRead && settled.workouts && settled.routines && settled.program,
      requesting: requestingPick,
    }),
    [routines, workouts, program, restDays, savedPick, signedIn, savedRead, settled, requestingPick],
  );

  useEffect(() => {
    const clerkId = user?.id;
    const tz = deviceTimeZone();
    if (!today.needsRequest || !clerkId || !tz || requestingPick) return;
    const day = localDayISO();
    const key = `${day}|${today.basis}`;
    // Once per day and basis: if the server's answer still differs (a workout
    // not synced yet), the phone's own pick stands instead of asking in a loop.
    if (requestedBases.current.has(key)) return;
    requestedBases.current.add(key);
    const reason = savedPick?.day === day ? 'stale' : 'missing';
    setRequestingPick(true);
    requestSuggestion(tz)
      .then((row) => {
        track('today_suggestion_requested', { reason, ok: !!row });
        if (row && row.day === day) {
          setSavedPick(row);
          writeCache('todayPick', clerkId, { row });
        }
      })
      .finally(() => setRequestingPick(false));
  }, [today.needsRequest, today.basis, user?.id, requestingPick, savedPick]);

  useEffect(() => {
    const clerkId = user?.id;
    if (isGuestSession || !clerkId) {
      setWeeklyCard(null);
      setCheckinCard(null);
      setMomentCard(null);
      setCardsWaiting(0);
      return;
    }
    let live = true;
    // Only the request guard uses the phone's week; which card is current is
    // the server's call (readWeeklyCard -> pickCurrentCard).
    const week = currentWeekStart();
    const shown = (card: SavedDronaCard | null | undefined) => {
      if (!card || card.status !== 'pending' || card.deferred_at || shownCards.current.has(card.id)) return;
      shownCards.current.add(card.id);
      track('drona_card_shown', { kind: card.kind, topic: card.topic, slot: card.slot });
    };
    // The bell's Later count rides along with the cards (one read for all four).
    const gen = ++countGenRef.current;
    (async () => {
      const cards = await readDashboardCards(supabase, clerkId);
      if (!live) return;
      // undefined = the read failed: keep everything as it is.
      const row = cards?.weekly ?? (cards ? null : undefined);
      const check = cards?.checkin ?? (cards ? null : undefined);
      const moment = cards?.moment ?? (cards ? null : undefined);
      if (cards && gen === countGenRef.current) setCardsWaiting(cards.waiting);
      if (moment !== undefined) setMomentCard((prev) => unlessSame(keepWaitingMoment(prev, moment))(prev));
      if (check !== undefined) setCheckinCard(unlessSame(check));
      shown(check);
      if (row !== undefined) setWeeklyCard(unlessSame(row));
      shown(row);
      // undefined = the read failed. Leave it: a blip must not trigger a
      // request, and the card can wait for the next open. Each slot is asked
      // for at most once a week per app run; one request makes both (the
      // server writes the check-in first, and skips a weekly card it has).
      const key = `${clerkId}|${week}`;
      const needWeekly = row === null && !requestedWeeks.current.has(key);
      const needCheck = check === null && !requestedCheckins.current.has(key);
      if (!needWeekly && !needCheck) return;
      if (needWeekly) requestedWeeks.current.add(key);
      if (needCheck) requestedCheckins.current.add(key);
      const made = await requestWeeklyCard(deviceTimeZone());
      if (live && needWeekly && made) {
        setWeeklyCard(made);
        shown(made);
      }
      const madeCheck = live && needCheck ? await readCheckinCard(supabase, clerkId) : undefined;
      if (live && madeCheck) {
        setCheckinCard(madeCheck);
        shown(madeCheck);
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGuestSession, user?.id, focusTick]);

  // While the dashboard is open, look for a new moment every minute: one can be
  // made while the person is here (a PR just synced, a pain message in chat).
  useEffect(() => {
    const clerkId = user?.id;
    if (isGuestSession || !clerkId) return;
    let live = true;
    const timer = setInterval(() => {
      // Nobody can see a popup from the background or another tab: no read
      // until the dashboard is back in front.
      if (AppState.currentState !== 'active' || !screenFocusedRef.current) return;
      void readMomentCard(supabase, clerkId).then((m) => {
        if (!live || m === undefined) return;
        setMomentCard((prev) => unlessSame(keepWaitingMoment(prev, m))(prev));
      });
    }, 60_000);
    return () => { live = false; clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isGuestSession, user?.id]);

  // drona_card_shown for a moment once it is the one in state (the minute check
  // can keep an older moment on screen, so the read alone is not an impression).
  useEffect(() => {
    const m = momentCard;
    if (!m || m.status !== 'pending' || m.deferred_at || shownCards.current.has(m.id)) return;
    shownCards.current.add(m.id);
    track('drona_card_shown', { kind: m.kind, topic: m.topic, slot: m.slot });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [momentCard?.id, momentCard?.status, momentCard?.deferred_at]);

  // One popup at a time: a waiting check-in first, then a moment, then the weekly card.
  const checkinWaiting = !!checkinCard && checkinCard.status === 'pending' && !checkinCard.deferred_at;
  const momentWaiting = !checkinWaiting && !!momentCard && momentCard.status === 'pending' && !momentCard.deferred_at;
  const popupCard = checkinWaiting ? checkinCard : momentWaiting ? momentCard : weeklyCard;
  const setPopupCard = checkinWaiting ? setCheckinCard : momentWaiting ? setMomentCard : setWeeklyCard;

  const handleCardAct = () => {
    if (!popupCard) return;
    const action = popupCard.payload.action;
    track('drona_card_acted', { kind: popupCard.kind, topic: popupCard.topic, action: action ?? null });
    setPopupCard(null);
    const moves = movesFor(action);
    if (moves && action !== 'undo_swap') {
      // The database makes the change and moves the card's status, so the
      // plan can only change while it still holds what the card claims.
      const done = action === 'apply_targets'
        ? tr('{to_kcal} kcal is your target now.', { to_kcal: popupCard.payload.to_kcal ?? tr('The new target') })
        : tr('{to_name} is in the plan.', { to_name: popupCard.payload.to_name ?? tr('The swap') });
      void moves.apply(supabase, popupCard.id).then((result) => {
        toast.success(result === 'ok' ? done : tr('That has changed since. Nothing was touched.'));
        // A new target moved the FUEL card's numbers: reload them (a refocus
        // would, but this screen never left focus). The move itself cleared
        // the shared program (lib/dronaCard).
        reloadFuel();
        setFocusTick((t) => t + 1);
      });
      return;
    }
    void setCardStatus(supabase, popupCard.id, 'applied');
    if (action === 'talk') {
      // A talk card opens the chat on the card itself: its numbers and its
      // question go to Drona as the topic, and Drona speaks first.
      setAiCoachTopic(dronaCardTopic(popupCard));
      setAiCoachInitialScreen('chat');
      setAiCoachSource('drona_card');
      setAiCoachOpen(true);
      return;
    }
    if (action === 'start_session') {
      // The session that is due is exactly what the TODAY card opens.
      handleTodayPress();
      return;
    }
    // Route by action, never by a stored path: a renamed screen must not strand
    // a card written before the rename.
    const target = actionTarget(popupCard.payload);
    if (target) router.push(target as any);
  };

  const handleCardDismiss = () => {
    if (!popupCard) return;
    track('drona_card_dismissed', { kind: popupCard.kind, topic: popupCard.topic });
    setPopupCard(null);
    void setCardStatus(supabase, popupCard.id, 'dismissed');
  };

  // Later, or a tap outside: the card leaves the dashboard and waits on the
  // From Drona screen until its week ends. Still pending, so its buttons work
  // there. Nothing is decided.
  const handleCardLater = () => {
    if (!popupCard) return;
    track('drona_card_deferred', { kind: popupCard.kind, topic: popupCard.topic });
    const before = popupCard;
    setPopupCard({ ...popupCard, deferred_at: new Date().toISOString() });
    countGenRef.current += 1;
    setCardsWaiting((n) => n + 1);
    void deferCard(supabase, popupCard.id).then((result) => {
      // Not saved: the server row is still undeferred, so the popup would be
      // back on the next open with no explanation. Say so now instead.
      if (result !== 'ok') {
        setPopupCard(before);
        setCardsWaiting((n) => Math.max(0, n - 1));
        toast.error(tr('Could not save that for later. Try again.'));
      }
    });
  };

  // Undo on a change Drona made by itself. The card closes either way: the
  // user has answered, even when their own edit already moved the slot on.
  const handleCardUndo = () => {
    if (!popupCard) return;
    // A calories card puts a NUMBER back, not an exercise: say which.
    const undone = popupCard.payload.from_kcal != null
      ? tr('Back to {from_kcal} kcal.', { from_kcal: popupCard.payload.from_kcal })
      : tr('{from_name} is back in the plan.', { from_name: popupCard.payload.from_name ?? tr('The old exercise') });
    track('drona_card_undone', { kind: popupCard.kind, topic: popupCard.topic });
    setPopupCard(null);
    const moves = movesFor(popupCard.payload.action);
    if (!moves) return;
    void moves.undo(supabase, popupCard.id).then((result) => {
      toast.info(
        result === 'ok' ? undone : tr('That has changed since. Nothing was touched.'),
      );
      reloadFuel();
      setFocusTick((t) => t + 1);
    });
  };

  // Today's suggestion (Element 2). No AI; the rules live in lib/todayPick.
  //   preparing -> no saved pick yet and the server is making it
  //   complete -> show the most recent session finished today
  //   rest     -> a rest day in the phase's week pattern; names the next session
  //   planned  -> the most due routine. With a program, only the current
  //               phase's split counts, in day order. Else every routine.
  //   new      -> no routines yet, offer to build one
  const todaySuggestion = useMemo(() => {
    // Drona set today's own workout: it is today's session, unless one is
    // already done today (that still shows as done).
    if (dayRoutine && today.view.kind !== 'complete') {
      return {
        kind: 'planned' as const,
        routine: dayRoutine as any,
        fromProgram: false,
        // Drona's own morning plan says why this is today's session.
        reason: dayPlan?.workout.why ? dayPlan.workout.why : dayRoutine.id === 'new'
          ? tr('Set with Drona')
          : tr('Changed for today with Drona'),
      };
    }
    const pick = today.view;
    if (pick.kind === 'preparing') {
      return { kind: 'preparing' as const, routine: null as any, fromProgram: false };
    }
    if (pick.kind === 'complete') {
      return {
        kind: 'complete' as const,
        routine: null as any,
        completedWorkout: pick.completedWorkout,
        fromProgram: false,
      };
    }
    if (pick.kind === 'rest') {
      const name = pick.next?.name?.trim() || tr('Your next session');
      return {
        kind: 'rest' as const,
        routine: null as any,
        next: pick.next,
        fromProgram: true,
        reason: tr('{name} is up {resumesOn}.', { name, resumesOn: whenFrom(pick.resumesOn, new Date()) }),
      };
    }
    if (pick.kind === 'history') {
      return {
        kind: 'planned' as const,
        routine: historyRoutine(pick.split) as any,
        fromProgram: false,
        reason: patternReason(pick.why),
        reasonWhole: true,
        split: pick.split,
      };
    }
    if (pick.kind !== 'planned') return { kind: pick.kind, routine: null as any, fromProgram: false };
    // The line under the title: why this session, today. Deterministic, from
    // the same workouts the card is already holding, so it costs one pass.
    return {
      kind: 'planned' as const,
      routine: pick.routine,
      fromProgram: pick.fromProgram,
      reason: pick.why
        ? patternReason(pick.why)
        : todayReason({ routine: pick.routine as any, workouts: workouts as any, unit: units.lift }),
      reasonWhole: !!pick.why,
    };
  }, [today.view, workouts, dayRoutine, dayPlan, historyRoutine, units.lift]);

  // What the done-today sheet offers next: the same pick, run from tomorrow.
  // Only worth computing once today is done. With a week pattern it is really
  // tomorrow (a session or a rest day); without one it is just the next session.
  const upNext = useMemo<UpNext | null>(() => {
    if (todaySuggestion.kind !== 'complete') return null;
    const { tomorrow, pick } = pickUpNext({ routines, workouts: workouts as any, program, restDays });
    if (pick.kind === 'new') return { kind: 'new' };
    if (pick.kind === 'history') {
      return { kind: 'planned', routine: historyRoutine(pick.split), tomorrow: false, reason: patternReason(pick.why, 1) };
    }
    if (pick.kind === 'rest') {
      const name = pick.next.name?.trim() || tr('Your next session');
      return {
        kind: 'rest',
        next: pick.next,
        reason: tr('{name} follows {resumesOn}.', { name, resumesOn: whenFrom(pick.resumesOn, tomorrow) }),
      };
    }
    if (pick.kind !== 'planned') return null;
    return {
      kind: 'planned',
      routine: pick.routine,
      tomorrow: pick.scheduled,
      reason: pick.why
        ? patternReason(pick.why, 1)
        : todayReason({ routine: pick.routine as any, workouts: workouts as any, now: tomorrow, unit: units.lift }),
    };
  }, [todaySuggestion.kind, routines, workouts, program, restDays, historyRoutine, units.lift]);

  // ── Save the split from history as routines ─────────────────────────────
  // While TODAY comes from the person's own sessions (no routines yet), the card
  // offers to save that split as routines. Nothing is written until they tap
  // Save in the sheet. "Not now" holds until the split changes.
  // Someone with routines gets the day itself and no offer: they have a list
  // of their own to keep.
  const historySplit: HistorySplit | null = 'split' in todaySuggestion && routines.length === 0
    && (todaySuggestion.split as HistorySplit).rotation.length > 0 ? (todaySuggestion.split as HistorySplit) : null;
  const [splitDismissed, setSplitDismissed] = useState<string | null | undefined>(undefined);
  const [splitAskOpen, setSplitAskOpen] = useState(false);
  useEffect(() => {
    const clerkId = user?.id;
    if (isGuestSession || !clerkId) return;
    let live = true;
    void readSplitPromptDismissed(clerkId).then((sig) => { if (live) setSplitDismissed(sig); });
    return () => { live = false; };
  }, [user?.id, isGuestSession]);
  // Only once the server's routines and workouts are in: with a cold cache an
  // account that has routines reads as having none for a moment.
  const offerSplit = !!historySplit && signedIn && settled.routines && settled.workouts
    && splitDismissed !== undefined && splitDismissed !== splitSignature(historySplit);
  const offeredSplitRef = useRef<string | null>(null);
  useEffect(() => {
    if (!offerSplit || !historySplit) return;
    const sig = splitSignature(historySplit);
    if (offeredSplitRef.current === sig) return;
    offeredSplitRef.current = sig;
    track('history_split_offered', { days: historySplit.rotation.length });
  }, [offerSplit, historySplit]);

  const handleSaveSplit = async () => {
    const clerkId = user?.id;
    const split = historySplit;
    setSplitAskOpen(false);
    if (!clerkId || !split) return;
    try {
      const n = await saveHistorySplit(clerkId, split, knownExercise);
      if (n === 0) {
        // Routines turned up since the offer showed: nothing written.
        setRoutines(readCache<any[]>('routines', clerkId) ?? []);
        return;
      }
      track('history_split_saved', { days: n });
      setRoutines(readCache<any[]>('routines', clerkId) ?? []);
      toast.success(n === 1 ? tr('Saved 1 routine') : tr('Saved {n} routines', { n }));
      void flushNow();
    } catch {
      toast.error(tr('Could not save those routines. Try again.'));
    }
  };
  const handleDismissSplit = () => {
    const clerkId = user?.id;
    setSplitAskOpen(false);
    if (!clerkId || !historySplit) return;
    track('history_split_dismissed', { days: historySplit.rotation.length });
    void dismissSplitPrompt(clerkId, historySplit).then(setSplitDismissed);
  };

  // The body map's silhouette. Read when the sheet opens, from the profile the
  // Profile/Analytics screens cache; no fetch of its own, null draws the default.
  // The same read for the small bodies on the Recent Workouts rows.
  const bodyGender = useMemo(() => {
    if (isGuestSession || !user?.id) return getGuestProfile().gender ?? null;
    return readCache<{ profile: { gender?: string | null } | null }>('profile', user.id)?.profile?.gender ?? null;
  }, [isGuestSession, user?.id]);
  const doneSheetGender = useMemo(() => {
    if (!doneSheetOpen) return null;
    if (isGuestSession || !user?.id) return getGuestProfile().gender ?? null;
    return readCache<{ profile: { gender?: string | null } | null }>('profile', user.id)?.profile?.gender ?? null;
  }, [doneSheetOpen, isGuestSession, user?.id]);

  // ── The phone's widgets: the same session and food as this screen ─────────
  useWidgetFuel(fuel.totalsDayIso, fuel.totals, fuelTargetsOn, !isGuestSession);
  const trainingKnown = isGuestSession ? !loading : settled.workouts && settled.routines && settled.program;
  const suggestionDay = localDayISO();
  const recommendationVisit = useMemo<RecommendationVisit | null>(() => {
    if (!trainingKnown || !signedIn || !user?.id) return null;
    const { kind, reason, routine, fromProgram } = todaySuggestion;
    if (kind !== 'planned' && kind !== 'rest' && kind !== 'new') return null;
    const source = kind === 'rest' ? 'rest' : kind === 'new' ? 'none' : dayRoutine ? 'drona' :
      today.view.kind === 'history' ? 'history' : fromProgram ? 'plan' : 'routine';
    return { userId: user.id, day: suggestionDay, snapshot: recommendationSnapshot({
      kind, source, name: routine?.name, slots: routine?.routine_exercises, reason,
    }) };
  }, [trainingKnown, signedIn, user?.id, todaySuggestion, suggestionDay, dayRoutine, today.view.kind]);
  useEffect(() => {
    if (!trainingKnown || todaySuggestion.kind === 'preparing') return;
    const now = new Date();
    const nextUp = () => {
      const { tomorrow, pick } = pickUpNext({ routines, workouts: workouts as any, program, restDays, now });
      if (pick.kind === 'rest') return { kind: 'rest' as const, next: pick.next, when: whenFrom(pick.resumesOn, tomorrow) };
      if (pick.kind === 'history') return { kind: 'planned' as const, routine: historyRoutine(pick.split) };
      return pick.kind === 'planned' ? { kind: 'planned' as const, routine: pick.routine } : null;
    };
    const t = todaySuggestion;
    updateWidgets({
      training: buildWidgetTraining({
        now,
        today: t.kind === 'planned' ? { kind: 'planned', routine: t.routine }
          : t.kind === 'complete' ? { kind: 'complete', workout: t.completedWorkout as any }
          : t.kind === 'rest' && today.view.kind === 'rest' ? { kind: 'rest', next: today.view.next, when: whenFrom(today.view.resumesOn, now) }
          : { kind: 'new' },
        tomorrow: t.kind === 'complete' || t.kind === 'rest' ? nextUp() : null,
        workouts: workouts as any,
        gender: bodyGender,
      }),
    });
  }, [trainingKnown, todaySuggestion, today.view, routines, workouts, program, restDays, bodyGender, historyRoutine]);

  // Today's session of the plan was up on an earlier day (lib/stillOpen). Not
  // when today was set by hand or by Drona: that is already an answer.
  const openFromBefore = useMemo(() => {
    const view = today.view;
    if (!signedIn || !trainingKnown || nearPlan?.day !== suggestionDay || nearPlan.todaySet || view.kind !== 'planned') return null;
    const now = new Date();
    // The goal plan's own pick, for its due day. If TODAY shows another session, there is no card.
    const pick = pickToday({ routines, workouts: workouts as any, program, now });
    if (pick.kind !== 'planned' || pick.routine.id !== view.routine.id) return null;
    const open = stillOpen(pick.dueDay, nearPlan.restDays, now);
    return open ? { open, routine: view.routine as RoutineRaw, name: view.routine.name?.trim() || tr('Your session') } : null;
  }, [signedIn, trainingKnown, nearPlan, suggestionDay, today.view, routines, workouts, program]);
  // Still to be answered? Null until the card has read what it showed before.
  const stillOpenShown = useRef<boolean | null>(null);
  // A tapped reminder came before that read: if no card comes, it opens the session.
  const pushAwaitsCard = useRef(false);

  // What a tap on the Today card opens: its drawer is built before the tap.
  const warmPreview = (todaySuggestion.kind === 'planned' ? todaySuggestion.routine
    : todaySuggestion.kind === 'rest' ? todaySuggestion.next : null) as RoutineRaw | null ?? null;

  const closeDoneSheet = useCallback(() => setDoneSheetOpen(false), []);

  // "Activity today" on both of the Today card's sheets: today's walks, runs
  // and rides in one line (lib/activityView). It only reports them; the pick
  // above never counts one as the day's session.
  const activityDay = localDayISO();
  const todayActivity = useMemo(
    () => activityToday(splitActivities(workouts).activities, units.distance),
    // activityDay: a new line at midnight.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workouts, units.distance, activityDay],
  );
  const openActivity = useCallback((from: 'preview' | 'done') => {
    track('today_activity_tapped', { from, kinds: todayActivity?.parts.map((p) => p.kind).join(',') ?? null });
    setDoneSheetOpen(false);
    router.push({ pathname: '/(app)/history', params: { view: 'activity' } } as any);
  }, [todayActivity, router]);
  const openActivityFromDone = useCallback(() => openActivity('done'), [openActivity]);
  const openActivityFromPreview = useCallback(() => openActivity('preview'), [openActivity]);

  const handleUpNextPress = () => {
    previewRecommendation.current = null;
    track('today_up_next_tapped', { kind: upNext?.kind ?? null });
    setDoneSheetOpen(false);
    if (upNext?.kind === 'planned') {
      preview.current?.open(upNext.routine as RoutineRaw);
    } else if (upNext?.kind === 'rest') {
      preview.current?.open(upNext.next as RoutineRaw);
    } else if (upNext?.kind === 'new') {
      setAiCoachTopic(undefined);
      setAiCoachInitialScreen('workout');
      setAiCoachSource('today_up_next');
      setAiCoachOpen(true);
    }
  };

  // Tapping the today's-suggestion card. 'planned' opens an in-place session
  // preview (the shared routine-detail sheet) where the user can see the
  // exercises, ask Drona about it, or start it. 'new' opens the coach to build one.
  // 'complete' opens the done-today sheet: the session, the body map, up next.
  // 'rest' previews the session that follows the rest, for anyone who wants it early.
  // The getting-started checklist's rows, each to the screen where it is done.
  const openStartStep = (id: StartStepId) => {
    switch (id) {
      case 'workout': handleTodayPress(); break;
      case 'ai_food': router.push('/nutrition' as any); break;
      case 'modes': router.push({ pathname: '/nutrition', params: { modes: String(Date.now()) } } as any); break;
      case 'phases': router.push('/goal-plan-phase' as any); break;
      case 'weight': router.push({ pathname: '/(app)/analytics', params: { logWeight: String(Date.now()) } } as any); break;
    }
  };

  const handleTodayPress = (fromCard = false) => {
    previewRecommendation.current = null;
    if (fromCard && recommendationVisit) {
      void recordRecommendationVisit(supabase, recommendationVisit, 'opened');
      if (todaySuggestion.kind === 'planned') previewRecommendation.current = recommendationVisit;
    }
    track('today_suggestion_tapped', {
      kind: todaySuggestion.kind,
      has_reason: !!todaySuggestion.reason,
      from_program: todaySuggestion.fromProgram,
      // What the pick was read from: weekday, order or gap (their own pattern), or null.
      clue: 'why' in today.view && !dayRoutine ? today.view.why?.clue ?? null : null,
      from_sessions: today.view.kind === 'history' && !dayRoutine,
      routine_count: routines.length,
      workout_count: workouts.length,
    });
    if (todaySuggestion.kind === 'new') {
      setAiCoachTopic(undefined);
      setAiCoachInitialScreen('workout');
      setAiCoachSource('today_card');
      setAiCoachOpen(true);
      return;
    }
    if (todaySuggestion.kind === 'complete') {
      setDoneSheetOpen(true);
      return;
    }
    if (todaySuggestion.kind === 'rest' && todaySuggestion.next) {
      preview.current?.open(todaySuggestion.next as RoutineRaw);
      return;
    }
    if (todaySuggestion.kind === 'planned' && todaySuggestion.routine) {
      preview.current?.open(todaySuggestion.routine as RoutineRaw);
    }
  };

  // Starts a session from today's card: from its preview sheet, or straight from
  // the widget's Start button.
  const startSession = (r: RoutineRaw, swaps: Parameters<typeof setSessionSwaps>[1], source: 'today_card' | 'widget', visit: RecommendationVisit | null = null) => {
    armRecommendationStart(visit, r.id);
    markWorkoutSource(source);
    // Today's own workout from Drona: handed over once, so the screen
    // builds the session from it, not from the saved routine.
    if ((r as Partial<DayWorkoutRoutine>).day_workout) {
      setDayWorkoutStart(r as unknown as DayWorkoutRoutine);
      track('today_day_workout_shown', { started: true, one_off: r.id === 'new' });
    }
    // Swaps are for this session only: handed to the workout screen
    // one time, the routine itself unchanged (lib/sessionSwaps).
    setSessionSwaps(r.id, swaps);
    router.push(`/workout/${r.id}` as any);
  };

  // A tap on a widget or on the live workout card (lib/widgetLinks). It waits
  // until today's session is known, and is then used up: this screen stays
  // mounted, and the next tap must work too.
  const [widgetTap, setWidgetTap] = useState<string | undefined>(undefined); // <RouteParam> below
  const widgetTapReady = workoutActive
    || (widgetTap === 'live' ? !getActiveWorkoutSnapshot() : trainingKnown && todaySuggestion.kind !== 'preparing');
  useFocusEffect(useCallback(() => {
    if (!widgetTap || !widgetTapReady) return;
    router.setParams({ today: undefined });
    setWidgetTap(undefined); // used up now, not a render later
    // 'push' is a tapped workout reminder, which PushTaps counted.
    if (widgetTap !== 'push') track('widget_opened', { target: widgetTap, workout_active: workoutActive });
    // A workout that runs is always what they came for.
    if (workoutActive) router.push(`/workout/${activeRoutineId ?? 'new'}` as any);
    else if (widgetTap === 'start' && todaySuggestion.kind === 'planned' && todaySuggestion.routine) {
      startSession(todaySuggestion.routine as RoutineRaw, {}, 'widget', recommendationVisit);
    // The reminder said the session is still open: the card asks what to do with it.
    } else if (widgetTap === 'push' && openFromBefore && stillOpenShown.current !== false) {
      pushAwaitsCard.current = stillOpenShown.current === null;
      dashScrollRef.current?.scrollTo({ y: 0, animated: false });
    } else if (widgetTap !== 'live') handleTodayPress();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [widgetTap, widgetTapReady]));

  // Open Coach Drona on the previewed routine. Drona opens on it; the coach
  // already has the user's training as server-side context.
  const askCoachAboutRoutine = (routine: RoutineRaw) => {
    preview.current?.close();
    setAiCoachSource('routine_preview');
    setAiCoachTopic({
      source: 'routine_preview',
      title: routine.name,
      facts: [`They are looking at their "${routine.name}" session.`],
      ask: tr('Walk me through my {name} session and what I should focus on today.', { name: routine.name }),
    });
    setAiCoachInitialScreen('chat');
    setAiCoachOpen(true);
  };

  // Compute stats. Memoized so we don't reprocess every workout on every
  // re-render — useWorkout's timer ticks 60×/min while a workout is active.
  const now = new Date();
  const { streak, totalVolume, avgDuration, totalSets, totalReps, recentWorkouts, weekWorkouts } = useMemo(() => {
    const _now = new Date();
    const weekAgo = new Date(_now);
    weekAgo.setDate(_now.getDate() - 7);
    // Walks, runs and rides (most from Apple Health / Health Connect) live in
    // History's Activity view: the workout tiles and "Recent workouts" count
    // training sessions only. The streak still counts any active day.
    const training = splitActivities(workouts).workouts;
    const _weekWorkouts = training.filter(w => new Date(w.started_at) >= weekAgo);

    let _streak = 0;
    const sortedDays = new Set(workouts.map(w => new Date(w.started_at).toDateString()));
    const checkDate = new Date(_now);
    for (let i = 0; i < 365; i++) {
      const ds = checkDate.toDateString();
      if (sortedDays.has(ds)) {
        _streak++;
        checkDate.setDate(checkDate.getDate() - 1);
      } else if (i === 0) {
        checkDate.setDate(checkDate.getDate() - 1);
      } else break;
    }

    const _totalVolume = _weekWorkouts.reduce((sum, w) => sum + (w.total_volume_kg || 0), 0);
    const _avgDuration = _weekWorkouts.length > 0
      ? Math.floor(_weekWorkouts.reduce((s, w) => s + (w.duration_seconds || 0), 0) / _weekWorkouts.length / 60)
      : 0;
    const _totalSets = workouts.reduce((s, w) => s + (w.sets?.length || 0), 0);
    const _totalReps = workouts.reduce((s, w) => s + (w.sets?.reduce((r: number, set: any) => r + set.reps, 0) || 0), 0);
    return {
      streak: _streak,
      totalVolume: _totalVolume,
      avgDuration: _avgDuration,
      totalSets: _totalSets,
      totalReps: _totalReps,
      recentWorkouts: training.slice(0, 3),
      weekWorkouts: _weekWorkouts,
    };
  }, [workouts]);

  // Expanded workout id (tap to expand)
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Per-workout PR detection: walk workouts chronologically, track best Epley 1RM
  // per exercise, flag a workout if it set a new best for any exercise it touched.
  // First-ever entry for an exercise is the baseline, not a PR.
  const workoutPRs = useMemo(() => {
    const sortedAsc = [...workouts].sort(
      (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
    );
    const best: Record<string, number> = {};
    const result: Record<string, string[]> = {};
    for (const w of sortedAsc) {
      const prs: string[] = [];
      for (const s of (w.sets || []) as any[]) {
        if (!s.completed) continue;
        if (s.set_type === 'warmup') continue; // warmups never flag a PR
        const exId = s.exercise_id || s.exercises?.id;
        const exName = s.exercises?.name;
        if (!exId || !exName) continue;
        const metricType = metricTypeOf({ metric_type: s.exercises?.metric_type });
        // Score = the metric's progress signal: Epley 1RM for loaded lifts, else the
        // primary magnitude (most reps / longest time / farthest), so bodyweight,
        // duration and distance work can flag a PR too — not just weighted lifts.
        let score: number;
        if (supports1RM(metricType)) {
          // Score each side on its own, so a unilateral set with a blank/0 LEFT
          // but a logged RIGHT still counts (its heavier side can be the real
          // peak, per-side weight 0059). Mirrors lib/insights.ts + the server.
          const left = s.weight_kg > 0 && s.reps > 0 ? s.weight_kg * (1 + s.reps / 30) : 0;
          const wR = s.weight_kg_right ?? s.weight_kg;
          const rR = s.reps_right ?? s.reps;
          const right = s.is_unilateral && wR > 0 && rR > 0 ? wR * (1 + rR / 30) : 0;
          score = Math.max(left, right);
          if (score <= 0) continue;
        } else {
          score = setBestValue(metricType, [s as DisplaySet]);
          if (score <= 0) continue;
        }
        const prev = best[exId] ?? 0;
        if (score > prev) {
          if (prev > 0 && !prs.includes(exName)) prs.push(exName);
          best[exId] = score;
        }
      }
      if (prs.length > 0) result[w.id] = prs;
    }
    return result;
  }, [workouts]);

  // Volume delta vs the previous same-routine workout.
  // Matches by routine_id (falls back to workout name) so Push Day compares to last Push Day,
  // not to whatever was logged in between. Walks workouts oldest → newest.
  const volumeDeltas = useMemo(() => {
    const sortedAsc = [...workouts].sort(
      (a, b) => new Date(a.started_at).getTime() - new Date(b.started_at).getTime()
    );
    const lastVolByKey: Record<string, number> = {};
    // Two dumbbells count twice from the day sets began to say so (lib/sets).
    // A workout from before that is not a fair comparison: show no change.
    const lastPairByKey: Record<string, boolean> = {};
    const result: Record<string, number> = {};
    for (const w of sortedAsc) {
      const key = w.routine_id || w.name || w.id;
      const vol = w.total_volume_kg || 0;
      const pair = (w.sets ?? []).some(countsPair);
      if (vol > 0 && lastVolByKey[key] > 0 && lastPairByKey[key] === pair) {
        result[w.id] = vol - lastVolByKey[key];
      }
      if (vol > 0) { lastVolByKey[key] = vol; lastPairByKey[key] = pair; }
    }
    return result;
  }, [workouts]);

  // AI Coach state
  const [aiCoachOpen, setAiCoachOpen] = useState(false);
  // Which dashboard surface opened the coach; reported on coach_opened.
  const [aiCoachSource, setAiCoachSource] = useState('dashboard');
  const [aiCoachInitialScreen, setAiCoachInitialScreen] = useState<'menu' | 'chat' | 'plan' | 'workout'>('menu');
  // Set when the coach opens on a topic (an insight card, a Drona card, a
  // session preview): Drona opens the chat on it. Cleared (undefined) for
  // every other coach entry point.
  const [aiCoachTopic, setAiCoachTopic] = useState<CoachTopic | undefined>(undefined);

  // A screen that navigates here and wants the coach open leaves a one-shot
  // request in lib/coachLaunch; pick it up whenever the dashboard gains focus.
  useFocusEffect(
    useCallback(() => {
      const req = consumeCoachOpen();
      if (!req) return;
      setAiCoachTopic(req.topic);
      setAiCoachInitialScreen(req.screen);
      setAiCoachSource('launch_request');
      setAiCoachOpen(true);
    }, []),
  );

  // Paid users see a PRO tag on the coach card instead of NEW: after paying,
  // the card is the one place on the home screen that should say so.
  const { access: coachAccess } = useCoachAccess();
  const coachBadge = coachAccess.state === 'paid' ? 'PRO' : tr('NEW');

  // Proactive insights — deterministic detection over the workouts already
  // loaded. Free + instant; tapping a card seeds the (paid) Coach Drona chat.
  // Proactive insights — deterministic detection over the workouts already
  // loaded. Free + instant; tapping a card seeds the (paid) Coach Drona chat.
  const insights = useMemo(() => detectInsights({ workouts: workouts as any }), [workouts]);

  // Weekly volume trend (last 6 weeks) — powers the Volume chart card.
  const weeklyTrend = useMemo(() => {
    const weeks: { volume: number; label: string }[] = [];
    for (let w = 5; w >= 0; w--) {
      const start = new Date(now);
      start.setDate(now.getDate() - (w + 1) * 7);
      const end = new Date(now);
      end.setDate(now.getDate() - w * 7);
      const vol = workouts
        .filter(wk => {
          const d = new Date(wk.started_at);
          return d >= start && d < end;
        })
        .reduce((s, wk) => s + (wk.total_volume_kg || 0), 0);
      const label = w === 0
        ? tr('This wk')
        : start.toLocaleDateString(locale('en-US'), { month: 'short', day: 'numeric' });
      weeks.push({ volume: Math.round(vol), label });
    }
    return weeks;
  }, [workouts]);
  const weeklyVolumes = useMemo(() => weeklyTrend.map(w => w.volume), [weeklyTrend]);
  const weeklyLabels = useMemo(() => weeklyTrend.map(w => w.label), [weeklyTrend]);

  // Waiting to show; it shows only while the dashboard is in front (WhenFocused
  // where it is drawn, and the guides ask only while it is in front).
  // The dashboard guide is up: it shows once in a lifetime, so every popup here
  // waits until it ends.
  const introUp = useTourUp('intro');
  useEffect(() => { if (introUp) setPhotoFirst(true); }, [introUp]);
  // Never longer than this: a read that hangs, or a sheet the person opened,
  // must not hold the other popups back. The photo ask then takes its usual turn.
  useEffect(() => {
    if (!photoFirst || introUp || photoAskUp) return;
    const timer = setTimeout(photoFirstDone, PHOTO_FIRST_MAX_MS);
    return () => clearTimeout(timer);
  }, [photoFirst, introUp, photoAskUp, photoFirstDone]);
  const popupShowing = !!popupCard
    && !introUp
    && !photoFirst
    && !stillOpenUp
    && popupCard.status === 'pending'
    && !popupCard.deferred_at
    && !splitPromptShowing
    && !workoutActive
    && !aiCoachOpen;
  const showLogButton = !isGuestSession && !!user?.id;
  // The account's own photo (Google, Apple or uploaded). Clerk's stand-in
  // picture does not count: the first letter is drawn instead.
  const avatarUrl = !isGuestSession && user?.hasImage ? user.imageUrl : null;
  const userLevel = getLevelInfo(userXP).level;
  const levelColor = tierDisplayColor(userLevel, C.foreground);

  // The one guide of the dashboard: today's workout, log food, Goal, Recovery,
  // the play button (its target is in BottomNav). Once per new account,
  // when nothing sits on the dashboard (lib/spotlight.ts dashboardIntroReady).
  // Its guide measures it at the top of the page: when the page is scrolled
  // the sheet covers it, and a measure does not see the push that pins it.
  const todayTarget = useSpotlightTarget('today_card', undefined, () => {
    dashScrollRef.current?.scrollTo({ y: 0, animated: false });
  });
  const logTarget = useSpotlightTarget('log_food');
  const goalTarget = useSpotlightTarget('goal_button');
  const resumeAsking = useResumeAsking();
  const introReady = dashboardIntroReady({
    canLog: showLogButton,
    todayPreparing: todaySuggestion.kind === 'preparing',
    popup: popupShowing,
    buildPrompt: splitPromptShowing,
    coachOpen: aiCoachOpen,
    doneSheetOpen,
    workoutMinimized: workoutActive,
    introUp,
  }) && !feedbackOpen && !reminderAskOpen && !previewUp && !resumeAsking && (introUp || !phasePopup);
  useSpotlightTour('intro', introReady);
  // Not while the session preview sheet is up (it has its own guide).
  // Before the tiles are measured, the dashboard scrolls so the whole stats
  // grid is in view: to the top when the grid fits there (most phones), else
  // far enough down (a small screen, or extra cards above the grid). A
  // dashboard left scrolled down still gets the guide.
  const dashScrollRef = useRef<any>(null);
  // The top of the page (greeting, today's session) stays where it is while the
  // black sheet rises over it. It dims a little as it is covered. A pull down
  // (below 0) moves the page as before.
  // The push that holds it in place is React Native's own Animated with the
  // native driver, not Reanimated: on Android that one moves the view in the
  // same frame as the scroll. Reanimated 4 moved it one frame late there, so
  // the top part shook during a scroll.
  const dashYAnim = useRef(new RNAnimated.Value(0)).current;
  // The same offset for plain reads (no redraw).
  const dashY = useRef(0);
  // The spinning body stands still during a scroll and while the sheet is up
  // (lib/heroScroll): its frames are unpacked on the thread that scrolls.
  const bodyHold = useSharedValue(false);
  const dashMoving = useRef(false);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const syncBodyHold = useCallback(() => {
    const held = bodyHeld(dashY.current, dashMoving.current);
    if (bodyHold.value !== held) bodyHold.value = held;
  }, [bodyHold]);
  // Moving from the first touch of a drag, and for a short time after each
  // scroll step. So the end of a glide needs no event of its own (Android does
  // not always send one), and a finger that rests on the page lets go too.
  const markDashMoving = useCallback((ms: number = HERO_SETTLE_MS) => {
    clearTimeout(settleTimer.current);
    dashMoving.current = true;
    settleTimer.current = setTimeout(() => {
      dashMoving.current = false;
      syncBodyHold();
    }, ms);
  }, [syncBodyHold]);
  useEffect(() => () => clearTimeout(settleTimer.current), []);
  // A finger on the page stops the body at once, on the thread that scrolls.
  // The scroll events above come through JavaScript, which is busy just after
  // the app opens: by that road the stop came some frames late, and the start
  // of every scroll from the top stuttered. The gesture fails at once, so it
  // never takes a touch from the page.
  const onDashTouch = useCallback(() => {
    markDashMoving(HERO_TOUCH_MS);
    syncBodyHold();
  }, [markDashMoving, syncBodyHold]);
  const dashTouch = useMemo(() => Gesture.Manual().onTouchesDown((_e, manager) => {
    'worklet';
    bodyHold.value = true;
    runOnJS(onDashTouch)();
    manager.fail();
  }), [bodyHold, onDashTouch]);
  const onDashScroll = useMemo(() => RNAnimated.event(
    [{ nativeEvent: { contentOffset: { y: dashYAnim } } }],
    {
      useNativeDriver: true,
      listener: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        dashY.current = e.nativeEvent.contentOffset.y;
        markDashMoving();
        syncBodyHold();
      },
    },
  ), [dashYAnim, markDashMoving, syncBodyHold]);
  // Down with the scroll (so it stays in place), never up with a pull. It dims
  // a little as the sheet covers it.
  const heroPin = useMemo(() => ({
    transform: [{ translateY: dashYAnim.interpolate({ inputRange: [0, 1], outputRange: [0, 1], extrapolateLeft: 'clamp' }) }],
    opacity: dashYAnim.interpolate({ inputRange: [0, 420], outputRange: [1, 0.25], extrapolate: 'clamp' }),
  }), [dashYAnim]);
  // The "Tell Drona" box sits in the pinned top part, low on the screen, so a
  // scroll can't bring it above the keyboard (the pin holds it in place). While
  // it has focus and the keyboard would cover it, the top part rides up by just
  // the overlap instead. Android needs this most: edge-to-edge (SDK 54) never
  // shrinks the window for the keyboard. iOS gets the same lift if it overlaps.
  const tellBoxRef = useRef<View>(null);
  const tellFocusedRef = useRef(false);
  const tellLift = useSharedValue(0);
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      if (!tellFocusedRef.current) return;
      const kbTop = e.endCoordinates?.screenY ?? 0;
      if (kbTop <= 0) return;
      // measureInWindow sees whatever lift is on screen right now (maybe
      // mid-animation), so add it back to get the box's resting place, then
      // set the whole lift from that. A second show event (the suggestion
      // strip changing height) then lands on the same lift, never on top of it.
      tellBoxRef.current?.measureInWindow((_x, y, _w, h) => {
        const restingY = y + tellLift.value;
        tellLift.value = withTiming(Math.max(0, restingY + h + 12 - kbTop), { duration: 180 });
      });
    });
    const hideSub = Keyboard.addListener(hideEvt, () => {
      tellLift.value = withTiming(0, { duration: 180 });
    });
    return () => { showSub.remove(); hideSub.remove(); tellLift.value = 0; };
  }, [tellLift]);
  const heroLift = useAnimatedStyle(() => ({ transform: [{ translateY: -tellLift.value }] }));
  const dashViewH = useRef(0);
  const { height: windowHeight } = useWindowDimensions();
  // The hero is pinned and covered by the sheet when scrolled. Be conservative:
  // only count the foreground Today card at the top, with no modal covering it.
  const canRecordImpression = !loading && !popupShowing && !splitPromptShowing &&
    !splitAskOpen && !aiCoachOpen && !feedbackOpen && !reminderAskOpen && !doneSheetOpen &&
    !previewUp && !workoutActive && !phasePopup;
  const measureRecommendation = useCallback(() => {
    if (!recommendationVisit || !canRecordImpression || previewCovers() || AppState.currentState !== 'active' || dashY.current > 24) return;
    recommendationCardRef.current?.measureInWindow((_x, y, width, height) => {
      if (screenFocusedRef.current && AppState.currentState === 'active' && dashY.current <= 24 &&
          width > 0 && height > 0 && y >= 0 && y + height <= windowHeight) {
        void recordRecommendationVisit(supabase, recommendationVisit, 'seen');
      }
    });
  }, [recommendationVisit, canRecordImpression, previewCovers, windowHeight, supabase]);
  // On focus, not from a "focused" value read here: that redraws the dashboard.
  useFocusEffect(useCallback(() => {
    if (!canRecordImpression || !recommendationVisit) return;
    const timer = setTimeout(measureRecommendation, 350);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') measureRecommendation();
    });
    return () => { clearTimeout(timer); sub.remove(); };
  }, [canRecordImpression, recommendationVisit, measureRecommendation]));
  const statsGridBox = useRef<{ y: number; height: number } | null>(null);
  // The box under today's session: the words go to Drona as a chat topic.
  const [tellText, setTellText] = useState('');
  // The mic writes what it hears into the box; it never sends. It shows while
  // the box is empty, and stays while a clip is in progress.
  const micReady = useMicAvailable();
  const [micBusy, setMicBusy] = useState(false);
  // The words as they talk. One line fits about 30 letters, so it shows the end.
  const tellDraft = useMicDraft(tellText, setTellText, { max: 300, tail: 30 });
  const sendTell = () => {
    if (tellDraft.drafting) return;
    const r = todaySuggestion.routine;
    const typed = tellText.trim();
    Keyboard.dismiss();
    track('today_tell_drona', { has_text: !!typed });
    setAiCoachTopic(todayEditTopic({ name: r?.name ?? null, exerciseCount: r?.routine_exercises?.length ?? 0 }, typed));
    setAiCoachInitialScreen('chat');
    setAiCoachSource('today_tell');
    setAiCoachOpen(true);
    setTellText('');
  };
  // The TODAY card's one small line: yoga for people who named it, and a sport while
  // the week's cardio goal is open. A session that has cardio in it needs no sport.
  const named = useNamedActivities(isGuestSession ? null : user?.id);
  const todayLine = (() => {
    const { kind } = todaySuggestion;
    if (!user?.id || isGuestSession || !named || (kind !== 'planned' && kind !== 'rest')) return null;
    const exercises: any[] = kind === 'rest' ? [] : (todaySuggestion.routine?.routine_exercises ?? []).map((re: any) => re?.exercises ?? {});
    const yoga = !!newWarmup(exercises, { on: true, yoga: true });
    const target = activityTargetsFrom(activeProgram)?.cardioTarget;
    const cardio = !!target && (kind === 'rest' || (named.cardio.length > 0 && !exercises.some((e) => e.muscle_group === 'Cardio')));
    if (!yoga && !cardio) return null;
    const userId = user.id;
    return (
      <WhenFocused>
        {(focused) => (
          <TodayLine
            userId={userId}
            rest={kind === 'rest'}
            yogaFits={yoga}
            namesYoga={named.yoga}
            cardioTarget={cardio ? target : null}
            sports={named.cardio}
            visible={focused && canRecordImpression}
            scrollY={dashY}
          />
        )}
      </WhenFocused>
    );
  })();

  // Calories still to eat today, or how far past the goal: "+910 kcal over",
  // the same words as the ring on the Nutrition screen.
  const kcalDiff = fuelTargets.kcal > 0 ? Math.round(fuelTargets.kcal - fuel.totals.kcal) : 0;
  const kcalOver = kcalDiff < 0;
  const kcalAmount = Math.abs(kcalDiff).toLocaleString(locale());
  const kcalWord = kcalOver ? tr('over') : tr('left||kcal');
  // The grid sits inside the sheet, so its y needs the sheet's y added.
  const sheetY = useRef(0);
  const showStatsGrid = useCallback(() => {
    const g = statsGridBox.current;
    // Room kept free at the bottom for the floating tab bar.
    const fits = !g || !dashViewH.current || g.y + g.height <= dashViewH.current - 110;
    // 200: room above the grid for the tip card.
    dashScrollRef.current?.scrollTo({ y: fits ? 0 : Math.max(0, g.y - 200), animated: false });
  }, []);
  const fuelTarget = useSpotlightTarget('fuel_tile', undefined, showStatsGrid);
  const readinessTarget = useSpotlightTarget('readiness_tile', undefined, showStatsGrid);
  // A guide we wrote on the server for this account (lib/spotlightServer.ts):
  // never over the session preview sheet, which has its own guide.
  useServerGuide('home', introReady);

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: C.background }]} edges={['top']}>
      <RouteParam name="today" onValue={setWidgetTap} />
      {/* The hero: a lighter surface behind the top of the screen. It stays
          put; the page's sheet (below) scrolls up over it. */}
      <LinearGradient
        pointerEvents="none"
        colors={C.hero}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 640 }}
      />
      {/* The greeting row stays at the top, on the hero colour. Everything
          else scrolls under it. */}
      {/* Header */}
      <View style={styles.header}>
        {/* The profile photo from the account (or the first letter), on the
            left. It opens the profile. */}
        <TouchableOpacity
          onPress={() => router.push('/(app)/profile')}
          style={styles.avatarWrap}
          activeOpacity={0.7}
          accessibilityRole="button"
          accessibilityLabel={isGuestSession ? tr('Open your profile') : tr('Open your profile, level {userLevel}', { userLevel })}
        >
          <View style={[styles.avatarBtn, { backgroundColor: C.muted, borderColor: C.border }]}>
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatarImg} />
            ) : (
              <Text style={[styles.avatarText, { color: C.foreground }]}>
                {userName.charAt(0).toUpperCase()}
              </Text>
            )}
          </View>
          {/* The level, as on Profile: a small badge in the tier colour. The bar
              to the next level lives on Profile only. */}
          {!isGuestSession ? (
            <View style={[styles.levelBadge, { backgroundColor: levelColor, borderColor: C.hero[0] }]}>
              <Text style={[styles.levelBadgeText, { color: levelColor === C.foreground ? C.background : '#0a0a0a' }]}>{userLevel}</Text>
            </View>
          ) : null}
        </TouchableOpacity>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.greeting, { color: C.textMuted }]}>{greeting}</Text>
          <Text style={[styles.userName, { color: C.foreground }]} numberOfLines={1}>{userName}</Text>
        </View>
        <View style={styles.headerRight}>
          {/* What Drona left for later: Later cards and finished builds. */}
          {!isGuestSession && user?.id ? (
            <InboxBell
              cardsWaiting={cardsWaiting}
              onPress={() => {
                track('drona_inbox_opened', { from: 'dashboard' });
                router.push({ pathname: '/(app)/from-drona', params: { from: 'dashboard' } } as any);
              }}
            />
          ) : null}
          {/* Goal & Plan entry (replaces the redundant Start button — a workout
              still starts from the center ▶ tab and the coach's Quick Workout).
              Leads to the coach-built program and this phase's targets. */}
          <View ref={goalTarget} collapsable={false}>
            <PressableScale
              style={[styles.roundBtn, { backgroundColor: C.primaryMuted }]}
              onPress={() => router.push('/goal-plan' as any)}
              accessibilityRole="button"
              accessibilityLabel={tr('Goal and plan')}
            >
              <Icon name="target" size={20} color={C.foreground} />
            </PressableScale>
          </View>
        </View>
      </View>

      {/* The scroll area keeps the sheet's round top corners, so the sheet is
          never cut flat under the greeting row. */}
      <GestureDetector gesture={dashTouch}>
      <View style={styles.scrollClip} collapsable={false}>
      <RNAnimated.ScrollView
        ref={dashScrollRef}
        onScroll={onDashScroll}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => { markDashMoving(); syncBodyHold(); }}
        onLayout={(e) => { dashViewH.current = e.nativeEvent.layout.height; }}
        showsVerticalScrollIndicator={false}
        // No bottom padding here: the room under the last card lives inside the
        // sheet (below), so the sheet's colour runs to the end. Padding here
        // was see-through and showed the hero colour as a band at the bottom.
        refreshControl={<OrbRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <RefreshOrb refreshing={refreshing} />
        <RNAnimated.View style={heroPin}>
        <Animated.View style={heroLift}>
        <HologramHold.Provider value={bodyHold}>
        {/* Today's suggestion (Element 2) — the coach's pick for today is the
            PRIMARY action, so it leads above the coach card (lead with the
            directive). Lime outline marks it as the primary action. */}
        <View style={{ paddingHorizontal: Spacing.xl, paddingTop: Spacing.md, paddingBottom: 28 }}>
          <View ref={todayTarget} collapsable={false}>
            <View ref={recommendationCardRef} collapsable={false}>
              <TodaySuggestionCard
                suggestion={todaySuggestion}
                onPress={() => handleTodayPress(true)}
                gender={bodyGender}
                line={todayLine}
                saveSplit={offerSplit && historySplit ? { days: historySplit.rotation.length, onPress: () => setSplitAskOpen(true) } : null}
              />
            </View>
          </View>

          {/* Tell Drona what to change today, in your own words. One round
              button: the mic while the box is empty (it writes what it hears
              into the box), the send arrow once there are words. With no mic
              on this build or plan, it is always the send arrow. */}
          <View ref={tellBoxRef} collapsable={false} style={[styles.tellBox, { backgroundColor: colorWithAlpha(C.foreground, 0.08) }]}>
            {/* DronaMark pads its canvas so the halo never clips; pull that
                padding back so the text sits a normal gap from the ring. */}
            <View style={styles.tellMark}>
              <DronaMark size={20} state="idle" />
            </View>
            {/* Our own one-line hint, not the TextInput's placeholder: on
                Android a single-line box still wraps its placeholder, which
                cut "today" in half under the first line. */}
            <View style={styles.tellField}>
              {!tellDraft.value && (
                <Text
                  numberOfLines={1}
                  // One line only: any bigger and it is cut on a 360 px phone.
                  maxFontSizeMultiplier={1}
                  accessible={false}
                  importantForAccessibility="no"
                  style={[styles.tellInput, styles.tellHint, { color: C.textMuted }]}
                >
                  {tr('Tell Drona what to change today')}
                </Text>
              )}
              <TextInput
                value={tellDraft.value}
                onChangeText={tellDraft.onChangeText}
                style={[styles.tellInput, { color: C.foreground }]}
                returnKeyType="send"
                onSubmitEditing={sendTell}
                onFocus={() => {
                  tellFocusedRef.current = true;
                  // Back to the top first: the keyboard lift measures the box,
                  // and a measure does not see the push that pins a scrolled page.
                  if (dashY.current > 0) dashScrollRef.current?.scrollTo({ y: 0, animated: false });
                }}
                onBlur={() => {
                  tellFocusedRef.current = false;
                  tellLift.value = withTiming(0, { duration: 180 });
                }}
                maxLength={300}
                accessibilityLabel={tr('Tell Drona what to change today')}
              />
            </View>
            {micReady && (micBusy || !tellText.trim()) ? (
              <View style={styles.tellBtn}>
                <MicButton
                  purpose="chat"
                  size={34}
                  fill={C.foreground}
                  onBusyChange={setMicBusy}
                  onLive={tellDraft.onLive}
                  onText={tellDraft.onText}
                />
              </View>
            ) : (
              <TouchableOpacity
                onPress={sendTell}
                activeOpacity={0.8}
                style={[styles.tellBtn, { backgroundColor: tellText.trim() ? C.accent : colorWithAlpha(C.foreground, 0.1) }]}
                accessibilityRole="button"
                accessibilityLabel={tellText.trim() ? tr('Send to Drona') : tr('Open the chat with Drona')}
              >
                <Icon name="arrow-up" size={16} color={tellText.trim() ? C.accentFg : C.foreground} />
              </TouchableOpacity>
            )}
          </View>
        </View>

        </HologramHold.Provider>
        </Animated.View>
        </RNAnimated.View>

        {/* The sheet: everything below today's session sits on the screen
            colour, with round top corners, and rises over the hero. */}
        {/* paddingBottom: room under the last card for the tab bar and the
            floating log button, in the sheet's own colour. */}
        <View
          style={[styles.sheet, { backgroundColor: C.background, paddingBottom: 100 + (showLogButton ? HOME_LOG_BUTTON_ROOM : 0) }]}
          onLayout={(e) => { sheetY.current = e.nativeEvent.layout.y; }}
        >

        {/* After "Do it later" on the paywall: the ChatGPT / Claude setup,
            until they open their AI from it or close the card. */}
        {!isGuestSession && user?.id ? (
          <ConnectNudgeCard
            containerStyle={{ paddingHorizontal: Spacing.xl, marginBottom: DASH_GAP }}
            userId={user.id}
            hasConnector={coachAccess.state === 'paid' || coachAccess.state === 'trialing' || coachAccess.connect === true}
          />
        ) : null}

        {/* First-week checklist: where food logging, the AI modes, the phases
            and the weight log live. Gone once done, hidden, or after 3 weeks.
            Switched off for now (START_GUIDE_ENABLED in lib/startGuide). */}
        {START_GUIDE_ENABLED && !isGuestSession && user?.id ? (
            <StartGuideCard
              containerStyle={{ paddingHorizontal: Spacing.xl, marginBottom: DASH_GAP }}
              supabase={supabase}
              userId={user.id}
              createdAtMs={user.createdAt ? new Date(user.createdAt).getTime() : null}
              workoutsLogged={workouts.length}
              onOpen={openStartStep}
            />
        ) : null}

        {/* The next phase, before it starts: built in the background for Pro
            (as a draft to review and save), announced for free. */}
        {!isGuestSession && activeProgram ? (
          <WhenFocused>{(screenFocused) => (
            <NextPhaseCard
              containerStyle={{ paddingHorizontal: Spacing.xl, marginBottom: DASH_GAP }}
              program={activeProgram}
              isPro={coachAccess.state === 'paid' || coachAccess.state === 'trialing'}
              accessKnown={coachAccess.state !== 'unknown'}
              onPopupWaiting={setNextPhasePopup}
              getToken={getToken}
              onReview={(seq) => router.push({ pathname: '/goal-plan', params: { build: 'phase', seq: String(seq), auto: '1' } } as any)}
              // The "ready" popup waits its turn: never over another popup,
              // the coach sheet or a live workout.
              popupAllowed={!stillOpenUp && !photoAskUp && !photoFirst && !introUp && !feedbackOpen && !reminderAskOpen && screenFocused && !splitPromptShowing && !workoutActive && !aiCoachOpen
                && !(popupCard && popupCard.status === 'pending' && !popupCard.deferred_at)}
              onUpgrade={() => router.push('/upgrade' as any)}
            />
          )}</WhenFocused>
        ) : null}


        {/* The three main places, each with today's number. One tile is both
            the door and the reading, so nothing is shown twice. */}
        <View
          style={styles.tileRow}
          // A direct child of the sheet: sheet y + layout.y is its scroll
          // position (showStatsGrid). Keep it that way, or measure instead.
          onLayout={(e) => { statsGridBox.current = { y: sheetY.current + e.nativeEvent.layout.y, height: e.nativeEvent.layout.height }; }}
        >
          <PressableScale
            haptic="tap"
            onPress={() => router.push('/(app)/routines' as any)}
            style={[styles.tile, { backgroundColor: C.card }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Workouts, {n} in the last 7 days', { n: weekWorkouts.length })}
          >
            <MainTile glyph="workouts" color={C.foreground} label={tr('Workouts')} value={String(weekWorkouts.length)} caption={tr('last 7 days')} />
          </PressableScale>

          <PressableScale
            ref={fuelTarget}
            haptic="tap"
            onPress={() => router.push('/nutrition' as any)}
            style={[styles.tile, { backgroundColor: C.card }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Nutrition, {kcalAmount} calories {kcalWord}', { kcalAmount, kcalWord })}
          >
            <MainTile
              glyph="nutrition" color={C.foreground} label={tr('Nutrition')}
              value={kcalOver ? `+${kcalAmount}` : kcalAmount} caption={`kcal ${kcalWord}${todayFuel ? tr(' · fuel day') : ''}`}
              progress={fuelTargets.kcal > 0 ? fuel.totals.kcal / fuelTargets.kcal : 0}
            />
          </PressableScale>

          <ReadinessCard
            targetRef={readinessTarget}
            tileStyle={[styles.tile, { backgroundColor: C.card }]}
            renderTile={(r) => (
              <MainTile
                glyph="recovery" color={C.foreground} label={tr('Recovery')}
                value={r.value} caption={r.caption}
                progress={r.score != null ? r.score / 100 : undefined}
              />
            )}
          />
        </View>

        {/* AI Coach Hero Card */}
        <View style={{ paddingHorizontal: Spacing.xl, marginBottom: DASH_GAP }}>
          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() => { setAiCoachTopic(undefined); setAiCoachInitialScreen('menu'); setAiCoachSource('hero_card'); setAiCoachOpen(true); }}
            style={[styles.aiCoachCard, { backgroundColor: C.card, borderColor: aiBorderColor }]}
          >
            <View style={styles.aiCoachRow}>
              {/* Drona's ring, still. Its box used to "breathe" (scale 1 to 1.06,
                  forever), and Android redrew this card and the whole window
                  on every frame, also under an open drawer (trace on a
                  OnePlus, 2026-12-19). No endless animation here. */}
              <View style={[styles.aiCoachIconWrap, { backgroundColor: C.muted }]}>
                <DronaMark size={24} state="idle" />
              </View>

              {/* Text */}
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: Spacing.sm }}>
                  <Text style={[styles.aiCoachTitle, { color: C.foreground }]}>Drona AI</Text>
                  <View style={[styles.newBadge, { backgroundColor: C.primaryMuted }]}>
                    <Text style={[styles.newBadgeText, { color: C.accentText }]}>{coachBadge}</Text>
                  </View>
                </View>
                <Text style={[styles.aiCoachSub, { color: C.textMuted }]}>
                  {tr('Your coach. Knows every rep, every PR.')}
                </Text>
              </View>

              {/* Arrow */}
              <View style={[styles.aiCoachArrow, { backgroundColor: C.muted }]}>
                <Icon name="chevron-right" size={14} color={C.textMuted} />
              </View>
            </View>

            {/* Quick action chips */}
            <View style={[styles.aiChipsRow, { borderTopColor: C.borderSubtle }]}>
              {([
                { icon: 'message-circle' as const, label: tr('Chat') },
                { icon: 'fast-forward' as const, label: tr('Quick workout') },
                { icon: 'activity' as const, label: tr('Full plan') },
              ]).map(({ icon, label }) => (
                // Not buttons: they say what Drona does. A tap anywhere on the
                // card opens Drona's menu, where each of these is a choice.
                <View key={label} style={styles.aiChip}>
                  <Icon name={icon} size={12} color={C.textMuted} />
                  <Text style={[styles.aiChipText, { color: C.textMuted }]}>{label}</Text>
                </View>
              ))}
            </View>
          </TouchableOpacity>
        </View>

        {/* Steps today and cardio this week vs the phase's movement goals.
            Renders nothing unless the current phase has one. */}
        {!isGuestSession && <ActivityGoalsCard />}

        {/* Proactive insights — "Coach noticed" */}
        <InsightsStrip
          insights={insights}
          onAsk={(insight) => {
            track('insight_tapped', { insight_kind: insight.id.split(':')[0], priority: insight.priority });
            setAiCoachTopic(insightTopic(insight));
            setAiCoachInitialScreen('chat');
            setAiCoachSource('insight');
            setAiCoachOpen(true);
          }}
        />

        {/* Milestone upsell (paywall v3): free users only, rides a victory
            insight, self-gates to once a week. See MilestoneUpsellCard. */}
        <MilestoneUpsellCard insights={insights} />

        {/* Recent Workouts */}
        <View style={styles.section}>
          <Animated.View
            entering={FadeInDown.delay(200).duration(400)}
            style={[styles.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
          >

            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Icon name="clock" size={14} color={C.textSecondary} />
                <Text style={[styles.sectionTitle, { color: C.foreground }]}>{tr('Recent workouts')}</Text>
              </View>
              {workouts.length > 0 && (
                <TouchableOpacity
                  onPress={() => router.push('/(app)/history')}
                  style={[styles.viewAllBtn, { backgroundColor: C.primaryMuted }]}
                  activeOpacity={0.7}
                  hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                  accessibilityRole="button"
                  accessibilityLabel={tr('View all workouts')}
                >
                  <Icon name="chevron-right" size={12} color={C.accentText} />
                </TouchableOpacity>
              )}
            </View>

            {loading ? (
              <View style={{ gap: 12 }}>
                {[1, 2, 3].map(i => (
                  <View key={i} style={[styles.skeleton, { backgroundColor: C.glowBg }]} />
                ))}
              </View>
            ) : recentWorkouts.length === 0 ? (
              <View style={styles.emptyState}>
                <View style={[styles.emptyIcon, { backgroundColor: C.glowBg }]}>
                  <Icon name="activity" size={22} color={C.textDim} />
                </View>
                <Text style={[styles.emptyTitle, { color: C.textMuted }]}>{tr('No workouts yet')}</Text>
                <Text style={[styles.emptySub, { color: C.textDim }]}>
                  {tr('Complete your first session to see it here')}
                </Text>
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                {recentWorkouts.map((w, idx) => {
                  const prs = workoutPRs[w.id] || [];
                  const isExpanded = expandedId === w.id;
                  const delta = volumeDeltas[w.id];

                    // Sets by exercise, in session order. The raw set rows carry
                    // metric_type + every axis field, so the pill reads correctly for
                    // duration/distance/bodyweight work (not a hardcoded weight×reps).
                    const grouped = groupSetsByExercise((w.sets || []) as any[]);

                    return (
                      <Animated.View
                        key={w.id}
                        entering={FadeInDown.delay(idx * 50).duration(300)}
                      >
                        <TouchableOpacity
                          activeOpacity={0.7}
                          onPress={() => setExpandedId(isExpanded ? null : w.id)}
                          style={[
                            styles.workoutItem,
                            {
                              backgroundColor: C.glowBg,
                              borderColor: isExpanded ? C.primaryBorder : C.borderSubtle,
                            },
                          ]}
                        >
                          <MuscleThumb
                            groups={(w.sets || []).map((s: any) => s.exercises?.muscle_group)}
                            gender={bodyGender}
                          />
                          <View style={{ flex: 1 }}>
                            <View style={styles.workoutNameRow}>
                              <Text style={[styles.workoutName, { color: C.foreground }]} numberOfLines={1}>
                                {w.name}
                              </Text>
                              {prs.length > 0 && (
                                <View style={[styles.prBadge, { backgroundColor: C.primary }]}>
                                  <Icon name="award" size={9} color={C.primaryFg} />
                                  <Text style={[styles.prBadgeText, { color: C.primaryFg }]}>
                                    PR{prs.length > 1 ? ` ×${prs.length}` : ''}
                                  </Text>
                                </View>
                              )}
                            </View>
                            <Text style={[styles.workoutDate, { color: C.textMuted }]}>{formatDate(w.started_at)}</Text>
                            {/* Closed, the card says only how many exercises. Open it for the sets. */}
                            {grouped.length > 0 && (
                              <Text style={[styles.workoutCount, { color: C.textSecondary }]}>
                                {grouped.length} {grouped.length === 1 ? tr('exercise') : tr('exercises')}
                              </Text>
                            )}
                          </View>
                          {/* Right side: the time on top; volume, its change and the open
                              arrow under them. Each icon sits in one fixed box, so they line up. */}
                          <View style={styles.workoutSide}>
                            <View style={styles.workoutStat}>
                              <View style={styles.workoutStatIcon}><Icon name="clock" size={12} color={C.mutedFg} /></View>
                              <Text style={[styles.workoutDuration, { color: C.mutedFg }]}>
                                {w.duration_seconds ? formatDuration(w.duration_seconds) : '-'}
                              </Text>
                            </View>
                            <View style={styles.workoutSideFoot}>
                              {/* Room for two lines always, so every card is the same height. */}
                              <View style={styles.workoutStats}>
                                {w.total_volume_kg ? (
                                  <View style={styles.workoutStat}>
                                    <View style={styles.workoutStatIcon}><Icon name="dumbbell" size={12} color={C.mutedFg} /></View>
                                    <Text style={[styles.workoutDuration, { color: C.mutedFg }]}>
                                      {abbreviateNumber(weightIn(w.total_volume_kg, units.lift))} {units.lift}
                                    </Text>
                                  </View>
                                ) : null}
                                {delta !== undefined && Math.round(delta) !== 0 && (
                                  <View style={styles.workoutStat}>
                                    <View style={styles.workoutStatIcon}>
                                      {/* A flat shape: one size up, so it looks as big as the other two. */}
                                      <Icon
                                        name={delta > 0 ? 'trending-up' : 'trending-down'}
                                        size={14}
                                        color={delta > 0 ? C.successText : C.dangerText}
                                      />
                                    </View>
                                    <Text style={[
                                      styles.deltaText,
                                      { color: delta > 0 ? C.successText : C.dangerText },
                                    ]}>
                                      {delta > 0 ? '+' : ''}{Math.round(weightIn(delta, units.lift))} {units.lift}
                                    </Text>
                                  </View>
                                )}
                              </View>
                              <Icon
                                name={isExpanded ? 'chevron-up' : 'chevron-down'}
                                size={16}
                                color={C.foreground}
                                style={{ alignSelf: 'flex-end' }}
                              />
                            </View>
                          </View>
                        </TouchableOpacity>

                        {isExpanded && (
                          <Animated.View
                            entering={FadeInDown.duration(180)}
                            style={[styles.expandedWrap, { backgroundColor: C.muted, borderColor: C.borderSubtle }]}
                          >
                            {grouped.length === 0 ? (
                              <Text style={[styles.expandedEmpty, { color: C.textMuted }]}>
                                {tr('No set data recorded for this workout')}
                              </Text>
                            ) : (
                              grouped.map((g, gi) => {
                                const isPR = prs.includes(g.name);
                                return (
                                  <View
                                    key={gi}
                                    style={[
                                      styles.expandedExercise,
                                      gi > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.borderSubtle },
                                    ]}
                                  >
                                    <View style={styles.expandedExHeader}>
                                      <Text style={[styles.expandedExName, { color: C.foreground }]}>
                                        {g.name}
                                      </Text>
                                      {isPR && (
                                        <View style={[styles.prBadgeSm, { backgroundColor: C.primary }]}>
                                          <Icon name="award" size={8} color={C.primaryFg} />
                                          <Text style={[styles.prBadgeTextSm, { color: C.primaryFg }]}>PR</Text>
                                        </View>
                                      )}
                                      <Text style={[styles.expandedExCount, { color: C.textDim }]}>
                                        {g.sets.length} {g.sets.length === 1 ? tr('set') : tr('sets')}
                                      </Text>
                                    </View>
                                    <View style={styles.expandedSets}>
                                      {g.sets.map((s, si) => (
                                        <View
                                          key={si}
                                          style={[
                                            styles.expandedSet,
                                            { backgroundColor: C.card, borderColor: C.borderSubtle },
                                            !s.completed && { opacity: 0.5 },
                                          ]}
                                        >
                                          <Text style={[styles.expandedSetText, { color: C.textSecondary }]}>
                                            {setLabel(metricTypeOf({ metric_type: g.metricType }), s, units)}
                                          </Text>
                                        </View>
                                      ))}
                                    </View>
                                  </View>
                                );
                              })
                            )}
                          </Animated.View>
                        )}
                      </Animated.View>
                    );
                })}
              </View>
            )}
          </Animated.View>
        </View>
        </View>
      </RNAnimated.ScrollView>
      </View>
      </GestureDetector>

      {/* Log food from home: opens Drona's food box on Nutrition. Out of the
          way while a popup, the coach or a live workout (its mini bar sits
          here) has the screen. */}
      {showLogButton ? (
        <HomeLogButton
          targetRef={logTarget}
          hidden={popupShowing || stillOpenUp || photoAskUp || splitPromptShowing || aiCoachOpen || workoutActive}
          onLog={() => router.push({ pathname: '/nutrition', params: { focus: 'ai' } })}
        />
      ) : null}

      <DoneTodaySheet
        visible={doneSheetOpen && todaySuggestion.kind === 'complete'}
        workout={(todaySuggestion.completedWorkout as DoneWorkout | undefined) ?? null}
        gender={doneSheetGender}
        upNext={upNext}
        onClose={closeDoneSheet}
        onUpNextPress={handleUpNextPress}
        activityToday={todayActivity}
        onActivityPress={openActivityFromDone}
      />

      {/* Save the split from history as routines: the one place they are written. */}
      <ThemedAlert
        visible={splitAskOpen && !!historySplit}
        icon="layers"
        title={tr('Save your split as routines?')}
        message={historySplit
          ? tr('Your sessions follow a split. Each day becomes a routine with the exercises you repeat on it, and Today follows them.\n\n{join}', { join: historySplit.rotation
            .map((d) => `${d.name} · ${tr('{n} exercises', { n: d.workout.exercises.length })}`).join('\n') })
          : undefined}
        buttons={[
          { text: tr('Not now'), onPress: handleDismissSplit },
          { text: historySplit && historySplit.rotation.length === 1 ? tr('Save routine') : tr('Save {n} routines', { n: historySplit?.rotation.length ?? '' }), style: 'primary', onPress: () => { void handleSaveSplit(); } },
        ]}
        onClose={() => setSplitAskOpen(false)}
      />

      {/* Session preview — the shared routine-detail sheet, opened from the
          "today" card. Start the session, or ask Drona about it. Editing lives
          in the Routines tab (where the editor is), so no Edit action here. */}
      <TodayPreview
        ref={preview}
        warm={warmPreview}
        onClose={() => { previewRecommendation.current = null; }}
        onStart={(r, swaps) => {
          const visit = previewRecommendation.current;
          previewRecommendation.current = null;
          startSession(r, swaps, 'today_card', visit);
        }}
        onAskCoach={askCoachAboutRoutine}
        onUpChange={setPreviewUp}
        activityToday={todayActivity}
        onActivityPress={openActivityFromPreview}
      />

      <WhenFocused>{(screenFocused) => (
      <WorkoutReminderAsk
        ready={screenFocused && !isGuestSession && todaySuggestion.kind !== 'preparing'
          && !popupShowing && !splitPromptShowing && !splitAskOpen && !aiCoachOpen && !feedbackOpen
          && !doneSheetOpen && !previewUp && !workoutActive && !phasePopup}
        popup={popupShowing || splitPromptShowing || splitAskOpen || phasePopup}
        covered={previewCovers}
        onVisibleChange={setReminderAskOpen}
      />
      )}</WhenFocused>

      {/* "How is Overload for you?", on the days lib/feedbackAsk.ts picks. */}
      <WhenFocused>{(screenFocused) => (
      <FeedbackAsk
        ready={screenFocused && !isGuestSession && todaySuggestion.kind !== 'preparing'
          && !popupShowing && !splitPromptShowing && !splitAskOpen && !aiCoachOpen
          && !doneSheetOpen && !previewUp && !workoutActive && !phasePopup}
        popup={popupShowing || splitPromptShowing || splitAskOpen || phasePopup || reminderAskOpen}
        covered={previewCovers}
        onVisibleChange={setFeedbackOpen}
      />
      )}</WhenFocused>

      {/* "Your program is ready, now let's build week one" */}
      <WhenFocused>{(screenFocused) => (
      <BuildSplitPrompt
        ready={splitState != null && screenFocused && !stillOpenUp && !photoAskUp && !photoFirst && !introUp && !feedbackOpen && !reminderAskOpen}
        onboardingDone={!!splitState?.done}
        isGuest={isGuestSession || !user?.id}
        // Connect has no Drona in the app, so he offers no build there.
        hasProgram={!!splitState?.hasProgram && !coachAccess.aiBlocked}
        phaseRoutineCount={splitState?.count ?? null}
        hasDraft={!!splitState?.hasDraft}
        phaseId={splitState?.phaseId ?? null}
        onBuild={() => router.push({ pathname: '/goal-plan', params: { build: 'phase', auto: '1' } } as any)}
        onSignIn={() => router.push('/(auth)')}
        onVisibleChange={setSplitPromptShowing}
      />
      )}</WhenFocused>

      {/* Drona's card for the week, as a popup (every kind; owner's call
          2026-09-18). Never over BuildSplitPrompt, never mid-workout, and not
          once the user has said Later. */}
      <WhenFocused>{(screenFocused) => (screenFocused && popupShowing && !feedbackOpen && !reminderAskOpen && !photoAskUp && popupCard ? (
          <DronaCardPopup
            card={popupCard}
            onAct={handleCardAct}
            onDismiss={handleCardDismiss}
            onUndo={handleCardUndo}
            onLater={handleCardLater}
          />
        ) : null)}</WhenFocused>

      {/* A session of the plan from an earlier day: do it today, or replan the
          week. It takes its turn behind every other popup; once up, they wait. */}
      {openFromBefore && user?.id ? (
        <WhenFocused>{(screenFocused) => (
          <StillOpenCard
            userId={user.id}
            open={openFromBefore.open}
            name={openFromBefore.name}
            today={suggestionDay}
            focused={screenFocused}
            allowed={!loading && !introUp && !photoAskUp && !photoFirst && !popupShowing && !nextPhasePopup && !splitPromptShowing && !splitAskOpen
              && !feedbackOpen && !reminderAskOpen && !doneSheetOpen && !previewUp && !workoutActive && !aiCoachOpen && !resumeAsking}
            waiting={stillOpenShown}
            onNotShown={() => {
              if (!pushAwaitsCard.current) return;
              pushAwaitsCard.current = false;
              handleTodayPress();
            }}
            onWaiting={setStillOpenWaiting}
            onUp={setStillOpenUp}
            onToday={() => handleTodayPress()}
            onReplan={() => {
              setAiCoachTopic(replanTopic(openFromBefore.open, openFromBefore.name, openFromBefore.routine.routine_exercises?.length ?? 0, suggestionDay));
              setAiCoachInitialScreen('chat');
              setAiCoachSource('still_open');
              setAiCoachOpen(true);
            }}
          />
        )}</WhenFocused>
      ) : null}

      {/* The before photo (everyone once, and each new plan), or four weeks since the last photo.
          Right after the dashboard guide it goes first and the others wait. On any other
          visit it is behind every other popup, and never on a visit that had one. */}
      <WhenFocused>{(screenFocused) => (
        <PhotoAsk
          // Only a saved plan with its workouts built has started.
          program={activeProgram && splitState?.hasProgram && splitState.count !== 0 ? { id: activeProgram.id, startDate: activeProgram.start_date } : null}
          focused={screenFocused}
          ready={screenFocused && !loading && splitState != null && todaySuggestion.kind !== 'preparing'
            && !popupShowing && !splitPromptShowing && !splitAskOpen && !aiCoachOpen && !feedbackOpen && !reminderAskOpen
            && !introUp && !doneSheetOpen && !previewUp && !workoutActive && !resumeAsking
            // Those two only wait while the photo ask goes first.
            && (photoFirst || (!nextPhasePopup && !stillOpenWaiting))}
          first={photoFirst}
          onFirstDone={photoFirstDone}
          popup={popupShowing || splitPromptShowing || splitAskOpen || nextPhasePopup || stillOpenWaiting || feedbackOpen || reminderAskOpen}
          covered={previewCovers}
          onUp={setPhotoAskUp}
        />
      )}</WhenFocused>

      {/* AI Coach Modal */}
      <AICoachModal
        visible={aiCoachOpen}
        onClose={() => setAiCoachOpen(false)}
        source={aiCoachSource}
        initialScreen={aiCoachInitialScreen}
        initialTopic={aiCoachTopic}
        onRoutineCreated={() => {}}
      />
    </SafeAreaView>
  );
}

/** How long the photo ask may keep its first turn after the guide without showing. */
const PHOTO_FIRST_MAX_MS = 20_000;

// Three tiles share the row, so on a 360 px phone each has about 65 px for its
// words. The phone's big text setting may grow them this much before they cut.
const TILE_FONT_SCALE = 1.15;

/** One main tile: a solid glyph, the place's name, today's number. */
function MainTile({ glyph, color, label, value, caption, progress }: {
  glyph: SolidGlyphName; color: string; label: string; value: string; caption: string; progress?: number;
}) {
  const { C } = useTheme();
  const fill = progress == null ? null : Math.max(0, Math.min(1, progress));
  return (
    <>
      <View style={[styles.tileGlyph, { backgroundColor: colorWithAlpha(color, 0.1) }]}>
        <SolidGlyph name={glyph} size={22} color={color} />
      </View>
      <Text style={[styles.tileLabel, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={TILE_FONT_SCALE}>{label}</Text>
      <Text style={[styles.tileValue, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      <Text style={[styles.tileCaption, { color: C.textDim }]} numberOfLines={1} maxFontSizeMultiplier={TILE_FONT_SCALE}>{caption}</Text>
      <View style={[styles.tileTrack, { backgroundColor: fill == null ? 'transparent' : colorWithAlpha(color, 0.18) }]}>
        {fill != null ? <View style={{ width: `${fill * 100}%`, height: 4, borderRadius: 2, backgroundColor: color }} /> : null}
      </View>
    </>
  );
}

// One gap between every block on the dashboard sheet, so the page has one even rhythm.
const DASH_GAP = Spacing.xxl;

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollClip: { flex: 1, borderTopLeftRadius: 36, borderTopRightRadius: 36, overflow: 'hidden' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.xl,
    // xl (not lg): the week calendar that used to sit between the header and the
    // TODAY card is gone, so the header itself owns the standard section gap.
    paddingBottom: Spacing.xl,
  },
  greeting: { fontSize: FontSize.md, marginBottom: 2 },
  userName: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, letterSpacing: -0.5 },
  sheet: { borderTopLeftRadius: 36, borderTopRightRadius: 36, paddingTop: 28, minHeight: 600 },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 0 },
  roundBtn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarBtn: {
    width: 52, height: 52, borderRadius: 26,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1,
    overflow: 'hidden',
    flexShrink: 0,
  },
  avatarWrap: { position: 'relative', flexShrink: 0 },
  avatarImg: { width: 52, height: 52 },
  // Same badge as Profile's: bottom right of the photo, the tier colour.
  levelBadge: {
    position: 'absolute', bottom: -4, right: -4,
    minWidth: 20, height: 20, paddingHorizontal: 5,
    borderRadius: 10, borderWidth: 2,
    alignItems: 'center', justifyContent: 'center',
  },
  levelBadgeText: { fontSize: 10, fontWeight: FontWeight.black },
  avatarText: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  // Calendar
  // Stats
  statsGrid: {
    paddingHorizontal: Spacing.xl,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    marginBottom: DASH_GAP,
  },
  tileRow: { flexDirection: 'row', gap: Spacing.md, paddingHorizontal: Spacing.xl, marginBottom: DASH_GAP },
  tile: { flex: 1, borderRadius: 28, padding: Spacing.lg, gap: 2 },
  tileGlyph: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  tileLabel: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  tileValue: { fontSize: 26, lineHeight: 30, fontFamily: FontFamily.display, letterSpacing: -0.5 },
  tileCaption: { fontSize: FontSize.xs },
  tileTrack: { height: 4, borderRadius: 2, marginTop: 10, overflow: 'hidden' },
  tellBox: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 52, borderRadius: 26, paddingLeft: 16, paddingRight: 6, marginTop: 24 },
  tellMark: { marginHorizontal: -7 },
  tellField: { flex: 1, justifyContent: 'center' },
  // No padding on either side: Android's text box adds its own by default,
  // which pushed the words right of where the hint starts.
  tellInput: { fontSize: FontSize.base, paddingVertical: 0, paddingHorizontal: 0 },
  tellHint: { position: 'absolute', left: 0, right: 0 },
  tellBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  statCard: {
    width: '47%',
    borderRadius: 28,
    borderWidth: 0,
    padding: Spacing.lg,
    gap: 4,
    overflow: 'hidden',
  },
  statIconChip: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  cardGlow: {
    position: 'absolute',
    top: -20,
    left: -20,
    width: 80,
    height: 80,
    borderRadius: 40,
  },
  statHeader: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  statLabel: { fontSize: FontSize.md, fontWeight: FontWeight.semibold },
  statValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  statValue: { fontSize: 24, fontWeight: FontWeight.black, letterSpacing: -0.5 },
  statSuffix: { fontSize: 10, fontWeight: FontWeight.medium },
  statSub: { fontSize: 10, marginTop: 2 },
  statCaption: { fontSize: 11 },
  // Section
  section: { paddingHorizontal: Spacing.xl },
  card: {
    borderRadius: 28,
    borderWidth: 0,
    padding: Spacing.xl,
    overflow: 'hidden',
  },
  recentGlow: {
    position: 'absolute',
    top: -40,
    left: -40,
    width: 120,
    height: 120,
    borderRadius: 60,
    opacity: 0.04,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: Spacing.lg,
  },
  sectionTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  viewAllBtn: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  // Skeleton
  skeleton: { height: 64, borderRadius: Radius.md },
  // Empty state
  emptyState: { alignItems: 'center', paddingVertical: Spacing.xxxl },
  emptyIcon: { width: 56, height: 56, borderRadius: Radius.lg, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  emptyTitle: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  emptySub: { fontSize: FontSize.sm, marginTop: 4, textAlign: 'center' },
  // Workout items
  workoutItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    padding: 14,
    borderRadius: Radius.md,
    borderWidth: 1,
  },
  workoutName: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  workoutDate: { fontSize: FontSize.sm, marginTop: 2 },
  workoutDuration: { fontSize: FontSize.sm },
  workoutCount: { fontSize: FontSize.sm, marginTop: 8 },
  workoutSide: { alignSelf: 'stretch', justifyContent: 'space-between', gap: 20 },
  workoutSideFoot: { gap: 8 },
  workoutStats: { gap: 4, minHeight: 40, justifyContent: 'flex-end' },
  workoutStatIcon: { width: 14, alignItems: 'center' },
  workoutStat: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  // PR badge
  workoutNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
  prBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: Colors.primary,
  },
  prBadgeText: {
    fontSize: 9,
    fontWeight: FontWeight.black,
    color: Colors.primaryFg,
    letterSpacing: 0.4,
  },
  prBadgeSm: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 99,
    backgroundColor: Colors.primary,
  },
  prBadgeTextSm: {
    fontSize: 8,
    fontWeight: FontWeight.black,
    color: Colors.primaryFg,
    letterSpacing: 0.4,
  },
  // Volume delta vs previous same-routine workout
  deltaText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  // Expanded workout detail
  expandedWrap: {
    marginTop: 6,
    marginHorizontal: 4,
    padding: 12,
    borderRadius: Radius.md,
    borderWidth: 1,
    gap: 10,
  },
  expandedEmpty: { fontSize: 11, fontStyle: 'italic', textAlign: 'center', paddingVertical: 8 },
  expandedExercise: { paddingTop: 8, gap: 6 },
  expandedExHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  expandedExName: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold, flexShrink: 1 },
  expandedExCount: { fontSize: 10, marginLeft: 'auto' },
  expandedSets: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  expandedSet: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  expandedSetText: { fontSize: 11, fontWeight: FontWeight.medium },
  // Nutrition card (diet entry point) — protein bar under the calories ring
  // AI Coach hero card
  aiCoachCard: {
    borderRadius: 28,
    borderWidth: 0,
    padding: Spacing.xl,
    overflow: 'hidden',
    position: 'relative',
  },
  aiCoachRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.lg,
  },
  aiCoachIconWrap: {
    width: 48,
    height: 48,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  aiCoachTitle: {
    fontSize: FontSize.base,
    fontWeight: FontWeight.bold,
  },
  newBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  newBadgeText: {
    fontSize: 8,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.6,
  },
  aiCoachSub: {
    fontSize: FontSize.sm,
    lineHeight: 20,
    marginTop: Spacing.xs,
  },
  aiCoachArrow: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  // The three things Drona does, under a thin line, so the card reads as a
  // head and a foot instead of one packed block.
  aiChipsRow: {
    flexDirection: 'row',
    gap: Spacing.xl,
    marginTop: Spacing.lg,
    paddingTop: Spacing.lg,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  aiChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  aiChipText: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
  },
});

// Memoised: the router redraws every tab screen on each switch (its route
// wrapper re-renders when the focused path changes). The screen takes no
// props that change, so that redraw is skipped; its own state still redraws it.
export default memo(DashboardScreen);
