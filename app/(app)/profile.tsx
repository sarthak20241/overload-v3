import { useRenderCost } from '@/hooks/useRenderCost';
import { keyboardCover } from '@/hooks/keyboardCover';
import { useState, useEffect, useRef, useCallback, memo } from 'react';
import {
  BackHandler,
  Keyboard,
  Image,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { useRouter, useFocusEffect } from 'expo-router';
import Constants from 'expo-constants';
import { PostHogMaskView } from 'posthog-react-native';
import { deleteOverloadAccount } from '@/lib/deleteOverloadAccount';
import { useClerkUser } from '@/hooks/useClerkUser';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/ui/Icon';
import Animated, {
  FadeInDown, useSharedValue, useAnimatedStyle, withTiming,
  FadeIn, FadeOut,
} from 'react-native-reanimated';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { HeroWash } from '@/components/ui/HeroWash';
import { PageSheet } from '@/components/ui/PageSheet';
import { THEME_NAMES } from '@/lib/themeNames';
import { readCardHistory } from '@/lib/dronaCard';
import { waitingCount } from '@/lib/dronaInbox';
import { track, flushAnalytics } from '@/lib/analytics';
import { openStorePage } from '@/lib/storeReview';
import { isSupabaseConfigured, useSupabaseClient } from '@/lib/supabase';
import { getGuestWorkouts, getGuestProfile, updateGuestProfile, type GuestProfile } from '@/lib/guestStore';
import { invalidateCustomExercisesCache } from '@/components/routines/ExercisePickerSheet';
import { getLevelInfo, getTierForLevel, isMaxLevel, tierDisplayColor } from '@/lib/xp';
import type { CoachGoal, ExperienceLevel } from '@/lib/types';
import { selectedGoals, toggleGoal } from '@/lib/fitnessGoals';
import { ThemedAlert } from '@/components/ui/ThemedAlert';
import { Portal } from '@/components/ui/Portal';
import { SheetTextInput } from '@/components/ui/SheetTextInput';
import { useSheetSlide } from '@/hooks/useSheetSlide';
import { WorkoutSettingsSheet } from '@/components/workout/WorkoutSettingsSheet';
import { MedicalDisclaimer } from '@/components/health/MedicalDisclaimer';
import {
  loadWeightLog, saveWeightLog, loadBodyFatLog, saveBodyFatLog,
  type WeightEntry, type BodyFatEntry,
} from '@/lib/bodyStats';
import { useBasicInfo } from '@/hooks/useBasicInfo';
import { formatWeight, fromKg, parseWeightInput, weightLogInUnit } from '@/lib/bodyLog';
import { useToast } from '@/components/ui/Toast';
import { bodyFatLog as serverBodyFatLog, localDayISO, weightLog as serverWeightLog } from '@/lib/bodyLogSync';
import { setGuestMode, useIsGuestSession } from '@/lib/guestMode';
import { flushQueue, getPendingCount, getPendingWorkouts } from '@/lib/syncQueue';
import { flushRoutineQueue, getPendingRoutineCount } from '@/lib/routineQueue';
import { flushEditQueue, getPendingEditCount } from '@/lib/editQueue';
import { useSync } from '@/components/SyncProvider';
import { clearUserCache, hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { clearCoachConversations } from '@/lib/coachConversations';
import { signOutAndCleanUp } from '@/lib/signOutCleanup';
import { useAdminCheck } from '@/hooks/useAdminCheck';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { isLifetimeTier, PLAN_BENEFITS, tierLabel, trialDaysLeftLabel } from '@/lib/tiers';
import { useKeyboardAwareScroll } from '@/hooks/useKeyboardAwareScroll';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { invalidateProfile, loadProfileRow } from '@/lib/profileReads';
import { glanceAvailable } from '@/lib/glance';
import { openWidgetGuide } from '@/lib/widgetGuideHost';
import { UNIT_OPTIONS, cmFromFeet, feetInches, typedNumber, type HeightUnit, type UnitKind, type Units, type WeightUnit } from '@/lib/unitPrefs';

type Gender = 'M' | 'F' | 'O';

// Profile row-icon accent colours now live in Colors.rowIcon (constants/theme.ts).

const GOAL_OPTIONS: { value: CoachGoal; label: string }[] = [
  { value: 'hypertrophy', label: 'Hypertrophy' },
  { value: 'strength',    label: 'Strength' },
  { value: 'fat_loss',    label: 'Fat Loss' },
  { value: 'endurance',   label: 'Endurance' },
  { value: 'general',     label: 'General' },
];

const EXPERIENCE_OPTIONS: { value: ExperienceLevel; label: string }[] = [
  { value: 'beginner',     label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced',     label: 'Advanced' },
];

function withAlpha(hex: string, alpha: string) {
  return `${hex}${alpha}`;
}

// ─── Section header ──────────────────────────────────────────────────────────
function SectionLabel({
  icon, children,
}: { icon?: IconName; children: React.ReactNode }) {
  const { C } = useTheme();
  return (
    <View style={styles.sectionLabelRow}>
      {icon && <Icon name={icon} size={12} color={C.textMuted} />}
      <Text style={[styles.sectionLabelText, { color: C.textMuted }]}>{children}</Text>
    </View>
  );
}

// ─── Row icon tile ───────────────────────────────────────────────────────────
function RowIcon({
  name, color,
}: { name: IconName; color: string }) {
  // Data-field icon colour is decoration, not information, so render muted and
  // let lime stay meaningful for active states. The one exception is the brief
  // "logged" flash, which call sites signal by passing C.successText.
  const { C } = useTheme();
  const isFlash = color === C.successText;
  const tint = isFlash ? C.successText : C.textMuted;
  const bg = isFlash ? withAlpha(C.successText, '15') : C.muted;
  return (
    <View style={[styles.rowIcon, { backgroundColor: bg }]}>
      <Icon name={name} size={11} color={tint} />
    </View>
  );
}

// ─── Mini segmented toggle (used for cm/ft, kg/lbs, dark/light) ──────────────
function MiniSegmented<T extends string>({
  options, value, onChange, renderOption, names,
}: {
  /** Shown in place of the option's own text. */
  names?: Partial<Record<string, string>>;
  options: T[];
  value: T;
  onChange: (v: T) => void;
  renderOption?: (opt: T, active: boolean) => React.ReactNode;
}) {
  const { C } = useTheme();
  return (
    <View style={[styles.segmented, { borderColor: C.border, backgroundColor: C.muted }]}>
      {options.map((opt) => {
        const active = opt === value;
        return (
          <TouchableOpacity
            key={opt}
            onPress={() => onChange(opt)}
            activeOpacity={0.85}
            style={[
              styles.segmentedOption,
              active && { backgroundColor: C.primary },
            ]}
          >
            {renderOption ? (
              renderOption(opt, active)
            ) : (
              <Text style={[
                styles.segmentedText,
                { color: active ? C.primaryFg : C.textMuted },
              ]}>
                {names?.[opt] ?? opt}
              </Text>
            )}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ─── Compact pill for M/F/O ──────────────────────────────────────────────────
function GenderPills({
  value, onChange,
}: { value: Gender | ''; onChange: (v: Gender) => void }) {
  const { C } = useTheme();
  return (
    <View style={styles.genderRow}>
      {(['M', 'F', 'O'] as Gender[]).map((opt) => {
        const active = value === opt;
        return (
          <TouchableOpacity
            key={opt}
            onPress={() => onChange(opt)}
            activeOpacity={0.85}
            style={[
              styles.genderPill,
              {
                backgroundColor: active ? C.primary : 'transparent',
                borderColor: active ? C.primary : C.borderLight,
              },
            ]}
          >
            <Text style={[
              styles.genderPillText,
              { color: active ? C.primaryFg : C.textSecondary },
            ]}>
              {opt}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// ─── Inline number input used in info rows ───────────────────────────────────
const NUMBER_BOX_MAX_SCALE = 1.3;

function InlineNumberInput({
  value, onChangeText, placeholder, width = 70, onFocus, label,
}: { value: string; onChangeText: (v: string) => void; placeholder?: string; width?: number; onFocus?: () => void; label?: string }) {
  const { C } = useTheme();
  // The box grows with the phone's text size, or "159.8" reads "159." in it.
  const { fontScale } = useWindowDimensions();
  const grow = Math.min(Math.max(fontScale, 1), NUMBER_BOX_MAX_SCALE);
  return (
    <TextInput
      maxFontSizeMultiplier={NUMBER_BOX_MAX_SCALE}
      value={value}
      onChangeText={onChangeText}
      // Re-lift the field when focus moves here while the keyboard is already
      // up (Android edge-to-edge doesn't auto-scroll; see useKeyboardAwareScroll).
      onFocus={onFocus}
      placeholder={placeholder}
      accessibilityLabel={label}
      placeholderTextColor={C.textDim}
      keyboardType="numeric"
      style={[
        styles.numberInput,
        {
          width: width * grow,
          backgroundColor: C.glowBg,
          borderColor: C.borderSubtle,
          color: C.foreground,
        },
      ]}
    />
  );
}

// ─── Height: one box in cm, two in feet and inches ───────────────────────────
function HeightInput({ cm, unit, onChange, onFocus }: {
  cm: number | null; unit: HeightUnit; onChange: (cm: number | null) => void; onFocus?: () => void;
}) {
  const { C } = useTheme();
  const textOf = (v: number | null) => {
    if (!v) return { main: '', inch: '' };
    if (unit === 'cm') return { main: String(Math.round(v * 10) / 10), inch: '' };
    const h = feetInches(v);
    return { main: String(h.ft), inch: String(h.inch) };
  };
  const [text, setText] = useState(() => textOf(cm));
  // What was typed here is left as typed; any other change (the profile loads,
  // the unit switches) writes the boxes again.
  const typed = useRef<number | null>(cm);
  const shownUnit = useRef(unit);
  useEffect(() => {
    if (cm === typed.current && shownUnit.current === unit) return;
    typed.current = cm;
    shownUnit.current = unit;
    setText(textOf(cm));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cm, unit]);
  const edit = (next: { main: string; inch: string }) => {
    setText(next);
    const main = typedNumber(next.main);
    const v = !(main > 0) ? null : unit === 'cm' ? main : cmFromFeet(main, typedNumber(next.inch));
    // "1" on the way to "175" is not a height, and neither is "59".
    if (v != null && (v < 50 || v > 280)) return;
    typed.current = v;
    onChange(v);
  };
  if (unit === 'cm') {
    return <InlineNumberInput value={text.main} onFocus={onFocus} onChangeText={(v) => edit({ main: v, inch: '' })} placeholder="175" />;
  }
  return (
    <View style={styles.heightFeet}>
      <InlineNumberInput value={text.main} onFocus={onFocus} onChangeText={(v) => edit({ ...text, main: v })} placeholder="5" width={38} label="Height, feet" />
      <Text style={[styles.unitSuffix, { color: C.textMuted }]}>ft</Text>
      <InlineNumberInput value={text.inch} onFocus={onFocus} onChangeText={(v) => edit({ ...text, inch: v })} placeholder="9" width={44} label="Height, inches" />
      <Text style={[styles.unitSuffix, { color: C.textMuted }]}>in</Text>
    </View>
  );
}

const UNIT_ROWS: { kind: UnitKind; label: string }[] = [
  { kind: 'lift', label: 'Lifting weights' },
  { kind: 'body', label: 'Body weight' },
  { kind: 'length', label: 'Height and tape' },
  { kind: 'distance', label: 'Distance' },
  { kind: 'food', label: 'Food' },
];
const UNIT_LABEL: Partial<Record<string, string>> = { ft: 'ft, in' };

function ProfileScreen() {
  useRenderCost('profile');
  const router = useRouter();
  const { C, mode, theme, setTheme } = useTheme();
  const { user, signOut: clerkSignOut, isLoaded: clerkLoaded } = useClerkUser();
  const isGuestSession = useIsGuestSession();
  const supabase = useSupabaseClient();
  const toast = useToast();
  const { pendingCount, syncedTick } = useSync();
  // Admin status determines whether the "Admin Tools" section renders.
  // The dashboard route itself re-checks via RLS, so this is a UX gate.
  const { isAdmin } = useAdminCheck();
  const signOut = async () => {
    // Shared with the locked paywall (lib/signOutCleanup.ts). As before, a
    // failed Clerk sign-out still runs the cleanup and leaves for /(auth).
    await signOutAndCleanUp({ userId: user?.id, supabase, clerkSignOut });
    router.replace('/(auth)');
  };
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // All stats start unset — new users (guest or signed-in) see empty inputs
  // with placeholders, never demo values.
  const [gender, setGender] = useState<Gender | ''>('');
  const [heightCm, setHeightCm] = useState<number | null>(null);
  const [weight, setWeight] = useState('');
  const [goalWeight, setGoalWeight] = useState('');
  // The saved values, in kilograms. `weight` / `goalWeight` are the input text
  // in the display unit, re-derived from these when the unit toggles.
  const [weightKg, setWeightKg] = useState<number | null>(null);
  const [goalWeightKg, setGoalWeightKg] = useState<number | null>(null);
  const [bodyFat, setBodyFat] = useState('');
  const {
    weightUnit,
    ready: basicInfoReady,
    units,
    setUnit,
    setGoalWeight: setCtxGoalWeight,
  } = useBasicInfo();
  const [totalXP, setTotalXP] = useState(0);
  const [totalWorkouts, setTotalWorkouts] = useState(0);
  const [joinDate, setJoinDate] = useState('');
  const [weightLog, setWeightLog] = useState<WeightEntry[]>([]);
  const [bodyFatLog, setBodyFatLog] = useState<BodyFatEntry[]>([]);
  // Coach context (Phase 0). Empty string = unset / show placeholder.
  const [coachGoals, setCoachGoals] = useState<CoachGoal[]>([]);
  const goalSaveQueue = useRef<Promise<void>>(Promise.resolve());
  // "Let Drona make small adjustments" (migration 0124). On by default. Off
  // does not silence Drona; it turns every small change into a question.
  const [autoAdjust, setAutoAdjust] = useState(true);
  // Cards the user pushed to Later, still waiting on From Drona. Read on every
  // focus, because a Later on the dashboard is exactly what changes it.
  const [dronaWaiting, setDronaWaiting] = useState<number | null>(null);
  useFocusEffect(useCallback(() => {
    let live = true;
    if (!user?.id) { setDronaWaiting(null); return; }
    readCardHistory(supabase, user.id, 20, { shared: true }).then((rows) => {
      if (live && rows) setDronaWaiting(waitingCount(rows, Date.now()));
    });
    return () => { live = false; };
  }, [user?.id, supabase]));
  const [experienceLevel, setExperienceLevel] = useState<ExperienceLevel | ''>('');
  const [weeklyTargetSessions, setWeeklyTargetSessions] = useState('');
  const [trainingAgeMonths, setTrainingAgeMonths] = useState('');
  const [birthYear, setBirthYear] = useState('');
  const [showSignOutAlert, setShowSignOutAlert] = useState(false);
  const [showErrorAlert, setShowErrorAlert] = useState('');
  const [showInfoAlert, setShowInfoAlert] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);

  // Bug report modal
  const [bugModalOpen, setBugModalOpen] = useState(false);
  const [showWorkoutSettings, setShowWorkoutSettings] = useState(false);
  const [bugTitle, setBugTitle] = useState('');
  const [bugDescription, setBugDescription] = useState('');
  const [bugCategory, setBugCategory] = useState<'ui' | 'data' | 'crash' | 'performance' | 'other'>('ui');
  const [bugSubmitting, setBugSubmitting] = useState(false);

  // Keyboard avoidance for the bug-report sheet. It renders via <Portal> (the
  // app's own window), which isn't auto-resized for the keyboard, so we track
  // keyboard height ourselves and apply marginBottom to the sheet (the proven
  // pattern from analytics.tsx).
  const insets = useSafeAreaInsets();
  // Keep the focused field above the keyboard in the main scroll. Disabled
  // while the bug sheet is open — it renders in a <Portal> and tracks the
  // keyboard itself, so this would just scroll the hidden background.
  const { kbHeight, scrollRef, scrollFocusedIntoView, scrollProps } =
    useKeyboardAwareScroll(!bugModalOpen);
  // Transform-driven slide — Reanimated's entering/exiting would pin the sheet's
  // frame and swallow the keyboard lift below. See useSheetSlide.
  const { mounted: bugSheetMounted, slideStyle: bugSlideStyle } = useSheetSlide(bugModalOpen, 300, 200);

  const [bugKbHeight, setBugKbHeight] = useState(0);
  useEffect(() => {
    if (!bugModalOpen) { setBugKbHeight(0); return; }
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvt, (e) => {
      setBugKbHeight(keyboardCover(e));
    });
    const hideSub = Keyboard.addListener(hideEvt, () => setBugKbHeight(0));
    return () => { showSub.remove(); hideSub.remove(); };
  }, [bugModalOpen]);

  // <Portal> has no onRequestClose (unlike RN <Modal>), so wire the Android
  // hardware back button to dismiss the sheet while it's open.
  useEffect(() => {
    if (!bugModalOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setBugModalOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [bugModalOpen]);

  const userName = user?.firstName || user?.fullName || 'Athlete';
  const isGuest = !user;
  const initials = userName
    .split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  const { level, xpInLevel, xpNeeded } = getLevelInfo(totalXP);
  const tier = getTierForLevel(level);
  const tierColor = tierDisplayColor(level, C.foreground);
  const avatarUrl = !isGuest && user?.hasImage ? user.imageUrl : null;

  // Subscription state for the PRO chip + Plan row. After paying, this screen
  // is where people come looking for proof; it used to have none.
  const { access: coachAccess, loading: coachAccessLoading } = useCoachAccess();
  // Two different questions, and conflating them sent a trialing user to the
  // paywall they had already converted on:
  //   isPro          — wears the badge (paid only; a trial is not Pro yet)
  //   hasSubscription — has a plan worth showing (paid OR trialing)
  // NOTE: "trialing" is NOT a store subscription. Migration 0088 only returns
  // that state for a legacy no-card server trial, which lapses to 'free' with
  // nothing charged; a card-upfront App Store trial arrives as 'paid'. Whether
  // the STORE can manage a plan is a separate question, answered by
  // isStorePurchase in lib/tiers.ts.
  const isPro = coachAccess.state === 'paid';
  const hasSubscription = coachAccess.state === 'paid' || coachAccess.state === 'trialing';
  // Until access resolves, offer nothing: 'unknown' would otherwise render as
  // "Free plan · Upgrade" to a paying user on a cold, offline start.
  const planUnknown = coachAccessLoading || coachAccess.state === 'unknown';
  const planLabel = tierLabel(coachAccess.tier);
  // Matches the live CHECK constraint, which also allows appsumo_lifetime.
  // Treating founding_lifetime as the only lifetime tier told an AppSumo buyer
  // their one-time purchase renews. See lib/tiers.ts.
  const isLifetime = isLifetimeTier(coachAccess.tier);
  const atMaxLevel = isMaxLevel(level);
  const renewsOn = coachAccess.expiresAt
    ? new Date(coachAccess.expiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
    : null;
  const planSub = planUnknown
    ? 'Checking your plan…'
    : isPro
      ? isLifetime
        ? 'Yours forever, no renewals'
        : renewsOn
          ? `${planLabel} · renews ${renewsOn}`
          : planLabel
      : coachAccess.state === 'trialing'
        ? `Pro trial · ${trialDaysLeftLabel(coachAccess.daysLeft)}`
        : coachAccess.connect
          ? coachAccess.connectPlan === 'lifetime'
            ? 'Overload Connect · yours forever'
            : 'Overload Connect · tracker and your own AI'
          : '3 coach messages and 3 AI food logs a day';
  const levelProgress = xpNeeded > 0 ? xpInLevel / xpNeeded : 0;

  // Goal progress derived from current weight, goal, and starting weight from log
  const goalProgress = (() => {
    const current = parseFloat(weight);
    const goal = parseFloat(goalWeight);
    if (isNaN(current) || isNaN(goal) || current <= 0 || goal <= 0) return null;
    // The first logged weight, in the unit on screen (it may have been typed in the other one).
    const startWeight = weightLog.length > 0 ? weightLogInUnit(weightLog.slice(0, 1), weightUnit)[0].weight : current;
    const totalDelta = Math.abs(startWeight - goal);
    const currentDelta = Math.abs(current - goal);
    const pct = totalDelta > 0
      ? Math.max(0, Math.min(1, 1 - currentDelta / totalDelta))
      : (Math.abs(current - goal) < 0.5 ? 1 : 0);
    const diff = current - goal;
    const amount = Math.round(Math.abs(diff) * 10) / 10;
    let label = '';
    if (Math.abs(diff) < 0.5) label = 'At goal!';
    else if (diff > 0) label = `${amount} ${weightUnit} to lose`;
    else label = `${amount} ${weightUnit} to gain`;
    return { pct, label };
  })();

  // Don't load until Clerk hydrates: mid-hydration isGuestSession reads true,
  // which would flash a signed-in user's profile with empty guest values.
  // Re-runs when Clerk settles or the session identity changes.
  useEffect(() => {
    if (!clerkLoaded) return;
    loadProfile();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clerkLoaded, isGuestSession, user?.id, syncedTick]);

  // A local save (the queue grew): count it in with no read. A drop is a flush
  // landing, which bumps syncedTick and re-reads above.
  const lastPending = useRef(pendingCount);
  useEffect(() => {
    const rose = pendingCount > lastPending.current;
    lastPending.current = pendingCount;
    if (rose && clerkLoaded) loadProfile({ network: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingCount]);

  // Logs wait for the saved kg/lbs choice too: a signed-in user's series is
  // stored in kg and shown in that unit, and the first load uploads the old
  // device log, whose numbers are in it.
  useEffect(() => {
    if (!clerkLoaded || !basicInfoReady) return;
    loadLogs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clerkLoaded, basicInfoReady, isGuestSession, user?.id, syncedTick, weightUnit]);

  // A load that finishes after the session changed (sign-out, account switch)
  // must not paint the previous account's entries.
  const logsIdentity = useRef<string | null>(null);
  const loadLogs = async () => {
    const signedIn = !isGuestSession && !!user?.id;
    const identity = `${isGuestSession}:${user?.id ?? ''}`;
    logsIdentity.current = identity;
    const [wl, bfl] = await Promise.all([
      signedIn ? serverWeightLog(supabase, user!.id, weightUnit).load() : loadWeightLog(),
      signedIn ? serverBodyFatLog(supabase, user!.id).load() : loadBodyFatLog(),
    ]);
    if (logsIdentity.current !== identity) return;
    setWeightLog(wl);
    setBodyFatLog(bfl);
  };

  // Stored kg in, display-unit text out. A cleared goal (null/0) goes to
  // context too, else it stays stale. The unit comes from a ref, not the
  // render's value: loadProfile's closure can outlive a unit change (the saved
  // unit loads after the profile request started). The ref moves after the
  // commit, never during a render: a render React throws away must not leave
  // behind a unit no committed screen is showing.
  const weightUnitRef = useRef(weightUnit);
  useEffect(() => {
    weightUnitRef.current = weightUnit;
  }, [weightUnit]);
  const applyWeights = (w: number | string | null | undefined, g: number | string | null | undefined) => {
    const unit = weightUnitRef.current;
    const wKg = Number(w) > 0 ? Number(w) : null;
    const gKg = Number(g) > 0 ? Number(g) : null;
    setWeightKg(wKg);
    setGoalWeightKg(gKg);
    setWeight(formatWeight(wKg, unit));
    setGoalWeight(formatWeight(gKg, unit));
    setCtxGoalWeight(gKg);
  };

  // The unit switch re-displays the saved kilograms. Keyed on the unit only:
  // re-formatting on every keystroke would rewrite "75." while it is typed.
  // Also covers the saved unit arriving after the profile painted in kg.
  // Skips the mount run: the guest load fills the fields synchronously in the
  // same commit, and this render's weightKg is still null, so it would blank them.
  const shownUnitRef = useRef(weightUnit);
  useEffect(() => {
    if (shownUnitRef.current === weightUnit) return;
    shownUnitRef.current = weightUnit;
    setWeight(formatWeight(weightKg, weightUnit));
    setGoalWeight(formatWeight(goalWeightKg, weightUnit));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weightUnit]);

  const lastIdentityRef = useRef<string | null>(null);
  // `network: false` repaints from the cache with the queue counted in (a
  // local save, which needs no read).
  const loadProfile = async ({ network = true }: { network?: boolean } = {}) => {
    // Only RESET fields when the session identity actually changed (sign-out to
    // guest, account switch). loadProfile also re-runs on queue changes;
    // resetting then would flash every field to empty/0 before the cache
    // repaints. The cache/network paint below still runs every time.
    const identity = `${isGuestSession}:${user?.id ?? ''}`;
    if (lastIdentityRef.current !== identity) {
      lastIdentityRef.current = identity;
      setGender('');
      setHeightCm(null);
      setWeight('');
      setGoalWeight('');
      setWeightKg(null);
      setGoalWeightKg(null);
      setCtxGoalWeight(null);
      setBodyFat('');
      setTotalXP(0);
      setTotalWorkouts(0);
      setJoinDate('');
      setCoachGoals([]);
      setExperienceLevel('');
      setWeeklyTargetSessions('');
      setTrainingAgeMonths('');
      setBirthYear('');
    }
    try {
      if (isGuestSession) {
        // Guests are new users without an account — no profile row, no demo
        // values. Stats they set or earn live in the local guest store;
        // anything they haven't set stays unset.
        const p = getGuestProfile();
        setGender((p.gender || '') as Gender | '');
        setHeightCm(Number(p.height_cm) || null);
        applyWeights(p.weight_kg, p.goal_weight_kg);
        setBodyFat(p.body_fat_percent ? String(p.body_fat_percent) : '');
        setCoachGoals(selectedGoals(p));
        setExperienceLevel((p.experience_level as ExperienceLevel | null) || '');
        setWeeklyTargetSessions(p.weekly_target_sessions != null ? String(p.weekly_target_sessions) : '');
        setTrainingAgeMonths(p.training_age_months != null ? String(p.training_age_months) : '');
        setBirthYear(p.date_of_birth ? String(new Date(p.date_of_birth).getFullYear()) : '');
        setTotalWorkouts(getGuestWorkouts().length);
        return;
      }
      const clerkId = user?.id;
      const applyProfileRow = (profile: any) => {
        // Unset fields stay empty (placeholder shows) — no demo fallbacks.
        setGender((profile.gender || '') as Gender | '');
        setHeightCm(Number(profile.height_cm) || null);
        applyWeights(profile.weight_kg, profile.goal_weight_kg);
        setBodyFat(profile.body_fat_percent ? String(profile.body_fat_percent) : '');
        setTotalXP(profile.xp || 0);
        setJoinDate(profile.created_at ? new Date(profile.created_at).toLocaleDateString('en-US', { month: 'short', year: 'numeric' }) : '');
        setCoachGoals(selectedGoals(profile));
        setAutoAdjust(profile.drona_auto_adjust !== false);
        setExperienceLevel((profile.experience_level as ExperienceLevel | null) || '');
        setWeeklyTargetSessions(profile.weekly_target_sessions != null ? String(profile.weekly_target_sessions) : '');
        setTrainingAgeMonths(profile.training_age_months != null ? String(profile.training_age_months) : '');
        setBirthYear(profile.date_of_birth ? String(new Date(profile.date_of_birth).getFullYear()) : '');
      };
      // The row the app shares (lib/profileReads): read lazily, below, only
      // when the network read runs.
      const profileQuery = () => (clerkId
        ? loadProfileRow(supabase, clerkId).then((data) => ({ data: data as any, error: null }))
        : supabase.from('user_profiles').select('*').limit(1).maybeSingle());
      const countQuery = clerkId
        ? supabase.from('workouts').select('*', { count: 'exact', head: true }).eq('user_id', clerkId)
        : supabase.from('workouts').select('*', { count: 'exact', head: true });

      // Cache-first: paint the last-known profile so the screen never hangs on a
      // full-screen spinner offline, then revalidate in the background.
      await hydrateCache(clerkId, ['profile']);
      // Add not-yet-synced workouts to the count so a just-finished offline
      // workout shows immediately (the server count query can't see them yet).
      const pendingExtra = clerkId ? getPendingWorkouts(clerkId).length : 0;
      const cachedProfile = readCache<{ profile: any; count: number }>('profile', clerkId);
      if (cachedProfile) {
        if (cachedProfile.profile) applyProfileRow(cachedProfile.profile);
        setTotalWorkouts((cachedProfile.count || 0) + pendingExtra);
        setLoading(false);
      }
      if (!network) return;
      try {
        const [{ data: profile, error: pErr }, { count, error: cErr }] = await Promise.all([profileQuery(), countQuery]);
        // A failed/unauthenticated request must not reset the screen to empty/0;
        // throw so the catch keeps the cached values.
        if (pErr || cErr) throw pErr || cErr;
        if (profile) applyProfileRow(profile);
        setTotalWorkouts((count || 0) + pendingExtra);
        writeCache('profile', clerkId, { profile: profile ?? null, count: count ?? 0 });
      } catch (e: any) {
        // Offline — keep the cached values; only surface an error if there was
        // nothing cached to show.
        if (!cachedProfile) setShowErrorAlert(e?.message || 'Failed to load profile');
      }
      return;
    } catch (err: any) {
      setShowErrorAlert(err?.message || 'Failed to load profile');
    } finally {
      setLoading(false);
    }
  };

  const persistField = async (patch: Partial<GuestProfile>) => {
    if (isGuestSession) {
      // Guest edits live on this device until they create an account.
      updateGuestProfile(patch);
      return;
    }
    const clerkId = user?.id;
    if (!clerkId || !isSupabaseConfigured) return;
    setSaving(true);
    try {
      const { error } = await supabase.from('user_profiles').upsert({
        clerk_user_id: clerkId,
        ...patch,
      }, { onConflict: 'clerk_user_id' });
      invalidateProfile(clerkId);
      if (error) throw error;
    } catch (err: any) {
      setShowErrorAlert(err.message);
    } finally {
      setSaving(false);
    }
  };

  // Weight / body fat edits auto-log to the local history (one entry per day,
  // today's is replaced). Debounced so partial values mid-typing ("7" on the
  // way to "78") never land in the log. The transient "Logged" flash on the
  // row is the user's confirmation — there is no explicit log button.
  const [loggedFlash, setLoggedFlash] = useState<'weight' | 'bodyFat' | null>(null);
  const weightLogTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyFatLogTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (weightLogTimer.current) clearTimeout(weightLogTimer.current);
    if (bodyFatLogTimer.current) clearTimeout(bodyFatLogTimer.current);
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const flashLogged = (which: 'weight' | 'bodyFat') => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setLoggedFlash(which);
    flashTimer.current = setTimeout(() => setLoggedFlash(null), 1800);
  };

  const scheduleWeightLog = (v: string) => {
    if (weightLogTimer.current) clearTimeout(weightLogTimer.current);
    weightLogTimer.current = setTimeout(async () => {
      // The same gate AND the same number the saved weight goes through, so the
      // history and user_profiles.weight_kg cannot disagree: a "5" left standing
      // on the way to "75" is not a weigh-in, and a comma decimal ("75,5" on an
      // Android keypad) must not log 75 against a saved 75.5.
      const kg = parseWeightInput(v, weightUnit)?.kg;
      if (!kg) {
        // Out of what a scale shows. Say so: a silent drop reads as a bug.
        if (parseFloat(v) >= 10) toast.error('That weight looks off. Check the number.');
        return;
      }
      const num = fromKg(kg, weightUnit);
      const today = localDayISO();
      const latest = weightLog.length > 0 ? weightLog[weightLog.length - 1] : null;
      const replacedToday = !!latest && localDayISO(new Date(latest.date)) === today;
      if (!isGuestSession && user?.id) {
        // Signed in: saved on the phone at once, then to daily_metrics.
        const next = await serverWeightLog(supabase, user.id, weightUnit).log(num);
        if (!next) {
          // Out of what a scale shows. Say so: a silent drop reads as a bug.
          if (num >= 10) toast.error('That weight looks off. Check the number.');
          return;
        }
        setWeightLog(next);
      } else {
        const entry: WeightEntry = { date: new Date().toISOString(), weight: num, unit: weightUnit };
        const updated = replacedToday ? [...weightLog.slice(0, -1), entry] : [...weightLog, entry];
        setWeightLog(updated);
        await saveWeightLog(updated);
      }
      track('weight_logged', { source: 'profile', unit: weightUnit, replaced_today: replacedToday });
      flashLogged('weight');
    }, 900);
  };

  const scheduleBodyFatLog = (v: string) => {
    if (bodyFatLogTimer.current) clearTimeout(bodyFatLogTimer.current);
    bodyFatLogTimer.current = setTimeout(async () => {
      const num = parseFloat(v);
      if (isNaN(num) || num <= 0 || num > 60) return;
      const today = localDayISO();
      const latest = bodyFatLog.length > 0 ? bodyFatLog[bodyFatLog.length - 1] : null;
      const replacedToday = !!latest && localDayISO(new Date(latest.date)) === today;
      if (!isGuestSession && user?.id) {
        // Signed in: saved on the phone at once, then to daily_metrics.
        const next = await serverBodyFatLog(supabase, user.id).log(num);
        if (!next) {
          if (num >= 2) toast.error('Body fat logs between 2 and 70 percent.');
          return;
        }
        setBodyFatLog(next);
      } else {
        const entry: BodyFatEntry = { date: new Date().toISOString(), bodyFat: num };
        const updated = replacedToday ? [...bodyFatLog.slice(0, -1), entry] : [...bodyFatLog, entry];
        setBodyFatLog(updated);
        await saveBodyFatLog(updated);
      }
      track('body_fat_logged', { source: 'profile', replaced_today: replacedToday });
      flashLogged('bodyFat');
    }, 900);
  };

  const handleSignOut = () => setShowSignOutAlert(true);

  const confirmSignOut = async () => {
    setShowSignOutAlert(false);
    // Before the Clerk session drops: AnalyticsBridge resets the person the
    // moment isSignedIn flips, so anything sent after that lands on a stranger.
    track('signed_out', { is_guest: isGuestSession });
    await flushAnalytics();
    await signOut();
    router.replace('/(auth)');
  };

  const confirmDeleteAccount = async () => {
    setDeleteConfirm(false);
    setDeletingAccount(true);
    try {
      await deleteOverloadAccount(supabase, user, clerkSignOut);
      // Only after the wipe succeeded, and only for a real account: a guest
      // reaching this button just signs out.
      if (!isGuestSession && user?.id) {
        track('account_deleted');
        await flushAnalytics();
      }
      router.replace('/(auth)');
    } catch (err: any) {
      setDeletingAccount(false);
      setShowErrorAlert(err.errors?.[0]?.longMessage || err.message || 'Failed to delete account');
    }
  };

  const submitBugReport = async () => {
    if (!bugTitle.trim()) return;
    setBugSubmitting(true);
    try {
      if (isSupabaseConfigured) {
        const { error } = await supabase.from('bug_reports').insert({
          user_id: user?.id ?? null,
          title: bugTitle.trim(),
          description: bugDescription.trim() || null,
          category: bugCategory,
          app_version: Constants.expoConfig?.version ?? null,
          platform: Platform.OS,
          os_version: String(Platform.Version),
        });
        if (error) {
          setShowErrorAlert(`Couldn't send report: ${error.message}`);
          return;
        }
      }
      setBugTitle('');
      setBugDescription('');
      setBugCategory('ui');
      setBugModalOpen(false);
      setShowInfoAlert('Bug report submitted. Thanks!');
    } catch (e) {
      // A rejected/throwing insert (network drop, etc.) skips the { error }
      // path above — surface it instead of silently swallowing the failure.
      setShowErrorAlert(`Couldn't send report: ${e instanceof Error ? e.message : 'please try again.'}`);
    } finally {
      setBugSubmitting(false);
    }
  };

  // Animated XP bar
  const progressWidth = useSharedValue(0);
  useEffect(() => { progressWidth.value = withTiming(levelProgress, { duration: 800 }); }, [levelProgress]);
  const progressStyle = useAnimatedStyle(() => ({ width: `${progressWidth.value * 100}%` as any }));

  if (loading) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: C.background }]} edges={['top']}>
        <HeroWash fade />
        <OrbLoader size="large" state="searching" style={{ marginTop: 100 }} />
      </SafeAreaView>
    );
  }

  return (
    <>
      <SafeAreaView style={[styles.safe, { backgroundColor: C.background }]} edges={['top']}>
        <HeroWash />
        {/* The scroll area has the sheet's round top corners, as on the
            dashboard: a scrolled sheet bends at the top, never cut flat. */}
        <View style={styles.scrollClip}>
        <ScrollView
          ref={scrollRef}
          {...scrollProps}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          // iOS only: insets the scroll content by the keyboard height and
          // scrolls the focused field into view. Android edge-to-edge (SDK 54)
          // no longer resizes the window for the IME, so we pad the content by
          // the keyboard height below and scroll the focused field up ourselves
          // (see useKeyboardAwareScroll).
          automaticallyAdjustKeyboardInsets
          contentContainerStyle={[
            { paddingBottom: 0 },
            Platform.OS === 'android' && kbHeight > 0 && { paddingBottom: kbHeight },
          ]}
        >
          {/* ─── Hero / Avatar ─── */}
          <Animated.View entering={FadeInDown.duration(400)} style={styles.hero}>
            <View style={styles.avatarWrap}>
              <View style={[
                styles.avatar,
                {
                  backgroundColor: C.circleBg,
                  borderWidth: mode === 'light' ? 1 : 0,
                  borderColor: mode === 'light' ? withAlpha(C.accentText, '33') : 'transparent',
                },
              ]}>
                {/* The account photo, the same one the dashboard shows. */}
                {avatarUrl ? (
                  <Image source={{ uri: avatarUrl }} style={styles.avatarImg} />
                ) : (
                  <Text style={[styles.avatarLetter, { color: C.circleFg }]}>{initials}</Text>
                )}
              </View>
              {isGuest ? (
                <View style={styles.guestBadge}>
                  <Text style={styles.guestBadgeText}>GUEST</Text>
                </View>
              ) : (
                <View style={[styles.levelBadge, { backgroundColor: tierColor }]}>
                  <Text style={[styles.levelBadgeText, tierColor === C.foreground && { color: C.background }]}>{level}</Text>
                </View>
              )}
            </View>

            <Text style={[styles.heroName, { color: C.foreground }]}>{userName}</Text>
            <PostHogMaskView style={styles.heroEmailMask}>
              <Text style={[styles.heroEmail, { color: C.textMuted }]} numberOfLines={1}>
                {isGuest ? 'Guest account' : user?.emailAddresses?.[0]?.emailAddress || '—'}
              </Text>
            </PostHogMaskView>

            <View style={styles.heroBadges}>
              {joinDate ? (
                <View style={[styles.heroBadge, {
                  backgroundColor: C.glowBg,
                  borderColor: C.borderLight,
                }]}>
                  <Text style={[styles.heroBadgeText, { color: C.textSecondary }]}>Since {joinDate}</Text>
                </View>
              ) : null}
              <View style={[styles.heroBadge, {
                backgroundColor: C.primaryMuted,
                borderColor: C.primaryBorder,
              }]}>
                <Text style={[styles.heroBadgeText, { color: C.accentText }]}>{totalWorkouts} workouts</Text>
              </View>
              {isPro && (
                <View style={[styles.heroBadge, [styles.proBadge, { backgroundColor: C.primary, borderColor: C.primary }]]}>
                  <Text style={[styles.heroBadgeText, [styles.proBadgeText, { color: C.primaryFg }]]}>PRO</Text>
                </View>
              )}
            </View>
          </Animated.View>

          {/* ─── XP Card ─── */}
          <View style={styles.section}>
            <View style={[styles.xpCard, { backgroundColor: C.washCard, borderColor: C.borderSubtle }]}>
              {/* Two rows, not four. The old card stacked a header, a
                  "Level 10 → 11" row, the track, and a "% to next level"
                  line; the level, the tier and the remaining XP all say the
                  same thing in different words, so they now share one row
                  with the bar underneath. */}
              <View style={styles.xpHeader}>
                <View style={[styles.xpAvatar, { backgroundColor: withAlpha(tierColor, '20') }]}>
                  <Text style={[styles.xpAvatarText, { color: tierColor }]}>{level}</Text>
                </View>
                <View style={styles.xpTitleRow}>
                  <Text style={styles.xpIcon}>{tier.icon}</Text>
                  <Text style={[styles.xpTitle, { color: tierColor }]}>{tier.title}</Text>
                </View>
                <View style={{ flex: 1 }} />
                {/* Two numbers that answer different questions, so both earn
                    their place: the lifetime score, and how far into this
                    level you are. Stacked tight and right-aligned rather than
                    given a row each. */}
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[styles.xpTotal, { color: C.textMuted }]}>
                    {totalXP.toLocaleString()} XP
                  </Text>
                  <Text style={[styles.xpToNext, { color: C.textDim }]}>
                    {atMaxLevel
                      ? 'max level'
                      : `${xpInLevel.toLocaleString()} / ${xpNeeded.toLocaleString()} to ${level + 1}`}
                  </Text>
                </View>
              </View>
              <View style={[styles.xpTrack, { backgroundColor: withAlpha(C.primary, '12') }]}>
                <Animated.View style={[styles.xpFill, { backgroundColor: C.primary }, progressStyle]} />
              </View>
            </View>
          </View>

          <PageSheet fill style={{ marginTop: Spacing.lg, paddingBottom: 120 }}>
          {/* ─── Plan ───
              Sits directly under the hero (Sarthak: "the plan status should be
              above"), and it is a card rather than a settings row because it
              answers two questions at once: what am I on, and what does that
              give me. Tapping always does something — Manage for a live store
              subscription, Upgrade for free — so the card is never dead. */}
          {!isGuest && (
            <View style={styles.section}>
              <SectionLabel icon="award">PLAN</SectionLabel>
              <TouchableOpacity
                activeOpacity={planUnknown ? 1 : 0.85}
                disabled={planUnknown}
                onPress={
                  planUnknown
                    ? undefined
                    : hasSubscription
                      ? () => router.push('/(app)/plan' as any)
                      : () => router.push('/upgrade' as any)
                }
                accessibilityRole="button"
                accessibilityLabel={
                  planUnknown
                    ? 'Checking your plan'
                    : hasSubscription
                      ? 'See your plan details'
                      : 'Upgrade to Overload Pro'
                }
                style={[styles.planCard, {
                  backgroundColor: C.card,
                  borderColor: hasSubscription ? C.primaryBorder : C.borderSubtle,
                }]}
              >
                <View style={styles.planCardHead}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.planCardTitle, { color: C.foreground }]}>
                      {planUnknown
                        ? 'Your plan'
                        : isPro
                          ? 'Overload Pro'
                          : coachAccess.state === 'trialing'
                            ? 'Overload Pro trial'
                            : coachAccess.connect
                              ? 'Overload Connect'
                              : 'Free plan'}
                    </Text>
                    <Text style={[styles.planCardSub, { color: C.textMuted }]}>{planSub}</Text>
                  </View>
                  {/* Same condition as the hero badge (paid only). A trialing
                      user has full access but has not paid, and the card's own
                      title already says "Overload Pro trial" — showing the chip
                      here while the hero withheld it read as a bug. */}
                  {isPro && (
                    <View style={[styles.planCardChip, { backgroundColor: C.primary }]}>
                      <Text style={[styles.planCardChipText, { color: C.primaryFg }]}>PRO</Text>
                    </View>
                  )}
                </View>

                {!planUnknown && (
                  <>
                    <View style={[styles.planCardRule, { backgroundColor: C.borderSubtle }]} />
                    {!hasSubscription && (
                      <Text style={[styles.planCardLead, { color: C.textDim }]}>WITH PRO YOU GET</Text>
                    )}
                    {PLAN_BENEFITS.map((line) => (
                      <View key={line} style={styles.planBenefitRow}>
                        <Icon
                          name={hasSubscription ? 'check' : 'lock'}
                          size={11}
                          color={hasSubscription ? C.accentText : C.textDim}
                        />
                        <Text
                          style={[styles.planBenefitText, {
                            color: hasSubscription ? C.foreground : C.textMuted,
                          }]}
                        >
                          {line}
                        </Text>
                      </View>
                    ))}
                    <View style={[styles.planCardRule, { backgroundColor: C.borderSubtle }]} />
                    <View style={styles.planCardAction}>
                      <Text
                        style={[styles.planCardActionText, {
                          color: hasSubscription ? C.textMuted : C.accentText,
                        }]}
                      >
                        {hasSubscription ? 'See your plan details' : coachAccess.connect ? 'Add Drona AI' : 'Upgrade to Pro'}
                      </Text>
                      <Icon
                        name="chevron-right"
                        size={14}
                        color={hasSubscription ? C.textMuted : C.accentText}
                      />
                    </View>
                  </>
                )}
              </TouchableOpacity>
              {/* The ChatGPT / Claude connector (supabase/functions/mcp), right
                  under the plan: log and ask from the assistant they already
                  use. Setup lives on its own screen (app/connect-ai.tsx). */}
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => router.push('/connect-ai' as any)}
                accessibilityRole="button"
                accessibilityLabel="Connect to ChatGPT or Claude"
                style={[styles.infoCard, styles.connectRow, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
              >
                <View style={[styles.infoRow, { borderBottomWidth: 0 }]}>
                  <View style={[styles.rowIcon, { backgroundColor: C.glowBg }]}>
                    <Icon name="message-circle" size={11} color={C.mutedFg} />
                  </View>
                  <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Connect to ChatGPT / Claude</Text>
                  <Icon name="chevron-right" size={14} color={C.textDim} />
                </View>
              </TouchableOpacity>
              {/* Refer a friend (app/refer.tsx): open to everyone, payers too;
                  that screen does not promise a payer free months. */}
              <TouchableOpacity
                onPress={() => router.push('/refer' as any)}
                accessibilityRole="button"
                accessibilityLabel="Invite friends"
                style={styles.inviteLink}
              >
                <Icon name="users" size={12} color={C.accentText} />
                {/* A store payer earns no months (refer.tsx), so no promise. */}
                <Text style={[styles.inviteLinkText, { color: C.accentText }]}>
                  {isPro ? 'Invite friends' : 'Invite friends, get a free month each'}
                </Text>
              </TouchableOpacity>
              {/* Invite codes give a free month (lib/invite.ts). Not offered
                  to a paying user, whom redeem_invite() would refuse. */}
              {!planUnknown && !isPro && (
                <TouchableOpacity
                  onPress={() => router.push('/invite' as any)}
                  accessibilityRole="button"
                  accessibilityLabel="Enter an invite code"
                  style={styles.inviteLink}
                >
                  <Icon name="gift" size={12} color={C.textMuted} />
                  <Text style={[styles.inviteLinkText, { color: C.textMuted }]}>Have an invite code?</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* ─── Basic Information ─── */}
          <View style={styles.section}>
            <SectionLabel icon="user">BASIC INFORMATION</SectionLabel>
            <View style={[styles.infoCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
              {/* Gender */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="user" color={Colors.rowIcon.gender} />
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Gender</Text>
                <View style={styles.infoRight}>
                  <GenderPills value={gender} onChange={(v) => {
                    setGender(v);
                    persistField({ gender: v });
                  }} />
                </View>
              </View>

              {/* Height */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="bar-chart-2" color={Colors.rowIcon.height} />
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Height</Text>
                <View style={styles.infoRight}>
                  <HeightInput
                    cm={heightCm}
                    unit={units.length}
                    onFocus={scrollFocusedIntoView}
                    onChange={(cm) => {
                      setHeightCm(cm);
                      persistField({ height_cm: cm });
                    }}
                  />
                  <MiniSegmented
                    options={[...UNIT_OPTIONS.length]}
                    value={units.length}
                    onChange={(v) => setUnit('length', v, 'basic_info')}
                  />
                </View>
              </View>

              {/* Weight — edits auto-log; the label flashes "Logged" as confirmation */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon
                  name={loggedFlash === 'weight' ? 'check' : 'weight'}
                  color={loggedFlash === 'weight' ? C.successText : Colors.rowIcon.weight}
                />
                <Animated.Text
                  key={loggedFlash === 'weight' ? 'weight-logged' : 'weight-label'}
                  entering={FadeIn.duration(200)}
                  style={[styles.infoLabel, { color: loggedFlash === 'weight' ? C.successText : C.foreground }]}
                >
                  {loggedFlash === 'weight' ? 'Logged' : 'Weight'}
                </Animated.Text>
                <View style={styles.infoRight}>
                  <InlineNumberInput
                    value={weight}
                    onFocus={scrollFocusedIntoView}
                    onChangeText={(v) => {
                      setWeight(v);
                      // Saved in kg whatever the unit; a half-typed value is not saved.
                      const parsed = parseWeightInput(v, weightUnit);
                      if (parsed) {
                        setWeightKg(parsed.kg);
                        persistField({ weight_kg: parsed.kg });
                      }
                      scheduleWeightLog(v);
                    }}
                    placeholder={weightUnit === 'kg' ? '75' : '165'}
                  />
                  <MiniSegmented
                    options={['kg', 'lbs'] as WeightUnit[]}
                    value={weightUnit}
                    onChange={(v) => setUnit('body', v, 'basic_info')}
                  />
                </View>
              </View>

              {/* Goal */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="target" color={Colors.rowIcon.goal} />
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Goal</Text>
                <View style={styles.infoRight}>
                  <InlineNumberInput
                    value={goalWeight}
                    onFocus={scrollFocusedIntoView}
                    onChangeText={(v) => {
                      setGoalWeight(v);
                      const parsed = parseWeightInput(v, weightUnit);
                      if (parsed) {
                        setGoalWeightKg(parsed.kg);
                        persistField({ goal_weight_kg: parsed.kg });
                        // Context holds kg too. Clearing the field clears it, not keeps the old goal.
                        setCtxGoalWeight(parsed.kg);
                      }
                    }}
                    placeholder={weightUnit}
                  />
                  {goalProgress && (
                    <Text style={[styles.goalDiffText, { color: C.textMuted }]}>
                      {goalProgress.label}
                    </Text>
                  )}
                </View>
              </View>

              {/* Body Fat — edits auto-log; the label flashes "Logged" as confirmation */}
              <View style={styles.infoRow}>
                <RowIcon
                  name={loggedFlash === 'bodyFat' ? 'check' : 'percent'}
                  color={loggedFlash === 'bodyFat' ? C.successText : Colors.rowIcon.bodyFat}
                />
                <Animated.Text
                  key={loggedFlash === 'bodyFat' ? 'bodyfat-logged' : 'bodyfat-label'}
                  entering={FadeIn.duration(200)}
                  style={[styles.infoLabel, { color: loggedFlash === 'bodyFat' ? C.successText : C.foreground }]}
                >
                  {loggedFlash === 'bodyFat' ? 'Logged' : 'Body Fat'}
                </Animated.Text>
                <View style={styles.infoRight}>
                  <InlineNumberInput
                    value={bodyFat}
                    onFocus={scrollFocusedIntoView}
                    onChangeText={(v) => {
                      setBodyFat(v);
                      persistField({ body_fat_percent: parseFloat(v) || null });
                      scheduleBodyFatLog(v);
                    }}
                    placeholder="%"
                    width={56}
                  />
                  <Text style={[styles.unitSuffix, { color: C.textDim }]}>%</Text>
                </View>
              </View>
            </View>

            {/* Goal progress bar */}
            {goalProgress && (
              <View style={{ marginTop: 8 }}>
                <View style={styles.goalLegendRow}>
                  <Text style={[styles.goalLegendText, { color: C.textDim }]}>
                    {Math.round(goalProgress.pct * 100)}% to goal
                  </Text>
                  <Text style={[styles.goalLegendText, { color: C.textDim }]}>
                    {weight} → {goalWeight} {weightUnit}
                  </Text>
                </View>
                <View style={[styles.goalTrack, { backgroundColor: withAlpha(C.primary, '15') }]}>
                  <View style={[styles.goalFill, {
                    backgroundColor: C.primary,
                    width: `${goalProgress.pct * 100}%`,
                  }]} />
                </View>
              </View>
            )}
          </View>

          {/* ─── Training Profile (powers AI Coach context) ─── */}
          <View style={styles.section}>
            <SectionLabel icon="zap">TRAINING PROFILE</SectionLabel>
            <Text style={[styles.coachHint, { color: C.textMuted }]}>
              Choose all your training goals and keep at least one selected. Drona AI uses these and your experience to tailor recommendations.
            </Text>

            {/* Goals — horizontal scroll because 5 options */}
            <View style={[styles.infoCard, { backgroundColor: C.card, borderColor: C.borderSubtle, marginBottom: 8 }]}>
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="target" color={Colors.rowIcon.trainingGoal} />
                <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Training goals</Text>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.choicePillsRow}
              >
                {GOAL_OPTIONS.map((opt) => {
                  const active = coachGoals.includes(opt.value);
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      onPress={() => {
                        const patch = toggleGoal({ goals: coachGoals }, opt.value);
                        if (!patch.goals.length) {
                          setShowErrorAlert('Keep at least one training goal selected. Add another goal before removing this one.');
                          return;
                        }
                        track('profile_field_changed', { field: 'goals', value: patch.goals.join(',') });
                        setCoachGoals(patch.goals);
                        // Preserve tap order when users toggle several goals quickly.
                        goalSaveQueue.current = goalSaveQueue.current.then(() => persistField(patch));
                      }}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: active }}
                      accessibilityLabel={opt.label}
                      activeOpacity={0.85}
                      style={[
                        styles.choicePill,
                        {
                          backgroundColor: active ? C.primary : 'transparent',
                          borderColor: active ? C.primary : C.borderLight,
                        },
                      ]}
                    >
                      <Text style={[
                        styles.choicePillText,
                        { color: active ? C.primaryFg : C.textSecondary },
                      ]}>
                        {opt.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </View>

            <View style={[styles.infoCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
              {/* Experience */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="award" color={Colors.rowIcon.experience} />
                <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Experience</Text>
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {EXPERIENCE_OPTIONS.map((opt) => {
                    const active = experienceLevel === opt.value;
                    return (
                      <TouchableOpacity
                        key={opt.value}
                        onPress={() => {
                          if (opt.value !== experienceLevel) track('profile_field_changed', { field: 'experience_level', value: opt.value });
                          setExperienceLevel(opt.value);
                          persistField({ experience_level: opt.value });
                        }}
                        activeOpacity={0.85}
                        style={[
                          styles.expPill,
                          {
                            backgroundColor: active ? C.primary : 'transparent',
                            borderColor: active ? C.primary : C.borderLight,
                          },
                        ]}
                      >
                        <Text style={[
                          styles.expPillText,
                          { color: active ? C.primaryFg : C.textSecondary },
                        ]}>
                          {opt.label.slice(0, 3)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Weekly target sessions */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="calendar" color={Colors.rowIcon.frequency} />
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Sessions / week</Text>
                <View style={styles.infoRight}>
                  <InlineNumberInput
                    value={weeklyTargetSessions}
                    onFocus={scrollFocusedIntoView}
                    onChangeText={(v) => {
                      setWeeklyTargetSessions(v);
                      const n = parseInt(v, 10);
                      persistField({ weekly_target_sessions: Number.isFinite(n) && n > 0 ? n : null });
                    }}
                    placeholder="4"
                    width={56}
                  />
                </View>
              </View>

              {/* Training age (months) */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <RowIcon name="clock" color={Colors.rowIcon.trainingAge} />
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Training age (mo)</Text>
                <View style={styles.infoRight}>
                  <InlineNumberInput
                    value={trainingAgeMonths}
                    onFocus={scrollFocusedIntoView}
                    onChangeText={(v) => {
                      setTrainingAgeMonths(v);
                      const n = parseInt(v, 10);
                      persistField({ training_age_months: Number.isFinite(n) && n >= 0 ? n : null });
                    }}
                    placeholder="24"
                    width={64}
                  />
                </View>
              </View>

              {/* Birth year (stored as Jan 1 of that year) */}
              <View style={styles.infoRow}>
                <RowIcon name="gift" color={Colors.rowIcon.dob} />
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Birth year</Text>
                <View style={styles.infoRight}>
                  <InlineNumberInput
                    value={birthYear}
                    onFocus={scrollFocusedIntoView}
                    onChangeText={(v) => {
                      setBirthYear(v);
                      const y = parseInt(v, 10);
                      const valid = Number.isFinite(y) && y >= 1900 && y <= new Date().getFullYear();
                      persistField({ date_of_birth: valid ? `${y}-01-01` : null });
                    }}
                    placeholder="1995"
                    width={70}
                  />
                </View>
              </View>
            </View>
          </View>

          {/* ─── From Drona ───
              Where a card goes when the user says Later, and what Drona has
              changed so far. A row, not a card: it is a door, not a status. */}
          {!isGuest && (
            <View style={styles.section}>
              <SectionLabel icon="inbox">FROM DRONA</SectionLabel>
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => { track('drona_inbox_opened', { from: 'profile' }); router.push({ pathname: '/(app)/from-drona', params: { from: 'profile' } } as any); }}
                accessibilityRole="button"
                accessibilityLabel="Open From Drona AI"
                style={[styles.infoCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
              >
                <View style={[styles.infoRow, { borderBottomWidth: 0 }]}>
                  <View style={[styles.rowIcon, { backgroundColor: C.glowBg }]}>
                    <Icon name="inbox" size={11} color={C.mutedFg} />
                  </View>
                  <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>
                    {dronaWaiting ? `${dronaWaiting} waiting for you` : 'Nothing waiting'}
                  </Text>
                  <Icon name="chevron-right" size={14} color={C.textDim} />
                </View>
              </TouchableOpacity>
            </View>
          )}

          {/* ─── Preferences ─── */}
          <View style={styles.section}>
            <SectionLabel icon="shield">PREFERENCES</SectionLabel>
            <View style={[styles.infoCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
              {/* Appearance */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <View style={[styles.rowIcon, { backgroundColor: C.glowBg }]}>
                  <Icon name={mode === 'dark' ? 'moon' : 'sun'} size={11} color={C.mutedFg} />
                </View>
                <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Appearance</Text>
                <MiniSegmented
                  options={[...THEME_NAMES]}
                  value={theme}
                  onChange={(v) => { if (v !== theme) { track('theme_changed', { mode: v }); setTheme(v); } }}
                  renderOption={(opt, active) => (
                    <Icon
                      name={opt === 'dark' ? 'moon' : opt === 'light' ? 'sun' : 'zap'}
                      size={10}
                      color={active ? C.primaryFg : C.textMuted}
                    />
                  )}
                />
              </View>

              {/* Small adjustments Drona may make on its own */}
              <View style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}>
                <View style={[styles.rowIcon, { backgroundColor: C.glowBg }]}>
                  <Icon name="sliders" size={11} color={C.mutedFg} />
                </View>
                <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Small adjustments</Text>
                <MiniSegmented
                  options={['On', 'Off'] as const}
                  value={autoAdjust ? 'On' : 'Off'}
                  onChange={(v) => {
                    const next = v === 'On';
                    if (next === autoAdjust || !user?.id) return;
                    setAutoAdjust(next);
                    track('drona_auto_adjust_set', { on: next });
                    // A PostgREST builder only sends its request once it is
                    // awaited. `void builder` on its own would move the switch
                    // and save nothing.
                    void supabase.from('user_profiles')
                      .update({ drona_auto_adjust: next })
                      .eq('clerk_user_id', user.id)
                      .then(({ error }) => {
                        invalidateProfile(user.id);
                        if (error) {
                          setAutoAdjust(!next); // it did not save: put it back
                          toast.error('Could not save that. Try again.');
                        }
                      });
                  }}
                />
              </View>

              {/* Units: five, because people mix them (lbs in the gym, km on the road). */}
              <View style={[styles.infoRow, styles.unitsRow, { borderBottomColor: C.borderSubtle }]}>
                <View style={styles.unitsHead}>
                  <View style={[styles.rowIcon, { backgroundColor: C.glowBg }]}>
                    <Icon name="ruler" size={11} color={C.mutedFg} />
                  </View>
                  <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Units</Text>
                </View>
                {UNIT_ROWS.map(({ kind, label }) => (
                  <View key={kind} style={styles.unitsLine}>
                    <Text style={[styles.infoLabel, { color: C.textSecondary, flex: 1 }]}>{label}</Text>
                    <MiniSegmented
                      options={[...UNIT_OPTIONS[kind]] as string[]}
                      value={units[kind]}
                      onChange={(v) => setUnit(kind, v as Units[typeof kind], 'preferences')}
                      names={UNIT_LABEL}
                    />
                  </View>
                ))}
              </View>

              {/* iPhone only: how to put the widget on the Home Screen. */}
              {user && glanceAvailable() ? (
                <TouchableOpacity
                  onPress={() => openWidgetGuide('profile')}
                  activeOpacity={0.7}
                  accessibilityRole="button"
                  style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}
                >
                  <RowIcon name="smartphone" color={Colors.rowIcon.height} />
                  <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Home Screen widget</Text>
                  <Icon name="chevron-right" size={14} color={C.textDim} />
                </TouchableOpacity>
              ) : null}

              {/* Rate Overload: the store page, open to anyone at any time. */}
              <TouchableOpacity
                onPress={() => {
                  void openStorePage().then((ok) => {
                    if (!ok) toast.error('Could not open the store. Try again later.');
                  });
                }}
                activeOpacity={0.7}
                accessibilityRole="link"
                accessibilityHint="Opens Overload in the app store"
                style={[styles.infoRow, { borderBottomColor: C.borderSubtle }]}
              >
                <RowIcon name="star" color={Colors.rowIcon.rate} />
                <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Rate Overload</Text>
                <Icon name="chevron-right" size={14} color={C.textDim} />
              </TouchableOpacity>

              {/* Report a Bug */}
              <TouchableOpacity
                onPress={() => setBugModalOpen(true)}
                activeOpacity={0.7}
                style={styles.infoRow}
              >
                <RowIcon name="alert-triangle" color={Colors.rowIcon.bug} />
                <Text style={[styles.infoLabel, { color: C.foreground, flex: 1 }]}>Report a Bug</Text>
                <Icon name="chevron-right" size={14} color={C.textDim} />
              </TouchableOpacity>
            </View>
          </View>

          {/* ─── Training ─── */}
          <View style={styles.section}>
            <SectionLabel icon="book-open">TRAINING</SectionLabel>
            <TouchableOpacity
              onPress={() => setShowWorkoutSettings(true)}
              activeOpacity={0.85}
              style={[styles.accountBtn, { backgroundColor: C.card, borderColor: C.borderSubtle, marginBottom: Spacing.sm }]}
            >
              <View style={[styles.rowIcon, { backgroundColor: `${C.primary}22` }]}>
                <Icon name="sliders" size={11} color={C.accentText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Workout Settings</Text>
                <Text style={{ fontSize: FontSize.xs, color: C.textMuted, marginTop: 2 }}>
                  Tune how logging works for you
                </Text>
              </View>
              <Icon name="chevron-right" size={14} color={C.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              // typed-routes hasn't regenerated for /exercises yet — cast is
              // fine, route exists at runtime (same as /admin/research).
              onPress={() => router.push('/exercises' as any)}
              activeOpacity={0.85}
              style={[styles.accountBtn, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
            >
              <View style={[styles.rowIcon, { backgroundColor: `${C.primary}22` }]}>
                <Icon name="edit-3" size={11} color={C.accentText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: C.foreground }]}>My Exercises</Text>
                <Text style={{ fontSize: FontSize.xs, color: C.textMuted, marginTop: 2 }}>
                  Browse the library, edit the ones you made
                </Text>
              </View>
              <Icon name="chevron-right" size={14} color={C.textMuted} />
            </TouchableOpacity>
            <TouchableOpacity
              // typed-routes hasn't regenerated for /import yet — cast is fine,
              // route exists at runtime (same as /exercises, /admin/research).
              onPress={() => router.push('/import' as any)}
              activeOpacity={0.85}
              style={[styles.accountBtn, { backgroundColor: C.card, borderColor: C.borderSubtle, marginTop: Spacing.sm }]}
            >
              <View style={[styles.rowIcon, { backgroundColor: `${C.primary}22` }]}>
                <Icon name="download-cloud" size={11} color={C.accentText} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Import Data</Text>
                <Text style={{ fontSize: FontSize.xs, color: C.textMuted, marginTop: 2 }}>
                  Bring your history over from Hevy
                </Text>
              </View>
              <Icon name="chevron-right" size={14} color={C.textMuted} />
            </TouchableOpacity>
          </View>

          {/* ─── Admin Tools (admin users only) ─── */}
          {isAdmin && (
            <View style={styles.section}>
              <SectionLabel>ADMIN TOOLS</SectionLabel>
              <View style={{ gap: 8 }}>
                <TouchableOpacity
                  // typed-routes hasn't regenerated for /admin/research yet
                  // — cast is fine, route exists at runtime.
                  onPress={() => router.push('/admin/research' as any)}
                  activeOpacity={0.85}
                  style={[styles.accountBtn, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
                >
                  <View style={[styles.rowIcon, { backgroundColor: `${C.primary}22` }]}>
                    <Icon name="book-open" size={11} color={C.accentText} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.infoLabel, { color: C.foreground }]}>Research Review</Text>
                    <Text style={{ fontSize: FontSize.xs, color: C.textMuted, marginTop: 2 }}>
                      Approve / reject papers from the ingest queue
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={14} color={C.textMuted} />
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* ─── Account ─── */}
          <View style={styles.section}>
            <SectionLabel>ACCOUNT</SectionLabel>
            <View style={{ gap: 8 }}>
              <TouchableOpacity
                onPress={handleSignOut}
                activeOpacity={0.85}
                style={[styles.accountBtn, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
              >
                <View style={[styles.rowIcon, { backgroundColor: C.glowBg }]}>
                  <Icon name="log-out" size={11} color={C.mutedFg} />
                </View>
                <Text style={[styles.infoLabel, { color: C.foreground }]}>Sign Out</Text>
              </TouchableOpacity>

              {!deleteConfirm ? (
                <TouchableOpacity
                  onPress={() => setDeleteConfirm(true)}
                  activeOpacity={0.85}
                  style={[styles.accountBtn, {
                    backgroundColor: 'rgba(212,87,78,0.08)',
                    borderColor: 'rgba(212,87,78,0.18)',
                  }]}
                >
                  <View style={[styles.rowIcon, { backgroundColor: 'rgba(212,87,78,0.12)' }]}>
                    <Icon name="trash-2" size={11} color={Colors.danger} />
                  </View>
                  <Text style={[styles.infoLabel, { color: Colors.danger }]}>Delete Account</Text>
                </TouchableOpacity>
              ) : (
                <View style={[styles.deleteConfirm, {
                  backgroundColor: 'rgba(212,87,78,0.10)',
                  borderColor: 'rgba(212,87,78,0.25)',
                }]}>
                  <Text style={styles.deleteConfirmText}>
                    This permanently deletes your account and <Text style={{ fontWeight: FontWeight.bold }}>all data</Text>.
                  </Text>
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      onPress={() => setDeleteConfirm(false)}
                      style={[styles.deleteConfirmBtn, { backgroundColor: C.glowBg }]}
                    >
                      <Icon name="x" size={10} color={C.foreground} />
                      <Text style={[styles.deleteConfirmBtnText, { color: C.foreground }]}>Cancel</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={confirmDeleteAccount}
                      disabled={deletingAccount}
                      style={[styles.deleteConfirmBtn, { backgroundColor: Colors.danger, opacity: deletingAccount ? 0.6 : 1 }]}
                    >
                      {deletingAccount
                        ? <OrbLoader size="small" color="#fff" />
                        : <Icon name="trash-2" size={10} color="#fff" />}
                      <Text style={[styles.deleteConfirmBtnText, { color: '#fff' }]}>Delete</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>
          </View>

          {/* ─── Footer ─── */}
          <View style={{ paddingHorizontal: Spacing.xl, alignItems: 'center', marginTop: 4, gap: Spacing.sm }}>
            <MedicalDisclaimer />
            <Text style={[styles.versionText, { color: C.textDim }]}>Overload v1.0</Text>
          </View>
          </PageSheet>
        </ScrollView>
        </View>
      </SafeAreaView>

      <WorkoutSettingsSheet
        visible={showWorkoutSettings}
        onClose={() => setShowWorkoutSettings(false)}
      />

      {/* ─── Bug Report Bottom Sheet ───
          Rendered via the root <Portal>, not RN <Modal> — on Android
          edge-to-edge a <Modal> is a separate Dialog window inset by the
          system nav bar, so a bottom sheet floats above it with a gap. */}
      <Portal>
        {bugSheetMounted && (
        <View style={styles.modalBackdrop} pointerEvents={bugModalOpen ? 'auto' : 'none'}>
          {/* Backdrop tracks `bugModalOpen`, so the dim clears the moment the
              sheet is dismissed instead of lingering through the slide-out. */}
          {bugModalOpen && (
            <Animated.View
              entering={FadeIn.duration(200)}
              exiting={FadeOut.duration(150)}
              style={[StyleSheet.absoluteFill, { backgroundColor: C.overlay }]}
            >
              <Pressable style={StyleSheet.absoluteFill} onPress={() => setBugModalOpen(false)} />
            </Animated.View>
          )}
          <Animated.View
            style={[styles.bugSheet, bugSlideStyle, {
              backgroundColor: C.elevated,
              borderTopColor: C.borderSubtle,
              // Lift above the keyboard on both platforms — the portal window
              // isn't auto-resized. See bugKbHeight tracking above for context.
              marginBottom: bugKbHeight,
              // Flush with the screen bottom now, so pad past the home
              // indicator / gesture bar.
              paddingBottom: insets.bottom + 24,
            }]}
          >
              <View style={styles.bugHandle}>
                <View style={[styles.bugHandleBar, { backgroundColor: C.handle }]} />
              </View>

              <View style={styles.bugHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                  <View style={[styles.bugIconWrap, { backgroundColor: withAlpha(Colors.rowIcon.bug, '15') }]}>
                    <Icon name="alert-triangle" size={16} color={Colors.rowIcon.bug} />
                  </View>
                  <View>
                    <Text style={[styles.bugTitle, { color: C.foreground }]}>Report a Bug</Text>
                    <Text style={[styles.bugSubtitle, { color: C.textMuted }]}>We'll look into it ASAP</Text>
                  </View>
                </View>
                <TouchableOpacity
                  onPress={() => setBugModalOpen(false)}
                  style={[styles.bugCloseBtn, { backgroundColor: C.glowBg }]}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                >
                  <Icon name="x" size={16} color={C.mutedFg} />
                </TouchableOpacity>
              </View>

              {/* Category */}
              <Text style={[styles.bugSectionLabel, { color: C.textMuted }]}>CATEGORY</Text>
              <View style={styles.bugCategories}>
                {([
                  { v: 'ui', l: 'UI' },
                  { v: 'data', l: 'Data' },
                  { v: 'crash', l: 'Crash' },
                  { v: 'performance', l: 'Perf' },
                  { v: 'other', l: 'Other' },
                ] as const).map((cat) => {
                  const active = bugCategory === cat.v;
                  return (
                    <TouchableOpacity
                      key={cat.v}
                      onPress={() => setBugCategory(cat.v)}
                      style={[styles.bugCategoryBtn, {
                        backgroundColor: active ? C.primary : 'transparent',
                        borderColor: active ? C.primary : C.borderLight,
                      }]}
                    >
                      <Text style={[styles.bugCategoryText, {
                        color: active ? C.primaryFg : C.textSecondary,
                      }]}>{cat.l}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <SheetTextInput
                value={bugTitle}
                onChangeText={setBugTitle}
                placeholder="Brief summary..."
                placeholderTextColor={C.textDim}
                maxLength={100}
                style={[styles.bugInput, {
                  backgroundColor: C.glowBg,
                  borderColor: C.borderSubtle,
                  color: C.foreground,
                }]}
              />

              <SheetTextInput
                value={bugDescription}
                onChangeText={setBugDescription}
                placeholder="What happened?"
                placeholderTextColor={C.textDim}
                maxLength={1000}
                multiline
                numberOfLines={3}
                style={[styles.bugInput, styles.bugTextarea, {
                  backgroundColor: C.glowBg,
                  borderColor: C.borderSubtle,
                  color: C.foreground,
                }]}
              />

              <TouchableOpacity
                onPress={submitBugReport}
                disabled={!bugTitle.trim() || bugSubmitting}
                style={[styles.bugSubmit, {
                  backgroundColor: C.accent,
                  opacity: !bugTitle.trim() || bugSubmitting ? 0.4 : 1,
                }]}
              >
                {bugSubmitting ? (
                  <OrbLoader color={C.primaryFg} />
                ) : (
                  <>
                    <Icon name="send" size={14} color={C.primaryFg} />
                    <Text style={[styles.bugSubmitText, { color: C.primaryFg }]}>Submit</Text>
                  </>
                )}
              </TouchableOpacity>
          </Animated.View>
        </View>
        )}
      </Portal>

      <ThemedAlert
        visible={showSignOutAlert}
        icon="log-out"
        iconColor="#f97316"
        title="Sign Out"
        message="Are you sure you want to sign out?"
        buttons={[
          { text: 'Cancel', onPress: () => setShowSignOutAlert(false) },
          { text: 'Sign Out', style: 'destructive', onPress: confirmSignOut },
        ]}
        onClose={() => setShowSignOutAlert(false)}
      />

      <ThemedAlert
        visible={!!showErrorAlert}
        icon="alert-circle"
        iconColor={Colors.danger}
        title="Error"
        message={showErrorAlert}
        buttons={[{ text: 'OK', style: 'primary', onPress: () => setShowErrorAlert('') }]}
        onClose={() => setShowErrorAlert('')}
      />

      <ThemedAlert
        visible={!!showInfoAlert}
        icon="check-circle"
        iconColor={C.successText}
        title="Saved"
        message={showInfoAlert}
        buttons={[{ text: 'OK', style: 'primary', onPress: () => setShowInfoAlert('') }]}
        onClose={() => setShowInfoAlert('')}
      />
    </>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollClip: { flex: 1, borderTopLeftRadius: 36, borderTopRightRadius: 36, overflow: 'hidden' },

  // Hero
  hero: { alignItems: 'center', paddingTop: 24, paddingBottom: 16, paddingHorizontal: Spacing.xl },
  avatarWrap: { position: 'relative', marginBottom: 12 },
  avatar: {
    width: 80, height: 80, borderRadius: 24,
    alignItems: 'center', justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: 80, height: 80 },
  avatarLetter: { fontSize: 24, fontWeight: FontWeight.black },
  guestBadge: {
    position: 'absolute', bottom: -6, right: -6,
    backgroundColor: Colors.warning,
    paddingHorizontal: 6, paddingVertical: 2,
    borderRadius: Radius.full,
  },
  guestBadgeText: { color: '#0a0a0a', fontSize: 11, fontWeight: FontWeight.bold, letterSpacing: 0.4 },
  levelBadge: {
    position: 'absolute', bottom: -6, right: -6,
    paddingHorizontal: 6, paddingVertical: 2,
    borderRadius: Radius.full,
    minWidth: 18, alignItems: 'center',
  },
  levelBadgeText: { color: '#0a0a0a', fontSize: 9, fontWeight: FontWeight.black },
  heroName: { fontSize: 20, fontWeight: FontWeight.black, letterSpacing: -0.5 },
  heroEmail: { fontSize: FontSize.sm, marginTop: 2 },
  heroEmailMask: { maxWidth: '100%' },
  heroBadges: { flexDirection: 'row', gap: 8, marginTop: 10 },
  heroBadge: {
    borderWidth: 1, borderRadius: Radius.full,
    paddingHorizontal: 8, paddingVertical: 2,
  },
  heroBadgeText: { fontSize: 10, fontWeight: FontWeight.medium },
  planCard: {
    borderRadius: Radius.lg,
    borderWidth: 0,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  planCardHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  planCardTitle: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  planCardSub: { fontSize: FontSize.xs, marginTop: 2 },
  planCardChip: {
    backgroundColor: Colors.primary,
    borderRadius: Radius.full,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  planCardChipText: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.6,
    color: Colors.primaryFg,
  },
  planCardRule: { height: 1, marginVertical: 10 },
  planCardLead: {
    fontSize: 9,
    fontWeight: FontWeight.bold,
    letterSpacing: 0.6,
    marginBottom: 8,
  },
  planBenefitRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 3 },
  planBenefitText: { flex: 1, fontSize: FontSize.xs, fontWeight: FontWeight.medium },
  planCardAction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  planCardActionText: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold },
  inviteLink: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: Spacing.md,
  },
  inviteLinkText: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold },
  proBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  proBadgeText: { color: Colors.primaryFg, fontWeight: FontWeight.bold, letterSpacing: 0.6 },

  // Sections
  section: { paddingHorizontal: Spacing.xl, marginBottom: 16 },
  sectionLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
  sectionLabelText: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6 },

  // XP Card
  // Full width like every other card, but vertically lean: one summary row
  // plus a thin bar, no stacked restatements of the same number.
  xpCard: {
    borderRadius: Radius.lg,
    borderWidth: 0,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 12,
  },
  xpHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 },
  xpAvatar: { width: 28, height: 28, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  xpAvatarText: { fontSize: 13, fontWeight: FontWeight.black },
  xpTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  xpIcon: { fontSize: 14 },
  xpTitle: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  xpTotal: { fontSize: FontSize.xs, fontWeight: FontWeight.semibold },
  xpToNext: { fontSize: 10, marginTop: 1 },
  xpTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  xpFill: { height: '100%', borderRadius: 3 },

  // Info card / rows
  infoCard: { borderRadius: Radius.lg, borderWidth: 0, overflow: 'hidden' },
  connectRow: { marginTop: Spacing.sm },
  infoRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingHorizontal: 12, paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowIcon: {
    width: 24, height: 24, borderRadius: 6,
    alignItems: 'center', justifyContent: 'center',
  },
  infoLabel: { fontSize: 12, fontWeight: FontWeight.medium },
  infoRight: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 'auto' },

  // Inputs
  numberInput: {
    borderWidth: 1, borderRadius: 8,
    paddingHorizontal: 10, paddingVertical: 6,
    fontSize: FontSize.base, fontWeight: FontWeight.semibold,
    textAlign: 'right',
  },
  unitSuffix: { fontSize: 11 },
  heightFeet: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  unitsRow: { flexDirection: 'column', alignItems: 'stretch', gap: 10 },
  unitsHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  unitsLine: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 34 },
  goalDiffText: { fontSize: 10, fontWeight: FontWeight.semibold },

  // Segmented (cm/ft, kg/lbs, dark/light)
  segmented: { flexDirection: 'row', height: 24, borderWidth: 1, borderRadius: Radius.full, overflow: 'hidden' },
  segmentedOption: {
    paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center',
  },
  segmentedText: { fontSize: 10, fontWeight: FontWeight.bold },

  // Gender pills
  genderRow: { flexDirection: 'row', gap: 4 },
  genderPill: {
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 8, borderWidth: 1, minWidth: 30, alignItems: 'center',
  },
  genderPillText: { fontSize: 10, fontWeight: FontWeight.semibold },

  // Training profile (coach context)
  coachHint: { fontSize: 11, marginBottom: 8, lineHeight: 14 },
  choicePillsRow: { paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  choicePill: {
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: Radius.full, borderWidth: 1,
  },
  choicePillText: { fontSize: 11, fontWeight: FontWeight.semibold },
  expPill: {
    paddingHorizontal: 10, paddingVertical: 4,
    borderRadius: 8, borderWidth: 1, minWidth: 38, alignItems: 'center',
  },
  expPillText: { fontSize: 10, fontWeight: FontWeight.semibold },

  // Goal progress
  goalLegendRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 },
  goalLegendText: { fontSize: 9 },
  goalTrack: { height: 6, borderRadius: 3, overflow: 'hidden' },
  goalFill: { height: '100%', borderRadius: 3 },

  // Account buttons
  accountBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    padding: 12, borderRadius: Radius.lg, borderWidth: 1,
  },
  deleteConfirm: { padding: 12, borderRadius: Radius.lg, borderWidth: 1 },
  deleteConfirmText: { fontSize: 11, color: Colors.danger, marginBottom: 8 },
  deleteConfirmBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4,
    paddingVertical: 8, borderRadius: 12,
  },
  deleteConfirmBtnText: { fontSize: 11, fontWeight: FontWeight.bold },

  // Version
  versionText: { fontSize: 9 },

  // Bug Modal
  modalBackdrop: { flex: 1, justifyContent: 'flex-end' },
  bugSheet: {
    borderTopLeftRadius: 24, borderTopRightRadius: 24,
    borderTopWidth: 1, paddingHorizontal: Spacing.xl, paddingBottom: 32,
  },
  bugHandle: { alignItems: 'center', paddingTop: 10, paddingBottom: 6 },
  bugHandleBar: { width: 40, height: 4, borderRadius: 2 },
  bugHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 20, marginTop: 4 },
  bugIconWrap: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  bugTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  bugSubtitle: { fontSize: 11, marginTop: 1 },
  bugCloseBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  bugSectionLabel: { fontSize: 10, fontWeight: FontWeight.semibold, letterSpacing: 0.6, marginBottom: 8 },
  bugCategories: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  bugCategoryBtn: {
    paddingHorizontal: 12, paddingVertical: 6,
    borderRadius: Radius.full, borderWidth: 1,
  },
  bugCategoryText: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  bugInput: {
    borderWidth: 1, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12,
    fontSize: FontSize.base, marginBottom: 12,
  },
  bugTextarea: { minHeight: 80, textAlignVertical: 'top' },
  bugSubmit: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 14, borderRadius: 12,
  },
  bugSubmitText: { color: Colors.primaryFg, fontSize: FontSize.base, fontWeight: FontWeight.bold },
});

// Memoised: the router redraws every tab screen on each switch (its route
// wrapper re-renders when the focused path changes). The screen takes no
// props that change, so that redraw is skipped; its own state still redraws it.
export default memo(ProfileScreen);
