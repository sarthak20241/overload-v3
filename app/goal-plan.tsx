/**
 * Goal & Plan (.planning/phase-metrics/SPEC.md, sections 8 and 9).
 *
 * Root-level full-screen route, reached from the dashboard "Goal" pill, the
 * coach menu, and the deep link overload://goal-plan. One flat page, top to
 * bottom: the program name and where you are, the hero metric with its
 * chart and one status sentence, the current phase card (the only card; it
 * opens the phase screen, app/goal-plan-phase.tsx), three plan rows (Train /
 * Eat / Recover, each with its status, each opening that pillar's screen,
 * app/goal-plan-pillar.tsx), this week's focus in one sentence, and one lime
 * button: build the phase's workouts when there are none, else adjust with
 * Drona. Rare actions (end the program, From Drona) sit behind the header's
 * menu. Skeleton while loading, pull to refresh, a short stagger on first
 * render (components/program/finish.tsx).
 *
 * A program built before phase metrics has no hero: the top shows today's
 * weight against the target when there is one, and the rows carry the plan
 * text only. Nothing here needs the metrics tables to exist.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { track } from '@/lib/analytics';
import { readPlanChatParams } from '@/lib/coachAppAction';
import { View, Text, Pressable, ScrollView, StyleSheet, Alert, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { useTheme } from '@/hooks/useTheme';
import { readCardHistory } from '@/lib/dronaCard';
import { waitingCount } from '@/lib/dronaInbox';
import { useSupabaseClient } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useUnits } from '@/hooks/useBasicInfo';
import { metricValueIn, programInUnits } from '@/lib/programUnits';
import { weightIn } from '@/lib/unitPrefs';
import { haptics } from '@/lib/haptics';
import {
  loadActiveProgram,
  peekActiveProgram,
  phaseFor,
  endActiveProgram,
  logMetricValue,
  daysBetweenISO,
  todayLocalISO,
  type ActiveProgram,
  type ActiveProgramPhaseRow,
} from '@/lib/programData';
import {
  chartKindOf, formatMetricValue, heroCapsLabel, heroOf, heroStatusLine, isWeeklyKind, jobFraction,
  phaseProgress,
} from '@/lib/phaseMetrics';
import { loadMetricSeries, type MetricSeries } from '@/lib/phaseMetricSeries';
import { useServerGuide, useSpotlightTarget, useSpotlightTour } from '@/components/spotlight/SpotlightProvider';
import { CHART_HEIGHT, MetricBarsChart, MetricLineChart } from '@/components/program/PhaseMetricChart';
import { MetricLogSheet } from '@/components/program/MetricLogSheet';
import { PlanRows } from '@/components/program/PlanRows';
import { AboutGoalSheet } from '@/components/program/AboutGoalSheet';
import { ChevronLeftIcon, ChevronRightIcon, SparkleIcon } from '@/components/program/LineIcons';
import { loadLiveReadings, peekLiveReadings, prefetchPillars } from '@/lib/pillarData';
import { goalFocus, goalText, type LiveReadings } from '@/lib/phaseMetricHeadline';
import { DotLine, FOOTER_H, FooterAction, LoadFailed, ScreenSkeleton, SectionLabel, Stagger, S, T, useGoalPalette } from '@/components/program/finish';
import { useToast } from '@/components/ui/Toast';
import { AICoachModal } from '@/components/ai/AICoachModal';
import { phaseBuildSeed, type PhaseBuildSeed } from '@/lib/phaseBuild';
import { onPhaseDraftChange, readPhaseDraft } from '@/lib/phaseDraft';
import { Colors, Radius, FontWeight, Spacing } from '@/constants/theme';
import { ProgressPhotosCard } from '@/components/progress/ProgressPhotosCard';
import { OrbRefreshControl, RefreshOrb } from '@/components/ui/OrbRefresh';
import { SignupTour } from '@/components/onboarding/SignupTour';
import { phaseLineFor } from '@/lib/signupTour';
import { clearPhaseOwed, markOwedBuildSent } from '@/lib/phaseOwed';
import { isSignupBuildVisit, onSignupBuild, type SignupBuildState } from '@/lib/signupBuild';
import { locale, tr } from '@/lib/i18n';

function fmtShortISO(iso: string): string {
  const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
  return new Date(y, m - 1, d).toLocaleDateString(locale('en-US'), { month: 'short', day: 'numeric' });
}

function addDaysISO(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(y, m - 1, d + delta);
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${dt.getFullYear()}-${mm}-${dd}`;
}

/** The Goal screen's line chart, 7pt shorter than the default so the page fits above the button. */
const GOAL_CHART_HEIGHT = CHART_HEIGHT - 7;

// Set when the sign-up tour ends, so a remount that still carries ?tour=1
// (before the param is cleared) never plays it a second time this launch.
// It is never reset, so a second account made in the same launch (sign out,
// sign up again) gets no tour; a fresh launch shows it again.
let tourPlayed = false;

