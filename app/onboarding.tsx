/**
 * First-run onboarding: the intake that makes the app worth opening on day
 * one. Nine beats, roughly a minute end to end:
 *
 *   welcome    orientation: what Overload is, in Drona's voice
 *   goal       what the user trains for (rep ranges, calorie direction)
 *   experience how long they've lifted (starting volume)
 *   frequency  days per week as a story slider (activity factor). The split is
 *              NOT chosen here: it's decided at generation from goal,
 *              experience, days, and the optional notes below.
 *   session    minutes per workout, one tap. A hard limit: every built
 *              session is held to it (ai-coach sessionTime.ts).
 *   health     optional free text: injuries / conditions to train around
 *   prefs      optional free text: preferences for the routine
 *   gender     one tap, auto-advance (BMR math)
 *   age        age wheel, the page hero (BMR math)
 *   height     height wheel (BMR math)
 *   weight     current weight ruler (BMR + coach context)
 *   target     goal weight (diet direction)
 *   plan       the payoff: starter routines + daily calorie/macro targets
 *              generated from the answers, expectation-setting from the
 *              coach, and the activation CTA
 *
 * Every answer visibly feeds the generated plan (that's what earns the
 * questions), single-select steps auto-advance to cut taps, every step arrives
 * pre-answered with a smart default (no skip affordance), and the flow ends by creating real routines and fuel targets so
 * the dashboard and nutrition screens are personalized from the first open.
 * Permissions are deliberately not requested here (see lib/onboarding.ts).
 */
import { useState, useRef, useMemo, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  Pressable,
  BackHandler,
  Keyboard,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Icon, type AnyIconName, type IconName } from '@/components/ui/Icon';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import {
  Colors,
  FontFamily,
  Radius,
  FontSize,
  FontWeight,
  Spacing,
  IconSize,
  LetterSpacing,
  Shadow,
} from '@/constants/theme';
import { HeroWash } from '@/components/ui/HeroWash';
import { useTheme } from '@/hooks/useTheme';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useSupabaseClient } from '@/lib/supabase';
import { REVEAL_CHOICES, revealChoiceFor } from '@/lib/revealChoice';
import { useGuestMode } from '@/lib/guestMode';
import { accessHasPlan, connectFirstNext } from '@/lib/paywallPlans';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { setUserPropsOnce, track } from '@/lib/analytics';
import { useBasicInfo } from '@/hooks/useBasicInfo';
import { useSync } from '@/components/SyncProvider';
import { useToast } from '@/components/ui/Toast';
import {
  OnboardingHeader,
  OptionCard,
  PrimaryCta,
  QuestionStep,
  TextAreaField,
} from '@/components/onboarding/OnboardingKit';
import { NumberWheel, UnitWheel, WeightWheel } from '@/components/onboarding/BodyPickers';
import { displayFromKg, kgFromDisplay, LBS_PER_KG, WEIGHT_WHEEL } from '@/lib/weightWheel';
import { FrequencyStory } from '@/components/onboarding/FrequencyStory';
import { PaceWarning } from '@/components/onboarding/PaceWarning';
import { PaceSlider } from '@/components/onboarding/PaceSlider';
import { PaceDate } from '@/components/onboarding/PaceDate';
import { CommitmentHold } from '@/components/onboarding/CommitmentHold';
import { CommitReady } from '@/components/onboarding/CommitReady';
import { BuildMoment } from '@/components/onboarding/BuildMoment';
import { DronaHeroOrb } from '@/components/coach/DronaHeroOrb';
import { DemoLoop, WELCOME_STAGE } from '@/components/onboarding/DemoLoop';
import {
  EMPTY_ANSWERS,
  type OnboardingAnswers,
  computeDailyTargets,
  paceAdjustedTargets,
  maintenanceKcal,
  paceBounds,
  projectGoalDateIso,
  saveOnboardingProfile,
  markOnboardingDone,
  onboardingIdentity,
} from '@/lib/onboarding';
import { paceDurationText } from '@/lib/paceBand';
import { goalDateRate, paceFacts } from '@/lib/paceFacts';
import { PLACE_OPTIONS } from '@/lib/trainingPlace';
import { CUSTOM_SESSION_MAX, CUSTOM_SESSION_MIN, DEFAULT_SESSION_MINUTES, SESSION_LENGTH_OPTIONS, customSessionSub, isPresetSessionMinutes } from '@/lib/sessionLength';
import { buildAnonIntake, requestAnonOnboardingProgram } from '@/lib/onboardingDrona';
import { ProgramRoad, REVEAL_SKY, revealSurface } from '@/components/program/ProgramRoad';
import { useLateUpdateWindow } from '@/components/FirstOpenUpdateGate';
import { PlanEditBox } from '@/components/onboarding/PlanEditBox';
import { PlanEditError, planEditFailureCopy, planEditGate, planEditLeftCopy, planChange, planEditSignUpCopy, requestPlanEdit, shortReply, withAnswerTarget, withEditedMacros, type EditedMacros, type PlanChange } from '@/lib/planEdit';
import { haptics } from '@/lib/haptics';
import { getDeviceId } from '@/lib/deviceId';
import { claimVisitorInputs } from '@/lib/visitorInputs';
import { setPendingOnboarding, saveOnboardingProgram } from '@/lib/pendingOnboarding';
import {
  buildOnboardingProgramMessage,
  buildStarterProgram,
  dronaProgramFromStructured,
  requestDronaOnboardingProgram,
} from '@/lib/onboardingProgram';
import type { GeneratedProgram } from '@/lib/programData';
import type { CoachGoal, ExperienceLevel } from '@/lib/types';
import { MedicalDisclaimer } from '@/components/health/MedicalDisclaimer';
import { joinGoals, sayList, selectedGoals, toggleGoal } from '@/lib/fitnessGoals';
import { afterSignup } from '@/lib/signupNext';
import { markPhaseOwed } from '@/lib/phaseOwed';
import { isPurchasesAvailable } from '@/lib/revenuecat';
import { dec, language, lc, locale, tr } from '@/lib/i18n';

const WEIGHT_UNITS = [
  { value: 'kg', label: 'kg' },
  { value: 'lbs', label: 'lbs' },
] as const;
const HEIGHT_UNITS = [
  { value: 'cm', label: 'cm' },
  { value: 'ft', label: 'ft, in' },
] as const;
const MIN_AGE_YEARS = 13;
const MAX_AGE_YEARS = 120;
const MIN_WEIGHT_KG = 25;
const MAX_WEIGHT_KG = 500;
const MIN_HEIGHT_CM = 100;
const MAX_HEIGHT_CM = 250;

