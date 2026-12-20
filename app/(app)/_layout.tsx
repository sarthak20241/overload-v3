import { useRenderCost } from '@/hooks/useRenderCost';
import { oldestFirst } from '@/lib/startSheetList';
import { SHEET_IN, SHEET_OUT } from '@/lib/sheetSpring';
import { unlessSame } from '@/lib/sameJson';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useState, useEffect, useRef, useMemo, useCallback, startTransition, type ReactElement } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, BackHandler, Platform, Pressable, FlatList, useWindowDimensions, Animated } from 'react-native';
import { Tabs, useRouter, Redirect, usePathname } from 'expo-router';
import { Icon } from '@/components/ui/Icon';
import { Radius, FontSize, FontWeight, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track, markWorkoutSource } from '@/lib/analytics';
import { useWorkout } from '@/hooks/useWorkout';
import { isSupabaseConfigured, useSupabaseClient } from '@/lib/supabase';
import { getGuestRoutines } from '@/lib/guestStore';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { mergePendingRoutines } from '@/lib/routineQueue';
import { BottomNav } from '@/components/ui/BottomNav';
import { TabScene, TAB_NAV_WAIT_MS } from '@/components/ui/TabScene';
import { setTabTimingSink, TAB_ORDER } from '@/lib/tabShown';
import { renderRound, takeRenderCosts } from '@/lib/renderCost';
import { useSpotlightComplete, useSpotlightTarget, useSpotlightTour } from '@/components/spotlight/SpotlightProvider';
import { ResumeWorkoutPrompt } from '@/components/workout/ResumeWorkoutPrompt';
import { OfflineBanner } from '@/components/ui/OfflineBanner';
import { PushSync } from '@/components/push/PushSync';
import { UnitsSync } from '@/components/UnitsSync';
import { ConnectOnLaunch } from '@/components/push/ConnectOnLaunch';
import { WidgetGuideHost } from '@/components/widgets/WidgetGuide';
import { ServerGuides } from '@/components/spotlight/ServerGuides';
import { Portal } from '@/components/ui/Portal';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useGuestMode } from '@/lib/guestMode';
import { useForegroundHealthSync } from '@/lib/useHealthSync';
import { useBodyLogRetry } from '@/lib/useBodyLogRetry';
import { useForegroundProgramSync } from '@/lib/useProgramSync';
import { resolveNeedsOnboarding } from '@/lib/onboarding';
import { drainPendingOnboarding } from '@/lib/pendingOnboarding';
import { accessHasPlan, connectFirstNext } from '@/lib/paywallPlans';
import { useSync } from '@/components/SyncProvider';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { isPurchasesAvailable } from '@/lib/revenuecat';
import { appGateStep, drainMarksAccount, drainOnce, isHardPaywallAccount, mustPay, storeRecentlyDown } from '@/lib/hardPaywall';
import type { Routine } from '@/lib/types';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { afterSignup, opensOwedBuild, PHASE1_BUILD_PARAMS } from '@/lib/signupNext';
import { markOwedBuildSent, markPhaseOwed, owedBuildSent, readPhaseOwed } from '@/lib/phaseOwed';
import { onOpenStartSheet } from '@/lib/startSheet';
import { SheetHandle } from '@/components/ui/SheetHandle';

// The five main tabs slide like pages, and the slide starts on the tap. Each
// stays built and laid out while it is off screen, and its wrapper (TabScene)
// slides it in on the tap itself: see lib/tabShown.ts. A fade run by the tab
// library started only when the library's own render was done (up to a second
// after the tap on a busy phone), and it started again on each render of this
// layout, which hid the old tab at once and left a black frame.
//
// A transitionSpec is set only because the library keeps a screen laid out
// (not `display: none`) when it has one. The scene is see-through: the scene
// of the tab you leave stays on top until the library catches up, and
// TabScene paints the fill. The hidden screens (nutrition, food search, ...)
// keep the library's own instant switch.
const TAB_SCENE = {
  sceneStyleInterpolator: () => ({ sceneStyle: {} }),
  transitionSpec: { animation: 'timing', config: { duration: 0 } },
  sceneStyle: { backgroundColor: 'transparent' },
} as const;
const TAB_SCENE_BUILT = { ...TAB_SCENE, lazy: false } as const;
const MAIN_TABS = new Set(TAB_ORDER);
// How long a switch took on this phone: from the tap to the library giving
// the tab focus, and to the JS thread being free after that.
setTabTimingSink((timing) => {
  const at = Date.now();
  // A built tab slides first and switches after (BottomNav): `work_ms` is the
  // switch alone, without that wait.
  const wait = timing.built ? TAB_NAV_WAIT_MS : 0;
  setTimeout(() => {
    const settle_ms = timing.focus_ms + (Date.now() - at);
    // Which screens rendered from the tap to here, and what each cost
    // (lib/renderCost.ts): "history:1:412 layout:2:31".
    const renders = takeRenderCosts();
    const round = renderRound();
    // The reads a tab starts when it gets focus land later: what they redraw
    // in the next 1.5 s goes out as `after`.
    setTimeout(() => track('tab_switch', {
      ...timing,
      settle_ms,
      work_ms: Math.max(0, timing.focus_ms - wait),
      renders,
      // A newer tap began its own count: those renders are not this switch's.
      after: renderRound() === round ? takeRenderCosts() : 'next_tap',
    }), 1500);
  }, 0);
});
const tabSceneLayout = ({ route, children }: { route: { name: string }; children: ReactElement }) =>
  (MAIN_TABS.has(route.name) ? <TabScene name={route.name}>{children}</TabScene> : children);