export default function GoalPlanScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // ?build=phase arrives from the dashboard prompt and from sign-up, to build
  // phase 1. It fires once, after the program loads. &seq=N builds that phase
  // instead (the next-phase card). &auto=1 skips the plan form and builds at
  // once; a draft waiting for the phase opens first either way.
  // &then=home (sign-up only, after the paywall): when the sheet closes, go on
  // to the dashboard.
  // &tour=1 (sign-up only): the film tour plays on top while the build runs
  // underneath, so the wait for phase 1 is the tour (components/onboarding/SignupTour).
  // ?drona=chat&ask=...&fresh=1 arrives from Drona's plan chat card in plain
  // chat (lib/coachAppAction.ts planChatRoute): the same program chat, the
  // user's request typed and unsent; fresh starts a new goal.
  const { build: buildParam, seq: seqParam, auto: autoParam, then: thenParam, drona: dronaParam, kcal: kcalParam, tour: tourParam, ask: askParam, fresh: freshParam } =
    useLocalSearchParams<{ build?: string; seq?: string; auto?: string; then?: string; drona?: string; kcal?: string; tour?: string; ask?: string; fresh?: string }>();
  const [tourOn, setTourOn] = useState(tourParam === '1' && !tourPlayed);
  // Sign-up's visit, read once: the tour param is cleared when the tour ends.
  // Its build sheet has no way into the coach menu (lib/signupBuild.ts).
  const [signupVisit] = useState(() => isSignupBuildVisit({ then: thenParam, tour: tourParam }));
  // Where the phase 1 build under the tour stands, for the tour's status line.
  const [signupBuildState, setSignupBuildState] = useState<SignupBuildState>(null);
  useEffect(() => (signupVisit ? onSignupBuild(setSignupBuildState) : undefined), [signupVisit]);
  // Read by continueHome below, which must not cut the tour short.
  const tourOnRef = useRef(tourOn);
  tourOnRef.current = tourOn;
  const autoBuildFired = useRef(false);
  const [handoffDone, setHandoffDone] = useState(false);
  // ?drona=calories&kcal=N arrives from the goal sheet's "Change my whole plan
  // with Drona": open the program chat once, the request typed and unsent.
  const [programDraft, setProgramDraft] = useState<string | undefined>(undefined);
  // A new goal from Drona's card: the chat opens as a new program, not as a
  // change to the running one (that one stays until the new one is applied).
  const [programFresh, setProgramFresh] = useState(false);
  const dronaFired = useRef(false);
  const { C } = useTheme();
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const clerkId = user?.id ?? null;
  const { width: winW } = useWindowDimensions();
  const toast = useToast();

  // Paint at once from the screen cache when another screen (or the last
  // visit) already read the program; the focus load refreshes it behind.
  // `stored` is the plan as saved (kg, km); the screen shows `program`, in the person's units.
  const [stored, setProgram] = useState<ActiveProgram | null>(() => peekActiveProgram(clerkId) ?? null);
  const units = useUnits();
  const program = useMemo(() => programInUnits(stored, units), [stored, units]);
  const [loading, setLoading] = useState(() => peekActiveProgram(clerkId) === undefined);
  const [refreshing, setRefreshing] = useState(false);
  const loadSeq = useRef(0);
  const viewedRef = useRef(false);
  // Bumped on every focus, so the small reads below (weight, readiness)
  // follow a value logged on another screen.
  const [focusTick, setFocusTick] = useState(0);
  // Bumped after a log is saved here, so the chart refetches even when the
  // logged value equals the last one (the keys below would not move).
  const [seriesTick, setSeriesTick] = useState(0);
  // The hero metric's readings for the chart, keyed by metric id.
  const [series, setSeries] = useState<{ id: string; data: MetricSeries } | null>(null);
  // Today's weight, for a program with no hero metric.
  const [weightKg, setWeightKg] = useState<number | null>(null);
  // Today's readiness, for a Recover row with no sleep metric.
  const [readinessToday, setReadinessToday] = useState<number | null>(null);
  const [live, setLive] = useState<LiveReadings | null>(() => peekLiveReadings(clerkId));
  const [loadFailed, setLoadFailed] = useState(false);
  const [logOpen, setLogOpen] = useState(false);
  const [logging, setLogging] = useState(false);
  const [coachOpen, setCoachOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  // First-visit hint on the phase card. Never on the sign-up visit (the film
  // and the build own that one), so it shows the first time the user comes back.
  const phaseTarget = useSpotlightTarget('phase_card');
  // A dashboard build handoff (build=phase) holds it only until that build
  // has run; its coach sheet is covered by !coachOpen. The sign-up visit
  // (film tour) never gets it.
  const phaseHintReady = !loading && !!program && !tourOn && tourParam !== '1'
    && !(buildParam === 'phase' && !handoffDone)
    && !coachOpen && !logOpen && !aboutOpen;
  const phaseHintUsed = useSpotlightTour('goal_plan', phaseHintReady);
  // A guide we wrote on the server for this account (lib/spotlightServer.ts).
  useServerGuide('goal_plan', phaseHintReady);
  const [buildSeed, setBuildSeed] = useState<PhaseBuildSeed | null>(null);
  const [buildAuto, setBuildAuto] = useState(false);
  const [buildPhaseId, setBuildPhaseId] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  // Cards waiting on From Drona: they are about this plan, so the door is here too.
  const [dronaWaiting, setDronaWaiting] = useState(0);
  useFocusEffect(useCallback(() => {
    let live = true;
    if (!user?.id) return;
    readCardHistory(supabase, user.id, 20, { shared: true }).then((rows) => {
      if (live && rows) setDronaWaiting(waitingCount(rows, Date.now()));
    });
    return () => { live = false; };
  }, [user?.id, supabase]));

  const load = useCallback(async (fresh = false) => {
    const seq = ++loadSeq.current;
    if (!supabase || !clerkId) { setProgram(null); setLoading(false); setRefreshing(false); return; }
    try {
      // A failed live read keeps the readings the screen had; only the
      // program read can fail the load.
      const [p, lv] = await Promise.all([loadActiveProgram(supabase, clerkId, { fresh }), loadLiveReadings(supabase, clerkId).catch(() => null)]);
      if (seq !== loadSeq.current) return;
      setProgram(p);
      // No program any more (ended, or never saved): nothing left to build.
      if (!p && signupVisit) void clearPhaseOwed(clerkId);
      if (lv) setLive(lv);
      setLoadFailed(false);
      // Warm Train, Eat and Recover for the phase the plan rows open, so a
      // tap paints from the cache instead of waiting on four more reads.
      const ph = p ? phaseFor(p, null) : null;
      if (ph) prefetchPillars(supabase, clerkId, ph.routines.map((r) => r.id));
      if (!viewedRef.current) {
        viewedRef.current = true;
        track('program_viewed', {
          has_program: !!p,
          phases: p?.phases.length ?? 0,
          current_phase_seq: p?.currentPhaseSeq ?? null,
          total_weeks: p?.total_weeks ?? null,
        });
      }
    } catch (e) {
      // Keep whatever we had; with nothing yet, say the load failed rather
      // than show the "no program" empty state over a network error.
      console.warn('[programs] goal load failed', e);
      if (seq === loadSeq.current) setLoadFailed(true);
    } finally {
      // Only the newest load clears the spinner: a superseded one returning
      // early must not drop it while the newer one is still in flight.
      if (seq === loadSeq.current) { setLoading(false); setRefreshing(false); }
    }
  }, [supabase, clerkId]);
  // Focus fires on mount too, so one effect is enough.
  useFocusEffect(useCallback(() => { load(); setFocusTick((t) => t + 1); }, [load]));

  // ── Derived ────────────────────────────────────────────────────────────────
  const totalWeeks = program ? (program.total_weeks ?? program.phases.reduce((a, p) => a + p.duration_weeks, 0)) : 0;
  const daysIn = program ? daysBetweenISO(program.start_date, todayLocalISO()) : 0;
  const totalDays = totalWeeks * 7;
  const notStarted = program != null && daysIn < 0;
  const ended = program != null && totalDays > 0 && daysIn >= totalDays;
  const weekOverall = program ? Math.max(1, Math.min(totalWeeks, Math.floor(daysIn / 7) + 1)) : 0;
  const endDateISO = program ? addDaysISO(program.start_date, totalDays) : null;
  // By seq, not array index, like the phase timeline's lookup.
  const currentPhase = program != null && program.currentPhaseSeq != null
    ? program.phases.find((ph) => ph.seq === program.currentPhaseSeq) ?? null
    : null;
  // The phase card shows the current phase, else the one nearest today.
  const shownPhase = currentPhase ?? (program ? (ended ? program.phases[program.phases.length - 1] : program.phases[0]) ?? null : null);
  const hero = currentPhase ? heroOf(currentPhase.metrics) : null;
  const hasMetrics = program != null && program.phases.some((ph) => ph.metrics.length > 0);
  const chartWidth = Math.max(200, winW - S.xl * 2);
  const curProgress = currentPhase ? phaseProgress(program?.weekInPhase, currentPhase.duration_weeks) : 0;

  // The chart's readings: keyed on the program id, the hero's id, value and
  // check stamp, and the phase's protein target; `program` is a new object
  // on every load() and keying on it would refetch on every focus. The
  // previous series stays on screen until the new one arrives (the chart
  // only draws a series whose id matches the hero), so a fresh log refills
  // the line without a blank frame.
  useEffect(() => {
    if (!supabase || !clerkId || !program || !currentPhase || !hero) { setSeries(null); return; }
    let live = true;
    loadMetricSeries(supabase, clerkId, program, hero, currentPhase.diet_protein_g)
      .then((data) => { if (live) setSeries({ id: hero.id, data }); })
      .catch((e) => { console.warn('[programs] metric series failed', e); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, clerkId, program?.id, hero?.id, hero?.current_value, hero?.checked_at, currentPhase?.diet_protein_g, seriesTick]);

  // Today's readiness score (the Recover row when the phase tracks no sleep)
  // and, with no hero metric (a program from before them), the latest weight,
  // which is then the top number. One read of daily_metrics for both: newest
  // first, today's readiness and the latest weight are always in the top two.
  useEffect(() => {
    if (!supabase || !clerkId || !program) { setReadinessToday(null); setWeightKg(null); return; }
    let live = true;
    const today = todayLocalISO();
    const wantWeight = !hero;
    if (!wantWeight) setWeightKg(null);
    const num = (v: unknown) => (v != null && Number.isFinite(Number(v)) ? Number(v) : null);
    let q = supabase
      .from('daily_metrics')
      .select('metric_type, metric_date, value')
      .eq('user_id', clerkId);
    q = wantWeight
      ? q.or(`metric_type.eq.bodyweight_kg,and(metric_type.eq.readiness_score,metric_date.eq.${today})`)
        .order('metric_date', { ascending: false })
        .limit(2)
      : q.eq('metric_type', 'readiness_score').eq('metric_date', today).limit(1);
    q.then(
      ({ data, error }: { data: { metric_type: string; metric_date: string; value: unknown }[] | null; error: unknown }) => {
        if (!live) return;
        if (error) { console.warn('[programs] weight / readiness read failed', error); return; }
        const rows = data ?? [];
        const r = rows.find((x) => x.metric_type === 'readiness_score' && x.metric_date === today);
        setReadinessToday(r ? num(r.value) : null);
        if (wantWeight) {
          const w = rows.find((x) => x.metric_type === 'bodyweight_kg');
          setWeightKg(w ? num(w.value) : null);
        }
      },
      (e: unknown) => { console.warn('[programs] weight / readiness read failed', e); },
    );
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, clerkId, program?.id, hero?.id, focusTick]);

  const buildSplitFor = useCallback((ph: ActiveProgramPhaseRow, auto = false) => {
    setBuildSeed(phaseBuildSeed(ph));
    setBuildPhaseId(ph.id);
    setBuildAuto(auto);
    track('program_split_build_started', { phase_seq: ph.seq, has_training_block: !!ph.training_block, auto });
    setCoachOpen(true);
  }, []);

  // Opened once per launch, whatever door led here. Marked on arrival, not
  // when the build starts: a program that does not load, or a Back before it
  // does, must not send the person from the dashboard straight back here.
  useEffect(() => {
    if (signupVisit) markOwedBuildSent(clerkId);
  }, [signupVisit, clerkId]);

  // Open the build flow for the user the dashboard (or sign-up) sent here,
  // but only while that phase really has no split.
  useEffect(() => {
    if (buildParam !== 'phase' || autoBuildFired.current || !program) return;
    const want = parseInt(seqParam ?? '', 10);
    const phase = (Number.isFinite(want) ? program.phases.find((ph) => ph.seq === want) : null)
      ?? currentPhase ?? program.phases[0] ?? null;
    autoBuildFired.current = true;
    if (signupVisit) {
      track('phase1_build_opened', { already_built: !!phase && phase.routines.length > 0 });
      if (phase && phase.routines.length > 0) void clearPhaseOwed(clerkId);
    }
    // State too, not just the ref: the phase hint reads it, and a phase that
    // already has routines opens no coach, so nothing else would re-render.
    setHandoffDone(true);
    if (phase && phase.routines.length === 0) buildSplitFor(phase, autoParam === '1');
    else continueHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buildParam, seqParam, autoParam, currentPhase, program, buildSplitFor]);

  // Sign-up's last step (the paywall came first, lib/signupNext.ts): when the
  // build sheet closes the person goes on to the dashboard, once. While the
  // tour plays it waits, and goes when the tour ends.
  const wentHome = useRef(false);
  const homeWaiting = useRef(false);
  const continueHome = useCallback(() => {
    if (thenParam !== 'home' || wentHome.current) return;
    if (tourOnRef.current) { homeWaiting.current = true; return; }
    wentHome.current = true;
    router.replace('/(app)');
  }, [thenParam, router]);

  // Keyed on the card's params, not the once-only ref: a second card that
  // lands on a Goal screen still mounted opens its own request.
  const planChatHandled = useRef<string | null>(null);
  useEffect(() => {
    const chat = readPlanChatParams({ drona: dronaParam, ask: askParam, fresh: freshParam });
    const key = chat && `${chat.fresh ? 1 : 0}|${chat.draft ?? ''}`;
    if (!chat || key === planChatHandled.current || loading) return;
    planChatHandled.current = key;
    setProgramDraft(chat.draft);
    setProgramFresh(chat.fresh);
    setBuildSeed(null);
    setBuildPhaseId(null);
    track('program_chat_from_drona_card', { fresh: chat.fresh, has_request: !!chat.draft });
    setCoachOpen(true);
  }, [dronaParam, askParam, freshParam, loading]);

  useEffect(() => {
    if (dronaParam !== 'calories' || dronaFired.current || loading) return;
    dronaFired.current = true;
    const raw = parseInt(kcalParam ?? '', 10);
    const n = Number.isFinite(raw) ? Math.min(8000, Math.max(800, raw)) : NaN;
    setProgramDraft(Number.isFinite(n)
      ? tr('I want my daily calories at {n}. Update my plan to match.', { n })
      : tr('I want to change my daily calories. Update my plan to match.'));
    setBuildSeed(null);
    setBuildPhaseId(null);
    track('program_calories_from_goal_sheet', { kcal: Number.isFinite(n) ? n : null });
    setCoachOpen(true);
  }, [dronaParam, kcalParam, loading]);

  // Stop following the program. Confirmed, because it cannot be undone from
  // here: the user rebuilds with Drona if they change their mind. Targets are
  // left exactly where they are, so nothing about today's food changes.
  const confirmEnd = useCallback(() => {
    Alert.alert(
      tr('End this program?'),
      tr('Your daily goal stays exactly where it is now. Drona AI stops changing it, and the plan moves to your history.'),
      [
        { text: tr('Keep it'), style: 'cancel' },
        {
          text: tr('End program'),
          style: 'destructive',
          onPress: async () => {
            if (!supabase || !clerkId || ending) return;
            setEnding(true);
            try {
              await endActiveProgram(supabase, clerkId);
              track('program_ended', { phases: program?.phases.length ?? null, current_phase_seq: program?.currentPhaseSeq ?? null });
              await load();
            } catch {
              Alert.alert(tr('That did not go through'), tr('Check your connection and try again.'));
            } finally {
              setEnding(false);
            }
          },
        },
      ],
    );
  }, [supabase, clerkId, ending, load, program]);

  const openFromDrona = () => { track('drona_inbox_opened', { from: 'goal' }); router.push({ pathname: '/(app)/from-drona', params: { from: 'goal' } } as any); };

  // The rare actions, behind the header's menu.
  const openMenu = () => {
    haptics.selection();
    Alert.alert(tr('Goal & Plan'), undefined, [
      // The objective lives here: the main screen shows only what the reference shows.
      ...(program?.objective?.trim() ? [{ text: tr('About this goal'), onPress: () => setAboutOpen(true) }] : []),
      { text: dronaWaiting > 0 ? tr('From Drona AI · {dronaWaiting} waiting', { dronaWaiting }) : tr('From Drona AI'), onPress: openFromDrona },
      ...(program ? [{ text: tr('End this program'), style: 'destructive' as const, onPress: confirmEnd }] : []),
      { text: tr('Cancel'), style: 'cancel' as const },
    ]);
  };

  const openPhase = () => {
    haptics.selection();
    // program_phase_opened is recorded once, by the phase screen on mount.
    // Tapping the lit phase card is using the hint (else leaving would re-show it).
    phaseHintUsed();
    router.push({ pathname: '/goal-plan-phase', params: shownPhase ? { seq: String(shownPhase.seq) } : {} } as any);
  };

  const saveLog = async (value: number, note: string) => {
    if (!supabase || !clerkId || !hero || !currentPhase) return;
    setLogging(true);
    try {
      await logMetricValue(supabase, clerkId, hero, value, curProgress, note);
      track('program_metric_logged', { kind: hero.kind, phase_seq: currentPhase.seq });
      setLogOpen(false);
      // The log is saved whatever the reload does (load() keeps the last
      // good program on a failed read), so say so.
      toast.success(tr('Logged.'));
      await load();
      setSeriesTick((t) => t + 1);
    } catch (e) {
      console.warn('[programs] metric log failed', e);
      toast.error(tr('Could not log that. Check your connection and try again.'));
    } finally {
      setLogging(false);
    }
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // ── The hero: the number the program is judged on ─────────────────────────
  const renderHero = () => {
    if (!program) return null;
    const targetWeight = program.target_weight_kg != null ? Math.round(weightIn(program.target_weight_kg, units.body) * 10) / 10 : null;
    const goalTarget = hero?.kind === 'bodyweight' ? targetWeight : null;
    if (!hero) {
      // A program from before phase metrics: today's weight against the target.
      if (weightKg == null && program.target_weight_kg == null) return null;
      return (
        <View style={styles.heroBlock}>
          <View style={styles.heroRow}>
            <View style={{ flex: 1 }}>
              <SectionLabel style={[styles.heroLabel, { color: pal.label }]}>{tr('Current weight')}</SectionLabel>
              <View style={styles.heroNumWrap}>
                <Text style={[styles.heroNum, { color: C.foreground }]}>{weightKg == null ? '–' : formatMetricValue('bodyweight', weightIn(weightKg, units.body))}</Text>
                <Text style={[styles.heroUnit, { color: pal.muted }]}>{units.body}</Text>
              </View>
              {weightKg == null && <Text style={[T.meta, { color: C.mutedFg, marginTop: S.xs }]}>{tr('Weigh in and your number shows here.')}</Text>}
            </View>
            {targetWeight != null && (
              <View style={styles.goalCol}>
                <SectionLabel style={[styles.heroLabel, { color: pal.label }]}>{tr('Goal')}</SectionLabel>
                <Text style={[styles.goalValue, { color: C.foreground }]}>{goalText('bodyweight', targetWeight)} {units.body}</Text>
              </View>
            )}
          </View>
        </View>
      );
    }
    const chart = series && series.id === hero.id ? series.data : null;
    const goalLabel = goalTarget != null ? tr('Goal') : tr('Phase goal');
    const goalValue = goalTarget ?? hero.target_value;
    const status = heroStatusLine(hero.status);
    return (
      <View style={styles.heroBlock}>
        <View style={styles.heroRow}>
          <View style={{ flex: 1 }}>
            <View style={styles.capsRow}>
              <SectionLabel style={[styles.heroLabel, { color: pal.label, flexShrink: 1 }]}>{heroCapsLabel(hero)}</SectionLabel>
              {hero.kind === 'custom' && (
                <View style={[styles.heroTag, { backgroundColor: C.muted }]}>
                  <Text style={[T.status, { color: C.mutedFg, fontSize: 11 }]}>{tr('You log it')}</Text>
                </View>
              )}
            </View>
            <View style={styles.heroNumWrap}>
              <Text style={[styles.heroNum, { color: C.foreground }]}>
                {hero.current_value == null ? '–' : formatMetricValue(hero.kind, hero.current_value, hero.unit)}
              </Text>
              <Text style={[styles.heroUnit, { color: pal.muted }]}>
                {isWeeklyKind(hero.kind) && hero.current_value != null ? tr('of {kind}', { kind: formatMetricValue(hero.kind, hero.target_value, hero.unit) }) : hero.unit}
              </Text>
              {hero.kind === 'custom' && (
                <Pressable
                  onPress={() => { haptics.tap(); setLogOpen(true); }}
                  style={({ pressed }) => [styles.logBtn, { backgroundColor: C.accent, opacity: pressed ? 0.85 : 1 }]}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Log {hero}', { hero: heroCapsLabel(hero) })}
                >
                  <Text style={[T.status, { color: C.primaryFg }]}>{tr('+ Log')}</Text>
                </Pressable>
              )}
            </View>
          </View>
          <View style={styles.goalCol}>
            <SectionLabel style={[styles.heroLabel, { color: pal.label }]}>{goalLabel}</SectionLabel>
            <Text style={[styles.goalValue, { color: C.foreground }]}>
              {goalText(hero.kind, goalValue, hero.unit)}{hero.unit ? ` ${hero.unit}` : ''}
            </Text>
          </View>
        </View>

        <View style={styles.chartWrap} accessibilityLabel={tr('{hero} over the program', { hero: heroCapsLabel(hero) })}>
          {chart && chartKindOf(hero.kind) === 'line' && (chart.points.length > 0 || hero.current_value != null) && (
            <MetricLineChart
              width={chartWidth}
              points={chart.points.length > 0 ? chart.points.map((p) => ({ x: p.x, y: metricValueIn(hero.kind, p.y, units) })) : [{ x: Math.max(0, daysIn / 7), y: hero.current_value! }]}
              weeks={totalWeeks}
              endTarget={goalTarget ?? hero.target_value}
              height={GOAL_CHART_HEIGHT}
            />
          )}
          {chart && chartKindOf(hero.kind) === 'bars' && (
            <MetricBarsChart
              width={chartWidth}
              values={chart.weekly}
              weeks={totalWeeks}
              curWeek={weekOverall}
              target={hero.target_value}
              targetLabel={hero.kind === 'steps' ? tr('{x} a day', { x: formatMetricValue('steps', hero.target_value) }) : tr('{kind} a week', { kind: formatMetricValue(hero.kind, hero.target_value, hero.unit) })}
            />
          )}
        </View>
        {status ? <Text style={[styles.heroStatus, { color: pal.muted }]}>{status}</Text> : null}
      </View>
    );
  };

  // ── The phase card: the only card ─────────────────────────────────────────
  const renderPhaseCard = () => {
    if (!program || !shownPhase) return null;
    const ph = shownPhase;
    const isCur = ph.seq === program.currentPhaseSeq;
    const phHero = heroOf(ph.metrics);
    const pct = isCur && phHero ? Math.round(jobFraction(phHero) * 100) : null;
    const target = phHero ? tr('Target {kind}{x}', { kind: formatMetricValue(phHero.kind, phHero.target_value, phHero.unit), x: phHero.unit ? ` ${phHero.unit}` : '' }) : null;
    const when = isCur && program.weekInPhase != null
      ? tr('Week {weekInPhase} of {duration_weeks}', { weekInPhase: program.weekInPhase, duration_weeks: ph.duration_weeks })
      : notStarted ? tr('Starts {start_date}', { start_date: fmtShortISO(program.start_date) }) : ended ? tr('Done') : tr('{duration_weeks} weeks', { duration_weeks: ph.duration_weeks });
    return (
      <Pressable
        onPress={openPhase}
        style={({ pressed }) => [styles.phaseCard, { backgroundColor: pal.card, opacity: pressed ? 0.85 : 1 }]}
        accessibilityRole="button"
        accessibilityLabel={tr('Open the {name} phase. {when}{x}{x2}', { name: ph.name, when, x: target ? `, ${target}` : '', x2: pct != null ? tr(', {pct} percent of the phase target', { pct }) : '' })}
      >
        <SectionLabel style={styles.phaseLabel}>{isCur ? tr('Current phase') : notStarted ? tr('First phase') : ended ? tr('Last phase') : tr('Phase')}</SectionLabel>
        {/* The chevron sits a little below the name's middle, as measured on the reference. */}
        <View style={styles.phaseTitleRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.phaseName, { color: C.foreground }]} numberOfLines={1}>{ph.name}</Text>
            <DotLine parts={[when, target ?? '']} style={[styles.phaseMeta, { color: pal.muted }]} containerStyle={{ marginTop: 2 }} />
          </View>
          <View style={{ marginRight: -12, alignSelf: 'flex-start', marginTop: 2 }}>
            <ChevronRightIcon size={24} strokeWidth={1.5} color={pal.chevron} />
          </View>
        </View>
        {pct != null && (
          <>
            <View style={[styles.jobBar, { backgroundColor: 'rgba(255,255,255,0.08)' }]}>
              <View style={[styles.jobFill, { width: `${Math.max(2, pct)}%`, backgroundColor: C.primary }]} />
            </View>
            <Text style={[styles.pctText, { color: pal.muted }]}>{tr('{pct}% of phase target', { pct })}</Text>
          </>
        )}
      </Pressable>
    );
  };

  // One short line (lib/phaseMetricHeadline goalFocus): Drona's action when
  // it fits, else the targets most behind; never wrapped or cut.
  const focus = currentPhase ? goalFocus(currentPhase.coach_line, currentPhase.metrics) : '';
  const unbuilt = currentPhase != null && currentPhase.routines.length === 0;
  // A built, unsaved plan for the phase: the button opens it rather than
  // offering to build again (lib/phaseDraft.ts).
  const [draftWaiting, setDraftWaiting] = useState(false);
  const draftPhaseId = unbuilt ? currentPhase!.id : null;
  useEffect(() => {
    if (!draftPhaseId) { setDraftWaiting(false); return; }
    let live = true;
    const check = () => readPhaseDraft(draftPhaseId).then((d) => { if (live) setDraftWaiting(d != null); });
    check();
    const off = onPhaseDraftChange((id) => { if (id === draftPhaseId) check(); });
    return () => { live = false; off(); };
  }, [draftPhaseId, focusTick]);
  // The pinned button sits fully inside the safe area: its bottom 8pt above
  // the home indicator zone (insets.bottom), on every iPhone. The reference
  // mock put it lower, under the home bar; that ignored the safe area.
  const footerBottom = insets.bottom + 8;
  const pal = useGoalPalette();
  // The phase the tour's last scene names: the one being built, else the first.
  const tourPhase = (program?.phases.find((ph) => ph.id === buildPhaseId) ?? currentPhase ?? program?.phases[0]) || null;

  const phaseCard = renderPhaseCard();

  return (
    <View style={[styles.root, { backgroundColor: pal.bg, paddingTop: insets.top }]}>
      <HeroWash />
      <View style={styles.header}>
        <Pressable onPress={back} hitSlop={12} accessibilityRole="button" accessibilityLabel={tr('Back')} style={styles.headerBtn}>
          <ChevronLeftIcon size={28} strokeWidth={1.75} color={C.foreground} />
        </Pressable>
        <Text style={[T.rowTitle, { color: C.foreground, fontWeight: FontWeight.semibold, fontSize: 17, lineHeight: 22 }]}>{tr('Goal & Plan')}</Text>
        <Pressable onPress={openMenu} hitSlop={12} accessibilityRole="button" accessibilityLabel={tr('More')} style={styles.headerBtn}>
          <Icon name="more-horizontal" size={22} color={C.foreground} />
          {dronaWaiting > 0 && <View style={[styles.menuDot, { backgroundColor: C.primary }]} />}
        </Pressable>
      </View>

      <PageSheet style={{ flex: 1, paddingTop: S.sm, marginTop: 6 }}>
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: S.xl, paddingTop: 6, paddingBottom: program ? FOOTER_H + footerBottom + S.lg : insets.bottom + S.xl }}
        refreshControl={<OrbRefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); setFocusTick((t) => t + 1); }} />}
      >
        <RefreshOrb refreshing={refreshing} />
        {loading ? (
          <ScreenSkeleton variant="goal" />
        ) : !program && loadFailed ? (
          <LoadFailed onRetry={() => { setLoading(true); load(true); }} />
        ) : !program ? (
          <View style={styles.empty}>
            <View style={[styles.emptyIconWrap, { backgroundColor: C.primarySubtle }]}>
              <Icon name="target" size={24} color={C.accentText} />
            </View>
            <Text style={[T.cardTitle, { color: C.foreground, marginTop: S.xs }]}>{tr('No program yet')}</Text>
            <Text style={[T.body, { color: C.mutedFg, textAlign: 'center' }]}>
              {tr('Tell Drona AI your goal and it will lay out a phased plan, week by week, and keep your targets in step with it.')}
            </Text>
            <Pressable
              onPress={() => { haptics.tap(); setCoachOpen(true); }}
              style={({ pressed }) => [styles.primaryBtn, { backgroundColor: C.accent, opacity: pressed ? 0.85 : 1 }]}
              accessibilityRole="button"
              accessibilityLabel={tr('Build a program with Drona AI')}
            >
              <Text style={[T.rowTitle, { color: C.primaryFg, fontWeight: FontWeight.bold }]}>{tr('Build a program')}</Text>
            </Pressable>
            {dronaWaiting > 0 && (
              <Pressable onPress={openFromDrona} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Open From Drona AI')}>
                <Text style={[T.meta, { color: C.mutedFg }]}>{tr('From Drona AI · {dronaWaiting} waiting', { dronaWaiting })}</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <>
            <Stagger index={0}>
              <Text style={[T.title, { color: C.foreground }]}>{program.title}</Text>
              <Text style={[T.body, { color: pal.muted, marginTop: S.xs }]}>
                {notStarted ? tr('Starts {start_date}', { start_date: fmtShortISO(program.start_date) }) : ended ? tr('Program complete') : tr('Week {weekOverall} of {totalWeeks}', { weekOverall, totalWeeks })}
                {'  ·  '}{ended ? tr('Ended {target_date}', { target_date: fmtShortISO(program.target_date ?? endDateISO!) }) : tr('Ends {target_date}', { target_date: fmtShortISO(program.target_date ?? endDateISO!) })}
              </Text>
            </Stagger>
            <Stagger index={1}>{renderHero()}</Stagger>
            {/* No card, no wrapper: its top margin would leave an empty gap. */}
            <Stagger index={2}>{phaseCard ? <View ref={phaseTarget} collapsable={false} style={styles.phaseSpot}>{phaseCard}</View> : null}</Stagger>
            {shownPhase && (
              <View style={{ marginTop: 19 }}>
                <PlanRows phase={shownPhase} readinessToday={readinessToday} live={shownPhase.seq === program.currentPhaseSeq ? live : null} from="goal" staggerFrom={3} headingGap={13} />
              </View>
            )}

            {focus ? (
              <Stagger index={7}>
                <View style={styles.focus}>
                  <View style={{ marginTop: 0 }}><SparkleIcon size={18} color={C.primary} /></View>
                  <View style={{ flex: 1 }}>
                    <SectionLabel style={styles.focusLabel}>{tr("This week's focus")}</SectionLabel>
                    <Text style={[styles.focusText, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.9}>{focus}</Text>
                  </View>
                </View>
              </Stagger>
            ) : null}

            <View style={{ marginTop: S.xl, marginHorizontal: -8 }}>
              <ProgressPhotosCard chartWidth={winW - S.xl * 2 + 16 - Spacing.lg * 2 - 2} />
            </View>

            {!hasMetrics && (
              <Text style={[T.meta, { color: C.textDim, textAlign: 'center', marginTop: S.xl, fontSize: 12, lineHeight: 16 }]}>
                {tr('This program was built before phase metrics. Rebuild it with Drona AI to get a hero number and weekly status.')}
              </Text>
            )}
          </>
        )}
      </ScrollView>

      {/* The one action, pinned above the home indicator (FooterAction). */}
      {!loading && program && (
        <FooterAction
          label={unbuilt ? (draftWaiting ? tr('Review and save workouts') : tr("Build this phase's workouts")) : tr('Adjust with Drona AI')}
          accessibilityLabel={unbuilt ? (draftWaiting ? tr("Review and save this phase's workouts") : tr("Build this phase's workouts")) : tr('Adjust this program with Drona AI')}
          onPress={() => {
            if (unbuilt && currentPhase) buildSplitFor(currentPhase, true);
            else { setBuildSeed(null); setBuildPhaseId(null); setCoachOpen(true); }
          }}
        />
      )}
      </PageSheet>

      <AboutGoalSheet
        visible={aboutOpen}
        title={program?.title ?? ''}
        objective={program?.objective?.trim() ?? ''}
        onClose={() => setAboutOpen(false)}
      />

      <MetricLogSheet
        visible={logOpen}
        metric={hero?.kind === 'custom' ? hero : null}
        saving={logging}
        onSave={saveLog}
        onClose={() => setLogOpen(false)}
      />

      <AICoachModal
        visible={coachOpen}
        // The tour above it owns Android back until it ends.
        deferHardwareBack={tourOn}
        source="goal_plan"
        onClose={() => { setCoachOpen(false); setBuildSeed(null); setBuildPhaseId(null); setBuildAuto(false); setProgramDraft(undefined); setProgramFresh(false); load(); continueHome(); }}
        initialScreen={buildSeed ? 'plan' : 'program'}
        planSeed={buildSeed ?? undefined}
        planAutoStart={buildAuto}
        signupBuild={signupVisit && !!buildSeed}
        programDraft={programDraft}
        // An active program: Drona opens on changing it, naming the phase.
        programExisting={program && currentPhase && !programFresh ? {
          title: program.title,
          phaseName: currentPhase.name,
          week: program.weekInPhase,
          weeks: currentPhase.duration_weeks,
        } : undefined}
        linkRoutinesToPhaseId={buildPhaseId ?? undefined}
        linkRoutinesPhaseNumber={(() => {
          const ph = program?.phases.find((p) => p.id === buildPhaseId);
          return ph ? ph.seq + 1 : undefined;
        })()}
        onRoutineCreated={() => load()}
        onProgramApplied={() => load()}
      />

      {tourOn && (
        <SignupTour
          firstName={user?.firstName ?? null}
          phaseLine={phaseLineFor(tourPhase?.name, tourPhase?.duration_weeks)}
          // Before the sheet reports, the build is on its way (it starts as
          // soon as the program loads): say so from the first frame.
          buildState={signupBuildState ?? (coachOpen || !handoffDone ? 'building' : null)}
          onDone={() => {
            tourOnRef.current = false;
            tourPlayed = true;
            setTourOn(false);
            // Once only: a remount with the same params must not replay it.
            router.setParams({ tour: undefined } as any);
            if (homeWaiting.current) { homeWaiting.current = false; continueHome(); }
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: S.lg, height: 44 },
  headerBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  // 6pt, tucked against the top-right of the dots (a 22pt glyph centred in 44pt).
  menuDot: { position: 'absolute', top: 14, right: 8, width: 6, height: 6, borderRadius: 3 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: S.xxl * 2, gap: S.md },
  emptyIconWrap: { width: 56, height: 56, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },

  heroBlock: { marginTop: 19 },
  // The hero's sizes, measured against the reference (same strings, same scale).
  heroLabel: { fontSize: 10, lineHeight: 13, letterSpacing: 0.6 },
  heroNum: { fontSize: 38, lineHeight: 40, fontWeight: FontWeight.bold, letterSpacing: -1.2, fontVariant: ['tabular-nums'] },
  heroUnit: { fontSize: 15, lineHeight: 18, fontWeight: FontWeight.regular },
  goalValue: { fontSize: 16, lineHeight: 20, fontWeight: FontWeight.medium, marginTop: S.xs, fontVariant: ['tabular-nums'] },
  heroStatus: { fontSize: 12, lineHeight: 17, fontWeight: FontWeight.regular, marginTop: S.xs + 6 },
  heroRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: S.md },
  capsRow: { flexDirection: 'row', alignItems: 'center', gap: S.sm },
  heroNumWrap: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: S.xs + 3 },
  heroTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: Radius.full },
  logBtn: { marginLeft: 10, paddingHorizontal: S.md, paddingVertical: 6, borderRadius: Radius.full, alignSelf: 'center', minHeight: 32, justifyContent: 'center' },
  // The goal value's bottom lines up with the bottom of the big number's unit.
  goalCol: { alignItems: 'flex-end', paddingBottom: 6 },
  chartWrap: { marginTop: 5 },

  // Wider than the text column (16pt edges on a 402pt screen, text at 38pt),
  // no outline: the surface against the page is the edge.
  // The margins sit on the wrapper (phaseSpot), so the spotlight hugs the card.
  phaseSpot: { marginTop: 15, marginHorizontal: -8 },
  phaseCard: { borderRadius: 22, paddingHorizontal: 22, paddingTop: 16, paddingBottom: 16 },
  // Sizes measured against the reference (same strings, same scale).
  phaseLabel: { fontSize: 10, lineHeight: 13, letterSpacing: 0.6 },
  phaseMeta: { fontSize: 13.5, lineHeight: 19, fontWeight: FontWeight.regular },
  phaseName: { fontSize: 16.5, lineHeight: 22, fontWeight: FontWeight.semibold, flexShrink: 1 },
  phaseTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4, gap: S.sm },
  jobBar: { height: 8, borderRadius: 4, marginTop: 13, overflow: 'hidden' },
  jobFill: { height: '100%', borderRadius: 4 },
  pctText: { fontSize: 12, lineHeight: 17, fontWeight: FontWeight.regular, marginTop: 5 },

  focus: { flexDirection: 'row', gap: 14, alignItems: 'flex-start', marginTop: 20 },
  focusLabel: { fontSize: 11, lineHeight: 14 },
  focusText: { fontSize: 14, lineHeight: 19, fontWeight: FontWeight.regular, marginTop: 4 },


  primaryBtn: { alignItems: 'center', justifyContent: 'center', borderRadius: Radius.lg, paddingHorizontal: 18, minHeight: 52, marginTop: S.sm },
});
