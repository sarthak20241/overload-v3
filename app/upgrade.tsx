/**
 * The paywall. Since 2026-11-12 it sells two plans on one screen (plan file
 * .planning/connect-plan-paywall.md): "Drona coach" = Overload Pro, and
 * "Your own AI" = Overload Connect (tracker + ChatGPT / Claude connector, no
 * Drona). Parts in components/paywall/PaywallParts.tsx, words and rules in
 * lib/paywallPlans.ts. Since 2026-12-12 it opens on the buyer's own plan and
 * "Your own AI" is a quiet link, not a switch.
 *
 * The Overload Pro funnel (.planning/paywall-plan.md, design review artifact
 * "open-reveal"). One route, three internal screens, modeled beat-for-beat on
 * the Cal AI funnel with our adaptations (soft wall, the store's free trial, transparent
 * price headline):
 *
 *   warmup    "You don't have to do this alone." Drona's voice, and nothing
 *             about money: no price, no "No payment today".
 *   reminder  "Your first 7 days are free." The trial as dated steps (today,
 *             the reminder, the end), so the buyer sees what happens when.
 *             Continue triggers the OS notification prompt the reminder
 *             needs. Skipped when the store gives this buyer no free trial
 *             or a trial too short for a reminder.
 *   paywall   The single reusable paywall: the buyer's own plan, four
 *             features, annual (preselected, save badge) vs monthly, and one
 *             button. Every trial claim on it is derived from the store
 *             product's introductory offer, so a plan only advertises a
 *             trial the store actually gives this buyer.
 *   success   Shown once the tier has flipped. "You're in." plus the three
 *             things that just unlocked, then one Continue straight to the
 *             dashboard, where the phase 1 split prompt takes over. A toast
 *             is too small for a payment, and it left the user hunting the
 *             app for proof.
 *             While it's on screen the dashboard cache is warmed so the
 *             landing has real data instead of an empty first frame.
 *
 * Entry modes:
 *   /upgrade?flow=onboarding[&dest=routines]  full 3-screen funnel, shown
 *       once after sign-up when the guest funnel's plan has been saved.
 *       Finishing (purchase or skip) lands on the dashboard (or routines).
 *   /upgrade[?context=cap_chat|cap_parse|milestone]  paywall screen only,
 *       opened from the cap-hit sheet / locked features / milestone card.
 *       Finishing pops back to wherever the user was.
 *
 * Android sells the same three products through Google Play (same RC
 * offerings; Play IDs overload_monthly:monthly, overload_annual:annual,
 * overload_founding_lifetime). Store words come from STORE_NAME/STORE_ACCOUNT.
 *
 * Purchase plumbing mirrors components/ai/Paywall.tsx: RC purchase, then poll
 * get_coach_access_status until the webhook flips the tier. On a successful
 * trial purchase we schedule the local reminder notification the reminder
 * screen promised. With notifications off it cannot come, so the success
 * screen says so and offers to turn it on, instead of promising it again.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActionSheetIOS,
  Alert,
  AppState,
  BackHandler,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { SafeAreaView } from 'react-native-safe-area-context';
import { HeroWash } from '@/components/ui/HeroWash';
import { Icon } from '@/components/ui/Icon';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import {
  Colors,
  FontFamily,
  FontSize,
  FontWeight,
  IconSize,
  LetterSpacing,
  Radius,
  Shadow,
  Spacing,
} from '@/constants/theme';
import { useReturnToDrona } from '@/hooks/useReturnToDrona';
import { useTheme } from '@/hooks/useTheme';
import { wipeProgressPhotos } from '@/lib/progressPhotoStore';
import { track, setUserProps, flushAnalytics } from '@/lib/analytics';
import {
  accessHasPlan,
  ctaLabel as paywallCta,
  initialSide,
  PAYWALL_LAYOUT,
  paywallTitle,
  planCard,
  planFor,
  introForBuyer,
  priceLine,
  reminderDay,
  reminderSeconds,
  shortDay,
  trialLine,
  trialReminderCopy,
  trialSteps,
  storeOffer,
  SIDE_PERIODS,
  type PaywallPeriod,
  CONNECT_FOOD_LOGS,
  type PaywallSide,
  type StorePrice,
} from '@/lib/paywallPlans';
import { offerLine, parseTime, quickOfferLeft, serverNow, type QuickPlan } from '@/lib/quickOffer';
import { dropOfferNotice, OFFER_CONSENT, offerNoticeChoice, offerNoticeTurn, planOfferNotice, REMINDER_CONSENT, setOfferNoticeChoice, type OfferNoticeChoice } from '@/lib/offerNotice';
import { connectFirstAfterPurchase } from '@/lib/aiConnect';
import { setConnectNudge } from '@/lib/connectNudge';
import { ExampleCard, Features, PriceBoxes, SideLink, TrialTimeline, useGlass } from '@/components/paywall/PaywallParts';
import { useToast } from '@/components/ui/Toast';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useSupabaseClient } from '@/lib/supabase';
import { PressableScale } from '@/components/ui/PressableScale';
import { DronaMark } from '@/components/coach/DronaMark';
import { DronaHeroOrb } from '@/components/coach/DronaHeroOrb';
import { invalidateCoachAccess, useCoachAccess } from '@/hooks/useCoachAccess';
import { prefetchDashboard } from '@/lib/dashboardData';
import { loadActiveProgram, peekActiveProgram, type ActiveProgram } from '@/lib/programData';
import { useUnits } from '@/hooks/useBasicInfo';
import { getPushPermission, scheduleTrialReminder } from '@/lib/notifications';
import { requestPushPermission } from '@/lib/pushRegistration';
import {
  ensureIdentity,
  getCoachOfferings,
  introEligibility,
  isPurchasesAvailable,
  purchaseCoachPackage,
  restorePurchases,
  getCustomerInfo,
  freeTrialDays,
  isConnectPlan,
  PurchaseCancelledError,
  PurchasePendingError,
  cancelProps,
  describePurchaseError,
  PENDING_STILL_WAITING,
  PurchasesUnavailableError,
  STORE_ACCOUNT,
  STORE_NAME,
  type PlanKey,
  type RevenueCatPackage,
  type RevenueCatCustomerInfo,
} from '@/lib/revenuecat';
import { OrbLoader } from '@/components/ui/OrbLoader';
import { isHardPaywallAccount, markStoreDown } from '@/lib/hardPaywall';
import { signOutAndCleanUp } from '@/lib/signOutCleanup';
import { tr } from '@/lib/i18n';

type FunnelStep = 'warmup' | 'reminder' | 'paywall' | 'success';

/** What the success screen needs to know about the purchase it celebrates. */
interface PurchaseOutcome {
  plan: PlanKey;
  /** The entitlement carries an intro/trial period (annual, first time). */
  onTrial: boolean;
  /** The store's free days for that plan (0 = unknown). */
  trialDays: number;
  /** What the reminder says, and from when its days count. */
  reminder: TrialReminder;
  /** The day the reminder comes (like Dec 17), or null when none is set. */
  remindOn: string | null;
}

interface TrialReminder {
  plan: 'pro' | 'connect';
  trialDays: number;
  start: Date;
  price: string;
  period: PaywallPeriod;
}

/** Schedule the promised reminder. The day it comes, or null when it cannot
 *  (notifications off, or a trial too short for one). Capped at 3 s: a buyer
 *  who paid never waits on it for the success screen, which then offers the
 *  button instead. */
async function setTrialReminder(r: TrialReminder): Promise<string | null> {
  const day = reminderDay(r.trialDays, r.start);
  if (!day) return null;
  const ok = await Promise.race([
    scheduleTrialReminder(r.plan, r.trialDays, trialReminderCopy({ ...r, store: STORE_NAME }), r.start),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
  ]);
  return ok ? shortDay(day) : null;
}

/**
 * Is this buyer actually on a trial right now? Read from the active
 * entitlement's periodType (INTRO | TRIAL), never from the selected plan or
 * the product's offer: an existing subscriber who upgrades has no intro
 * trial, and the day-5 reminder would promise one they are not on. Only the
 * entitlement of the product just bought counts: a Pro trialer who buys
 * Connect (or the reverse) is not on a trial for the new plan. Play ids carry
 * ":baseplan", so ids are compared without it.
 */
function entitlementOnTrial(customerInfo: RevenueCatCustomerInfo | null | undefined, productId: string | undefined): boolean {
  const base = (id: string | undefined) => String(id ?? '').split(':')[0];
  const want = base(productId);
  return Object.values(customerInfo?.entitlements?.active ?? {}).some((e) => {
    if (!want || base(e?.productIdentifier) !== want) return false;
    const t = e?.periodType;
    return t === 'TRIAL' || t === 'INTRO' || t === 'trial' || t === 'intro';
  });
}

/** "Your 7 free days start now. I'll remind you on Jan 9, before anything is charged." */
const trialStarts = (o: { trialDays: number; remindOn?: string | null }): string =>
  (o.trialDays > 0 ? tr('Your {n} free days start now.', { n: o.trialDays }) : tr('Your free trial starts now.'))
  + (o.remindOn ? ` ${tr("I'll remind you on {date}, before anything is charged.", { date: o.remindOn })}` : '');