function inRange(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

function formatMeasurement(value: number): string {
  return String(Math.round(value * 10) / 10);
}

type Step =
  | 'welcome' | 'goal' | 'experience' | 'source' | 'frequency' | 'session' | 'health' | 'place' | 'prefs'
  | 'gender' | 'age' | 'height' | 'weight' | 'target' | 'pace'
  | 'interlude' | 'commit' | 'ready' | 'build' | 'plan';
// Day first, with the year once the date is in a later year ("30 Dec",
// "4 Jan 2027"). "Dec 30" vs "Jan 4" with no year read as the faster pace
// landing later, so a faster pace looked like a further goal.
const SHORT_MONTHS = [tr('Jan'), tr('Feb'), tr('Mar'), tr('Apr'), tr('May'), tr('Jun'), tr('Jul'), tr('Aug'), tr('Sep'), tr('Oct'), tr('Nov'), tr('Dec')];
/** The day's targets: the pace's calories, with the protein and fat asked of Drona. */
function dailyTargetsFor(a: OnboardingAnswers, weeklyRate: number | null, macros: EditedMacros | null) {
  const paced = weeklyRate != null ? paceAdjustedTargets(a, weeklyRate) : null;
  return withEditedMacros(paced ?? computeDailyTargets(a), macros);
}

function dayMonthLabel(d: Date, withYear: boolean): string {
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}${withYear ? ` ${d.getFullYear()}` : ''}`;
}

const STEP_ORDER: Step[] = ['welcome', 'goal', 'experience', 'source', 'frequency', 'session', 'health', 'place', 'prefs', 'gender', 'age', 'height', 'weight', 'target', 'pace', 'interlude', 'commit', 'ready', 'build', 'plan'];
// Steps counted by the progress header (welcome and the build moment hide it).
const PROGRESS_STEPS: Step[] = ['goal', 'experience', 'source', 'frequency', 'session', 'health', 'place', 'prefs', 'gender', 'age', 'height', 'weight', 'target', 'pace', 'interlude', 'commit', 'ready', 'build', 'plan'];

const GOAL_OPTIONS: { value: CoachGoal; icon: IconName; title: string }[] = [
  { value: 'hypertrophy', icon: 'biceps-flexed', title: tr('Build muscle') },
  { value: 'strength', icon: 'dumbbell', title: tr('Get stronger') },
  { value: 'fat_loss', icon: 'flame', title: tr('Lose fat') },
  { value: 'endurance', icon: 'repeat', title: tr('Build endurance') },
  { value: 'general', icon: 'compass', title: tr('Overall fitness') },
];

const EXPERIENCE_OPTIONS: { value: ExperienceLevel; icon: IconName; title: string; sub: string }[] = [
  { value: 'beginner', icon: 'sunrise', title: tr('Beginner'), sub: tr('Less than 1 year') },
  { value: 'intermediate', icon: 'trending-up', title: tr('Intermediate'), sub: tr('1 to 3 years') },
  { value: 'advanced', icon: 'award', title: tr('Advanced'), sub: tr('More than 3 years') },
];

// "How did you find us?" Android installs also carry Play's install referrer
// (lib/installSource.ts); iOS has nothing else, so this is its only signal.
const SOURCE_OPTIONS: { value: string; icon: AnyIconName; title: string }[] = [
  { value: 'instagram', icon: 'instagram', title: 'Instagram' },
  { value: 'youtube', icon: 'youtube', title: 'YouTube' },
  { value: 'chatgpt', icon: 'message-circle', title: 'ChatGPT' },
  { value: 'google', icon: 'search', title: tr('Google search') },
  { value: 'app_store', icon: 'shopping-bag', title: tr('Browsing the app store') },
  { value: 'friend', icon: 'users', title: tr('A friend') },
  { value: 'other', icon: 'more-horizontal', title: tr('Somewhere else') },
];

const GOAL_PHRASES: Record<CoachGoal, string> = {
  hypertrophy: tr('Building muscle'),
  strength: tr('Getting stronger'),
  fat_loss: tr('Cutting fat while keeping muscle'),
  endurance: tr('Building endurance'),
  general: tr('Staying fit and healthy'),
};

export default function OnboardingScreen() {
  const router = useRouter();
  const { C, mode } = useTheme();
  const { user, isSignedIn, isLoaded, getToken } = useClerkUser();
  const { isGuest, isLoaded: guestLoaded } = useGuestMode();
  // A fresh visitor (no account, not an explicit guest) is the guest-first
  // funnel's main subject: they run the intake, then convert at the reveal.
  const isFreshVisitor = !isSignedIn && !isGuest;
  const { flushNow } = useSync();
  const supabaseClient = useSupabaseClient();
  const basicInfo = useBasicInfo();
  const toast = useToast();
  const { access: coachAccess, refreshFresh: refreshCoachAccess } = useCoachAccess();
  const coachAccessRef = useRef(coachAccess);
  coachAccessRef.current = coachAccess;

  const [step, setStep] = useState<Step>('welcome');
  // The short "Use my own AI" path, chosen on the welcome screen: goal and
  // weight only, then sign-up, the paywall's Your own AI side and the
  // connector setup. No program is built: they came for the connector.
  const [connectPath, setConnectPath] = useState(false);
  // Smart defaults (plan, psychology layer): goal and single-select steps arrive
  // pre-answered with the most common choice, so Continue is always one tap and
  // the pre-selection reads as a recommendation.
  const [answers, setAnswers] = useState<OnboardingAnswers>({
    ...EMPTY_ANSWERS,
    goal: 'hypertrophy',
    goals: ['hypertrophy'],
    experience: 'beginner',
    frequency: 3,
    // Null until the person picks: an untouched default is never saved as a
    // hard limit (the step only shows 45 as the suggestion).
    sessionMinutes: null,
  });
  // Asked once in the intake; kept here, not in answers, since nothing else
  // reads it. Goes to PostHog only.
  const [heardFrom, setHeardFrom] = useState<string | null>(null);
  // Back and Skip again is not a second skip.
  const sourceSkipSent = useRef(false);
  const [finishing, setFinishing] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  // A newer app version that finished downloading after the first open may
  // reload the app here, until the first tap (components/FirstOpenUpdateGate).
  const welcomeTouched = useLateUpdateWindow(step === 'welcome' && !finishing);

  // "Something else" opens a text box under six cards; once the keyboard is
  // up, scroll it into view or the user types blind.
  const goalScrollRef = useRef<ScrollView>(null);
  // Text typed before "Something else" was toggled off, so a re-tap brings it
  // back. A closed card sends nothing (goalNote is null while it is off).
  const stashedGoalNote = useRef('');
  const goalNoteOpen = step === 'goal' && answers.goalNote != null;
  // Continue needs a preset goal or a written one. "Something else" open but
  // left empty blocks it: it would tell Drona nothing.
  const hasWrittenGoal = !!answers.goalNote?.trim();
  const emptyNoteOpen = answers.goalNote != null && !hasWrittenGoal;
  const goalStepReady = hasWrittenGoal || (selectedGoals(answers).length > 0 && !emptyNoteOpen);
  useEffect(() => {
    if (!goalNoteOpen) return;
    const toEnd = () => goalScrollRef.current?.scrollToEnd({ animated: true });
    const sub = Keyboard.addListener('keyboardDidShow', toEnd);
    const t = setTimeout(toEnd, 80);
    return () => { sub.remove(); clearTimeout(t); };
  }, [goalNoteOpen]);

  // Analytics. One effect on `step` is the whole drop-off funnel: every beat
  // reports itself, so PostHog can rank the steps people quit on without a
  // call in each of the sixteen handlers.
  const onboardingStartedAt = useRef(Date.now());
  useEffect(() => {
    track('onboarding_started');
  }, []);
  const stepEnteredAt = useRef(Date.now());
  useEffect(() => {
    stepEnteredAt.current = Date.now();
    track('onboarding_step_viewed', {
      step,
      step_index: STEP_ORDER.indexOf(step),
      total_steps: STEP_ORDER.length,
      seconds_since_start: Math.round((Date.now() - onboardingStartedAt.current) / 1000),
    });
  }, [step]);
  // Forward vs back, from the two functions every step change flows through
  // (goTo for CTAs and the chevron, selectAndAdvance for single-select beats).
  const reportStepChange = useCallback((next: Step, method: 'cta' | 'auto_advance') => {
    const from = STEP_ORDER.indexOf(step);
    const to = STEP_ORDER.indexOf(next);
    if (to === from) return;
    const props = {
      step,
      step_index: from,
      seconds_on_step: Math.round((Date.now() - stepEnteredAt.current) / 1000),
    };
    if (to > from) track('onboarding_step_completed', { ...props, next_step: next, method });
    else track('onboarding_back', { ...props, prev_step: next });
  }, [step]);

  // Body/target inputs are picker-backed numbers, prefilled with population
  // medians (smart defaults): scan and adjust, never fill from scratch.
  const [ageYears, setAgeYears] = useState(24);
  // The session step's Custom wheel: open, and the minutes on it.
  const [sessionCustom, setSessionCustom] = useState(false);
  const [customMinutes, setCustomMinutes] = useState(DEFAULT_SESSION_MINUTES);
  const [weightUnit, setWeightUnit] = useState<'kg' | 'lbs'>('kg');
  const [heightUnit, setHeightUnit] = useState<'cm' | 'ft'>('cm');
  const [heightCm, setHeightCm] = useState(172);
  const [heightFt, setHeightFt] = useState(5);
  const [heightIn, setHeightIn] = useState(8);
  /** Current weight in the DISPLAY unit. */
  const [weightVal, setWeightVal] = useState(72.5);
  /** Goal weight in the DISPLAY unit; seeded from weight on first visit. */
  const [targetVal, setTargetVal] = useState(72.5);
  const targetTouched = useRef(false);
  // The same two weights in kg, unrounded: a unit switch reads these, so
  // flipping kg and lbs back and forth never drifts the number. Anything that
  // sets weightVal or targetVal (a future prefill from a saved profile, say)
  // must set these too, or the next unit switch jumps back to the old weight.
  const weightKgKept = useRef(72.5);
  // Height the same way: kept in exact cm, so cm -> ft, in -> cm never turns
  // 172 into 173. The ft and in refs let each wheel read the other's latest.
  const heightCmKept = useRef(172);
  const heightFtLatest = useRef(5);
  const heightInLatest = useRef(8);
  const targetKgKept = useRef(72.5);
  /** Chosen weekly rate (kg/week); null until a weight direction exists. */
  const [weeklyRate, setWeeklyRate] = useState<number | null>(null);

  const advanceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (advanceTimer.current) clearTimeout(advanceTimer.current);
  }, []);

  const toKg = useCallback(
    (v: number) => (weightUnit === 'lbs' ? Math.round((v / LBS_PER_KG) * 10) / 10 : v),
    [weightUnit],
  );

  // Onboarding hands out the program and no workouts at all. Phase 1's split
  // is built by Drona after sign-up, from the Goal screen, against the real
  // account; a generic starter week saved here would sit in the Routines tab
  // beside that split looking like a second plan nobody asked for.

  // Drona generation state. `buildReady` gates BuildMoment's final tick, so
  // the build screen elastically holds the thinking state while the LLM runs.
  const [buildReady, setBuildReady] = useState(false);
  const generationStarted = useRef(false);
  // The goal program (phases to the target date), same two-author contract:
  // Drona's when generation succeeds, the deterministic road otherwise.
  const [dronaProgram, setDronaProgram] = useState<GeneratedProgram | null>(null);
  // The reveal's Drona text box (lib/planEdit.ts): one change at a time, the
  // road goes to the part that moved and marks it (`planMoved`) as soon as the
  // answer lands. `editReply` is Drona's last answer.
  const [editReply, setEditReply] = useState<string | null>(null);
  // The changes that landed, oldest first: sent with the next one so Drona
  // keeps them ("no running", then "more cardio" stays run-free).
  const editHistory = useRef<string[]>([]);
  // Goes up each time the screen changes step. A change sent from the reveal
  // is dropped if the visitor left it (Back to pace) before the answer came:
  // that program was built from answers that may be old now.
  const editVisit = useRef(0);
  useEffect(() => { editVisit.current += 1; }, [step]);
  const [editBusy, setEditBusy] = useState(false);
  // The box is pinned above the main button. With the keyboard up the buttons
  // step aside, so only the box sits above the keys.
  const editOpenedTracked = useRef(false);
  const [planKbHeight, setPlanKbHeight] = useState(0);
  useEffect(() => {
    if (step !== 'plan') { setPlanKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => setPlanKbHeight(e.endCoordinates?.height ?? 0));
    const hideSub = Keyboard.addListener(hideEvt, () => setPlanKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, [step]);
  const [planVersion, setPlanVersion] = useState(0);
  const [planMoved, setPlanMoved] = useState<PlanChange | null>(null);
  const shownPhase = useRef(0);
  const planScrollRef = useRef<ScrollView>(null);
  // Protein and fat the person asked Drona for on the reveal.
  const [editedMacros, setEditedMacros] = useState<EditedMacros | null>(null);
  // The server said this phone or address used its changes (429).
  const [editServerLimit, setEditServerLimit] = useState(false);
  // 10 changes per onboarding run (successful ones), then Drona asks to sign up.
  const editGate = planEditGate({ editsDone: planVersion, serverLimit: editServerLimit });

  // Live pace context for the target step: uses the DRAFT target value (not
  // yet committed to answers) so the outcome card updates as the ruler moves.
  const paceCtx = useMemo(() => {
    const w = toKg(weightVal);
    const t = toKg(targetVal);
    if (!inRange(w, MIN_WEIGHT_KG, MAX_WEIGHT_KG) || !inRange(t, MIN_WEIGHT_KG, MAX_WEIGHT_KG)) return null;
    const diff = t - w;
    if (Math.abs(diff) < 1) return null;
    const direction: 'loss' | 'gain' = diff < 0 ? 'loss' : 'gain';
    return { direction, bounds: paceBounds(direction, w), draft: { ...answers, weightKg: w, goalWeightKg: t } };
  }, [answers, weightVal, targetVal, toKg]);

  // Seed / re-seed the rate at the recommended pace whenever direction flips.
  const lastDirection = useRef<'loss' | 'gain' | null>(null);
  useEffect(() => {
    const dir = paceCtx?.direction ?? null;
    if (dir !== lastDirection.current) {
      lastDirection.current = dir;
      setWeeklyRate(paceCtx ? paceCtx.bounds.recommended : null);
    }
  }, [paceCtx]);

  // Facts under a fast pace (we inform, never block), and the pace the
  // 1200-calorie floor really allows, so the goal date is a true one.
  const pace = useMemo(() => {
    if (!paceCtx || weeklyRate == null) return null;
    return paceFacts({
      direction: paceCtx.direction,
      weightKg: paceCtx.draft.weightKg!,
      rateKg: weeklyRate,
      heightCm: paceCtx.draft.heightCm,
      maintenanceKcal: maintenanceKcal(paceCtx.draft),
    });
  }, [paceCtx, weeklyRate]);

  // The pace the plan and its goal date use: the picked one, or the slower
  // one the calorie floor allows, or null when the floor leaves none (then
  // Drona picks the weeks). Calorie targets keep the picked pace: they are
  // already held at the floor.
  const planRate = weeklyRate == null ? null : goalDateRate(pace, weeklyRate);

  const targets = useMemo(
    () => dailyTargetsFor(answers, weeklyRate, editedMacros),
    [answers, weeklyRate, editedMacros],
  );

  const starterProgram = useMemo(
    () => buildStarterProgram(answers, { weeklyRateKg: planRate, targets }),
    [answers, planRate, targets],
  );
  const finalProgram = dronaProgram ?? starterProgram;

  // Reveal rows for the road. Each row opens: the one-line summary is what the
  // reveal is for, but a program the user has not read is a program they have
  // not agreed to, so the detail is one tap away rather than on another screen.

  const paceDate = useMemo(() => {
    if (!paceCtx || weeklyRate == null) return null;
    const rate = goalDateRate(pace, weeklyRate);
    if (rate == null) return null;
    const iso = projectGoalDateIso(paceCtx.draft, rate);
    if (!iso) return null;
    const [y, m, day] = iso.split('-').map(Number);
    const d = new Date(y, m - 1, day);
    return dayMonthLabel(d, d.getFullYear() !== new Date().getFullYear());
  }, [paceCtx, weeklyRate, pace]);

  // The same goal date as a length of time: "6 months".
  const paceIn = useMemo(() => {
    if (!paceCtx || weeklyRate == null) return null;
    const rate = goalDateRate(pace, weeklyRate);
    if (rate == null) return null;
    const iso = projectGoalDateIso(paceCtx.draft, rate);
    if (!iso) return null;
    const [y, m, day] = iso.split('-').map(Number);
    const now = new Date();
    const days = (new Date(y, m - 1, day).getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86400000;
    return paceDurationText(days);
  }, [paceCtx, weeklyRate, pace]);

  // After a change with Drona the program may end on another day ("shorter
  // phases"): the chart then shows the program's own end date.
  const planEndDate = useMemo(() => {
    const iso = planVersion > 0 ? finalProgram?.target_date : null;
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
    const [y, m, day] = iso.split('-').map(Number);
    const d = new Date(y, m - 1, day);
    return dayMonthLabel(d, d.getFullYear() !== new Date().getFullYear());
  }, [planVersion, finalProgram]);

  const pacedPreview = useMemo(() => {
    if (!paceCtx || weeklyRate == null) return null;
    return paceAdjustedTargets(paceCtx.draft, weeklyRate);
  }, [paceCtx, weeklyRate]);

  // Reveal headline: always a dated, quantified promise (paywall-plan.md,
  // Cal AI's "Lose 11 lbs by August 19" beat). Weight-direction users get
  // their own number and date; holding-steady users get the 12-week strength
  // horizon instead of the old undated PLAN_TITLES tagline.
  // The 12-week horizon a strength goal is dated to (the title and the chart).
  const strengthHorizon = useMemo(() => {
    const h = new Date(Date.now() + 84 * 24 * 3600 * 1000);
    return dayMonthLabel(h, h.getFullYear() !== new Date().getFullYear());
  }, []);
  const revealTitle = useMemo(() => {
    if (paceCtx && paceDate) {
      // Diff computed in the DISPLAY unit — targetVal/weightVal are already
      // in weightUnit, so the number and its label must both be in that unit.
      // The earlier version converted to kg then labeled "kg" regardless of
      // weightUnit, misrepresenting lbs users' delta on the funnel's
      // highest-stakes screen. Mirrors targetHint's approach further down.
      const diff = dec(Math.abs(targetVal - weightVal).toFixed(1).replace(/\.0$/, ''));
      return (paceCtx.direction === 'loss' ? tr('Down {diff} {weightUnit} by {planEndDate}.', { diff, weightUnit, planEndDate: planEndDate ?? paceDate }) : tr('Up {diff} {weightUnit} by {planEndDate}.', { diff, weightUnit, planEndDate: planEndDate ?? paceDate }));
    }
    return tr('Visibly stronger by {strengthHorizon}.', { strengthHorizon });
  }, [paceCtx, paceDate, planEndDate, targetVal, weightVal, weightUnit, strengthHorizon]);

  // The bold part of the commit card: "I am committed to my goal of …".
  // Weight goals get their number and date, like the reveal headline.
  const commitGoal = useMemo(() => {
    if (paceCtx && paceDate) {
      const diff = dec(Math.abs(targetVal - weightVal).toFixed(1).replace(/\.0$/, ''));
      return (paceCtx.direction === 'loss' ? tr('losing {diff} {weightUnit} by {paceDate}', { diff, weightUnit, paceDate }) : tr('gaining {diff} {weightUnit} by {paceDate}', { diff, weightUnit, paceDate }));
    }
    const goals = (language() === 'en' ? joinGoals : sayList)(selectedGoals(answers).map((g) => lc(GOAL_PHRASES[g])));
    return tr('{goals}, {frequency} days a week', { goals, frequency: answers.frequency ?? 3 });
  }, [paceCtx, paceDate, targetVal, weightVal, weightUnit, answers]);

  // Fire Drona generation the moment the commit step mounts: the hold ritual
  // and confetti buy ~6 s of overlap, plus however long the All done screen stays up, before the build screen appears,
  // and BuildMoment absorbs the rest elastically. One shot per session; any
  // failure quietly falls back to the deterministic plan (never surfaced).
  useEffect(() => {
    if (step !== 'commit' || generationStarted.current) return;
    generationStarted.current = true;
    const genStartedAt = Date.now();
    // No cancellation on step change: the user moves commit -> build while
    // the request is in flight, and the result must still land. Post-unmount
    // setState is a no-op in React 18, so this is safe.
    (async () => {
      // Which path built (or tried to build) the program. Outside the try so
      // a failure reports it too.
      let via: 'authed' | 'guest' = 'guest';
      try {
        const direction =
          answers.goalWeightKg && answers.weightKg && Math.abs(answers.goalWeightKg - answers.weightKg) >= 1
            ? answers.goalWeightKg < answers.weightKg ? 'loss' as const : 'gain' as const
            : null;
        const targetsPayload = targets
          ? { kcal: targets.kcal, protein: targets.protein, carb: targets.carb, fat: targets.fat }
          : null;

        const programExtras = { weeklyRateKg: planRate, targets };
        // Drona's program replaces the deterministic road when it arrives.
        // Returns the phase count so the generated event can report what
        // actually landed rather than what was asked for.
        const applyProgram = (raw: Record<string, unknown> | null): number => {
          if (!raw) return 0;
          const mappedProgram = dronaProgramFromStructured(raw, answers, programExtras);
          if (!mappedProgram) return 0;
          setDronaProgram(mappedProgram);
          return mappedProgram.phases.length;
        };

        // ONE forced-tool call, and it is the program. The week of workouts
        // is no longer generated here: it is built after the paywall from the Goal
        // screen, so it lands against a real user id instead of a guest blob.
        let phases = 0;
        // The guest path: structured intake + device id, no account needed.
        const requestGuest = async () => {
          const deviceId = await getDeviceId();
          const intake = buildAnonIntake(answers, {
            weeklyRateKg: planRate,
            direction,
            targets: targetsPayload,
          });
          return requestAnonOnboardingProgram({ deviceId, intake });
        };
        if (isSignedIn && getToken) {
          // Signed-in (re-onboarding / signed in before the intake): the Pro
          // path, with the user's own data and research. A free account may
          // use it once: the server spends the account's one free goal plan
          // (try_claim_free_goal_turn). If that is already spent it answers
          // 402 and this falls back to the deterministic program below. The
          // guest path is not tried: the free plan is once per account.
          via = 'authed';
          const token = await getToken();
          if (!token) throw new Error('no token');
          phases = applyProgram(await requestDronaOnboardingProgram({
            token,
            freshToken: () => getToken({ skipCache: true }),
            message: buildOnboardingProgramMessage(answers, programExtras),
          }));
        } else {
          // Guest-first funnel: no account yet. Anonymous, device-rate-limited
          // route. A 429 or any error just falls through to the deterministic
          // program below; the reveal never knows.
          phases = applyProgram(await requestGuest());
        }
        // Event names kept as they are so the existing funnel still lines
        // up; what onboarding generates is now the program, so it reports
        // phases where it used to report routines.
        track('onboarding_plan_generated', {
          source: 'drona',
          authed: !!(isSignedIn && getToken),
          via,
          phases,
          duration_ms: Date.now() - genStartedAt,
        });
      } catch (e) {
        /* fall back to the deterministic program; the reveal never knows */
        // Tracked because a high fallback rate is invisible in the UI by
        // design, and it is the single best predictor of a weak first plan.
        // `error` tells a spent free goal build ("HTTP 402") from a real
        // failure (a 5xx, a timeout, no token).
        track('onboarding_plan_failed', {
          authed: !!(isSignedIn && getToken),
          via,
          error: (e instanceof Error ? e.message : String(e)).slice(0, 80),
          duration_ms: Date.now() - genStartedAt,
        });
      } finally {
        setBuildReady(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot on commit entry
  }, [step]);

  const identity = onboardingIdentity(isSignedIn ? user?.id ?? null : null);

  const goTo = useCallback((next: Step) => {
    if (advanceTimer.current) {
      clearTimeout(advanceTimer.current);
      advanceTimer.current = null;
    }
    reportStepChange(next, 'cta');
    // Back on the welcome screen no path is chosen: each button sets its own.
    if (next === 'welcome') setConnectPath(false);
    setStep(next);
  }, [reportStepChange]);

  // The commit hold's lime flood and confetti play on the commit screen;
  // once the flood fades, the "All done!" screen slides in.
  const finishCommit = useCallback(() => {
    setCelebrating(false);
    if (step === 'commit') goTo('ready');
  }, [step, goTo]);

  const stepIndex = STEP_ORDER.indexOf(step);
  const nextStep = STEP_ORDER[Math.min(stepIndex + 1, STEP_ORDER.length - 1)];
  const prevStep: Step =
    connectPath && step === 'weight'
      ? 'goal'
      : step === 'interlude' || step === 'plan'
        ? (paceCtx ? 'pace' : 'target')
        : STEP_ORDER[Math.max(stepIndex - 1, 0)];

  // Android hardware/gesture back mirrors the header chevron instead of
  // popping the (single-entry) root stack, which would exit the app mid-quiz.
  // Same convention as StartWorkoutModal in the (app) layout.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 'welcome') return false; // let the OS handle it
      if (step === 'build') return true; // no backing out mid-build
      if (celebrating) return true; // committed: the build screen is next
      if (step === 'session' && sessionCustom) { setSessionCustom(false); return true; }
      goTo(STEP_ORDER[Math.max(STEP_ORDER.indexOf(step) - 1, 0)]);
      return true;
    });
    return () => sub.remove();
  }, [step, goTo, celebrating, sessionCustom]);

  // Single-select answers advance on their own after a beat, so the user sees
  // the selected state land before the screen moves. One tap per question.
  const selectAndAdvance = useCallback(
    (patch: Partial<OnboardingAnswers>) => {
      setAnswers((a) => ({ ...a, ...patch }));
      if (advanceTimer.current) clearTimeout(advanceTimer.current);
      const next = nextStep;
      advanceTimer.current = setTimeout(() => {
        advanceTimer.current = null;
        reportStepChange(next, 'auto_advance');
        setStep(next);
      }, 320);
    },
    [nextStep, reportStepChange],
  );

  const setWeightUnitTo = useCallback((nextUnit: 'kg' | 'lbs') => {
    if (nextUnit === weightUnit) return;
    setWeightVal(displayFromKg(weightKgKept.current, nextUnit));
    setTargetVal(displayFromKg(targetKgKept.current, nextUnit));
    setWeightUnit(nextUnit);
  }, [weightUnit]);

  const setHeightUnitTo = useCallback((nextUnit: 'cm' | 'ft') => {
    if (nextUnit === heightUnit) return;
    if (nextUnit === 'ft') {
      const totalInches = heightCmKept.current / 2.54;
      let feet = Math.floor(totalInches / 12);
      let inches = Math.round(totalInches - feet * 12);
      if (inches >= 12) {
        feet += 1;
        inches = 0;
      }
      const ft = Math.min(7, Math.max(4, feet));
      setHeightFt(ft);
      setHeightIn(inches);
      heightFtLatest.current = ft;
      heightInLatest.current = inches;
      setHeightUnit('ft');
      return;
    }
    setHeightCm(Math.min(MAX_HEIGHT_CM, Math.max(MIN_HEIGHT_CM, Math.round(heightCmKept.current))));
    setHeightUnit('cm');
  }, [heightUnit]);

  // The wheels open in the country's units (lib/unitPrefs.ts), and a pick here
  // is the person's choice for the whole app. The one weight question stands
  // for both the scale and the bar; Profile can split them.
  const { units: savedUnits, ready: unitsReady, setUnit } = basicInfo;
  useEffect(() => {
    if (!unitsReady) return;
    setWeightUnitTo(savedUnits.body);
    setHeightUnitTo(savedUnits.length);
  }, [unitsReady, savedUnits.body, savedUnits.length, setWeightUnitTo, setHeightUnitTo]);
  const pickWeightUnit = useCallback((u: 'kg' | 'lbs') => {
    setWeightUnitTo(u);
    setUnit('body', u, 'onboarding');
    setUnit('lift', u, 'onboarding');
  }, [setWeightUnitTo, setUnit]);
  const pickHeightUnit = useCallback((u: 'cm' | 'ft') => {
    setHeightUnitTo(u);
    setUnit('length', u, 'onboarding');
  }, [setHeightUnitTo, setUnit]);

  const onHeightCm = useCallback((v: number) => {
    setHeightCm(v);
    heightCmKept.current = v;
  }, []);
  const onHeightFt = useCallback((v: number) => {
    setHeightFt(v);
    heightFtLatest.current = v;
    heightCmKept.current = v * 30.48 + heightInLatest.current * 2.54;
  }, []);
  const onHeightIn = useCallback((v: number) => {
    setHeightIn(v);
    heightInLatest.current = v;
    heightCmKept.current = heightFtLatest.current * 30.48 + v * 2.54;
  }, []);

  const commitAgeStep = useCallback(() => {
    setAnswers((a) => ({
      ...a,
      ageYears: inRange(ageYears, MIN_AGE_YEARS, MAX_AGE_YEARS) ? ageYears : null,
    }));
    goTo('height');
  }, [ageYears, goTo]);

  const commitHeightStep = useCallback(() => {
    const cm = heightUnit === 'cm' ? heightCm : Math.round((heightFt * 30.48 + heightIn * 2.54) * 10) / 10;
    setAnswers((a) => ({
      ...a,
      heightCm: inRange(cm, MIN_HEIGHT_CM, MAX_HEIGHT_CM) ? cm : null,
    }));
    goTo('weight');
  }, [heightUnit, heightCm, heightFt, heightIn, goTo]);

  const commitWeightStep = useCallback(() => {
    const kg = toKg(weightVal);
    setAnswers((a) => ({
      ...a,
      weightKg: inRange(kg, MIN_WEIGHT_KG, MAX_WEIGHT_KG) ? kg : null,
    }));
    // Seed the goal weight from the current weight the first time through, so
    // the target step opens on "holding steady" and one flick sets direction.
    if (!targetTouched.current) {
      setTargetVal(weightVal);
      targetKgKept.current = weightKgKept.current;
    }
    goTo('target');
  }, [weightVal, toKg, goTo]);

  const commitTargetStep = useCallback(() => {
    const kg = toKg(targetVal);
    setAnswers((a) => ({
      ...a,
      goalWeightKg: inRange(kg, MIN_WEIGHT_KG, MAX_WEIGHT_KG) ? kg : null,
    }));
    // Pace is only a question when the target sets a direction; holding steady
    // goes straight to the reveal.
    goTo(paceCtx ? 'pace' : 'interlude');
  }, [targetVal, toKg, goTo, paceCtx]);

  // Live hint under the goal-weight ruler: name the direction so the number
  // feels read, not just stored.
  const targetHint = useMemo(() => {
    const diff = Math.round(Math.abs(targetVal - weightVal) * 10) / 10;
    if (diff < 1) return tr('Holding steady at your current weight. Good.');
    return targetVal < weightVal
      ? tr('{diff} {weightUnit} down. We will set your calories for it.', { diff, weightUnit })
      : tr('{diff} {weightUnit} up. We will set your calories for it.', { diff, weightUnit });
  }, [targetVal, weightVal, weightUnit]);

  const completeOnboarding = useCallback(
    async (opts: { createPlan: boolean; dest: '/(app)' | '/(app)/routines' }) => {
      if (finishing) return;
      setFinishing(true);
      const target = {
        isGuest: !isSignedIn,
        clerkId: isSignedIn ? user?.id ?? null : null,
        client: supabaseClient,
      };
      try {
        await saveOnboardingProfile(answers, targets, target);
        if (!target.isGuest) void claimVisitorInputs(supabaseClient, getDeviceId);
        // Keep the device-local goal weight in sync so Profile reflects the
        // intake immediately. The unit was saved when it was picked.
        if (answers.goalWeightKg && answers.goalWeightKg > 0) basicInfo.setGoalWeight(answers.goalWeightKg);
        // The program only. The workouts come from the Goal screen's build,
        // which the dashboard prompts for next.
        const firstPhaseId = opts.createPlan ? await saveOnboardingProgram(finalProgram, target) : null;
        await markOnboardingDone(identity);
        if (opts.createPlan) void flushNow();
        track('onboarding_completed', {
          created_plan: opts.createPlan,
          reveal_choice: revealChoiceFor(opts.dest),
          goal: answers.goal ?? null,
          goals: selectedGoals(answers).join(','),
          experience: answers.experience ?? null,
          days_per_week: answers.frequency ?? null,
          session_minutes: answers.sessionMinutes ?? null,
          routines: 0,
          has_injury_notes: !!answers.healthNotes,
          has_preferences: !!answers.routinePrefs,
          place: answers.place ?? null,
          seconds_total: Math.round((Date.now() - onboardingStartedAt.current) / 1000),
          outcome: 'saved',
        });
        // A saved program goes on to the paywall, then to phase 1's workouts
        // (lib/signupNext.ts). With a plan already, the app layout opens the
        // build as soon as it lets the person in.
        if (firstPhaseId && isSignedIn && opts.dest !== '/(app)/routines') {
          await markPhaseOwed(user?.id);
          // Asked again, like the app layout does: an old or missing answer
          // would show a payer the sale. Three seconds at most, then one tick
          // so the new answer is in the ref.
          await Promise.race([refreshCoachAccess(), new Promise((r) => setTimeout(r, 3000))]);
          await new Promise((r) => setTimeout(r, 0));
          const next = afterSignup({
            hasPro: accessHasPlan(coachAccessRef.current, 'pro'),
            hasConnect: accessHasPlan(coachAccessRef.current, 'connect'),
            canBuy: isPurchasesAvailable(),
          });
          router.replace((next === 'paywall' ? { pathname: '/upgrade', params: { flow: 'onboarding' } } : '/(app)') as any);
          return;
        }
        router.replace(opts.dest);
      } catch {
        // Never trap the user at the finish line, but say what happened;
        // everything here is recoverable from Profile and Routines later.
        toast.error(tr("Couldn't save everything. You can finish setup in Profile."));
        track('onboarding_completed', {
          outcome: 'save_failed',
          created_plan: opts.createPlan,
          reveal_choice: revealChoiceFor(opts.dest),
        });
        await markOnboardingDone(identity);
        router.replace('/(app)');
      } finally {
        setFinishing(false);
      }
    },
    [answers, targets, finalProgram, finishing, isSignedIn, user?.id, identity, router, toast, flushNow, supabaseClient, basicInfo, weightUnit, refreshCoachAccess],
  );

  // A change to the plan with Drona, from the reveal's text box.
  const sendPlanEdit = useCallback(async (change: string) => {
    if (editBusy || finishing || editGate === 'sign_up') return;
    const visit = editVisit.current;
    setEditBusy(true);
    const startedAt = Date.now();
    track('onboarding_plan_edit_sent', { chars: change.length, edits_before: planVersion, from_drona: dronaProgram != null });
    const say = (text: string) => setEditReply(text);
    try {
      const direction =
        answers.goalWeightKg && answers.weightKg && Math.abs(answers.goalWeightKg - answers.weightKg) >= 1
          ? answers.goalWeightKg < answers.weightKg ? 'loss' as const : 'gain' as const
          : null;
      const targetsPayload = targets
        ? { kcal: targets.kcal, protein: targets.protein, carb: targets.carb, fat: targets.fat }
        : null;
      const { program: raw, reply, daysPerWeek, macros } = await requestPlanEdit({
        deviceId: await getDeviceId(),
        intake: buildAnonIntake(answers, { weeklyRateKg: planRate, direction, targets: targetsPayload }),
        program: finalProgram,
        change,
        history: editHistory.current,
      });
      // Same mapping and pins as the first build: days a week and phase 1's
      // calories stay the answers. A program that fails them is not shown.
      if (visit !== editVisit.current) {
        track('onboarding_plan_edit_done', { ok: false, kind: 'left', ms: Date.now() - startedAt });
        return;
      }
      // New days a week or macros are new answers, so the pins carry them.
      const nextAnswers = daysPerWeek != null ? { ...answers, frequency: daysPerWeek } : answers;
      const nextMacros = macros ?? editedMacros;
      const mapped = dronaProgramFromStructured(raw, nextAnswers, {
        weeklyRateKg: planRate,
        targets: dailyTargetsFor(nextAnswers, weeklyRate, nextMacros),
      });
      if (!mapped) throw new PlanEditError('failed', 'program failed validation');
      if (daysPerWeek != null) setAnswers((a) => ({ ...a, frequency: daysPerWeek }));
      if (macros) setEditedMacros(macros);
      // The goal weight is the visitor's own answer, and the headline and the
      // chart show it: a change with Drona never moves it.
      setDronaProgram(withAnswerTarget(mapped, answers.goalWeightKg));
      setPlanMoved(planChange(finalProgram, mapped, shownPhase.current));
      editHistory.current = [...editHistory.current, change];
      setPlanVersion((v) => v + 1);
      haptics.success();
      say(shortReply(reply));
      track('onboarding_plan_edit_done', { ok: true, ms: Date.now() - startedAt, phases: mapped.phases.length });
    } catch (e) {
      const kind = e instanceof PlanEditError ? e.kind : 'failed';
      haptics.warning();
      // A used-up limit is the sign-up ask (the box shows it), not an error.
      if (kind === 'limit') setEditServerLimit(true);
      else say(planEditFailureCopy(kind));
      track('onboarding_plan_edit_done', {
        ok: false,
        kind,
        ms: Date.now() - startedAt,
        error: (e instanceof Error ? e.message : String(e)).slice(0, 80),
      });
    } finally {
      setEditBusy(false);
    }
  }, [editBusy, finishing, editGate, planVersion, dronaProgram, answers, targets, planRate, finalProgram, weeklyRate, editedMacros]);

  // Reveal CTA. A fresh visitor has no identity yet, so we stash the finished
  // intake and hand off to the auth screen; the (app) layout saves it under
  // whoever they become (signed-in or guest). Guests / signed-in users
  // re-onboarding save directly through the existing path.
  const finishOnboarding = useCallback(
    async (opts: { createPlan: boolean; dest: '/(app)' | '/(app)/routines' }) => {
      if (finishing) return;
      if (isFreshVisitor) {
        setFinishing(true);
        try {
          await setPendingOnboarding({
            answers,
            targets,
            program: finalProgram,
            programByDrona: dronaProgram != null,
            createPlan: opts.createPlan,
            dest: opts.dest,
            weightUnit,
            goalWeightKg: answers.goalWeightKg ?? null,
          });
          track('onboarding_completed', {
            outcome: 'handed_to_signup',
            created_plan: opts.createPlan,
            reveal_choice: revealChoiceFor(opts.dest),
            goal: answers.goal ?? null,
            goals: selectedGoals(answers).join(','),
            experience: answers.experience ?? null,
            days_per_week: answers.frequency ?? null,
            seconds_total: Math.round((Date.now() - onboardingStartedAt.current) / 1000),
          });
          router.replace({ pathname: '/(auth)', params: { mode: 'register' } });
        } finally {
          setFinishing(false);
        }
        return;
      }
      await completeOnboarding(opts);
    },
    [finishing, isFreshVisitor, answers, targets, finalProgram, dronaProgram, weightUnit, router, completeOnboarding],
  );

  // The short path's finish line (the weight step's Continue). Profile only,
  // no program. A fresh visitor stashes it and signs up; the (app) layout then
  // opens the paywall on the Your own AI side. A signed-in user saves and goes
  // there directly.
  const finishConnectPath = useCallback(async () => {
    if (finishing) return;
    setFinishing(true);
    const kg = toKg(weightVal);
    // Experience and days per week are pre-picked defaults on the long path.
    // This path never asks them, so they are not saved as if answered: the
    // user's own AI reads the profile.
    const a: OnboardingAnswers = {
      ...answers,
      weightKg: inRange(kg, MIN_WEIGHT_KG, MAX_WEIGHT_KG) ? kg : null,
      experience: null,
      frequency: null,
    };
    const done = {
      path: 'connect',
      created_plan: false,
      goal: a.goal ?? null,
      goals: selectedGoals(a).join(','),
      seconds_total: Math.round((Date.now() - onboardingStartedAt.current) / 1000),
    };
    // The weight step ends this path, so report it as completed here: goTo is
    // not called, and without this the funnel shows everyone quitting at weight.
    track('onboarding_step_completed', {
      step: 'weight',
      step_index: STEP_ORDER.indexOf('weight'),
      seconds_on_step: Math.round((Date.now() - stepEnteredAt.current) / 1000),
      next_step: isFreshVisitor ? 'signup' : 'paywall',
      method: 'cta',
      path: 'connect',
    });
    try {
      if (isFreshVisitor) {
        await setPendingOnboarding({
          answers: a,
          targets: null,
          program: null,
          createPlan: false,
          dest: '/(app)',
          weightUnit,
          goalWeightKg: null,
          connectFirst: true,
        });
        track('onboarding_completed', { ...done, outcome: 'handed_to_signup' });
        router.replace({ pathname: '/(auth)', params: { mode: 'register' } });
        return;
      }
      const target = {
        isGuest: !isSignedIn,
        clerkId: isSignedIn ? user?.id ?? null : null,
        client: supabaseClient,
      };
      try {
        await saveOnboardingProfile(a, null, target);
        track('onboarding_completed', { ...done, outcome: 'saved' });
      } catch {
        toast.error(tr("Couldn't save your goal and weight. You can set them in Profile."));
        track('onboarding_completed', { ...done, outcome: 'save_failed' });
      }
      await markOnboardingDone(identity);
      // Same rule as after sign-up (the (app) layout): a signed-in phone
      // account gets the paywall on the Your own AI side. A guest has no
      // account to connect, and the web has nothing to buy: the dashboard.
      // No fresh read here, unlike after sign-up: this user was signed in
      // for the whole intake, so the access answer landed long ago.
      const next = connectFirstNext({
        connectFirst: true,
        isSignedIn: !!isSignedIn,
        os: Platform.OS,
        // Already Pro, on a trial or on Connect: no sale, straight to setup.
        hasConnector: accessHasPlan(coachAccess, 'either'),
      });
      if (next?.to === 'connect-ai') router.replace({ pathname: '/connect-ai', params: { from: 'paywall' } } as any);
      else if (next?.to === 'paywall') router.replace({ pathname: '/upgrade', params: next.params } as any);
      else router.replace('/(app)');
    } finally {
      setFinishing(false);
    }
  }, [finishing, toKg, weightVal, answers, isFreshVisitor, weightUnit, router, isSignedIn, user?.id, supabaseClient, basicInfo, toast, identity, coachAccess]);

  // Onboarding is the front door now, so a fresh visitor (no identity yet)
  // has no plan to save on skip - they just want the sign-in screen for an
  // existing account. A guest or signed-in user re-visiting marks done and
  // returns to the app.
  const skipEverything = useCallback(async () => {
    if (finishing) return;
    track('onboarding_skipped', {
      step,
      step_index: STEP_ORDER.indexOf(step),
      is_fresh_visitor: isFreshVisitor,
      seconds_total: Math.round((Date.now() - onboardingStartedAt.current) / 1000),
    });
    if (isFreshVisitor) {
      router.replace({ pathname: '/(auth)', params: { mode: 'register' } });
      return;
    }
    setFinishing(true);
    try {
      await markOnboardingDone(identity);
      router.replace('/(app)');
    } finally {
      setFinishing(false);
    }
  }, [finishing, isFreshVisitor, identity, router, step]);

  // Placed after every hook (rules of hooks). No auth bounce: onboarding is
  // the front door, so fresh visitors (neither signed-in nor guest) view it
  // and convert at the reveal.
  if (!isLoaded || !guestLoaded) return null;

  const showHeader = step !== 'welcome' && step !== 'build';
  const progressIndex = PROGRESS_STEPS.indexOf(step);

  const welcome = step === 'welcome';

  return (
    <View style={[s.safeArea, { backgroundColor: welcome ? WELCOME_STAGE : C.background }]}>
      {/* The welcome screen IS the demo: the film fills the screen, status bar
          included, and loops behind the two buttons. */}
      {welcome && (
        <>
          <StatusBar style="light" />
          <DemoLoop />
          <LinearGradient
            // Dark well before the link: the food scene's keyboard is near white.
            // It starts below the film's opening words, so it never dims them.
            colors={WELCOME_SCRIM}
            locations={[0, 0.3, 1]}
            style={s.welcomeScrim}
            pointerEvents="none"
          />
        </>
      )}
      {/* Every question step sits on the app's sky, faded into the screen colour. */}
      {!welcome && step !== 'plan' && <HeroWash fade />}
      {/* The plan reveal sits on a soft sky (ProgramRoad's REVEAL_SKY). */}
      {step === 'plan' && (
        <Animated.View entering={FadeIn.duration(500)} style={StyleSheet.absoluteFill} pointerEvents="none">
          <LinearGradient colors={REVEAL_SKY[mode]} locations={[0, 0.5, 1]} style={StyleSheet.absoluteFill} />
        </Animated.View>
      )}
      <SafeAreaView style={[s.safeArea, { backgroundColor: 'transparent' }]}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          {showHeader && (
            <OnboardingHeader
              // Once committed, the confetti hands straight to the build.
              onBack={() => {
                if (celebrating) return;
                // Back from the Custom wheel returns to the session list.
                if (step === 'session' && sessionCustom) { setSessionCustom(false); return; }
                goTo(prevStep);
              }}
              progressIndex={connectPath ? (step === 'weight' ? 1 : 0) : progressIndex}
              progressTotal={connectPath ? 2 : PROGRESS_STEPS.length}
            />
          )}

          {step === 'welcome' && (
            <View style={[s.stepFill, s.welcomeFill]}>
              {/* The film carries the promise and the three features; only the
                  buttons sit on top of it, in the bottom quarter it keeps clear. */}
              <Animated.View entering={FadeInDown.delay(500).duration(450)} style={s.footer} onTouchStart={welcomeTouched}>
                <PrimaryCta
                  label={tr('Start with my goal')}
                  onPress={() => { setConnectPath(false); track('onboarding_path_chosen', { path: 'coach' }); goTo('goal'); }}
                  accessibilityLabel={tr('Start setup')}
                />
                {/* "Use my own AI" was here (removed 2026-11-28: one path through
                    sign-up). The connect path below stays for now, unused;
                    the paywall still sells the Your own AI plan. */}
                <TouchableOpacity
                  onPress={skipEverything}
                  disabled={finishing}
                  style={s.ghostLink}
                  accessibilityRole="button"
                  accessibilityLabel={isFreshVisitor ? tr('I already have an account') : tr('Skip setup')}
                >
                  <Text style={[s.ghostLinkText, { color: WELCOME_LINK }]}>
                    {isFreshVisitor ? tr('I already have an account') : tr('Skip setup')}
                  </Text>
                </TouchableOpacity>
              </Animated.View>
            </View>
          )}

          {step === 'goal' && (
            <QuestionStep
              stepKey="goal"
              question={tr('What are you training for?')}
              sub={connectPath ? tr('Your AI reads this. Pick all that apply.') : tr('Pick all that apply. Change them anytime.')}
              // One short line, only when it changes something: the goal step
              // must fit one screen with no scroll.
              caption={selectedGoals(answers).includes('fat_loss')
                ? tr('To lose fat, you will eat a little less than your body burns.')
                : undefined}
              compact
              keyboardTaps
              scrollRef={goalScrollRef}
              footer={
                <PrimaryCta
                  label={tr('Continue')}
                  disabled={!goalStepReady}
                  onPress={() => goTo(connectPath ? 'weight' : 'experience')}
                />
              }
            >
              <View style={s.optionsCompact}>
                {GOAL_OPTIONS.map((opt, idx) => (
                  <OptionCard
                    key={opt.value}
                    index={idx}
                    icon={opt.icon}
                    title={opt.title}
                    multiple
                    compact
                    selected={selectedGoals(answers).includes(opt.value)}
                    onPress={() => setAnswers((a) => ({ ...a, ...toggleGoal(a, opt.value) }))}
                  />
                ))}
                {/* A goal in their own words: the plan builder and Drona's
                    memory both get it (goal_detail), so a niche goal like a race
                    date or a comeback from injury shapes the program. */}
                <OptionCard
                  index={GOAL_OPTIONS.length}
                  icon="edit-3"
                  title={tr('Something else')}
                  multiple
                  compact
                  selected={answers.goalNote != null}
                  onPress={() => {
                    if (answers.goalNote != null) stashedGoalNote.current = answers.goalNote;
                    const next = answers.goalNote == null ? stashedGoalNote.current : null;
                    setAnswers((a) => ({ ...a, goalNote: next }));
                  }}
                />
              </View>
              {answers.goalNote != null && (
                <TextAreaField
                  value={answers.goalNote}
                  onChangeText={(text) => setAnswers((a) => ({ ...a, goalNote: text }))}
                  placeholder={tr('e.g. Run a half marathon in March')}
                  accessibilityLabel={tr('Your goal in your own words')}
                  autoFocus
                  compact
                />
              )}
            </QuestionStep>
          )}

          {step === 'experience' && (
            <QuestionStep
              stepKey="experience"
              question={tr('How long have you been working out?')}
              sub={tr('So we start you at the right level.')}
            >
              <View style={s.options}>
                {EXPERIENCE_OPTIONS.map((opt, idx) => (
                  <OptionCard
                    key={opt.value}
                    index={idx}
                    icon={opt.icon}
                    title={opt.title}
                    sub={opt.sub}
                    selected={answers.experience === opt.value}
                    onPress={() => selectAndAdvance({ experience: opt.value })}
                  />
                ))}
              </View>
            </QuestionStep>
          )}

          {step === 'source' && (
            <QuestionStep
              stepKey="source"
              question={tr('How did you find Overload?')}
              compact
              footer={
                <PrimaryCta
                  label={tr('Skip for now')}
                  onPress={() => {
                    // Tells a skip apart from someone who quit on this step.
                    if (!heardFrom && !sourceSkipSent.current) {
                      sourceSkipSent.current = true;
                      track('acquisition_source_answered', { source: 'skipped' });
                    }
                    goTo(nextStep);
                  }}
                />
              }
            >
              <View style={s.options}>
                {SOURCE_OPTIONS.map((opt, idx) => (
                  <OptionCard
                    key={opt.value}
                    index={idx}
                    icon={opt.icon}
                    title={opt.title}
                    compact
                    selected={heardFrom === opt.value}
                    onPress={() => {
                      // Back and the same tap again is not a second answer.
                      if (heardFrom !== opt.value) {
                        track('acquisition_source_answered', { source: opt.value, changed: heardFrom != null });
                        setUserPropsOnce({ heard_from: opt.value });
                      }
                      setHeardFrom(opt.value);
                      selectAndAdvance({});
                    }}
                  />
                ))}
              </View>
            </QuestionStep>
          )}

          {step === 'frequency' && (
            <QuestionStep
              stepKey="frequency"
              question={tr('How many days a week?')}
              sub={tr('Pick what you can really keep up. You can change it later.')}
              footer={<PrimaryCta label={tr('Continue')} onPress={() => goTo('session')} />}
            >
                <Animated.View entering={FadeInDown.delay(120).duration(400)} style={{ marginTop: Spacing.lg }}>
                  <FrequencyStory
                    value={answers.frequency ?? 3}
                    onChange={(days) => setAnswers((a) => ({ ...a, frequency: days }))}
                  />
                </Animated.View>
            </QuestionStep>
          )}

          {step === 'session' && !sessionCustom && (
            <QuestionStep
              stepKey="session"
              question={tr('How long can you train each time?')}
              sub={tr('I will fit every workout inside it.')}
            >
              <View style={s.options}>
                {SESSION_LENGTH_OPTIONS.map((opt, idx) => (
                  <OptionCard
                    key={opt.minutes}
                    index={idx}
                    icon={opt.icon}
                    title={opt.title}
                    sub={opt.sub}
                    selected={(answers.sessionMinutes ?? DEFAULT_SESSION_MINUTES) === opt.minutes}
                    onPress={() => selectAndAdvance({ sessionMinutes: opt.minutes })}
                  />
                ))}
                {/* Custom: any whole minute, on a wheel (lib/sessionLength.ts). */}
                <OptionCard
                  index={SESSION_LENGTH_OPTIONS.length}
                  icon="sliders"
                  title={tr('Custom')}
                  sub={customSessionSub(answers.sessionMinutes)}
                  selected={answers.sessionMinutes != null && !isPresetSessionMinutes(answers.sessionMinutes)}
                  onPress={() => {
                    track('onboarding_session_custom_opened', {});
                    // A preset tapped a moment ago must not move the screen on
                    // under the wheel.
                    if (advanceTimer.current) { clearTimeout(advanceTimer.current); advanceTimer.current = null; }
                    if (answers.sessionMinutes != null) setCustomMinutes(answers.sessionMinutes);
                    setSessionCustom(true);
                  }}
                />
              </View>
            </QuestionStep>
          )}

          {step === 'session' && sessionCustom && (
            <QuestionStep
              stepKey="session-custom"
              question={tr('How many minutes?')}
              sub={tr('I will fit every workout inside it.')}
              footer={
                <PrimaryCta
                  label={tr('Continue')}
                  onPress={() => {
                    setSessionCustom(false);
                    selectAndAdvance({ sessionMinutes: customMinutes });
                  }}
                />
              }
            >
              <View style={s.heroCenter}>
                <NumberWheel
                  min={CUSTOM_SESSION_MIN}
                  max={CUSTOM_SESSION_MAX}
                  value={customMinutes}
                  onChange={setCustomMinutes}
                  accessibilityLabel={tr('Minutes per workout')}
                />
                <Text style={[s.wheelUnit, { color: C.textMuted }]}>{tr('minutes')}</Text>
                <TouchableOpacity
                  onPress={() => setSessionCustom(false)}
                  style={s.ghostLink}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Pick from the list')}
                >
                  <Text style={[s.ghostLinkText, { color: C.textMuted }]}>{tr('Pick from the list')}</Text>
                </TouchableOpacity>
              </View>
            </QuestionStep>
          )}

          {step === 'health' && (
            <QuestionStep
              stepKey="health"
              question={tr('Anything I should train around?')}
              sub={tr('Injuries, pain or past surgeries. We plan around them.')}
              keyboardTaps
              footer={
                <PrimaryCta
                  label={answers.healthNotes?.trim() ? tr('Continue') : tr('Skip for now')}
                  onPress={() => goTo('place')}
                />
              }
            >
                <TextAreaField
                  value={answers.healthNotes ?? ''}
                  onChangeText={(text) => setAnswers((a) => ({ ...a, healthNotes: text }))}
                  placeholder={tr('e.g. Sore left knee')}
                  accessibilityLabel={tr('Physical or medical notes')}
                />
                <MedicalDisclaimer variant="line" style={{ marginTop: Spacing.lg }} />
            </QuestionStep>
          )}

          {step === 'place' && (
            <QuestionStep
              stepKey="place"
              question={tr('What can you train with?')}
              sub={tr('I only pick moves you can really do.')}
            >
              <View style={s.options}>
                {PLACE_OPTIONS.map((opt, idx) => (
                  <OptionCard
                    key={opt.value}
                    index={idx}
                    icon={opt.icon}
                    title={opt.title}
                    sub={opt.sub}
                    selected={answers.place === opt.value}
                    onPress={() => selectAndAdvance({ place: opt.value })}
                  />
                ))}
              </View>
            </QuestionStep>
          )}

          {step === 'prefs' && (
            <QuestionStep
              stepKey="prefs"
              question={tr('How do you like to train?')}
              sub={tr('Moves you like or skip. Yoga, walks or runs you want in the plan.')}
              keyboardTaps
              footer={
                <PrimaryCta
                  label={answers.routinePrefs?.trim() ? tr('Continue') : tr('Skip for now')}
                  onPress={() => goTo('gender')}
                />
              }
            >
                <TextAreaField
                  value={answers.routinePrefs ?? ''}
                  onChangeText={(text) => setAnswers((a) => ({ ...a, routinePrefs: text }))}
                  placeholder={tr('e.g. No jumping, yoga once a week')}
                  accessibilityLabel={tr('Routine preferences')}
                />
            </QuestionStep>
          )}

          {step === 'gender' && (
            <QuestionStep
              stepKey="gender"
              question={tr('What is your sex?')}
              sub={tr('It helps us set your calories and your plan.')}
            >
              {/* The same rows as every other choice step (icon, name, radio). */}
              <View style={s.options}>
                {(
                  [
                    { value: 'M', label: tr('Male') },
                    { value: 'F', label: tr('Female') },
                    { value: 'O', label: tr('Other||sex') },
                  ] as const
                ).map((g, idx) => (
                  <OptionCard
                    key={g.value}
                    index={idx}
                    icon="user"
                    title={g.label}
                    compact
                    selected={answers.gender === g.value}
                    onPress={() => selectAndAdvance({ gender: g.value })}
                  />
                ))}
              </View>
            </QuestionStep>
          )}

          {step === 'age' && (
            <QuestionStep
              stepKey="age"
              question={tr('How old are you?')}
              sub={tr('It helps us set your daily calories.')}
              footer={<PrimaryCta label={tr('Continue')} onPress={commitAgeStep} />}
            >
                <View style={s.heroCenter}>
                  <NumberWheel
                    min={MIN_AGE_YEARS}
                    max={100}
                    value={ageYears}
                    onChange={setAgeYears}
                    accessibilityLabel={tr('Age in years')}
                  />
                </View>
            </QuestionStep>
          )}

          {step === 'height' && (
            <QuestionStep
              stepKey="height"
              question={tr('How tall are you?')}
              sub={tr('It helps us set your daily calories.')}
              footer={<PrimaryCta label={tr('Continue')} onPress={commitHeightStep} />}
            >
                <View style={s.heroCenter}>
                  <View style={s.wheelRow}>
                    {heightUnit === 'cm' ? (
                      <NumberWheel
                        min={MIN_HEIGHT_CM}
                        max={220}
                        width={140}
                        value={heightCm}
                        onChange={onHeightCm}
                        accessibilityLabel={tr('Height in centimeters')}
                      />
                    ) : (
                      <>
                        <NumberWheel
                          min={4}
                          max={7}
                          width={70}
                          value={heightFt}
                          onChange={onHeightFt}
                          accessibilityLabel={tr('Height, feet')}
                        />
                        <NumberWheel
                          min={0}
                          max={11}
                          width={70}
                          value={heightIn}
                          onChange={onHeightIn}
                          accessibilityLabel={tr('Height, inches')}
                        />
                      </>
                    )}
                    <UnitWheel
                      options={HEIGHT_UNITS}
                      value={heightUnit}
                      onChange={pickHeightUnit}
                      accessibilityLabel={(heightUnit === 'cm' ? tr('Height unit, now centimeters') : tr('Height unit, now feet and inches'))}
                    />
                  </View>
                </View>
            </QuestionStep>
          )}

          {step === 'weight' && (
            <QuestionStep
              stepKey="weight"
              question={tr('What do you weigh today?')}
              sub={connectPath ? tr('Last one. Your AI uses it for your numbers.') : tr('Just a starting point. We watch the trend.')}
              footer={
                <PrimaryCta
                  label={tr('Continue')}
                  disabled={connectPath && finishing}
                  onPress={connectPath ? finishConnectPath : commitWeightStep}
                />
              }
            >
                <Animated.View entering={FadeInDown.delay(120).duration(400)} style={s.heroCenter}>
                  <View style={s.wheelRow}>
                    <WeightWheel
                      // A new unit is a new scale: start the wheels fresh on it.
                      key={weightUnit}
                      min={WEIGHT_WHEEL[weightUnit].min}
                      max={WEIGHT_WHEEL[weightUnit].max}
                      value={weightVal}
                      onChange={(v) => {
                        setWeightVal(v);
                        weightKgKept.current = kgFromDisplay(v, weightUnit);
                        // Mirror every stop into answers so the saved number, the
                        // reveal and the program all read the wheel's final value.
                        const kg = toKg(v);
                        setAnswers((a) => ({ ...a, weightKg: inRange(kg, MIN_WEIGHT_KG, MAX_WEIGHT_KG) ? kg : null }));
                      }}
                      accessibilityLabel={(weightUnit === 'kg' ? tr('Weight in kilograms') : tr('Weight in pounds'))}
                    />
                    <UnitWheel
                      options={WEIGHT_UNITS}
                      value={weightUnit}
                      onChange={pickWeightUnit}
                      width={72}
                      accessibilityLabel={tr('Weight unit, now {weightUnit}', { weightUnit })}
                    />
                  </View>
                </Animated.View>
            </QuestionStep>
          )}

          {step === 'target' && (
            <QuestionStep
              stepKey="target"
              question={tr('What weight do you want to reach?')}
              sub={tr('This tells us if you should eat more or less.')}
              footer={<PrimaryCta label={tr('Continue')} onPress={commitTargetStep} />}
            >
                <Animated.View entering={FadeInDown.delay(100).duration(400)} style={s.heroCenter}>
                  <View style={s.wheelRow}>
                    <WeightWheel
                      key={weightUnit}
                      min={WEIGHT_WHEEL[weightUnit].min}
                      max={WEIGHT_WHEEL[weightUnit].max}
                      value={targetVal}
                      onChange={(v) => {
                        targetTouched.current = true;
                        setTargetVal(v);
                        targetKgKept.current = kgFromDisplay(v, weightUnit);
                        // Same mirror as the weight wheel.
                        const kg = toKg(v);
                        setAnswers((a) => ({ ...a, goalWeightKg: inRange(kg, MIN_WEIGHT_KG, MAX_WEIGHT_KG) ? kg : null }));
                      }}
                      accessibilityLabel={(weightUnit === 'kg' ? tr('Goal weight in kilograms') : tr('Goal weight in pounds'))}
                    />
                    <UnitWheel
                      options={WEIGHT_UNITS}
                      value={weightUnit}
                      onChange={pickWeightUnit}
                      width={72}
                      accessibilityLabel={tr('Weight unit, now {weightUnit}', { weightUnit })}
                    />
                  </View>
                  <Text style={[s.targetHint, { color: C.textDim, textAlign: 'center' }]}>{targetHint}</Text>
                </Animated.View>
            </QuestionStep>
          )}

          {step === 'pace' && (
            <QuestionStep
              stepKey="pace"
              question={tr('How fast do you want to get there?')}
              sub={tr('Pick a speed you can keep up.')}
              footer={<PrimaryCta label={tr('Continue')} onPress={() => goTo('interlude')} />}
            >
                {paceCtx && weeklyRate != null && (
                  <Animated.View entering={FadeInDown.delay(100).duration(400)} style={{ flexGrow: 1, justifyContent: 'center' }}>
                    <PaceSlider
                      min={paceCtx.bounds.min}
                      max={paceCtx.bounds.max}
                      recommended={paceCtx.bounds.recommended}
                      value={weeklyRate}
                      unitLabel={weightUnit}
                      onUnitChange={pickWeightUnit}
                      tone={pace?.tone}
                      caption={paceCtx.direction === 'loss' ? tr('Weight loss a week') : tr('Weight gain a week')}
                      onChange={setWeeklyRate}
                    />
                    <View style={s.paceCard}>
                      {pace?.floored && pace.realRateKg == null
                        ? <Text style={[s.paceCardTitle, { color: C.foreground }]}>{tr('No goal date yet')}</Text>
                        : <PaceDate lead={tr('Goal in about')} date={paceIn ?? '...'} tone={pace?.tone} textStyle={s.paceCardTitle} />}
                      {paceDate && !(pace?.floored && pace.realRateKg == null) && (
                        <Text style={[s.paceCardSub, { color: C.textMuted }]}>{tr('By {paceDate}', { paceDate })}</Text>
                      )}
                      {pacedPreview && (
                        <Text style={[s.paceCardSub, { color: C.textMuted }]}>
                          {tr('Eat about {kcal} calories and {protein}g protein a day', { kcal: pacedPreview.kcal.toLocaleString(locale()), protein: pacedPreview.protein })}
                        </Text>
                      )}
                    </View>
                    <PaceWarning pace={pace} />
                  </Animated.View>
                )}
            </QuestionStep>
          )}

          {step === 'interlude' && (
            <QuestionStep
              stepKey="interlude"
              question={tr('I’m Drona AI, your coach.')}
              sub={tr('{frequency} days a week{x}{x2}.', { frequency: answers.frequency ?? 3, x: paceDate ? tr(', on track for {date}', { date: paceDate }) : '', x2: targets ? tr(', {kcal} calories a day', { kcal: targets.kcal.toLocaleString(locale()) }) : '' })}
              footer={<PrimaryCta label={tr('Sounds good')} onPress={() => goTo('commit')} />}
            >
                <Animated.View entering={FadeInDown.delay(120).duration(400)} style={s.heroCenter}>
                  {/* The same orb as the paywall's trust screen, so Drona reads
                      as the one setting the route. */}
                  <DronaHeroOrb />
                  <View style={s.claimList}>
                    {[
                      tr('I make your plan and watch how it goes'),
                      tr('If you fall behind, I change the plan'),
                      tr('So you still reach your goal on time'),
                    ].map((line, idx) => (
                      <Animated.View
                        key={line}
                        entering={FadeInDown.delay(260 + idx * 120).duration(400)}
                        style={s.claimRow}
                      >
                        <View style={[s.claimMark, { backgroundColor: revealSurface(mode).chip }]}>
                          <Icon name="check" size={IconSize.xs} color={C.accentText} />
                        </View>
                        <Text style={[s.claimText, { color: C.foreground }]}>{line}</Text>
                      </Animated.View>
                    ))}
                  </View>
                </Animated.View>
            </QuestionStep>
          )}

          {step === 'commit' && (
            <QuestionStep stepKey="commit" question={tr('Commit to your goal')}>
                <CommitmentHold
                  goal={commitGoal}
                  promise={tr('I will log my sessions, eat to my targets, and hold myself accountable.')}
                  onCommitted={() => setCelebrating(true)}
                  onDone={finishCommit}
                />
            </QuestionStep>
          )}

          {step === 'ready' && (
            <View style={s.stepFill}>
              <CommitReady title={tr('Time to build your custom plan!')} />
              <View style={s.readyFooter}>
                <PrimaryCta label={tr('Continue')} onPress={() => goTo('build')} />
              </View>
            </View>
          )}

          {step === 'build' && (
            <Animated.View key="build" entering={FadeIn.duration(250)} style={s.stepFill}>
              <BuildMoment
                lines={[
                  tr('Reading your answers'),
                  tr('Planning the weeks to your goal'),
                  tr('Picking exercises for you'),
                  tr('Working out your daily calories'),
                  tr('Setting up your first week'),
                ]}
                ready={buildReady}
                onDone={() => goTo('plan')}
              />
            </Animated.View>
          )}

          {step === 'plan' && (
            <QuestionStep
              stepKey="plan"
              question={revealTitle}
              sub={tr('Change it any time with Drona AI.')}
              keyboardTaps
              scrollRef={planScrollRef}
              footer={(
                <>
                  {/* Change it with Drona before saving (lib/planEdit.ts). */}
                  <PlanEditBox
                    busy={editBusy}
                    reply={editReply}
                    signUpText={editGate === 'sign_up' ? planEditSignUpCopy(isFreshVisitor).text : null}
                    leftCopy={planEditLeftCopy(planVersion)}
                    onSend={sendPlanEdit}
                    onFocus={() => {
                      if (editOpenedTracked.current) return;
                      editOpenedTracked.current = true;
                      track('onboarding_plan_edit_opened', { edits_before: planVersion });
                    }}
                  />
                  {/* Typing a change: the buttons step aside so the box has room. */}
                  {planKbHeight <= 0 && (
                    <>
                      <PrimaryCta
                        label={isFreshVisitor ? tr('Save my plan') : tr('Start my plan')}
                        onPress={() => {
                          // Out of changes: Drona's ask above points at this button.
                          if (editGate === 'sign_up') track('onboarding_plan_edit_sign_up', { edits: planVersion, server_limit: editServerLimit, fresh: isFreshVisitor });
                          void finishOnboarding(REVEAL_CHOICES.plan);
                        }}
                        loading={finishing}
                        // Drona is still changing the plan: saving now would keep the old one.
                        disabled={editBusy}
                        accessibilityLabel={isFreshVisitor ? tr('Save my plan') : tr('Start my plan')}
                      />
                      <TouchableOpacity
                        onPress={() => finishOnboarding(REVEAL_CHOICES.own_routines)}
                        disabled={finishing || editBusy}
                        style={s.ghostLink}
                        accessibilityRole="button"
                        accessibilityLabel={tr('Build my own routines')}
                      >
                        <Text style={[s.ghostLinkText, { color: C.textMuted }]}>{tr("I'll build my own routines")}</Text>
                      </TouchableOpacity>
                    </>
                  )}
                </>
              )}
            >
                {/* The road: the program's phases, so the reveal shows the whole
                    route to the goal and not just week one. */}
                {/* Phase 1 shows first: it is the part that starts now. */}
                <ProgramRoad
                  program={finalProgram}
                  look="reveal"
                  busy={editBusy}
                  moved={planMoved}
                  onPhaseShown={(i) => { shownPhase.current = i; }}
                  // A little above the part, so its top edge is clear.
                  onMovedAt={(y) => planScrollRef.current?.scrollTo({ y: Math.max(0, y - 24), animated: true })}
                  // A weight goal plots its own numbers; a strength goal has no
                  // number to plot, so the line only says the direction.
                  trajectory={
                    paceCtx && paceDate
                      ? { direction: paceCtx.direction, startLabel: tr('Now · {weightVal} {weightUnit}', { weightVal, weightUnit }), endLabel: `${planEndDate ?? paceDate} · ${targetVal} ${weightUnit}` }
                      : { direction: null, startLabel: tr('Today'), endLabel: strengthHorizon }
                  }
                />

                {/* The calories live in phase 1 of the plan above. These lines only
                    cover what the plan cannot say. */}
                {targets ? (
                  <>
                    {finalProgram.phases[0]?.diet.calories == null && (
                      <Text style={[s.fuelSkipped, { color: C.textSecondary }]}>
                        {tr('Eat {kcal} calories a day. Protein {protein}g, carbs {carb}g, fat {fat}g.', { kcal: targets.kcal.toLocaleString(locale()), protein: targets.protein, carb: targets.carb, fat: targets.fat })}
                      </Text>
                    )}
                    {!isSignedIn && (
                      <Text style={[s.fuelSkipped, { color: C.textMuted }]}>
                        {tr('Sign in to keep these targets.')}
                      </Text>
                    )}
                  </>
                ) : (
                  <Text style={[s.fuelSkipped, { color: C.textMuted }]}>
                    {tr('Skipped the stats, so no calorie targets yet. Add age and weight in Profile and I will size them.')}
                  </Text>
                )}

            </QuestionStep>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

/** The film's dark slate (WELCOME_STAGE), a little deeper, fading in under the buttons. */
const WELCOME_SCRIM = ['rgba(8,10,16,0)', 'rgba(8,10,16,0.85)', 'rgba(8,10,16,0.96)'] as const;
/** The secondary link on the film: light in either theme. */
const WELCOME_LINK = 'rgba(255,255,255,0.72)';

/** A long line held to a few lines; a tap opens the rest. */
const s = StyleSheet.create({
  safeArea: { flex: 1 },
  stepFill: { flex: 1 },
  // Same as QuestionStep's pinned footer.
  readyFooter: { paddingHorizontal: Spacing.xxl, paddingBottom: Spacing.lg, paddingTop: Spacing.sm },

  // Welcome
  welcomeFill: { justifyContent: 'flex-end' },
  // Under the buttons only: the film keeps its bottom quarter clear for them.
  welcomeScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '26%' },

  // Question steps
  options: { gap: Spacing.md },
  optionsCompact: { gap: Spacing.sm },


  // Body basics + target
  heroCenter: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md },
  wheelUnit: { fontSize: FontSize.base, marginTop: -Spacing.sm },
  // A value wheel (or two) and the unit wheel beside it.
  wheelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm },
  targetHint: {
    fontSize: FontSize.sm,
    lineHeight: 19,
    marginTop: Spacing.md,
  },
  paceCard: {
    marginTop: Spacing.xl,
    alignItems: 'center',
    gap: 4,
  },
  paceCardTitle: {
    fontFamily: FontFamily.onboardingHeading,
    fontSize: 22,
  },
  paceCardSub: { fontSize: FontSize.md },

  // Plan
  fuelSkipped: {
    fontSize: FontSize.sm,
    lineHeight: 19,
    marginTop: Spacing.lg,
  },

  // Footer / CTAs
  footer: {
    paddingHorizontal: Spacing.xxl,
    paddingBottom: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  claimList: { gap: Spacing.lg, marginTop: Spacing.xxl, alignSelf: 'stretch' },
  // Left-aligned rows: centered rows put each check mark in a different place.
  claimRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  claimMark: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  claimText: { fontFamily: FontFamily.onboardingBody, fontSize: 16, lineHeight: 22, flexShrink: 1 },
  // The welcome screen's second choice: quiet glass on the film, so the lime
  // button stays the one loud thing.
  welcomeSecond: {
    minHeight: 56,
    marginTop: Spacing.md,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.10)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  welcomeSecondText: { fontSize: FontSize.lg, fontWeight: '600', color: '#ffffff' },
  welcomeSecondSub: { fontSize: FontSize.sm, color: 'rgba(255,255,255,0.72)', marginTop: 1 },
  ghostLink: { alignItems: 'center', paddingVertical: Spacing.lg },
  ghostLinkText: { fontSize: FontSize.base },
});
