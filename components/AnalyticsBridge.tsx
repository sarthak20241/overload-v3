/**
 * Feeds PostHog the two things it can't work out on its own: which screen the
 * user is on, and who the user is.
 *
 * Renders nothing. Mount once inside the navigator (so expo-router's hooks are
 * available) and inside ClerkProvider.
 *
 * Screen views are manual on purpose: expo-router does not hand PostHog a
 * NavigationContainer, so `autocapture.captureScreens` can't see route
 * changes. We report the route PATTERN (`workout/[id]`), not the resolved path
 * (`workout/7f3c…`), so one screen is one row in the dashboard instead of one
 * row per workout.
 */
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { usePathname, useSegments } from 'expo-router';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useSupabaseClient } from '@/lib/supabase';
import { useIsGuestSession } from '@/lib/guestMode';
import { screen, identifyUser, resetAnalytics, setUserProps, registerSuperProps, analyticsEnabled } from '@/lib/analytics';
import { clearCache } from '@/lib/screenCache';
import { loadProfileRow } from '@/lib/profileReads';
import { captureInstallSourceOnce } from '@/lib/installSource';
import { useCoachAccess } from '@/hooks/useCoachAccess';
import { cancelOfferNotice } from '@/lib/notifications';
import { planPropsFromAccess } from '@/lib/planProps';

/** Person props re-read from user_profiles at most this often on foreground. */
const PROFILE_REFRESH_MS = 10 * 60 * 1000;

/** `['(app)', 'index']` -> `app/index`. Groups stay, ids stay as `[id]`. */
function routeName(segments: string[], pathname: string): string {
  if (!segments.length) return pathname || 'unknown';
  return segments.map((s) => s.replace(/^\((.*)\)$/, '$1')).join('/');
}

export function AnalyticsBridge() {
  const segments = useSegments();
  const pathname = usePathname();
  const { user, isSignedIn, isLoaded } = useClerkUser();
  const supabase = useSupabaseClient();

  const isGuestSession = useIsGuestSession();
  // The real plan (expiry checked, every way Pro is given). This hook re-reads
  // on purchase, restore and foreground (invalidateCoachAccess), so the effect
  // below follows plan changes, not only sign-in.
  const { access } = useCoachAccess();

  // Paid, on a trial or on Connect, by any way (store, code, gift): the
  // notification about a lower price has nothing left to say. Here because
  // this is the one always-mounted reader of the plan.
  const hasPlan = access.state === 'paid' || access.state === 'trialing' || access.connect === true;
  useEffect(() => { if (hasPlan) void cancelOfferNotice(); }, [hasPlan]);

  const lastScreen = useRef<string | null>(null);
  const identified = useRef<string | null>(null);

  // ── Super property: guest or not ─────────────────────────────────────────
  // Rides on every event, so any insight can split guests from accounts
  // without each call site remembering to send is_guest.
  useEffect(() => {
    if (!analyticsEnabled) return;
    registerSuperProps({ is_guest: isGuestSession });
  }, [isGuestSession]);

  // Android: which store link brought this install (once per install).
  useEffect(() => {
    void captureInstallSourceOnce();
  }, []);

  // Bumped on foreground (throttled) so tier, level and streak on the person
  // do not freeze at whatever they were on sign-in.
  const [profileTick, setProfileTick] = useState(0);
  const lastProfileFetch = useRef(0);
  useEffect(() => {
    if (!analyticsEnabled) return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') return;
      if (Date.now() - lastProfileFetch.current < PROFILE_REFRESH_MS) return;
      setProfileTick((t) => t + 1);
    });
    return () => sub.remove();
  }, []);

  // ── Screen views ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (!analyticsEnabled) return;
    const name = routeName(segments as string[], pathname);
    // expo-router re-renders the layout on param changes too; only report a
    // real screen change or the funnel fills with duplicates.
    if (name === lastScreen.current) return;
    lastScreen.current = name;
    screen(name, { path: pathname });
  }, [segments, pathname]);

  // ── Who is this ──────────────────────────────────────────────────────────
  // The Goal & Plan screen cache (lib/screenCache.ts) goes with the session,
  // whatever ended it: the profile's sign-out, an expired or revoked session,
  // or a forced sign-out on refresh. Its keys carry the user id, so this is
  // hygiene rather than a leak. Separate from the analytics reset below,
  // which is skipped when analytics is off.
  useEffect(() => {
    if (isLoaded && (!isSignedIn || !user?.id)) clearCache();
  }, [isLoaded, isSignedIn, user?.id]);

  useEffect(() => {
    if (!analyticsEnabled || !isLoaded) return;

    if (!isSignedIn || !user?.id) {
      if (identified.current) {
        resetAnalytics();
        identified.current = null;
        // reset() wipes super properties too, and the guest effect above will
        // not re-run unless the flag flips, so put it back here.
        registerSuperProps({ is_guest: isGuestSession });
      }
      return;
    }
    if (identified.current === user.id) return;
    identified.current = user.id;

    identifyUser(user.id, {
      email: user.primaryEmailAddress?.emailAddress ?? undefined,
      name: user.fullName ?? undefined,
      signed_up_at: user.createdAt ? new Date(user.createdAt).toISOString() : undefined,
    });
  }, [isLoaded, isSignedIn, user?.id, isGuestSession]);

  // ── Person properties from the profile row ───────────────────────────────
  // Tier, level and goal are what every question gets sliced by ("do paying
  // users log more?"), so they belong on the person, not on each event.
  useEffect(() => {
    if (!analyticsEnabled || !supabase || !isSignedIn || !user?.id) return;
    let cancelled = false;
    lastProfileFetch.current = Date.now();
    (async () => {
      try {
        // The profile row the app shares (lib/profileReads), not a read of its own.
        const data = (await loadProfileRow(supabase, user.id)) as Record<string, any> | null;
        if (cancelled || !data) return;
        setUserProps({
          tier: data.tier ?? 'free',
          level: data.level ?? 1,
          xp: data.xp ?? 0,
          streak: data.streak ?? 0,
          goal: data.goal ?? undefined,
          experience_level: data.experience_level ?? undefined,
          weekly_target_sessions: data.weekly_target_sessions ?? undefined,
          gender: data.gender ?? undefined,
          has_nutrition_targets: !!data.daily_calorie_target,
        });
      } catch {
        // A missing profile row is normal mid-onboarding. Never block the app.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, isSignedIn, user?.id, profileTick]);

  // ── Plan: Pro / Connect / Free ───────────────────────────────────────────
  // plan, plan_state, plan_ends_at, connect_plan (lib/planProps). PostHog
  // cohorts split people on `plan`. Sent only when it changed, so a foreground
  // re-read with the same answer is not another $set.
  const lastPlanSent = useRef<string | null>(null);
  useEffect(() => {
    if (!analyticsEnabled || !isSignedIn || !user?.id) {
      lastPlanSent.current = null;
      return;
    }
    const props = planPropsFromAccess(access);
    if (!props) return;
    const key = `${user.id}|${JSON.stringify(props)}`;
    if (key === lastPlanSent.current) return;
    lastPlanSent.current = key;
    setUserProps(props);
  }, [access, isSignedIn, user?.id]);

  return null;
}
