/**
 * Bridges Clerk auth into the RevenueCat SDK so every purchase event
 * webhook'd back to Supabase carries the Clerk user ID as `app_user_id`.
 *
 * Renders nothing. Mount once at the root layout (next to ClerkSupabaseBridge).
 *
 * Required env (in .env.local):
 *   EXPO_PUBLIC_REVENUECAT_IOS_KEY      (from RC dashboard → API keys)
 *   EXPO_PUBLIC_REVENUECAT_ANDROID_KEY  (when shipping Android)
 *
 * Behavior:
 *   - On first mount: Purchases.configure(apiKey). Idempotent across renders.
 *   - When the Clerk user signs in: Purchases.logIn(clerkUserId). All
 *     subsequent purchases tag the user; the RC webhook → Supabase pipeline
 *     uses this id to flip user_profiles.tier.
 *   - When the user signs out: Purchases.logOut(). RC reverts to its own
 *     anonymous id for the next anonymous session.
 *
 * Defensive shape:
 *   - react-native-purchases is a native module — unavailable in Expo Go.
 *     We require it lazily through try/catch so the dev experience in Go
 *     stays functional (purchases simply won't work; everything else does).
 *   - Missing API key → SDK stays uninitialized. Drona chat still works.
 *     Only purchase / paywall UI is affected.
 */
import { useEffect, useRef } from 'react';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { hasClerkKey } from '@/hooks/useClerkUser';
import { ensureConfigured, ensureIdentity, logOutRevenueCat, watchCustomerInfo } from '@/lib/revenuecat';
import { track, setUserProps } from '@/lib/analytics';
import { cancelTrialReminder } from '@/lib/notifications';

const isExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

export function RevenueCatBridge() {
  // Configure as early as possible so getOfferings() (paywall) works even
  // before the user signs in. Expo Go does not support the app's native-store
  // key, so skip both configuration and identity sync in that environment.
  useEffect(() => {
    if (isExpoGo) return;
    ensureConfigured();
    // Entitlement changes the app never initiates (renewal, expiry, refund,
    // a restore done in Settings) are invisible without this. The first
    // replay after subscribe only refreshes the person; later ones are the
    // real tier changes.
    return watchCustomerInfo(({ activeEntitlements, willRenew, periodType, isFirst }) => {
      // Cancelled (in the store) and only running out: nothing will be
      // charged, so the "two days left, then it is $X" reminder would be wrong.
      // willRenew covers all active plans together (watchCustomerInfo): false
      // only when none renews, so a running trial of one plan keeps its
      // reminder when the other plan is cancelled or lifetime.
      if (willRenew === false) void cancelTrialReminder();
      setUserProps({
        has_active_entitlement: activeEntitlements.length > 0,
        will_renew: willRenew,
        period_type: periodType,
      });
      if (!isFirst) {
        track('subscription_changed', {
          active: activeEntitlements.length > 0,
          entitlement_count: activeEntitlements.length,
          will_renew: willRenew,
          period_type: periodType,
        });
      }
    });
  }, []);

  // Identity sync only when Clerk is configured. In guest mode, RC stays
  // anonymous — there's no Clerk id to tie purchases to.
  return hasClerkKey && !isExpoGo ? <ClerkIdentitySync /> : null;
}

/**
 * Inner component — split out so we can use Clerk hooks behind the
 * conditional. Same pattern ClerkSupabaseBridge uses.
 *
 * Crucially, identity goes through ensureIdentity(), which configures the SDK
 * BEFORE calling logIn in the same code path. That removes the old race where
 * this child effect (React flushes child effects before parent effects) could
 * call logIn before the parent had configured the SDK — which left every
 * purchase tagged with an anonymous RC id.
 */
function ClerkIdentitySync() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAuth } = require('@clerk/clerk-expo');
  const { userId, isLoaded, isSignedIn } = useAuth();

  // Track the last id we logged in with so we don't re-call logIn on every
  // render. RC's logIn is idempotent but it does network work; cheaper to
  // skip when nothing changed.
  const lastIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isLoaded) return;
    (async () => {
      if (isSignedIn && userId) {
        if (lastIdRef.current === userId) return;
        await ensureIdentity(userId);
        lastIdRef.current = userId;
      } else {
        if (lastIdRef.current === null) return;
        await logOutRevenueCat();
        lastIdRef.current = null;
      }
    })();
  }, [isLoaded, isSignedIn, userId]);

  return null;
}