// Routines, History and Analytics are built ahead of their first visit, one at
// a time, once the dashboard has been on screen for a moment. The first tap on
// a tab then shows a finished screen instead of building it under the finger.
// Each build is a transition, so a tap in the middle of one is answered first.
const WARM_TABS = 3;
const WARM_FIRST_MS = 1500;
const WARM_NEXT_MS = 800;
function TabWarmUp({ onWarm }: { onWarm: (count: number) => void }) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const step = (count: number) => {
      timer = setTimeout(() => {
        startTransition(() => onWarm(count));
        if (count < WARM_TABS) step(count + 1);
      }, count === 1 ? WARM_FIRST_MS : WARM_NEXT_MS);
    };
    step(1);
    return () => { if (timer) clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount
  }, []);
  return null;
}

/** Rows the Start Workout sheet shows during its slide (about one screen). */
const SHEET_FIRST_ROWS = 8;
const NO_ROUTINES: Routine[] = [];

function StartWorkoutModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const router = useRouter();
  const workout = useWorkout();
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { user } = useClerkUser();
  const supabase = useSupabaseClient();
  // Compute sheet height as absolute pixels rather than '80%' — the percentage
  // resolved unreliably inside the Reanimated entering animation on some devices,
  // collapsing the sheet to roughly half-screen.
  const { height: winH } = useWindowDimensions();
  const sheetHeight = Math.round(winH * 0.8);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [loading, setLoading] = useState(false);
  // `render` stays true through the exit animation so it can play before unmount.
  // Driven by parent's `visible` plus the slide-out animation's completion callback.
  const [render, setRender] = useState(false);
  // React Native's own Animated, with the native driver, and not Reanimated: on
  // Android, Reanimated hands each step of a slide to React's screen updates,
  // and waits while React puts other work on screen. The sheet then stood still
  // for 34 to 72 ms in the middle of its slide, with the main thread free
  // (trace on a OnePlus, 2026-12-20). The native driver moves the view itself.
  // A spring, not a timing: lib/sheetSpring says why.
  const translateY = useRef(new Animated.Value(sheetHeight)).current;

  // Replaces the Reanimated `entering={SlideInDown}` + `onShow={() => setShown(true)}`
  // gate, which raced with React Native Modal's presentation timing on Android —
  // sometimes the Animated.View measured before the Modal was fully laid out,
  // leaving the sheet stuck at ~50% height with its X button clipped offscreen.
  // A manual shared-value translation is deterministic and immune to that race.
  //
  // Build first, slide second. The slide runs on a clock. When it started one
  // frame after the sheet appeared, the phone was still putting the sheet's
  // rows on screen, and the first part of the slide was lost: about 5 pictures
  // of 29 on Android (2026-12-19). So a new sheet starts its slide from its
  // own first layout (`onSheetLayout`), two frames later.
  const slideRaf = useRef<number | null>(null);
  const waitsForLayout = useRef(false);
  // The list is short until the slide is over (`slid`). A person with 84
  // routines got all 84 rows in the slide's first frame: 168 icons drawn in
  // one frame held the phone for 0.2 to 0.4 s (trace on a OnePlus,
  // 2026-12-19). Now 8 rows come with the sheet, and the rest after the slide,
  // only as far as the list is scrolled (FlatList).
  const [slid, setSlid] = useState(false);
  // Nothing new goes on the list while the sheet slides up: rows that landed
  // in the middle of the slide held one frame for 27 to 38 ms, seen as a
  // stutter (trace on a OnePlus, 2026-12-19). A read that ends early waits here.
  const slidRef = useRef(false);
  const waitingRows = useRef<Routine[] | null>(null);
  const showRows = useCallback((rows: Routine[]) => {
    if (!slidRef.current) { waitingRows.current = rows; return; }
    setRoutines(unlessSame(rows));
    setLoading(false);
  }, []);
  const onSlid = useCallback(() => {
    slidRef.current = true;
    setSlid(true);
    const rows = waitingRows.current;
    waitingRows.current = null;
    if (rows) showRows(rows);
  }, [showRows]);
  const slideIn = useCallback(() => {
    Animated.spring(translateY, { toValue: 0, ...SHEET_IN, useNativeDriver: true }).start(({ finished }) => { if (finished) onSlid(); });
  }, [translateY, onSlid]);
  // Short again for the next open, but only once the sheet is gone: a list that
  // is scrolled down would jump if it got short during the slide.
  const closed = useCallback(() => {
    setRender(false);
    setSlid(false);
    slidRef.current = false;
    waitingRows.current = null;
  }, []);
  const onSheetLayout = useCallback(() => {
    if (!waitsForLayout.current) return;
    waitsForLayout.current = false;
    slideRaf.current = requestAnimationFrame(() => {
      slideRaf.current = requestAnimationFrame(() => { slideRaf.current = null; slideIn(); });
    });
  }, [slideIn]);
  // The spinning body behind the sheet stands still while it is up.
  useBodyPause(visible || render);
  useEffect(() => {
    let rafId: number | null = null;
    if (visible) {
      translateY.setValue(sheetHeight);
      if (render) {
        // Opened again before the close ended: the sheet is on screen already.
        rafId = requestAnimationFrame(slideIn);
      } else {
        waitsForLayout.current = true;
        setRender(true);
      }
    } else if (render) {
      waitsForLayout.current = false;
      Animated.spring(translateY, { toValue: sheetHeight, ...SHEET_OUT, useNativeDriver: true }).start(({ finished }) => { if (finished) closed(); });
    }
    // Cancel the queued rAF if visible toggles before it fires — otherwise a
    // fast open→close→open could trigger an entry animation after the exit
    // animation has already started, making the sheet appear to bounce.
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (slideRaf.current !== null) { cancelAnimationFrame(slideRaf.current); slideRaf.current = null; }
    };
  }, [visible, sheetHeight]);

  // <Portal> has no onRequestClose, so wire the Android hardware back button.
  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onClose]);

  useEffect(() => {
    if (!visible) return;
    const clerkId = user?.id;
    if (!isSupabaseConfigured || !clerkId) {
      setRoutines(getGuestRoutines() as any[]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    // Cache-first so the routine list shows instantly (and the spinner can't
    // hang offline). The Routines tab populates this same cache. Read here, in
    // the same step that puts the sheet on screen, so its rows are drawn
    // before the slide starts. The dashboard has the cache in memory by now.
    const saved = (): Routine[] | null => {
      const cached = readCache<Routine[]>('routines', clerkId);
      return cached && (oldestFirst(mergePendingRoutines(cached as any[], clerkId)) as any[]);
    };
    const now = saved();
    setRoutines(unlessSame(now ?? []));
    setLoading(!now);
    (async () => {
      if (!now) {
        await hydrateCache(clerkId, ['routines']);
        const rows = saved();
        if (!cancelled && rows) showRows(rows);
      }
      try {
        const { data, error } = await supabase
          .from('routines')
          .select('*, routine_exercises(*, exercises(*))')
          .eq('user_id', clerkId)
          // The order of the shared cache (the Routines tab reads it too).
          .order('created_at', { ascending: false });
        if (error) throw error;
        if (cancelled) return;
        const rows = (data as any[]) || [];
        const merged = mergePendingRoutines(rows, clerkId);
        writeCache('routines', clerkId, merged);
        showRows(oldestFirst(merged) as any[]);
      } catch {
        // Offline / failed: keep the cached list (or empty); never hang. Rows
        // that wait for the slide to end turn the loader off themselves.
        if (!cancelled && !waitingRows.current) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [visible, user?.id, showRows]);

  // First time the sheet is open: light the Blank Workout button (lib/spotlight).
  const blankTarget = useSpotlightTarget('blank_workout');
  const blankTipUsed = useSpotlightTour('blank_workout', visible && render);
  const blankTipDone = useSpotlightComplete('blank_workout');

  const startRoutine = (routine: Routine) => {
    blankTipUsed();
    track('workout_start_selected', { kind: 'routine', exercise_count: (routine as any).routine_exercises?.length ?? 0 });
    markWorkoutSource('start_modal');
    onClose();
    router.push(`/workout/${routine.id}`);
  };

  const startBlank = () => {
    // Shown or not: they found the blank workout.
    blankTipDone();
    track('workout_start_selected', { kind: 'blank' });
    markWorkoutSource('start_modal_blank');
    onClose();
    router.push('/workout/new');
  };

  return (
    <Portal>
      {render && (
      <Pressable style={[styles.modalBackdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
        <Animated.View
          onLayout={onSheetLayout}
          style={[
            styles.modalSheet,
            { backgroundColor: C.elevated, borderColor: C.border, height: sheetHeight },
            { transform: [{ translateY }] },
          ]}
        >
          <Pressable style={{ flex: 1 }}>
            <SheetHandle style={[styles.handle, { backgroundColor: C.handle }]} onClose={onClose} />
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: C.foreground }]}>Start Workout</Text>
                <Text style={[styles.modalSub, { color: C.mutedFg }]}>Choose a routine or start blank</Text>
              </View>
              <TouchableOpacity
                onPress={onClose}
                style={[styles.closeBtn, { backgroundColor: C.closeBtn }]}
                hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
              >
                <Icon name="x" size={15} color={C.foreground} />
              </TouchableOpacity>
            </View>

            <View style={{ paddingHorizontal: Spacing.xl, marginBottom: Spacing.lg }}>
              <TouchableOpacity
                ref={blankTarget}
                onPress={startBlank}
                style={[styles.blankBtn, { backgroundColor: C.primarySubtle, borderColor: C.primaryBorder }]}
                activeOpacity={0.7}
              >
                <View style={[styles.blankIcon, { backgroundColor: C.primaryMuted }]}>
                  <Icon name="zap" size={18} color={C.accentText} />
                </View>
                <View>
                  <Text style={[styles.blankTitle, { color: C.accentText }]}>Blank Workout</Text>
                  <Text style={[styles.blankSub, { color: C.mutedFg }]}>Add exercises as you go</Text>
                </View>
              </TouchableOpacity>
            </View>

            <View style={[styles.divider, { paddingHorizontal: Spacing.xl, marginBottom: Spacing.lg }]}>
              <View style={[styles.divLine, { backgroundColor: C.border }]} />
              <Text style={[styles.divText, { color: C.textMuted }]}>or from routine</Text>
              <View style={[styles.divLine, { backgroundColor: C.border }]} />
            </View>

            <FlatList
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingHorizontal: Spacing.xl, paddingBottom: 40 + insets.bottom, gap: 8 }}
              showsVerticalScrollIndicator={false}
              data={loading ? NO_ROUTINES : slid ? routines : routines.slice(0, SHEET_FIRST_ROWS)}
              keyExtractor={(routine) => String(routine.id)}
              initialNumToRender={SHEET_FIRST_ROWS}
              maxToRenderPerBatch={8}
              windowSize={5}
              ListEmptyComponent={loading ? (
                <OrbLoader size="large" state="searching" style={{ marginTop: 24 }} />
              ) : (
                <View style={{ alignItems: 'center', paddingVertical: 24 }}>
                  <Text style={{ color: C.textMuted, fontSize: FontSize.base }}>No routines yet.</Text>
                </View>
              )}
              renderItem={({ item: routine }) => (
                <TouchableOpacity
                  onPress={() => startRoutine(routine)}
                  style={[styles.routineItem, { backgroundColor: C.muted, borderColor: C.border }]}
                  activeOpacity={0.7}
                >
                  <View style={[styles.routineDotWrap, { backgroundColor: C.card }]}>
                    <Icon name="dumbbell" size={16} color={C.mutedFg} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.routineName, { color: C.foreground }]}>{routine.name}</Text>
                    <Text style={[styles.routineSub, { color: C.mutedFg }]}>
                      {(routine as any).routine_exercises?.length || 0} exercises
                    </Text>
                  </View>
                  <Icon name="play" size={14} color={C.textMuted} />
                </TouchableOpacity>
              )}
            />
          </Pressable>
        </Animated.View>
      </Pressable>
      )}
    </Portal>
  );
}