export default function UpgradeScreen() {
  const router = useRouter();
  const { C } = useTheme();
  // A tall phone has spare height on the paywall: the type and boxes grow
  // into it (PaywallParts `roomy`). Short phones keep the compact scale.
  const roomy = useWindowDimensions().height >= 870;
  const glass = useGlass();
  const toast = useToast();
  const { user, signOut, isLoaded: userLoaded } = useClerkUser();
  const supabase = useSupabaseClient();
  const params = useLocalSearchParams<{ flow?: string; context?: string; dest?: string; period?: string; dronaSession?: string }>();
  useReturnToDrona(params.dronaSession);
  const isFunnel = params.flow === 'onboarding';
  // Hard paywall (lib/hardPaywall.ts). 'locked' is the app gate sending a new
  // account with no Pro here; the sign-up funnel is locked for the same
  // accounts. Locked = no close button, no Android back, and a sign-out link
  // so someone on the wrong account is never stuck.
  // In the funnel, until Clerk's user has loaded we can't read the account's
  // date: count it as locked, so the close button never flashes for a new
  // account. An older account sees the close once the user loads.
  // The URL alone never locks an older account: 'locked' also needs a new
  // account once the user has loaded.
  const newOrLoading = !userLoaded || !user || isHardPaywallAccount(user.createdAt);
  // Pro or a trial already (a code, an earlier purchase): never locked.
  const { access: coachAccess } = useCoachAccess();
  // A Connect buyer has paid too: they come here to add Drona, never locked.
  const hasAccess = coachAccess.state === 'paid' || coachAccess.state === 'trialing' || coachAccess.connect === true;
  const isLocked =
    isPurchasesAvailable() && (params.flow === 'locked' || isFunnel) && newOrLoading && !hasAccess;
  const source = params.flow === 'locked' ? 'locked' : isFunnel ? 'onboarding_funnel' : 'direct';
  const context = typeof params.context === 'string' ? params.context : null;

  const purchasesUsable = isPurchasesAvailable();

  const [step, setStep] = useState<FunnelStep>(isFunnel ? 'warmup' : 'paywall');

  // ── Offerings + founding status (loaded once, shown on the paywall) ──────
  const [loading, setLoading] = useState(true);
  const [packages, setPackages] = useState<Partial<Record<PlanKey, RevenueCatPackage>>>({});
  // The day 2 offer (lib/quickOffer.ts): its own packages, the server's
  // times for this account, and a clock reading to see when it ends.
  const [quickPackages, setQuickPackages] = useState<Partial<Record<QuickPlan, RevenueCatPackage>>>({});
  // Apple's intro-price eligibility per product id (iPhone only; see
  // lib/paywallPlans.ts introForBuyer). Empty = unknown = regular price.
  const [introStatus, setIntroStatus] = useState<Record<string, number>>({});
  // When the server first saw this account here, when the offer ends (null = not
  // open yet) and its clock at the reply, plus the monotonic time of that
  // reply: the end never depends on the phone's date. `endsOnPhone` is the
  // end on the phone's clock, worked out once per reply, so the minute in the
  // line does not flicker.
  const [quickReply, setQuickReply] = useState<{ firstSeenAt: string; endsAt: string | null; serverNow: string; mono: number; endsOnPhone: number } | null>(null);
  const [monoNow, setMonoNow] = useState(() => performance.now());
  // Two sides (Drona = Pro, Your own AI = Connect) and a period. The plan
  // sold is derived from both (lib/paywallPlans.ts). Yearly is preselected.
  const [side, setSide] = useState<PaywallSide>(() => initialSide(typeof params.context === 'string' ? params.context : null));
  const [period, setPeriod] = useState<PaywallPeriod>(() =>
    SIDE_PERIODS[side].find((option) => option === params.period) ?? 'annual',
  );
  // The side on screen now, for view events fired from run-once effects.
  const sideRef = useRef(side);
  sideRef.current = side;
  // planFor is null only for a side/period pair the screen never offers
  // (Drona has no lifetime). Then nothing is sold: the button is off and
  // handlePurchase stops, never falling back to another plan.
  const plannedKey = planFor(side, period);
  const buyingConnect = plannedKey ? isConnectPlan(plannedKey) : false;
  // The offer is for an account that has not paid, while its 24 hours last, on
  // each side that has offer packages. Then the regular packages, for good.
  const quickLeftAt = (mono: number) =>
    hasAccess || !quickReply ? 0 : quickOfferLeft(quickReply.endsAt, serverNow(quickReply.serverNow, quickReply.mono, mono));
  const quickLeft = quickLeftAt(monoNow);
  const sideHasQuick = SIDE_PERIODS[side].some((p) => {
    const key = planFor(side, p);
    return !!key && !!quickPackages[key as QuickPlan];
  });
  const quickLive = sideHasQuick && quickLeft > 0;
  const packageFor = (key: PlanKey | null): RevenueCatPackage | undefined => {
    if (!key) return undefined;
    if (quickLive && quickPackages[key as QuickPlan]) return quickPackages[key as QuickPlan];
    return packages[key];
  };
  // Price and trial per period of the side on screen, straight from the store
  // (0 trial days = none). A period whose product did not load is hidden.
  const sidePrices: Partial<Record<PaywallPeriod, string>> = {};
  const sideTrials: Partial<Record<PaywallPeriod, number>> = {};
  // The whole store price per period, for the boxes' per-month line, save
  // tag and (with a real store offer only) the struck regular price.
  const sideStore: Partial<Record<PaywallPeriod, StorePrice>> = {};
  for (const p of SIDE_PERIODS[side]) {
    const key = planFor(side, p);
    const pkg = packageFor(key);
    if (pkg?.product?.priceString) {
      sidePrices[p] = pkg.product.priceString;
      // During the offer the regular price rides along, to be struck.
      const regular = key ? packages[key] : undefined;
      const mine = introForBuyer(pkg.product, introStatus[pkg.product.identifier], Platform.OS === 'ios' ? 'ios' : 'android');
      sideTrials[p] = p === 'lifetime' ? 0 : freeTrialDays({ ...pkg, product: mine });
      sideStore[p] = regular && regular !== pkg && regular.product.currencyCode === pkg.product.currencyCode
        ? { ...mine, was: { price: regular.product.price, priceString: regular.product.priceString } }
        : mine;
    }
  }
  const selectedOffer = period === 'lifetime' ? null : storeOffer(sideStore[period]);
  const selectedTrial = sideTrials[period] ?? 0;
  // The buyer's own plan, for the title and the card. After sign-up the Goal
  // screen has just read it, so it is here on the first frame.
  const [program, setProgram] = useState<ActiveProgram | null>(() => peekActiveProgram(user?.id) ?? null);
  const { body: weightUnit } = useUnits();
  useEffect(() => {
    let live = true;
    if (user?.id) {
      loadActiveProgram(supabase, user.id).then((p) => { if (live) setProgram(p); }).catch(() => { /* the example card stays */ });
    }
    return () => { live = false; };
  }, [supabase, user?.id]);
  const buyerPlan = useMemo(() => planCard(program, weightUnit, new Date()), [program, weightUnit]);
  useEffect(() => {
    track('paywall_viewed', {
      source,
      context,
      purchases_available: purchasesUsable,
      side: sideRef.current,
      paywall_layout: PAYWALL_LAYOUT,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one shot per mount
  }, []);
  // Bumped by "Try again" when the store's plans did not load.
  const [storeTry, setStoreTry] = useState(0);
  const [purchasing, setPurchasing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  // A payment the bank is still approving after the 2-minute wait. The buy
  // button stays off: a second tap could double-charge (Ask to Buy) or hit
  // Play's already-owned error while the first order is still pending.
  const [pendingOrder, setPendingOrder] = useState(false);
  // Locked buyer whose payment went through but the server has not confirmed
  // yet: the buy button stays off so they Restore instead of paying twice.
  const [activationPending, setActivationPending] = useState(false);
  const [outcome, setOutcome] = useState<PurchaseOutcome | null>(null);
  // The pending wait outlives a tap by up to 2 minutes; nothing may update a
  // screen the buyer already left.
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  // Paywall analytics. `context` is what sent them here (a usage cap, the
  // coach gate, the profile card), which is the difference between "the
  // paywall converts badly" and "one entry point converts badly".
  const paywallOpenedAt = useRef(Date.now());
  const paywallResolved = useRef(false);
  useEffect(() => {
    return () => {
      if (paywallResolved.current) return;
      track('paywall_dismissed', {
        source,
        context,
        seconds_on_screen: Math.round((Date.now() - paywallOpenedAt.current) / 1000),
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one shot per mount
  }, []);

  // Gentle CTA pulse (RC conversion boosters: animated elements typically
  // lift conversion 12-18%). Calm brand = a slow 1.00 → 1.015 breath, not a
  // throb. Runs only while the paywall is idle: paused during purchase /
  // verify (a pulsing disabled button reads as broken) and disabled entirely
  // when the OS reduce-motion setting is on.
  const reduceMotion = useReducedMotion();
  const ctaPulse = useSharedValue(1);
  const pulseActive = step === 'paywall' && !purchasing && !verifying && !loading && !activationPending;
  useEffect(() => {
    if (!pulseActive || reduceMotion) {
      cancelAnimation(ctaPulse);
      ctaPulse.value = withTiming(1, { duration: 150 });
      return;
    }
    ctaPulse.value = withRepeat(
      withSequence(
        withTiming(1.015, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
        withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
    );
    return () => cancelAnimation(ctaPulse);
  }, [pulseActive, reduceMotion, ctaPulse]);
  const ctaPulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ctaPulse.value }],
  }));

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const offerings = await getCoachOfferings();
        if (cancelled) return;
        setPackages(offerings?.byPlan ?? {});
        setQuickPackages(offerings?.quick ?? {});
        // Apple's answer per product with an offer (free trial or discount).
        // Waited for at most 1 s, so a trial a returning buyer cannot have
        // does not show first and then go.
        if (Platform.OS === 'ios') {
          const all = [...Object.values(offerings?.byPlan ?? {}), ...Object.values(offerings?.quick ?? {})];
          const ids = all.filter((p) => !!p?.product?.introPrice).map((p) => p!.product.identifier);
          if (ids.length) {
            const asked = introEligibility(ids).then((st) => { if (!cancelled) setIntroStatus(st); });
            await Promise.race([asked, new Promise((r) => setTimeout(r, 1000))]);
          }
        }
      } catch (e) {
        if (!cancelled) console.warn('[upgrade] load failed:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, storeTry]);

  // The store's plans did not load (store down, no network): nothing can be
  // bought, so a locked paywall must not trap anyone. It offers a retry and
  // opens like every other failure in the gate (fail open).
  // Only plans this paywall can sell count: Connect alone loading is not an
  // outage, but a lone founding_lifetime package (no side sells it) is.
  const storeDown = !loading && !(Object.keys(SIDE_PERIODS) as PaywallSide[]).some((sd) =>
    SIDE_PERIODS[sd].some((p) => { const k = planFor(sd, p); return !!(k && packages[k]); }));
  // Once the store has failed, the way out stays while "try again" reloads.
  const [storeFailed, setStoreFailed] = useState(false);
  useEffect(() => {
    if (storeDown) setStoreFailed(true);
    else if (!loading) setStoreFailed(false);
  }, [storeDown, loading]);
  const lockedNow = isLocked && !storeDown && !storeFailed;
  useEffect(() => {
    if (!(storeDown && isLocked)) return;
    markStoreDown();
    // Tracked so a real store outage can be told apart from a bad offering
    // config or someone blocking the request.
    track('paywall_store_down', { source, context, platform: STORE_NAME });
  }, [storeDown, isLocked]);

  // Where "done" goes. The funnel replaces into the app; a direct open pops
  // back to whatever surfaced the paywall.
  const finish = useCallback(() => {
    if (params.flow === 'locked') {
      router.replace('/(app)');
    } else if (isFunnel) {
      router.replace(params.dest === 'routines' ? '/(app)/routines' : '/(app)');
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(app)');
    }
  }, [isFunnel, params.flow, params.dest, router]);

  // Android back must not slip past a locked paywall.
  useEffect(() => {
    if (!lockedNow) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [lockedNow]);

  // Apple 5.1.1(v): an account can be deleted inside the app. A locked new
  // account can't reach Profile, so the paywall offers it too. Same server
  // wipe as Profile (delete-account), then Clerk's own delete.
  const [deleting, setDeleting] = useState(false);
  const handleDeleteAccount = useCallback(() => {
    Alert.alert(
      tr('Delete your account?'),
      tr('This deletes your account and everything in it. It cannot be undone.'),
      [
        { text: tr('Cancel'), style: 'cancel' },
        {
          text: tr('Delete'),
          style: 'destructive',
          onPress: async () => {
            setDeleting(true);
            try {
              const { error } = await supabase.functions.invoke('delete-account');
              if (error) throw error;
              if (user?.id) await wipeProgressPhotos(user.id);
              if (user && (user as any).delete) {
                try { await (user as any).delete(); } catch { /* already deleted by the function */ }
              }
              track('account_deleted', { from: 'paywall' });
              await flushAnalytics();
              paywallResolved.current = true;
              // Always end the session and drop local data, even when Clerk's
              // own delete already ran: a live session would bounce back here.
              await signOutAndCleanUp({ userId: user?.id, supabase, clerkSignOut: signOut });
              router.replace('/(auth)');
            } catch (e: any) {
              setDeleting(false);
              toast.error(e?.message ? tr("Couldn't delete the account. {message}", { message: e.message }) : tr("Couldn't delete the account. Try again."));
            }
          },
        },
      ],
    );
  }, [supabase, user, signOut, router, toast]);

  const handleSignOut = useCallback(async () => {
    try {
      await signOutAndCleanUp({ userId: user?.id, supabase, clerkSignOut: signOut, throwIfSignOutFails: true });
    } catch (e) {
      console.warn('[upgrade] sign out failed:', e);
      toast.error(tr("Couldn't sign out. Check your connection and try again."));
      return;
    }
    track('paywall_signed_out', { source, context });
    paywallResolved.current = true;
    router.replace('/(auth)');
  }, [signOut, router, source, context, toast, user?.id, supabase]);

  // Longer `timeoutMs` for a pending payment: the store is waiting on a bank
  // mandate, which routinely lands well after the 30s a webhook flip needs.
  // What a purchase must turn on. A Connect purchase never makes the state
  // 'paid' (no Drona): it lands as `connect: true`. A Pro buyer who already
  // has Connect (or the reverse) must wait for the plan they just bought, so
  // 'either' is for Restore only.
  const waitForTierFlip = useCallback(async (timeoutMs = 30_000, want: 'pro' | 'connect' | 'either' = 'pro'): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        const { data } = await supabase.rpc('get_coach_access_status');
        // 'trialing' counts too: it is Pro everywhere, and the hard-paywall
        // gate lets it in, so a buyer must never wait on it.
        if (accessHasPlan(data as { state?: string; connect?: boolean } | null, want)) return true;
      } catch {
        /* network blip, keep polling */
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return false;
  }, [supabase]);

  // The offer, asked from the server each time this account reaches the price
  // screen: the first visit is only written down (regular prices, no offer on
  // screen), a visit on a later day opens it. Only when the offer is set up in
  // the store, so an empty offering never uses up anyone's 24 hours.
  const accessKnown = coachAccess.state !== 'unknown' && coachAccess.state !== 'unauthenticated';
  // The server is asked again each time the app comes back to the front: the
  // monotonic clock may pause while the phone sleeps, so this re-anchors the
  // offer's end to the server's time; it is also the retry after a failed ask.
  const [quickWake, setQuickWake] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') setQuickWake((n) => n + 1); });
    return () => sub.remove();
  }, []);
  // A call in flight. State, not a ref, so its end re-runs the effect and a
  // wake that came during the call is not lost.
  const [quickBusy, setQuickBusy] = useState(false);
  const quickAnchored = useRef(''); // the wake and side the current reply belongs to
  const quickShownTracked = useRef(false);
  const noticeSetTracked = useRef(false);
  useEffect(() => {
    // Only on a side that has offer prices to show: opening the other one
    // first never uses up the 24 hours.
    if (quickBusy || step !== 'paywall' || !sideHasQuick || !user?.id || !accessKnown || hasAccess) return;
    const ask = `${quickWake}:${side}`;
    if (quickAnchored.current === ask) return; // already anchored since the last wake
    setQuickBusy(true);
    void (async () => {
      const noticeTurn = offerNoticeTurn();
      const { data, error } = await supabase.rpc('day2_offer');
      const mono = performance.now();
      const firstSeenAt = typeof data?.first_seen_at === 'string' ? data.first_seen_at : null;
      const endsAt = typeof data?.ends_at === 'string' ? data.ends_at : null;
      const serverAt = typeof data?.server_now === 'string' ? data.server_now : null;
      // This wake is answered either way. No clock means regular prices until
      // the next wake asks again (safe: the server keeps the first times),
      // never a loop of calls.
      quickAnchored.current = ask;
      setQuickBusy(false);
      if (error || !firstSeenAt || !serverAt) {
        console.warn('[upgrade] offer clock unavailable:', error?.message ?? 'bad reply');
        return;
      }
      const left = quickOfferLeft(endsAt, parseTime(serverAt));
      setQuickReply({ firstSeenAt, endsAt, serverNow: serverAt, mono, endsOnPhone: Date.now() + left });
      setMonoNow(mono);
      if (!endsAt) {
        // Not open yet: set the one notification about it, for the people who
        // agreed to it. Set again on each visit, at the same time. It is about
        // the main plan only, so the "Your own AI" side sets none.
        if (side !== 'drona') return;
        const set = await planOfferNotice(user.id, parseTime(serverAt) - parseTime(firstSeenAt), noticeTurn);
        if (set && !noticeSetTracked.current) {
          noticeSetTracked.current = true;
          track('quick_offer_notice_set', { offer: 'day2', context, source });
        }
        return;
      }
      // They are back: nothing left to tell them.
      void dropOfferNotice();
      if (left > 0 && !quickShownTracked.current) {
        quickShownTracked.current = true;
        track('quick_offer_shown', {
          offer: 'day2',
          left_s: Math.round(left / 1000),
          hours_since_first_visit: Math.round((parseTime(serverAt) - parseTime(firstSeenAt)) / 3_600_000),
          notice: (await offerNoticeChoice(user.id)) ?? 'not_asked',
          context,
          source,
        });
      }
    })();
  }, [step, side, sideHasQuick, user?.id, accessKnown, hasAccess, quickWake, quickBusy, supabase, context, source]);
  // One look at its end (and once a minute before it), so the prices go back
  // by themselves on an open screen. quick_offer_ended fires from the look
  // that finds 0, so it means "ended on screen", never "screen closed".
  useEffect(() => {
    if (quickLeft <= 0) return;
    const t = setTimeout(() => {
      const mono = performance.now();
      setMonoNow(mono);
      // The offer's real time left, not quickLeftAt: a purchase before the end
      // (access turning on) is not the offer running out.
      if (quickReply && quickOfferLeft(quickReply.endsAt, serverNow(quickReply.serverNow, quickReply.mono, mono)) === 0) {
        track('quick_offer_ended', { offer: 'day2', context, source });
      }
    }, Math.min(quickLeft, 60_000));
    return () => clearTimeout(t);
  }, [quickLeft, quickReply, context, source]);

  const handlePurchase = useCallback(async () => {
    const plan = plannedKey;
    const pkg = packageFor(plan);
    // The offer is checked again at the tap, not from the last look: a tap
    // after its 24 hours never sells the offer price.
    const regular = plan ? packages[plan] : undefined;
    if (pkg && pkg !== regular && quickLeftAt(performance.now()) === 0) {
      setMonoNow(performance.now());
      toast.error(tr('The offer just ended. Prices are back to regular.'));
      return;
    }
    if (!plan || !pkg) {
      toast.error(tr('Plan unavailable. Try again.'));
      return;
    }
    if (purchasing || verifying || pendingOrder || activationPending) return;
    // Read once from the package bought, not from screen state: a side or
    // period switch during a slow pending purchase must not change them. The
    // same buyer-adjusted product as the screen: a trial Apple will not give
    // this buyer is not reported as one.
    const mine = introForBuyer(pkg.product, introStatus[pkg.product.identifier], Platform.OS === 'ios' ? 'ios' : 'android');
    const trialDays = plan.endsWith('lifetime') ? 0 : freeTrialDays({ ...pkg, product: mine });
    const reminderFor = (bought: RevenueCatPackage, days: number): TrialReminder => ({
      plan: buyingConnect ? 'connect' : 'pro', trialDays: days, start: new Date(), price: bought.product.priceString, period,
    });
    setPurchasing(true);
    const sheetOpenedAt = Date.now();
    track('purchase_started', { plan, context, source, side, period, paywall_layout: PAYWALL_LAYOUT, quick_offer: pkg !== (plan ? packages[plan] : undefined) });
    try {
      if (user?.id) await ensureIdentity(user.id);
      const customerInfo = await purchaseCoachPackage(pkg);
      setPurchasing(false);
      setVerifying(true);
      // Locked: leaving before the tier flips would bounce a paying buyer
      // straight back here (the app gate still reads 'free'), so a locked
      // buyer waits longer before giving up.
      const want = buyingConnect ? 'connect' : 'pro';
      const flipped = (await waitForTierFlip(30_000, want)) || (isLocked && (await waitForTierFlip(90_000, want)));
      invalidateCoachAccess();
      if (flipped) {
        // Honor the reminder screen's promise ONLY when the purchase
        // actually carries a trial. Selecting Annual is not enough — an
        // existing subscriber who upgrades has no intro trial, and
        // scheduling would fire a false "your trial converts in 2 days"
        // notification 5 days later. Check the active entitlement's
        // periodType (INTRO | TRIAL) rather than trusting the plan.
        const onTrial = entitlementOnTrial(customerInfo, pkg.product?.identifier);
        const reminder = reminderFor(pkg, trialDays);
        const remindOn = onTrial ? await setTrialReminder(reminder) : null;
        if (onTrial) track('trial_reminder_scheduled', { scheduled: remindOn !== null, plan });
        // Warm the dashboard cache while the success screen is up, so the
        // landing paints real data instead of "Level 1 · no workouts".
        void prefetchDashboard(supabase, user?.id);
        paywallResolved.current = true;
        // The bridge only reads user_profiles on sign-in, so stamp the new tier
        // now or every event until the next cold start still says 'free'.
        // Connect is not a tier: keep the PostHog `tier` prop Pro-only.
        setUserProps(isConnectPlan(plan) ? { connect_plan: plan, on_trial: onTrial } : { tier: plan, on_trial: onTrial });
        track('purchase_completed', {
          plan,
          on_trial: onTrial,
          context,
          source,
          side,
          period,
          paywall_layout: PAYWALL_LAYOUT,
          seconds_to_purchase: Math.round((Date.now() - paywallOpenedAt.current) / 1000),
        });
        setOutcome({ plan, onTrial, trialDays, reminder, remindOn });
        setStep('success');
      } else if (isLocked) {
        // Paid, but the server has not caught up. Stay here: Restore leaves
        // once it has.
        setActivationPending(true);
        track('purchase_completed', { plan, on_trial: false, context, source, tier_flip: 'pending', side, period, paywall_layout: PAYWALL_LAYOUT });
        toast.info(tr("Payment received. It's taking a moment. Tap Restore in a minute."), { durationMs: 10000 });
      } else {
        paywallResolved.current = true;
        track('purchase_completed', { plan, on_trial: false, context, source, tier_flip: 'pending', side, period, paywall_layout: PAYWALL_LAYOUT });
        toast.info(
          tr("Purchase received. We're finalizing. Pull to refresh or relaunch in a minute."),
          { durationMs: 8000 },
        );
        finish();
      }
    } catch (e) {
      if (e instanceof PurchaseCancelledError) {
        /* backed out of the payment sheet, stay put */
        // A quick close reads as the price; a long one as a payment that did
        // not go through (lib/purchaseErrors.ts cancelProps).
        track('purchase_failed', {
          plan,
          reason: 'cancelled',
          context,
          side,
          period,
          paywall_layout: PAYWALL_LAYOUT,
          ...cancelProps(e.storeError, sheetOpenedAt, Date.now(), pkg.product, trialDays),
        });
      } else if (e instanceof PurchasePendingError) {
        // Nothing failed: the store is waiting on the buyer's bank (an Indian
        // card or UPI mandate, Ask to Buy, SEPA). Keep "Activating Pro…" up
        // and poll well past the normal window instead of saying "failed".
        track('purchase_pending', { plan, context, source, side, period, paywall_layout: PAYWALL_LAYOUT });
        setPurchasing(false);
        setVerifying(true);
        const flipped = await waitForTierFlip(120_000, buyingConnect ? 'connect' : 'pro');
        invalidateCoachAccess();
        track('purchase_pending_resolved', { plan, context, source, flipped, side, period, paywall_layout: PAYWALL_LAYOUT });
        if (flipped) {
          // A pending purchase never returned customerInfo. Read it fresh: a
          // product that offers a trial says nothing about whether THIS buyer
          // got one (a returning subscriber does not), and the day-5 reminder
          // must not promise a trial they are not on.
          const onTrial = entitlementOnTrial(await getCustomerInfo(), pkg.product?.identifier);
          // Conversion tracking and the reminder do not need this screen, so
          // they run even if the buyer left during the wait. These are exactly
          // the slow-bank buyers this branch exists for.
          const reminder = reminderFor(pkg, trialDays);
          const remindOn = onTrial ? await setTrialReminder(reminder) : null;
          if (onTrial) track('trial_reminder_scheduled', { scheduled: remindOn !== null, plan });
          paywallResolved.current = true;
          // Connect is not a tier: keep the PostHog `tier` prop Pro-only.
          setUserProps(isConnectPlan(plan) ? { connect_plan: plan, on_trial: onTrial } : { tier: plan, on_trial: onTrial });
          track('purchase_completed', { plan, on_trial: onTrial, context, source, was_pending: true, side, period, paywall_layout: PAYWALL_LAYOUT });
          if (!mounted.current) return;
          void prefetchDashboard(supabase, user?.id);
          setOutcome({ plan, onTrial, trialDays, reminder, remindOn });
          setStep('success');
        } else {
          if (!mounted.current) return;
          setPendingOrder(true);
          toast.info(
            PENDING_STILL_WAITING,
            { durationMs: 10000 },
          );
        }
      } else if (e instanceof PurchasesUnavailableError) {
        track('purchase_failed', { plan, reason: 'unavailable', context, side, period, paywall_layout: PAYWALL_LAYOUT });
        toast.error(e.message, { durationMs: 6000 });
      } else {
        // Carry the store's own reason into the event; a bare 'error' left
        // a Pending-then-Canceled Play order undiagnosable (2026-10-23).
        const err = describePurchaseError(e);
        console.warn('[upgrade] purchase failed:', err, e);
        track('purchase_failed', {
          plan,
          reason: 'error',
          context,
          source,
          error_code: err.code,
          error_readable: err.readable,
          error_underlying: err.underlying,
          error_message: err.message,
          side,
          period,
          paywall_layout: PAYWALL_LAYOUT,
        });
        toast.error(tr("That didn't go through. Try again. If you were charged, tap Restore."), { durationMs: 8000 });
      }
    } finally {
      setPurchasing(false);
      setVerifying(false);
    }
  }, [packages, introStatus, quickPackages, quickLive, quickReply, hasAccess, plannedKey, buyingConnect, side, period, purchasing, verifying, pendingOrder, activationPending, user?.id, waitForTierFlip, toast, finish, supabase, context, isFunnel, isLocked, source]);

  const handleRestore = useCallback(async () => {
    if (restoring) return;
    setRestoring(true);
    track('purchase_restore_started', { context });
    try {
      const info = await restorePurchases();
      if (!info) {
        track('purchase_restore_failed', { reason: 'unavailable', context });
        toast.info(tr('Purchases unavailable in this build.'));
        return;
      }
      const hasActive = Object.values(info.entitlements?.active ?? {}).some((e) => e.isActive);
      if (hasActive) {
        // Only a found entitlement ends the pending lock; an empty restore
        // may just mean the bank has not approved yet.
        setPendingOrder(false);
        // A restore carries no plan: either Pro or Connect landing counts.
        const flipped = (await waitForTierFlip(30_000, 'either')) || (isLocked && (await waitForTierFlip(90_000, 'either')));
        invalidateCoachAccess();
        if (flipped) {
          setActivationPending(false);
          paywallResolved.current = true;
          // The exact tier is not known here (a restore carries no plan), but
          // 'free' is now wrong. The bridge's next profile read sets the name.
          setUserProps({ tier: 'restored', has_active_entitlement: true });
          track('purchase_restored', { context });
          toast.success(tr('Restored. Welcome back.'));
          finish();
        } else {
          track('purchase_restore_failed', { reason: 'flip_pending', context });
          toast.info(tr("Restored. We're finalizing. Try again in a minute."));
        }
      } else {
        track('purchase_restore_failed', { reason: 'no_active', context });
        toast.info(tr('No previous purchases on this {STORE_ACCOUNT}.', { STORE_ACCOUNT }));
      }
    } catch (e) {
      const err = describePurchaseError(e);
      track('purchase_restore_failed', {
        reason: 'error',
        context,
        error_code: err.code,
        error_readable: err.readable,
        error_underlying: err.underlying,
        error_message: err.message,
      });
      console.warn('[upgrade] restore failed:', err, e);
      toast.error(tr('Restore failed. Try again later.'));
    } finally {
      setRestoring(false);
    }
  }, [restoring, waitForTierFlip, toast, finish, isLocked]);

  // Success screen. Opened from a cap-hit sheet the user was mid-task
  // (chatting, logging food), so the only sensible next step is back to it.
  // Everywhere else it lands on the dashboard, never finish(): the onboarding
  // funnel's next beat is the phase 1 split prompt, which only the dashboard
  // shows. A coach chat opened on top of it ("plan my week") buried that
  // prompt and asked for a week the split popup builds anyway.
  const openHelp = useCallback(() => {
    // No mail app: say where to write instead.
    Linking.openURL('mailto:support@tryoverload.app?subject=Overload%20help').catch(() => {
      toast.info(tr('Email us at support@tryoverload.app'), { durationMs: 8000 });
    });
  }, [toast]);
  // The one price note (lib/offerNotice.ts): someone who agreed to it can turn
  // it off, and on again, under "More". Gone once the offer has opened.
  const [noticeChoice, setNoticeChoice] = useState<OfferNoticeChoice>(null);
  useEffect(() => {
    if (!user?.id) return;
    let live = true;
    void offerNoticeChoice(user.id).then((c) => { if (live) setNoticeChoice(c); });
    return () => { live = false; };
  }, [user?.id]);
  const switchNotice = useCallback(async () => {
    if (!user?.id || !noticeChoice) return;
    const next = noticeChoice === 'on' ? 'off' : 'on';
    const saved = await setOfferNoticeChoice(user.id, next);
    if (!saved) {
      // Never a promise the phone did not keep. A no holds until the app
      // closes either way, and the row still offers it.
      toast.error(tr("I couldn't save that. Try again."));
      return;
    }
    if (next === 'on') {
      // Say yes only when it is really set. Not set (notifications are off on
      // this phone, or the server did not answer yet): it stays off, as it was before the tap.
      const set = !!quickReply && (await planOfferNotice(
        user.id,
        serverNow(quickReply.serverNow, quickReply.mono, performance.now()) - parseTime(quickReply.firstSeenAt),
      ));
      if (!set) {
        await setOfferNoticeChoice(user.id, 'off');
        toast.info((await getPushPermission()) === 'granted'
          ? tr("I couldn't set that. Try again in a minute.")
          : tr('Notifications are off for Overload. Turn them on in Settings first.'));
        return;
      }
    }
    setNoticeChoice(next);
    track('quick_offer_notice_switched', { offer: 'day2', to: next, context });
    toast.info(next === 'on' ? tr("Okay. I'll tell you once.") : tr("Okay. I won't message you about prices."));
  }, [user?.id, noticeChoice, quickReply, context, toast]);
  // The locked paywall's "More": the system sheet on iPhone, a dialog on
  // Android. Three buttons is that dialog's limit (tapping outside cancels),
  // so there the price note is turned off in the phone's own settings, under
  // its own "Price offers" channel.
  const openMore = useCallback(() => {
    track('paywall_more_opened', { source, context });
    if (Platform.OS === 'ios') {
      const rows: { text: string; run: () => void; destructive?: boolean }[] = [{ text: tr('Get help'), run: openHelp }];
      if (noticeChoice && !quickReply?.endsAt) {
        rows.push({ text: noticeChoice === 'on' ? tr("Don't message me about prices") : tr('Tell me about a lower price'), run: () => void switchNotice() });
      }
      rows.push({ text: tr('Sign out'), run: handleSignOut }, { text: tr('Delete account'), run: handleDeleteAccount, destructive: true });
      ActionSheetIOS.showActionSheetWithOptions(
        {
          options: [...rows.map((r) => r.text), tr('Cancel')],
          cancelButtonIndex: rows.length,
          destructiveButtonIndex: rows.findIndex((r) => r.destructive),
        },
        (i) => rows[i]?.run(),
      );
      return;
    }
    Alert.alert(tr('More'), undefined, [
      { text: tr('Get help'), onPress: openHelp },
      { text: tr('Sign out'), onPress: handleSignOut },
      { text: tr('Delete account'), style: 'destructive', onPress: handleDeleteAccount },
    ], { cancelable: true });
  }, [openHelp, handleSignOut, handleDeleteAccount, source, context, noticeChoice, quickReply, switchNotice]);

  const fromCap = context === 'cap_chat' || context === 'cap_parse';
  const goToDashboard = useCallback(() => {
    router.replace('/(app)');
  }, [router]);

  // The reminder screen is about a free trial long enough for a reminder. When
  // the store gives this buyer none (or did not answer), it has nothing true
  // to say: go to the prices. While the store loads it shows a loader.
  const canRemind = selectedTrial > 0 && reminderDay(selectedTrial, new Date()) !== null;
  // Read on the warm-up, so the reminder screen is right on its first frame.
  // The line about the phone's question shows only when it will ask, and with
  // notifications already refused the screen promises no reminder.
  const [pushPermission, setPushPermission] = useState<Awaited<ReturnType<typeof getPushPermission>> | null>(null);
  useEffect(() => {
    if (step !== 'warmup' && step !== 'reminder') return;
    let live = true;
    void getPushPermission().then((p) => { if (live) setPushPermission(p); });
    return () => { live = false; };
  }, [step]);
  const willAsk = pushPermission === 'undetermined';
  const canNotify = pushPermission !== 'denied' && pushPermission !== 'missing';
  const advanceFromReminder = useCallback(async () => {
    // Tapped while the store still loads: no reminder is promised yet, so
    // there is nothing to ask the phone for.
    if (!canRemind) {
      track('paywall_step_advanced', { from: 'reminder', to: 'paywall', skipped: 'store_loading', context });
      setStep('paywall');
      return;
    }
    // The promise needs the permission. Denial is fine: the screen never
    // claimed the OS can't say no, and Apple emails trial reminders anyway.
    // The yes also saves the push token at once: the saver that runs on app
    // open (PushTaps, at the root) would only get to it on the next return.
    const granted = await requestPushPermission(user?.id);
    // A yes to the question OFFER_CONSENT stood over is also a yes to the one
    // price note. Saved before the prices, which set that note.
    if (granted && willAsk && isLocked && user?.id) {
      if (await setOfferNoticeChoice(user.id, 'on')) setNoticeChoice('on');
    }
    track('paywall_step_advanced', { from: 'reminder', to: 'paywall', notifications_granted: granted, context });
    setStep('paywall');
  }, [canRemind, context, user?.id, willAsk, isLocked]);

  useEffect(() => {
    if (step !== 'reminder' || loading || canRemind) return;
    track('paywall_step_advanced', { from: 'reminder', to: 'paywall', skipped: 'no_trial', context });
    setStep('paywall');
  }, [step, loading, canRemind, context]);

  // Success screen, trial with no reminder set (notifications are off): turn
  // it on from there. A phone that will not ask again opens Settings, and
  // coming back sets the reminder.
  const needsReminder = step === 'success' && !!outcome?.onTrial && !outcome.remindOn
    && reminderSeconds(outcome.trialDays, outcome.reminder.start, new Date()) !== null;
  // One at a time: the phone's question also makes the app active again, so
  // the tap and the listener below would both set it and both be counted.
  const settingReminder = useRef(false);
  const trySetReminder = useCallback(async () => {
    if (!outcome || settingReminder.current) return;
    settingReminder.current = true;
    const on = await setTrialReminder(outcome.reminder);
    // A set one stays locked: the listener can fire before this screen updates.
    if (!on) { settingReminder.current = false; return; }
    track('trial_reminder_scheduled', { scheduled: true, plan: outcome.plan, via: 'success_screen' });
    if (mounted.current) setOutcome((o) => (o ? { ...o, remindOn: on } : o));
  }, [outcome]);
  const turnOnReminder = useCallback(async () => {
    const granted = await requestPushPermission(user?.id);
    if (granted) { await trySetReminder(); return; }
    if ((await getPushPermission()) === 'denied') Linking.openSettings().catch(() => {});
  }, [trySetReminder, user?.id]);
  useEffect(() => {
    if (!needsReminder) return;
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') void trySetReminder(); });
    return () => sub.remove();
  }, [needsReminder, trySetReminder]);

  const ctaLabel = paywallCta(side, period, selectedTrial);
  const selectedPrice = sidePrices[period] ?? null;
  // Connect products not in the offering yet (or not on this build's store):
  // the switch stays, but that side says so instead of an empty price row.
  const sideUnavailable = !loading && Object.keys(sidePrices).length === 0;
  // A side with no plans while the store answered: an offering or product id
  // set up wrong (a Play base-plan id, say). Once per side per screen.
  const unavailableTracked = useRef<Set<PaywallSide>>(new Set());
  useEffect(() => {
    if (!sideUnavailable || storeDown || !purchasesUsable || unavailableTracked.current.has(side)) return;
    unavailableTracked.current.add(side);
    track('paywall_side_unavailable', { side, context, loaded_plans: Object.keys(packages).join(',') });
  }, [sideUnavailable, storeDown, purchasesUsable, side, context, packages]);

  const switchSide = useCallback((next: PaywallSide) => {
    if (next === side) return;
    track('paywall_side_switched', { from: side, to: next, context, paywall_layout: PAYWALL_LAYOUT });
    setSide(next);
    setPeriod('annual');
  }, [side, context]);
  const selectPeriod = useCallback((next: PaywallPeriod) => {
    track('paywall_period_selected', { side, period: next, previous_period: period, paywall_layout: PAYWALL_LAYOUT });
    const nextPlan = planFor(side, next);
    if (nextPlan) track('paywall_plan_selected', { plan: nextPlan, previous_plan: plannedKey });
    setPeriod(next);
  }, [side, period, plannedKey]);
  return (
    <SafeAreaView style={[u.safeArea, { backgroundColor: C.background }]}>
      <HeroWash fade />
      {/* No iOS swipe-back past a locked paywall. */}
      <Stack.Screen options={{ gestureEnabled: !lockedNow }} />
      {step === 'warmup' && (
        <Animated.View key="warmup" entering={FadeIn.duration(250)} style={u.stepFill}>
          <View style={u.centerFill}>
            {/* The first beat builds trust and says nothing about money: the
                goal stops being the user's burden alone. */}
            <Animated.Text
              entering={FadeInDown.duration(400)}
              style={[u.displayTitle, { color: C.foreground, textAlign: 'center' }]}
            >
              {tr("You don't have to do this alone.")}
            </Animated.Text>
            <Animated.View entering={FadeInDown.delay(150).duration(400)} style={u.quoteWrap}>
              {/* Drona's orb, the same one as the coach chat, speaking the
                  promise below. */}
              <DronaHeroOrb style={u.trustOrb} />
              <View style={[u.quoteBubble, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
                <Text style={[u.quoteText, { color: C.foreground }]}>
                  {buyerPlan?.fresh
                    ? buyerPlan.goal
                      ? tr("I'm Drona AI, your coach. I made your plan to reach {goal}. Now I check on you, and change the plan when life gets busy.", { goal: buyerPlan.goal })
                      : tr("I'm Drona AI, your coach. I made your plan. Now I check on you, and change the plan when life gets busy.")
                    : tr("I'm Drona AI, your coach. I make your plan, check on you, and change the plan when life gets busy.")}
                </Text>
              </View>
            </Animated.View>
          </View>
          <Animated.View entering={FadeInDown.delay(300).duration(400)} style={u.footer}>
            <PressableScale
              onPress={() => { track('paywall_step_advanced', { from: 'warmup', to: 'reminder', context }); setStep('reminder'); }}
              style={[[u.cta, { backgroundColor: C.accent }], Shadow.playBtn]}
              accessibilityRole="button"
              accessibilityLabel={tr('Sounds good')}
            >
              {/* The buyer's answer to Drona's promise, not a sales verb. */}
              <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Sounds good')}</Text>
            </PressableScale>
          </Animated.View>
        </Animated.View>
      )}

      {step === 'reminder' && (
        <Animated.View key="reminder" entering={FadeIn.duration(250)} style={u.stepFill}>
          <View style={u.topBar}>
            <TouchableOpacity
              onPress={() => setStep('warmup')}
              accessibilityRole="button"
              accessibilityLabel={tr('Back')}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Icon name="chevron-left" size={IconSize.lg} color={C.textMuted} />
            </TouchableOpacity>
            <View style={{ width: IconSize.lg }} />
          </View>
          <View style={u.centerFill}>
            <Animated.Text
              entering={FadeInDown.duration(400)}
              style={[u.displayTitle, { color: C.foreground, textAlign: 'center' }]}
            >
              {canRemind ? tr('Your first {selectedTrial} days\nare free.', { selectedTrial }) : tr('One moment.')}
            </Animated.Text>
            {canRemind ? (
              <Animated.View entering={FadeInDown.delay(160).duration(400)} style={u.timeline}>
                <TrialTimeline steps={trialSteps(selectedTrial, new Date(), canNotify)} />
              </Animated.View>
            ) : (
              <View style={u.spinnerWrap}>
                <OrbLoader size="large" state="searching" />
              </View>
            )}
          </View>
          <Animated.View entering={FadeInDown.delay(320).duration(400)} style={u.footer}>
            {/* One neutral button that always leads to the phone's own
                question (App Review 5.1.1(iv)); this line says why it asks. */}
            {canRemind && willAsk && (
              <Text style={[u.askNote, { color: C.textSecondary }]}>
                {isLocked ? OFFER_CONSENT : REMINDER_CONSENT}
              </Text>
            )}
            <PressableScale
              onPress={advanceFromReminder}
              style={[[u.cta, { backgroundColor: C.accent }], Shadow.playBtn]}
              accessibilityRole="button"
              accessibilityLabel={tr('Continue')}
            >
              <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Continue')}</Text>
            </PressableScale>
          </Animated.View>
        </Animated.View>
      )}

      {step === 'paywall' && (
        <Animated.View key="paywall" entering={FadeIn.duration(250)} style={u.stepFill}>
          {/*
            Compact single-viewport paywall (redesign 2026-07-28, sim review):
            the original layout ran to ~1100 pt of content (headline + full
            benefit rows + timeline card + three plan cards + footer) so the
            CTA sat below the fold. Scroll on a paywall = "still deciding" =
            drop-out; a converting paywall shows the entire decision in one
            viewport. Restructure below:
              - hero: eyebrow + one-line headline + one-line sub
              - horizontal 3-dot timeline (killed the vertical card)
              - benefits collapsed to two tight lines (was 4 rows of 24pt tiles)
              - only annual + monthly rendered inline; founding hidden behind a
                small "See all plans" toggle to declutter (the Founding
                non-consumable now exists in both App Store Connect and Play)
              - sticky footer with the CTA + trust check + delayed skip link
          */}
          {/* One way out: a quiet close in the corner (2026-10-23, replaces the
              back chevron AND the "Not now, I'll train on the free plan" link,
              which cluttered the footer). It always leaves for the free plan,
              funnel included, so it is the skip. Restore lives under the CTA. */}
          <View style={[u.topBar, { justifyContent: 'flex-end' }]}>
            {/* Locked has no close. A short phone needs that row for the
                content, so there it shrinks away. */}
            {lockedNow ? <View style={roomy && u.closeBtn} /> : (
            <TouchableOpacity
              onPress={() => {
                track('paywall_skipped', { via: 'close', context, seconds_on_screen: Math.round((Date.now() - paywallOpenedAt.current) / 1000) });
                finish();
              }}
              accessibilityRole="button"
              accessibilityLabel={tr('Close, continue on the free plan')}
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              // Leaving mid-purchase would drop the "Activating Pro" wait.
              disabled={purchasing || verifying || restoring}
              style={[u.closeBtn, { backgroundColor: C.card }, (purchasing || verifying || restoring) && { opacity: 0.4 }]}
            >
              <Icon name="x" size={IconSize.md} color={C.textMuted} />
            </TouchableOpacity>
            )}
          </View>

          {/* Sized to fit one viewport on modern phones (verified iPhone 17);
              the ScrollView is a safety net for SE-class heights where the
              plans would otherwise clip unreachably. bounces=false keeps it
              feeling like a fixed screen when nothing overflows. */}
          <ScrollView
            style={u.paywallBody}
            contentContainerStyle={u.paywallBodyContent}
            showsVerticalScrollIndicator={false}
            bounces={false}
            alwaysBounceVertical={false}
          >
            {/* The buyer's own plan first, then what the plan gives them, then
                a quiet way to the other side (Connect). */}
            <Text style={[u.pwTitle, roomy && u.pwTitleRoomy, { color: C.foreground }]}>{paywallTitle(side, buyerPlan)}</Text>
            <ExampleCard side={side} plan={buyerPlan} roomy={roomy} />
            <View style={[u.pwGap, roomy && u.pwGapRoomy]} />
            <Features side={side} roomy={roomy} />
            <SideLink side={side} onChange={switchSide} disabled={purchasing || verifying} />

            <View style={u.planSpacer} />

            {loading ? (
              <View style={u.spinnerWrap}>
                <OrbLoader size="large" state="searching" />
              </View>
            ) : (
              <View style={u.plans}>
                {sideUnavailable && !storeDown && purchasesUsable && side === 'own_ai' && (
                  <Text style={[u.expoGoText, { color: C.textMuted }]}>
                    {tr('Your own AI plans are coming to this version soon.')}
                  </Text>
                )}
                {(storeDown || (sideUnavailable && side === 'drona')) && purchasesUsable && (
                  <TouchableOpacity
                    onPress={() => { track('paywall_store_retry', { source, context }); setLoading(true); setStoreTry((n) => n + 1); }}
                    accessibilityRole="button"
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  >
                    <Text style={[u.expoGoText, { color: C.textMuted }]}>
                      {tr("Couldn't reach {STORE_NAME}. Tap to try again.", { STORE_NAME })}
                    </Text>
                  </TouchableOpacity>
                )}
                {!purchasesUsable && (
                  <Text style={[u.expoGoText, { color: C.mutedFg }]}>
                    {tr('In-app purchases need the {STORE_NAME} version of Overload.', { STORE_NAME })}
                  </Text>
                )}
              </View>
            )}
          </ScrollView>

          {/* The buy panel: one floating strong-glass card (lit top and left
              edges, soft shadow) holding the prices, the button and the links,
              so it reads as its own layer under the feature tiles. Same glass
              as the example card; no live blur. */}
          <View style={[u.trayShadow, !glass.dark && u.trayShadowLight]}>
          <LinearGradient
            colors={[glass.strongFrom, glass.strongTo]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              u.tray,
              {
                borderColor: glass.strongEdge,
                borderTopColor: glass.strongEdgeLit,
                borderLeftColor: glass.strongEdgeLit,
              },
            ]}
          >
            {/* Prices sit in the fixed footer, right above the button, so they
                are never scrolled away (the features scroll on short phones). */}
            {/* A clock time, never a ticking countdown: the page says take
                your time, so nothing on it may rush. */}
            {!loading && !sideUnavailable && quickLive && quickReply && (
              <Text style={[u.quickLine, { color: C.foreground }]}>{offerLine(new Date(quickReply.endsOnPhone), new Date())}</Text>
            )}
            {!loading && !sideUnavailable && (
              <View style={u.pwPrices}>
                <PriceBoxes
                  periods={SIDE_PERIODS[side]}
                  prices={sideStore}
                  selected={period}
                  onSelect={selectPeriod}
                  disabled={purchasing || verifying}
                  roomy={roomy}
                />
              </View>
            )}
            <Animated.View style={ctaPulseStyle}>
              <PressableScale
                onPress={handlePurchase}
                disabled={purchasing || verifying || loading || pendingOrder || activationPending || !selectedPrice}
                style={[u.cta, { backgroundColor: C.accent }, Shadow.playBtn, (loading || pendingOrder || activationPending || !selectedPrice) && { opacity: 0.7 }]}
                accessibilityRole="button"
                accessibilityLabel={ctaLabel}
              >
                {/* Two waits, two honest labels. Apple's sheet + its own
                    "You're all set" alert can take ~8s to resolve, then the
                    webhook needs a couple more to flip the tier. A silent
                    spinner for 10s read as broken; a re-enabled button with
                    a caption underneath read as "tap again". */}
                {purchasing ? (
                  <>
                    <OrbLoader size="small" color={C.primaryFg} />
                    <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Confirming with {STORE_NAME}…', { STORE_NAME })}</Text>
                  </>
                ) : verifying ? (
                  <>
                    <OrbLoader size="small" color={C.primaryFg} />
                    <Text style={[u.ctaText, { color: C.primaryFg }]}>{buyingConnect ? tr('Activating…') : tr('Activating Pro…')}</Text>
                  </>
                ) : pendingOrder ? (
                  <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Waiting for your bank')}</Text>
                ) : activationPending ? (
                  <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Payment received')}</Text>
                ) : (
                  <Text style={[u.ctaText, { color: C.primaryFg }]}>{ctaLabel}</Text>
                )}
              </PressableScale>
            </Animated.View>
            {/* A plan with a free trial (and no discount offer) says "No
                payment today", then the price and the day it starts: most
                people who tapped the button left again at the store's sheet
                within seconds, so the sheet must hold no surprise. */}
            {selectedPrice && selectedTrial > 0 && !selectedOffer && period !== 'lifetime' ? (
              <View style={u.pwNoPay}>
                <View style={u.pwNoPayRow}>
                  <Icon name="check" size={IconSize.sm} color={C.foreground} />
                  <Text style={[u.pwNoPayText, { color: C.foreground }]}>{tr('No payment today')}</Text>
                </View>
                <Text style={[u.pwTrialLine, { color: C.textSecondary }]}>{trialLine(period, selectedPrice, selectedTrial, new Date())}</Text>
              </View>
            ) : selectedPrice ? (
              <Text style={[u.pwPriceLine, { color: C.textSecondary }]}>
                {priceLine(period, selectedPrice, selectedTrial, selectedOffer)}
              </Text>
            ) : null}
            {/* 2026-10-23: the trust line ("No payment today · Miss your goal?
                Full refund.") is gone at the owner's call to cut clutter. The
                trial still reads off the badges and the CTA, and the goal
                refund rules stay in the Terms. */}
            {/* Restore, Terms, Privacy as one quiet row under the CTA, the way
                most store paywalls do it. The renewal terms live on the plan
                cards ("billed yearly", "Then billed monthly") and the store's
                own sheet, so no separate auto-renew sentence. */}
            <View style={u.footLinks}>
              <TouchableOpacity
                onPress={handleRestore}
                disabled={restoring}
                accessibilityRole="button"
                accessibilityLabel={tr('Restore purchases')}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                {restoring ? (
                  <OrbLoader size="small" color={C.textMuted} />
                ) : (
                  <Text style={[u.footLink, { color: C.textMuted }]}>{tr('Restore')}</Text>
                )}
              </TouchableOpacity>
              {/* One item, two links: Apple wants both pages on a paywall,
                  and one item leaves room for "Have a code?". */}
              <View style={u.legalPair}>
                <TouchableOpacity
                  onPress={() => Linking.openURL('https://tryoverload.app/terms.html')}
                  accessibilityRole="link"
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 4 }}
                >
                  <Text style={[u.footLink, { color: C.textMuted }]}>{tr('Terms')}</Text>
                </TouchableOpacity>
                <Text style={[u.footLink, { color: C.textMuted }]}>{' & '}</Text>
                <TouchableOpacity
                  onPress={() => Linking.openURL('https://tryoverload.app/privacy.html')}
                  accessibilityRole="link"
                  hitSlop={{ top: 10, bottom: 10, left: 4, right: 10 }}
                >
                  <Text style={[u.footLink, { color: C.textMuted }]}>{tr('Privacy')}</Text>
                </TouchableOpacity>
              </View>
              {/* Friend, campaign or store discount code: the invite screen
                  takes all three. A locked new account leaves the paywall
                  this way when a code gives it Pro. */}
              <TouchableOpacity
                onPress={() => { track('paywall_code_tapped', { source, context }); router.push('/invite' as any); }}
                disabled={purchasing || verifying || restoring}
                accessibilityRole="button"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[u.footLink, { color: C.textMuted }]}>{tr('Have a code?')}</Text>
              </TouchableOpacity>
              {/* A locked new account cannot reach Profile, so the paywall
                  must offer sign out (wrong account), delete account (Apple
                  5.1.1(v)) and a person to write to (paid but still locked).
                  They sit behind one "More" so the row stays three links. */}
              {isLocked && (
                <TouchableOpacity
                  onPress={openMore}
                  disabled={deleting || purchasing || verifying || restoring}
                  accessibilityRole="button"
                  accessibilityLabel={tr('More: sign out, delete account, help')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Text style={[u.footLink, { color: C.textMuted }]}>{deleting ? tr('Deleting…') : tr('More')}</Text>
                </TouchableOpacity>
              )}
            </View>
          </LinearGradient>
          </View>
        </Animated.View>
      )}

      {step === 'success' && (
        <Animated.View key="success" entering={FadeIn.duration(250)} style={u.stepFill}>
          <View style={u.centerFill}>
            <Animated.View entering={FadeInDown.duration(400)} style={u.successMark}>
              <DronaMark size={56} state="idle" />
            </Animated.View>
            <Animated.Text
              entering={FadeInDown.delay(100).duration(400)}
              style={[u.displayTitle, { color: C.foreground, textAlign: 'center' }]}
            >
              {tr("You're in.")}
            </Animated.Text>
            <Animated.Text
              entering={FadeInDown.delay(200).duration(400)}
              style={[u.subText, { color: C.textSecondary, textAlign: 'center' }]}
            >
              {outcome && isConnectPlan(outcome.plan)
                ? outcome.plan === 'connect_lifetime'
                  ? tr('Overload Connect is yours for good. Connect your AI next.')
                  : outcome.onTrial
                    ? `${trialStarts(outcome)} ${tr('Connect your AI next.')}`
                    : tr('Overload Connect is active. Connect your AI next.')
                // Off sale since 2026-11-12, kept for owners who restore it.
                : outcome?.plan === 'founding_lifetime'
                ? tr("Founding member. Overload Pro is yours for good, and I'm yours to keep.")
                : outcome?.onTrial
                  ? trialStarts(outcome)
                  : tr('Overload Pro is active. Give me a week of your training and judge me on the results.')}
            </Animated.Text>
            <Animated.View
              entering={FadeInDown.delay(320).duration(400)}
              style={[u.unlockCard, { backgroundColor: C.card, borderColor: C.borderSubtle }]}
            >
              {(outcome && isConnectPlan(outcome.plan)
                ? [tr('Log in ChatGPT, Claude, and more'), tr('AI food log in the app, {CONNECT_FOOD_LOGS} a day', { CONNECT_FOOD_LOGS }), tr('Workout tracker, charts and history')]
                : [tr('Unlimited coach chat'), tr('Unlimited AI food logs'), tr('A plan made for you, updated every week')]
              ).map((line, i) => (
                <View
                  key={line}
                  style={[u.unlockRow, i > 0 && { borderTopWidth: 1, borderTopColor: C.borderSubtle }]}
                >
                  <View style={[u.unlockIcon, { backgroundColor: C.primaryMuted }]}>
                    <Icon name="check" size={11} color={C.accentText} />
                  </View>
                  <Text style={[u.unlockText, { color: C.foreground }]}>{line}</Text>
                </View>
              ))}
            </Animated.View>
            {needsReminder && (
              <TouchableOpacity
                onPress={turnOnReminder}
                accessibilityRole="button"
                style={[u.remindBtn, { borderColor: C.borderSubtle }]}
              >
                <Icon name="bell" size={IconSize.sm} color={C.foreground} />
                <Text style={[u.remindText, { color: C.foreground }]}>{tr('Remind me before my free days end')}</Text>
              </TouchableOpacity>
            )}
          </View>
          <Animated.View entering={FadeInDown.delay(440).duration(400)} style={u.footer}>
            {connectFirstAfterPurchase({ boughtConnect: !!outcome && isConnectPlan(outcome.plan), context }) ? (
              // A Connect buyer, or anyone who came in for the connector (Pro
              // includes it): set it up now, while they want to. The setup
              // screen closes to the dashboard.
              <>
                <PressableScale
                  onPress={() => { track('paywall_success_cta', { destination: 'connect_ai' }); router.replace({ pathname: '/connect-ai', params: { from: 'paywall' } } as any); }}
                  style={[[u.cta, { backgroundColor: C.accent }], Shadow.playBtn]}
                  accessibilityRole="button"
                  accessibilityLabel={tr('Connect your AI')}
                >
                  <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Connect your AI')}</Text>
                </PressableScale>
                <TouchableOpacity
                  onPress={async () => {
                    track('paywall_success_cta', { destination: fromCap ? 'back' : 'dashboard', skipped_connect: true });
                    // The dashboard keeps a small "Connect your AI" card until
                    // they do it or close it. Saved before leaving, so the
                    // dashboard's first read already sees it.
                    if (user?.id) await setConnectNudge(user.id, 'later');
                    (fromCap ? finish : goToDashboard)();
                  }}
                  accessibilityRole="button"
                  style={u.successLater}
                >
                  <Text style={[u.successLaterText, { color: C.textSecondary }]}>{tr('Do it later')}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <PressableScale
                onPress={() => { track('paywall_success_cta', { destination: fromCap ? 'back' : 'dashboard' }); (fromCap ? finish : goToDashboard)(); }}
                style={[[u.cta, { backgroundColor: C.accent }], Shadow.playBtn]}
                accessibilityRole="button"
                accessibilityLabel={tr('Continue')}
              >
                <Text style={[u.ctaText, { color: C.primaryFg }]}>{tr('Continue')}</Text>
              </PressableScale>
            )}
          </Animated.View>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const u = StyleSheet.create({
  safeArea: { flex: 1 },
  stepFill: { flex: 1 },
  centerFill: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: Spacing.xxl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.xs,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: Spacing.xxl,
    paddingTop: Spacing.lg,
    paddingBottom: Spacing.xxl,
  },

  displayTitle: {
    fontFamily: FontFamily.display,
    fontSize: 32,
    letterSpacing: LetterSpacing.tight,
    lineHeight: 38,
  },
  subText: {
    fontSize: FontSize.base,
    lineHeight: 21,
    marginTop: Spacing.md,
  },
  eyebrow: {
    fontSize: FontSize.xs,
    fontWeight: FontWeight.bold,
    letterSpacing: LetterSpacing.eyebrow,
    marginBottom: Spacing.sm,
  },

  quoteWrap: { alignItems: 'center', marginTop: Spacing.xxxl, gap: Spacing.lg },
  // The orb box carries a halo, so trim it above; leave room below so the
  // sphere and the bubble do not crowd each other.
  trustOrb: { marginTop: -Spacing.md, marginBottom: Spacing.sm },
  quoteBubble: {
    borderWidth: 1,
    borderRadius: Radius.xl,
    borderBottomLeftRadius: Radius.sm,
    padding: Spacing.lg,
    maxWidth: 300,
  },
  quoteText: { fontSize: FontSize.base, lineHeight: 21 },

  timeline: { marginTop: Spacing.xxxl },
  askNote: { fontSize: FontSize.sm, lineHeight: 18, textAlign: 'center', marginBottom: Spacing.md },

  spinnerWrap: { paddingVertical: Spacing.xl, alignItems: 'center' },
  // Compact horizontal plan row — much shorter than the old block card so
  // two of them + the "See Founding Lifetime" link fit above the CTA.
  plans: { marginTop: Spacing.md, gap: Spacing.sm },
  planRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    borderRadius: 16,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
    position: 'relative',
    minHeight: 64,
  },
  planRadio: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  planRadioDot: { width: 8, height: 8, borderRadius: 4 },
  planText: { flex: 1, minWidth: 0 },
  planPriceCol: { alignItems: 'flex-end' },
  planBadge: {
    position: 'absolute',
    top: -8,
    right: Spacing.md,
    backgroundColor: Colors.primary,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 2,
    borderRadius: Radius.full,
  },
  planBadgeText: {
    color: Colors.primaryFg,
    fontSize: 9,
    fontWeight: FontWeight.black,
    letterSpacing: 0.6,
  },
  planNameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  planName: { fontSize: FontSize.base, fontWeight: FontWeight.bold },
  // "SAVE 69%" tag — bumped up per RC boosters #3 (Prominent Discounts):
  // discount% at high contrast, positioned adjacent to the plan name so the
  // eye reads "Annual · save 69%" in one saccade. Loss aversion > gain.
  saveTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: Radius.sm },
  saveTagText: { fontSize: 11, fontWeight: FontWeight.black, letterSpacing: 0.5 },
  planPrice: { fontSize: FontSize.lg, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  planPriceUnit: { fontSize: FontSize.xs, fontWeight: FontWeight.regular, marginTop: 1 },
  planNote: { fontSize: FontSize.xs, marginTop: 2 },
  morePlans: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.semibold,
    textAlign: 'center',
    textDecorationLine: 'underline',
    marginTop: Spacing.xs,
    paddingVertical: Spacing.xs,
  },

  // Redesigned paywall (2026-07-28): body is a scroll-only-if-needed
  // ScrollView (SE-class safety net), footer is fixed at the bottom.
  paywallBody: { flex: 1 },
  paywallBodyContent: {
    flexGrow: 1,
    paddingHorizontal: Spacing.xxl,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.md,
  },
  planSpacer: { flexGrow: 1, minHeight: Spacing.lg },
  // Two-sided paywall (2026-11-12).
  pwTitle: {
    fontFamily: FontFamily.onboardingHeading,
    fontSize: 22,
    lineHeight: 27,
    letterSpacing: -0.5,
    marginTop: 0,
    marginBottom: 12,
  },
  pwGap: { height: 10 },
  // A tall phone (see `roomy`): bigger title and more air.
  pwTitleRoomy: { fontSize: 26, lineHeight: 31, marginBottom: 14 },
  pwGapRoomy: { height: 14 },
  pwPrices: { marginBottom: 10 },
  quickLine: { fontSize: 12, textAlign: 'center', marginBottom: 16, fontFamily: FontFamily.onboardingHeading },
  pwNoPay: { alignItems: 'center', gap: 2, marginTop: 10 },
  pwNoPayRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  pwNoPayText: { fontSize: 13, fontFamily: FontFamily.onboardingHeading },
  pwTrialLine: { fontSize: 12, textAlign: 'center', fontFamily: FontFamily.onboardingBody },
  pwPriceLine: { fontSize: 11, textAlign: 'center', marginTop: 6, fontFamily: FontFamily.onboardingBody },
  hero: {
    fontFamily: FontFamily.display,
    fontSize: 28,
    letterSpacing: LetterSpacing.tight,
    lineHeight: 33,
  },
  heroSub: {
    fontSize: FontSize.md,
    lineHeight: 20,
    marginTop: 6,
  },
  // The path to the goal: lime ring per step on a thin rail, flag at the end.
  // Rows carry no gap so each rail segment runs into the next ring.
  points: { marginTop: Spacing.lg },
  pathRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.md,
    minHeight: 34,
  },
  pathRail: { width: 14, alignItems: 'center', alignSelf: 'stretch' },
  pathDot: { width: 12, height: 12, borderRadius: 6, borderWidth: 2, marginTop: 4 },
  pathLine: { width: 2, flex: 1, marginTop: 3, marginBottom: -1 },
  pointText: { flex: 1, fontSize: FontSize.md, fontWeight: FontWeight.medium, lineHeight: 20 },
  pathGoal: { fontSize: FontSize.md, fontWeight: FontWeight.bold, lineHeight: 20 },
  pathPlus: { fontSize: FontSize.sm, marginTop: Spacing.xs },
  // Success screen: mark, headline, one-line sub, then a three-row "what
  // just unlocked" card.
  successMark: { alignItems: 'center', marginBottom: Spacing.lg },
  unlockCard: {
    alignSelf: 'stretch',
    marginTop: Spacing.xl,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: Spacing.lg,
  },
  unlockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
  },
  unlockIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unlockText: { flex: 1, fontSize: FontSize.md, fontWeight: FontWeight.semibold },

  remindBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    minHeight: 44, marginTop: Spacing.md, borderRadius: Radius.full, borderWidth: 1,
  },
  remindText: { fontSize: FontSize.md, fontWeight: FontWeight.semibold },

  footer: {
    paddingHorizontal: Spacing.xxl,
    paddingBottom: Spacing.lg,
    paddingTop: Spacing.sm,
  },
  paywallFooter: {
    paddingHorizontal: Spacing.xxl,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.sm,
  },
  // The floating glass buy panel on the paywall step.
  trayShadow: {
    marginHorizontal: 12,
    marginBottom: 6,
    borderRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -6 },
    elevation: 10,
  },
  trayShadowLight: { shadowOpacity: 0.12 },
  tray: {
    borderRadius: 24,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 10,
    overflow: 'hidden',
  },
  successLater: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 },
  successLaterText: { fontSize: 15 },
  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.primary,
    minHeight: 48,
    paddingVertical: 12,
    borderRadius: Radius.full,
  },
  ctaText: { fontSize: 15, fontWeight: FontWeight.bold, color: Colors.primaryFg },
  // Up to six links (Restore, Terms, Privacy, Have a code?, and when locked
  // Sign out and Help): a smaller gap, and they wrap on narrow phones.
  footLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: Spacing.lg,
    rowGap: Spacing.sm,
    marginTop: Spacing.md,
  },
  footLink: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  legalPair: { flexDirection: 'row', alignItems: 'center' },

  expoGoNote: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
  },
  expoGoText: { flex: 1, fontSize: FontSize.xs, lineHeight: 18 },
});