// The tab bar, the start-workout sheet and the resume prompt. They follow the
// path, so they live here and not in the layout: a tab switch redraws this
// small part only.
function WorkoutChrome() {
  const [modalOpen, setModalOpen] = useState(false);
  useEffect(() => onOpenStartSheet(() => { track('start_workout_modal_opened'); setModalOpen(true); }), []);
  const openModal = useCallback(() => { track('start_workout_modal_opened'); setModalOpen(true); }, []);
  const closeModal = useCallback(() => setModalOpen(false), []);
  const pathname = usePathname();
  // The nutrition day view is a focused full screen with its own bottom input
  // (Journable model). Hide the workout tab bar + workout overlays there so the
  // input is reachable and the screen reads as its own destination.
  const hideWorkoutChrome =
    pathname === '/nutrition' || pathname === '/food-search' || pathname === '/food-detail'
    || pathname === '/meal-builder' || pathname === '/quick-add';
  if (hideWorkoutChrome) return null;
  return (
    <>
      <BottomNav onOpenModal={openModal} />
      <StartWorkoutModal visible={modalOpen} onClose={closeModal} />
      <ResumeWorkoutPrompt />
    </>
  );
}

export default function AppLayout() {
  useRenderCost('layout');
  const { isSignedIn, isLoaded, user } = useClerkUser();
  const { isGuest, isLoaded: guestLoaded } = useGuestMode();
  const { C } = useTheme();
  // No usePathname here: it changes on every tab switch, and reading it
  // redrew this whole layout (and with it the tab library's options) on each
  // one. The bar and the workout overlays read it themselves (WorkoutChrome).
  const router = useRouter();
  const { flushNow } = useSync();

  // First-run gate: route brand-new users through /onboarding once. null =
  // still resolving (flag read, plus a server look for legacy accounts with
  // no local flag). Errors resolve to false inside resolveNeedsOnboarding so
  // a network blip can never lock an existing user out of the app.
  const [needsOnboarding, setNeedsOnboarding] = useState<boolean | null>(null);
  // Hard paywall (lib/hardPaywall.ts): a new account with no Pro and no trial
  // goes to the paywall, which has no way out. Set when this mount drained a
  // fresh sign-up: that path routes to the phase 1 build and then the paywall
  // itself, so the gate must not jump ahead of it.
  const { access: coachAccess, refreshFresh: refreshCoachAccess } = useCoachAccess();
  // The latest access for code that runs inside long-lived effects.
  const coachAccessRef = useRef(coachAccess);
  coachAccessRef.current = coachAccess;
  // The account signed in right now, for async work that outlives a render.
  const currentUserIdRef = useRef<string | null>(user?.id ?? null);
  currentUserIdRef.current = user?.id ?? null;
  // The account the drain was for: the exemption holds only for it, never
  // for another account signed in later on the same mounted layout.
  const [drainedFor, setDrainedFor] = useState<string | null>(null);
  const drainedSignup = !!drainedFor && drainedFor === (user?.id ?? null);
  // A sign-up still being saved (profile, program: can take longer than the
  // first-run check's 6 s cap on a slow network). Until it lands nobody knows
  // this mount will route to phase 1, so the gate waits instead of flashing
  // the paywall. `account` is null for a guest.
  const [draining, setDraining] = useState<{ account: string | null } | null>(null);
  const signupDraining = !!draining && draining.account === (user?.id ?? null);
  // A save that hangs must not hold the spinner for ever. If it is still
  // running after 20 s the gate decides anyway, and on a very slow network
  // the paywall can show before phase 1 (the old flash, now bounded).
  // Keyed on the account, so a joiner's onStart does not restart the 20 s.
  const drainingKey = draining ? draining.account ?? 'guest' : null;
  useEffect(() => {
    if (!drainingKey) return;
    const t = setTimeout(() => setDraining(null), 20_000);
    return () => clearTimeout(t);
  }, [drainingKey]);
  // The gate only decides on a fresh server answer. The hook paints the last
  // saved access first, and right after a purchase, restore or code that saved
  // value still says 'free': deciding on it would send a new Pro straight
  // back to the paywall. So a new account waits for one fresh read per mount.
  const gateApplies = !!isSignedIn && isPurchasesAvailable() && isHardPaywallAccount(user?.createdAt);
  // Once per mount is enough only because /upgrade lives OUTSIDE (app):
  // leaving the paywall replaces into (app), which mounts this layout fresh
  // and re-reads. Keep app/upgrade.tsx out of this group, or a new payer
  // would be judged on the read made before they paid.
  const [gateFresh, setGateFresh] = useState(false);
  const [accessWaitOver, setAccessWaitOver] = useState(false);
  useEffect(() => {
    // A new account (sign-out, sign-in as someone else) starts unread.
    setGateFresh(false);
    setAccessWaitOver(false);
    if (!gateApplies) return;
    let cancelled = false;
    // Fresh only when the server answered. A failed read leaves the saved
    // access on screen, so the gate waits out the 8 s and then lets them in.
    refreshCoachAccess().then((ok) => { if (!cancelled && ok) setGateFresh(true); }, () => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per mount and account
  }, [gateApplies, user?.id]);
  // A hung read must not leave a new account on a spinner: after 8 s the gate
  // decides on what it has (an unknown state lets them in, fail open).
  useEffect(() => {
    if (!gateApplies || gateFresh) return;
    const t = setTimeout(() => setAccessWaitOver(true), 8000);
    return () => clearTimeout(t);
    // user?.id too: a new account restarts its own 8 s wait.
  }, [gateApplies, gateFresh, user?.id]);
  // Sign-up's phase 1 build, still to be done (lib/phaseOwed.ts). Null while
  // the phone's note is read.
  const [phaseOwed, setPhaseOwed] = useState<boolean | null>(null);
  useEffect(() => {
    setPhaseOwed(null);
    if (!user?.id) return;
    let live = true;
    void readPhaseOwed(user.id).then((v) => { if (live) setPhaseOwed(v); });
    return () => { live = false; };
  }, [user?.id]);
  // The per-request-auth client (stable identity): it fails loudly when no
  // Clerk token is available, so the check can't mistake an anon empty-rows
  // response for a brand-new account.
  const onboardingCheckClient = useSupabaseClient();
  useEffect(() => {
    if (!isLoaded || !guestLoaded) return;
    if (!isSignedIn && !isGuest) return; // the auth redirect below handles this
    // Signed in, but Clerk's user has not landed yet: wait. Draining now would
    // save the intake with no account id and use up the stashed blob, and the
    // just-signed-up mark below would be keyed to nobody. user?.id is in the
    // deps, so this runs again the moment it arrives. Same 6 s cap as the
    // check below, so a user that never lands cannot hold the spinner.
    if (isSignedIn && !user?.id) {
      const waitCap = setTimeout(() => setNeedsOnboarding((v) => (v === null ? false : v)), 6000);
      return () => clearTimeout(waitCap);
    }
    let cancelled = false;
    let settled = false;
    const settle = (value: boolean) => {
      if (cancelled || settled) return;
      settled = true;
      clearTimeout(timeout);
      setNeedsOnboarding(value);
    };
    // Auth token acquisition is bounded in useSupabaseClient, but the request
    // itself can still stall indefinitely. Never leave the app behind this
    // first-run spinner when that happens.
    const timeout = setTimeout(() => settle(false), 6000);
    const target = {
      isGuest: !isSignedIn,
      clerkId: isSignedIn ? user?.id ?? null : null,
      client: onboardingCheckClient,
    };
    // Guest-first funnel: a fresh visitor ran the intake with no account and
    // stashed the plan. Now that they've resolved an identity (signed in or
    // continued as guest), save it under that identity before the onboarding
    // check - draining marks onboarding done, so the check then returns false
    // and they land straight on the dashboard with their plan.
    // What to do once the drain is done: route a fresh sign-up to the paywall
    // (or phase 1), or run the first-run check. Part of the shared drain
    // below, so anyone who joins it hears back only after the route.
    const routeAfterDrain = async (drained: Awaited<ReturnType<typeof drainPendingOnboarding>>) => {
      if (drained) {
        const { dest, firstPhaseId } = drained;
        // Always, even when this run was cancelled by a quick re-run right
        // after sign-in (Clerk's user lands a beat later): the blob is gone
        // now, so the re-run cannot set it, and without it the hard-paywall
        // gate locks the new account on the Drona side and wins the race
        // with the route chosen below. Keyed to this account only.
        // A drain that finishes after another account signed in must not
        // overwrite that account's mark.
        if (drainMarksAccount(target.clerkId, currentUserIdRef.current)) setDrainedFor(target.clerkId);
        void flushNow();
        // Both paths below decide on a FRESH access answer, read before the
        // first-run spinner lifts: right after sign-in the saved answer is
        // still loading, and a returning payer would be shown a sale. Three
        // seconds at most; with no answer they get the paywall, which is
        // closable for a payer.
        if (isSignedIn && (drained.connectFirst || firstPhaseId)) {
          await Promise.race([refreshCoachAccess(), new Promise((r) => setTimeout(r, 3000))]);
          // One tick, so the hook's new state has rendered into the ref.
          await new Promise((r) => setTimeout(r, 0));
        }
        // No early return when the effect re-ran during that wait: the blob
        // is already cleared, so this is the only chance to send them on.
        // settle() ignores a cancelled run by itself, and the router is stable.
        settle(false);
        // The short "Use my own AI" path: they came for the connector, so
        // the paywall opens on that side. Its success screen leads on to the
        // connector setup. Guests and web have nothing to buy here.
        const connectNext = connectFirstNext({
          connectFirst: drained.connectFirst,
          isSignedIn: !!isSignedIn,
          os: Platform.OS,
          // A brand-new account has no plan, so it gets the paywall. An
          // older payer who signs in skips the sale.
          hasConnector: accessHasPlan(coachAccessRef.current, 'either'),
        });
        if (connectNext?.to === 'connect-ai') {
          router.replace({ pathname: '/connect-ai', params: { from: 'paywall' } } as any);
          return;
        }
        if (connectNext?.to === 'paywall') {
          router.replace({ pathname: '/upgrade', params: connectNext.params } as any);
          return;
        }
        // Sign-up's next step: the paywall, then phase 1's workouts
        // (lib/signupNext.ts). The note makes this layout open the build once
        // the paywall lets them through. A payer, or a build with no store,
        // goes straight to it.
        if (isSignedIn && firstPhaseId && dest !== '/(app)/routines') {
          await markPhaseOwed(target.clerkId);
          const next = afterSignup({
            hasPro: accessHasPlan(coachAccessRef.current, 'pro'),
            hasConnect: accessHasPlan(coachAccessRef.current, 'connect'),
            canBuy: isPurchasesAvailable(),
          });
          if (next === 'paywall') router.replace({ pathname: '/upgrade', params: { flow: 'onboarding' } } as any);
          else if (next === 'build') {
            markOwedBuildSent(target.clerkId);
            router.replace({ pathname: '/goal-plan', params: PHASE1_BUILD_PARAMS } as any);
          }
          return;
        }
        // Paywall funnel (paywall-plan.md): a signed-in convert on iOS or
        // Android gets the warm-up → reminder → paywall sequence right after
        // their plan is saved; /upgrade routes to the reveal choice's
        // destination when they finish or skip. Guests aren't sold to (no
        // Clerk id for the RC webhook to attribute a purchase to).
        if (isSignedIn && (Platform.OS === 'ios' || Platform.OS === 'android')) {
          router.replace({
            pathname: '/upgrade',
            params: {
              flow: 'onboarding',
              ...(dest === '/(app)/routines' ? { dest: 'routines' } : {}),
            },
          });
          return;
        }
        // Honor the reveal choice: "build my own routines" lands on the
        // routines screen instead of the dashboard.
        if (dest === '/(app)/routines') router.replace('/(app)/routines');
        return;
      }
      return resolveNeedsOnboarding(target).then(settle);
    };
    // One drain at a time per account: a re-run of this effect (or a fresh
    // mount of this layout) while one is saving joins it. Draining twice would
    // save the program twice; and a joiner that found the blob gone would let
    // the gate decide before the first run routes to phase 1 (the paywall flash).
    const { joined, result } = drainOnce(
      target.clerkId,
      (started) => drainPendingOnboarding(target, { onStart: started }).then(async (drained) => {
        await routeAfterDrain(drained);
        return drained;
      }),
      // Called once the drain finds a stashed sign-up (at once for a joiner
      // that comes in after that).
      () => setDraining((d) => (d && d.account === target.clerkId ? d : { account: target.clerkId })),
    );
    if (joined) {
      // Its spinner comes from onStart above (only once a sign-up was found).
      // `result` settles only after the first run has routed, so this
      // finally cannot lift the spinner before phase 1 is on its way.
      result
        .then((drained) => {
          // The first run routes; this one only marks the account and lifts its spinner.
          if (drained) {
            if (drainMarksAccount(target.clerkId, currentUserIdRef.current)) setDrainedFor(target.clerkId);
            settle(false);
            return;
          }
          return resolveNeedsOnboarding(target).then(settle);
        })
        .catch(() => settle(false))
        .finally(() => setDraining((d) => (d && d.account === target.clerkId ? null : d)));
      return () => {
        cancelled = true;
        clearTimeout(timeout);
      };
    }
    result
      .catch(() => settle(false))
      .finally(() => setDraining((d) => (d && d.account === target.clerkId ? null : d)));
    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [isLoaded, guestLoaded, isSignedIn, isGuest, user?.id, onboardingCheckClient, flushNow, router]);

  // Mirror health-hub data + recompute readiness on app-open / foreground.
  // No-op for guests and when no hub adapter exists. Called before the early
  // returns below so the hook runs on every render (rules of hooks).
  useForegroundHealthSync();
  useBodyLogRetry();

  // Advance the active program's targets to the current phase on app-open /
  // foreground (boundary-only, idempotent). No-op for guests and users with no
  // active program. Kept beside health sync so both run before the early
  // returns below (rules of hooks).
  useForegroundProgramSync();

  // How many of Routines, History, Analytics are built ahead (TabWarmUp).
  const [warmTabs, setWarmTabs] = useState(0);
  const warmOptions = (nth: number) => (warmTabs >= nth ? TAB_SCENE_BUILT : TAB_SCENE);
  // One options object per theme, not a new one per render: the tab library
  // re-reads every screen's options when this changes.
  const screenOptions = useMemo(() => ({
    headerShown: false,
    tabBarStyle: { display: 'none' as const },
    sceneStyle: { backgroundColor: C.background },
  }), [C.background]);

  // Wait for both auth and guest-flag reads on cold start; otherwise we may
  // briefly redirect a signed-in user (Clerk hasn't restored from SecureStore
  // yet) or a returning guest (AsyncStorage flag hasn't loaded yet). The
  // original `hasClerkKey &&` short-circuit here treated a missing Clerk key
  // as auto-passthrough — the same silent-bypass class as the auth screen
  // bug. useClerkUser already returns isLoaded:true when no key is present,
  // so this just waits on the guest flag in that case.
  if (!isLoaded || !guestLoaded) return null;

  // Reject everyone who isn't signed in and isn't an explicit guest. Catches
  // deep links, mid-session sign-out, and stale state restoration. With no
  // Clerk key configured, isSignedIn is always false, so only callers who
  // explicitly opted into guest mode via setGuestMode(true) pass — a
  // misconfigured build (e.g. EAS env vars missing on a TestFlight build)
  // now bounces to /(auth) where the error screen renders, instead of
  // silently handing out access.
  if (!isSignedIn && !isGuest) {
    return <Redirect href="/(auth)" />;
  }

  // Hold rendering until the first-run check settles (a flag read, ~ms, for
  // anyone who has been through this once), then bounce new users to
  // onboarding. Completing or skipping onboarding sets the flag, so the
  // remount after router.replace('/(app)') passes straight through. The
  // no-flag case round-trips to Supabase, so show a spinner, not a blank
  // screen, while it resolves on a slow connection.
  if (needsOnboarding === null) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.background }}>
        <OrbLoader size="small" color={C.textMuted} />
      </View>
    );
  }
  if (needsOnboarding) {
    return <Redirect href="/onboarding" />;
  }

  // Hard paywall. A new account waits for its access read (a spinner, not a
  // flash of the dashboard); once read, not paying = the paywall. A failed
  // read stays 'unknown' and never locks.
  // A sign-up still saving waits too (lib/hardPaywall.ts appGateStep).
  const gateStep = appGateStep({
    gateApplies,
    drainedSignup,
    signupDraining,
    storeDown: storeRecentlyDown(),
    gateFresh,
    accessWaitOver,
    // Past the 8 s wait with no fresh read, the access on hand is the saved
    // one, which right after a purchase still says 'free': treat it as
    // unknown so a payer is never locked out by a hung read.
    mustPay: mustPay({ createdAt: user?.createdAt, accessState: gateFresh ? coachAccess.state : 'unknown', purchasesAvailable: true, hasConnect: gateFresh && coachAccess.connect === true }),
  });
  // Phase 1's note not read yet (a moment at launch): hold too, or the
  // dashboard would flash before the build opens.
  const buildOwed = !drainedSignup && opensOwedBuild({
    owed: phaseOwed,
    sentThisLaunch: owedBuildSent(user?.id),
    gateApplies,
    hasPro: gateFresh && accessHasPlan(coachAccess, 'pro'),
  });
  if (gateStep === 'wait' || (!!user?.id && phaseOwed === null)) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.background }}>
        <OrbLoader size="small" color={C.textMuted} />
      </View>
    );
  }
  if (gateStep === 'paywall') {
    return <Redirect href={{ pathname: '/upgrade', params: { flow: 'locked' } } as any} />;
  }
  // Past the paywall with phase 1 still to be built: that comes before the
  // app (lib/signupNext.ts). This mount's own sign-up routes itself.
  if (buildOwed) {
    return <Redirect href={{ pathname: '/goal-plan', params: PHASE1_BUILD_PARAMS } as any} />;
  }

  return (
    <>
      {/* The main tabs' scenes are see-through (TAB_SCENE), so the space
          behind them must be the app background. Otherwise the navigation
          library's light grey default shows through. */}
      <View style={{ flex: 1, backgroundColor: C.background }}>
        {/* Screens stay in the view tree when they are off screen. Taking a
            tab out and putting it back cost a full layout and first draw on
            every switch. */}
        <Tabs
          detachInactiveScreens={false}
          screenLayout={tabSceneLayout}
          screenOptions={screenOptions}
        >
          <Tabs.Screen name="index" options={TAB_SCENE} />
          <Tabs.Screen name="routines" options={warmOptions(1)} />
          <Tabs.Screen name="history" options={warmOptions(2)} />
          <Tabs.Screen name="analytics" options={warmOptions(3)} />
          <Tabs.Screen name="profile" options={TAB_SCENE} />
          {/*
            Exercise Library management screen. Hidden from the bottom nav —
            reached via the Routines header book icon or Profile > My Exercises.
          */}
          <Tabs.Screen name="exercises" options={{ href: null }} />
          {/*
            Import Data screen (Hevy CSV). Hidden from the bottom nav —
            reached via Profile > Import Data.
          */}
          <Tabs.Screen name="import" options={{ href: null }} />
          {/*
            Nutrition day view (diet tracking). Hidden from the bottom nav for now —
            reached via a dashboard card / deep-link (`/nutrition`) until the nav
            placement lands post-design-polish.
          */}
          <Tabs.Screen name="nutrition" options={{ href: null }} />
          {/* Diet logging: full-screen catalog search + food detail (MFP model). */}
          <Tabs.Screen name="food-search" options={{ href: null }} />
          <Tabs.Screen name="food-detail" options={{ href: null }} />
          <Tabs.Screen name="meal-builder" options={{ href: null }} />
          {/* Quick add: calories the user already knows, no catalog row behind them. */}
          <Tabs.Screen name="quick-add" options={{ href: null }} />
          {/*
            Plan screen — what your subscription is and what it has done for you.
            Hidden from the bottom nav; reached from the Profile plan card. The
            route itself sends guests and free users to /upgrade.
          */}
          <Tabs.Screen name="plan" options={{ href: null }} />
          {/*
            From Drona: the cards the user pushed to Later, and what Drona has
            changed. Hidden from the bottom nav; reached from Profile and Goal.
          */}
          <Tabs.Screen name="from-drona" options={{ href: null }} />
          {/*
            Admin dashboard for research-kb review (Phase 3).
            Hidden from the bottom nav — only reachable via deep-link
            (`/admin/research`) or the "Admin Tools" button rendered for
            admin users on the Profile screen. The route itself enforces
            the admin check via useAdminCheck + Postgres RLS.
          */}
          <Tabs.Screen name="admin/research" options={{ href: null }} />
        </Tabs>
      </View>
      <TabWarmUp onWarm={setWarmTabs} />

      <WorkoutChrome />
      <OfflineBanner />
      {isSignedIn && user?.id ? <PushSync /> : null}
      {isSignedIn && user?.id ? <UnitsSync key={user.id} userId={user.id} /> : null}
      {isSignedIn && user?.id ? <ConnectOnLaunch /> : null}
      {isSignedIn && user?.id ? <WidgetGuideHost /> : null}
      {/* Keyed on the account: a switch starts a fresh load, and an old
          account's late answer never lands. */}
      {isSignedIn && user?.id ? <ServerGuides key={`guides:${user.id}`} userId={user.id} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    // height is set inline via useWindowDimensions to get an absolute pixel value;
    // the percentage version of this style resolved unreliably under Reanimated.
  },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginTop: 12, marginBottom: 4 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingVertical: Spacing.lg,
  },
  modalTitle: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  modalSub: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  blankBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: Spacing.lg,
    borderRadius: Radius.xl,
    borderWidth: 1,
  },
  blankIcon: { width: 40, height: 40, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  blankTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  blankSub: { fontSize: FontSize.sm, marginTop: 2 },
  divider: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  divLine: { flex: 1, height: 1 },
  divText: { fontSize: FontSize.sm },
  routineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: Spacing.lg,
    borderRadius: Radius.xl,
    borderWidth: 1,
    marginBottom: 8,
  },
  routineDotWrap: { width: 40, height: 40, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  routineName: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  routineSub: { fontSize: FontSize.sm, marginTop: 2 },
});
