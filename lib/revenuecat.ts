/**
 * Thin wrapper around `react-native-purchases` that gracefully degrades when
 * the native module isn't available (Expo Go, dev preview, etc.). Callers get
 * a uniform API — no try/catch sprinkled everywhere, no "is RC configured?"
 * checks at every call site.
 *
 * Mirrors the lazy-require pattern in components/RevenueCatBridge.tsx so the
 * module stays loadable on web / dev tooling that doesn't ship the native
 * binding.
 *
 * Mapping to RevenueCat dashboard:
 *   - `monthly`           — package identifier for the monthly subscription
 *   - `annual`            — package identifier for the annual subscription
 *   - `founding_lifetime` — package identifier for the one-time founding deal
 * These must match the package identifiers you set under
 * `Project → Products → Packages` in the RC dashboard. The default Expo
 * convention is `$rc_monthly`, `$rc_annual`, and a custom identifier for
 * the lifetime — we accept either via PACKAGE_ID_MAP below.
 *
 * The hook surface returns RC's raw shapes for now (CustomerInfo, Package,
 * Offering). The Paywall component knows how to render them. If we end up
 * with more callers we can normalize into our own shape.
 */

// Loosely-typed RC bindings. The real types live in react-native-purchases;
// duplicating them here would just rot. The Paywall consumes these via
// runtime property access; mistakes surface immediately in the UI.
import { isPaymentPending } from './purchaseErrors';
// Plan slugs and the package -> plan rules live in lib/planKeys.ts (pure,
// so they are unit-tested without the native module).
import { packageToPlanKey, type PlanKey } from './planKeys';
import { QUICK_OFFERING_ID, quickPeriod } from './quickOffer';

type RCPackage = {
  identifier: string;
  packageType: string; // 'MONTHLY' | 'ANNUAL' | 'LIFETIME' | 'CUSTOM' | ...
  product: {
    identifier: string;
    title?: string;
    description?: string;
    priceString: string;
    price: number;
    currencyCode: string;
    // Introductory offer attached to the product in App Store Connect / Play.
    // A free trial is an intro price of 0. Null when the product has none.
    introPrice?: {
      price: number;
      priceString: string;
      cycles: number;
      period: string;
      periodUnit: string; // 'DAY' | 'WEEK' | 'MONTH' | 'YEAR'
      periodNumberOfUnits: number;
    } | null;
  };
};
export type { RCPackage as RevenueCatPackage };

/**
 * Length of the product's free trial in days, or 0 when it has none.
 *
 * The paywall derives every trial claim ("7 DAYS FREE", "No payment today",
 * "Start my 7 days free") from this rather than from the plan name, so the
 * screen can never promise a trial the store won't give. Whether a plan has
 * a trial is decided in App Store Connect (introductory offer), not here.
 */
export function freeTrialDays(pkg: RCPackage | null | undefined): number {
  const intro = pkg?.product?.introPrice;
  if (!intro || intro.price !== 0) return 0;
  const n = intro.periodNumberOfUnits || 0;
  switch (String(intro.periodUnit).toUpperCase()) {
    case 'DAY': return n;
    case 'WEEK': return n * 7;
    case 'MONTH': return n * 30;
    case 'YEAR': return n * 365;
    default: return 0;
  }
}

export type RevenueCatOffering = {
  identifier: string;
  serverDescription?: string;
  availablePackages: RCPackage[];
};

export type RevenueCatCustomerInfo = {
  managementURL?: string | null;
  entitlements: {
    // periodType is 'NORMAL' | 'INTRO' | 'TRIAL' per the real RC SDK; we
    // read it to distinguish a fresh trial purchase from an upgrade by an
    // existing subscriber (who has no trial and shouldn't get the day-5
    // "your trial converts" notification).
    active: Record<string, {
      isActive: boolean;
      productIdentifier: string;
      periodType?: string;
    }>;
  };
};

export { CONNECT_PLANS, isConnectPlan, packageToPlanKey, type PlanKey } from './planKeys';

let cachedModule: any | null | undefined;

function loadPurchases(): any | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    cachedModule = require('react-native-purchases').default;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

// ─── Configuration + identity ────────────────────────────────────────────────
// Centralized here (not in RevenueCatBridge) so configure ALWAYS happens
// before logIn — they share one module-scoped flag and one code path. The
// old bug: configure ran in the bridge's parent effect while logIn ran in a
// child effect; React flushes child effects FIRST, so for a returning user
// (Clerk session already hydrated) logIn fired before configure, threw "no
// singleton instance", was swallowed, and never retried → every purchase got
// tagged with an anonymous RC id instead of the Clerk id, so the webhook
// could never match user_profiles.

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Platform } = require('react-native');
const RC_IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '';
const RC_ANDROID_KEY = process.env.EXPO_PUBLIC_REVENUECAT_ANDROID_KEY ?? '';

let configured = false;

// Store words for purchase copy. An Android buyer pays through Google Play and
// restores against their Google account, so "App Store" / "Apple ID" there
// names a store they never touched.
export const STORE_NAME: string = Platform.OS === 'android' ? 'Google Play' : 'App Store';
export const STORE_ACCOUNT: string = Platform.OS === 'android' ? 'Google account' : 'Apple ID';
export const STORE_MANAGE_HINT: string =
  Platform.OS === 'android'
    ? 'Cancel in Google Play → Payments & subscriptions.'
    : 'Cancel in Settings → Apple ID.';

function getApiKey(): string {
  if (Platform.OS === 'ios') return RC_IOS_KEY;
  if (Platform.OS === 'android') return RC_ANDROID_KEY;
  return '';
}

/**
 * Configure the SDK exactly once. Idempotent and safe to call from anywhere.
 * Returns true if the SDK is ready to use after the call.
 */
export function ensureConfigured(): boolean {
  if (configured) return true;
  const P = loadPurchases();
  if (!P) return false;
  const apiKey = getApiKey();
  if (!apiKey) return false;
  try {
    P.configure({ apiKey });
    configured = true;
  } catch (e) {
    console.warn('[revenuecat] configure failed:', e);
    return false;
  }
  enableAppleAdsToken(P);
  return true;
}

/**
 * Apple Ads: send Apple's AdServices token to RevenueCat, so a trial or a
 * purchase shows which ad keyword brought the install. No tracking prompt
 * needed (AdServices is not ATT). iOS only. Runs once per app launch, right
 * after the first successful configure. Kept out of configure's try: a
 * sync throw or a rejected promise only logs, and never makes the SDK read as
 * "not ready" (a failure never blocks buying).
 */
function enableAppleAdsToken(P: any): void {
  if (Platform.OS !== 'ios' || typeof P.enableAdServicesAttributionTokenCollection !== 'function') return;
  const warn = (e: unknown) => console.warn('[revenuecat] Apple Ads token failed:', e);
  try {
    void Promise.resolve(P.enableAdServicesAttributionTokenCollection()).catch(warn);
  } catch (e) {
    warn(e);
  }
}

/**
 * Make sure the SDK is configured AND logged in as the given Clerk user id.
 * Call this on auth change (RevenueCatBridge) AND defensively right before a
 * purchase (Paywall) — the latter guarantees the transaction is attributed to
 * the Clerk id even if the bridge's logIn somehow didn't land.
 *
 * No-ops gracefully when the native module is missing (Expo Go).
 */
export async function ensureIdentity(userId: string, opts: { required?: boolean } = {}): Promise<void> {
  const P = loadPurchases();
  if (!P || !userId || !ensureConfigured()) {
    if (opts.required) throw new Error('The store isn’t available for this account.');
    return;
  }
  try {
    await P.logIn(userId);
  } catch (e) {
    console.warn('[revenuecat] logIn failed:', e);
    if (opts.required) throw new Error('The store couldn’t verify this account. Try again.');
  }
}

/**
 * Subscribe to entitlement changes: renewals, expiries, cancellations and
 * store-side restores all arrive here, none of which the paywall can see.
 * The SDK replays the current CustomerInfo on subscribe and on every app
 * open, so the callback is deduped on a fingerprint of the active
 * entitlements and only fires when something actually changed.
 */
export function watchCustomerInfo(
  onChange: (info: { activeEntitlements: string[]; willRenew: boolean | null; periodType: string | null; isFirst: boolean }) => void,
): () => void {
  const P = loadPurchases();
  if (!P || !ensureConfigured() || typeof P.addCustomerInfoUpdateListener !== 'function') return () => {};
  let last: string | null = null;
  const listener = (info: any) => {
    try {
      const active = Object.values(info?.entitlements?.active ?? {}) as any[];
      // One canonical record per entitlement, sorted by id, so record order
      // never reads as a change and a renewal flag flip always does.
      const state = active
        .map((e) => ({
          id: String(e?.identifier ?? e?.productIdentifier ?? ''),
          expirationDate: String(e?.expirationDate ?? ''),
          willRenew: !!e?.willRenew,
          periodType: e?.periodType ? String(e.periodType) : null,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));
      const key = JSON.stringify(state);
      if (key === last) return;
      const isFirst = last === null;
      last = key;
      onChange({
        activeEntitlements: state.map((s) => s.id),
        willRenew: state.length ? state.some((s) => s.willRenew) : null,
        periodType: state[0]?.periodType ?? null,
        isFirst,
      });
    } catch {
      /* analytics only */
    }
  };
  P.addCustomerInfoUpdateListener(listener);
  return () => {
    try { P.removeCustomerInfoUpdateListener?.(listener); } catch { /* already gone */ }
  };
}

/** Revert to an anonymous id on sign-out. */
export async function logOutRevenueCat(): Promise<void> {
  const P = loadPurchases();
  if (!P || !configured) return;
  // Cancel any pending day-5 trial reminder BEFORE flipping RC identity —
  // the local notification is scoped to the device, not the user, so if
  // another account signs in they'd inherit the previous user's "trial
  // converts in 2 days" ping. Fire-and-forget: notification unavailability
  // must not block sign-out. Imported lazily to avoid a require-cycle
  // (lib/notifications may want to peek at RC state in the future).
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { cancelTrialReminder, cancelOfferNotice } = require('./notifications');
    if (typeof cancelTrialReminder === 'function') {
      cancelTrialReminder().catch(() => {});
    }
    // The day 2 offer belongs to the account that saw the prices.
    if (typeof cancelOfferNotice === 'function') {
      cancelOfferNotice().catch(() => {});
    }
  } catch {
    /* notifications module missing (Expo Go); no reminder to cancel */
  }
  try {
    await P.logOut();
  } catch (e) {
    console.warn('[revenuecat] logOut failed:', e);
  }
}

/**
 * Apple's answer per product: can this buyer get its intro price? RevenueCat
 * INTRO_ELIGIBILITY_STATUS (0 unknown, 1 not eligible, 2 eligible, 3 none).
 * Empty on failure or with no SDK, which reads as "unknown": the regular
 * price shows (lib/paywallPlans.ts introForBuyer).
 */
export async function introEligibility(productIds: string[]): Promise<Record<string, number>> {
  const P = loadPurchases();
  if (!P || productIds.length === 0 || typeof P.checkTrialOrIntroductoryPriceEligibility !== 'function') return {};
  try {
    const res = await P.checkTrialOrIntroductoryPriceEligibility(productIds);
    const out: Record<string, number> = {};
    for (const [id, v] of Object.entries(res ?? {})) out[id] = Number((v as any)?.status ?? 0);
    return out;
  } catch (e) {
    console.warn('[revenuecat] intro eligibility failed:', e);
    return {};
  }
}

/**
 * Quick "can we attempt a purchase?" check used by the UI to swap real
 * buttons for an Expo-Go-friendly message. Returns true only if the native
 * module loaded AND `Purchases.configure()` has been called (which the
 * RevenueCatBridge does at app boot).
 */
export function isPurchasesAvailable(): boolean {
  const P = loadPurchases();
  if (!P) return false;
  try {
    // RC returns a Promise<boolean>; we only care about the sync presence
    // of the function. The async check happens implicitly inside getOfferings.
    return typeof P.getOfferings === 'function';
  } catch {
    return false;
  }
}

/**
 * Returns the current offering's packages, normalized into our PlanKey
 * slugs. Returns `null` if the SDK isn't available (Expo Go) or if there's
 * no current offering (RC dashboard hasn't been configured yet).
 *
 * The Paywall component should render a graceful "Purchases unavailable"
 * card when this returns null.
 */
export async function getCoachOfferings(): Promise<{
  byPlan: Partial<Record<PlanKey, RCPackage>>;
  raw: RevenueCatOffering | null;
  /** The day 2 offer's Pro packages (lib/quickOffer.ts), apart from the
   *  regular ones. Empty when the offering is not set up. */
  quick: Partial<Record<'monthly' | 'annual', RCPackage>>;
} | null> {
  const P = loadPurchases();
  if (!P) return null;
  try {
    const offerings = await P.getOfferings();
    const allOfferings: Record<string, RevenueCatOffering> = (offerings?.all ?? {}) as any;
    // The offer's offering is never a source of regular prices, even if it
    // were made the current one by mistake: its lower prices would then be
    // sold to everyone, with no clock.
    const rawCurrent: RevenueCatOffering | null = offerings?.current ?? null;
    const current = rawCurrent?.identifier === QUICK_OFFERING_ID ? null : rawCurrent;
    const byPlan: Partial<Record<PlanKey, RCPackage>> = {};
    const quick: Partial<Record<'monthly' | 'annual', RCPackage>> = {};
    for (const pkg of allOfferings[QUICK_OFFERING_ID]?.availablePackages ?? []) {
      const period = quickPeriod(pkg);
      if (period && !quick[period]) quick[period] = pkg;
    }

    // First, pull every plan we can find from the current offering. This is
    // the canonical source.
    if (current) {
      for (const pkg of current.availablePackages ?? []) {
        const slug = packageToPlanKey(pkg);
        if (slug && !byPlan[slug]) byPlan[slug] = pkg;
      }
    }

    // Second pass: fill in any missing plans by walking ALL other offerings.
    // Why: the user can split products across offerings (e.g. a separate
    // "founding" offering with the lifetime tier, while "default" only has
    // the subscriptions). Without this fallback, the lifetime card would
    // render with no price even though the product exists in RC.
    //
    // We only borrow plans that the current offering didn't already
    // provide, so the current offering remains the source of truth for
    // overlapping packages (e.g. annual at a promo rate vs. standard).
    for (const offering of Object.values(allOfferings)) {
      if (current && offering.identifier === current.identifier) continue;
      if (offering.identifier === QUICK_OFFERING_ID) continue;
      for (const pkg of offering.availablePackages ?? []) {
        const slug = packageToPlanKey(pkg);
        if (slug && !byPlan[slug]) byPlan[slug] = pkg;
      }
    }

    // Honor the null contract: if neither the current offering nor any
    // fallback offering yielded a usable package, RC isn't configured yet —
    // return null so callers' `if (!offerings)` path renders the
    // "Purchases unavailable" card instead of an empty offering set.
    if (Object.keys(byPlan).length === 0) return null;

    return { byPlan, raw: current, quick };
  } catch (e) {
    console.warn('[revenuecat] getOfferings failed:', e);
    return null;
  }
}

/**
 * Initiates the IAP flow for the given package. Resolves with CustomerInfo
 * on a successful purchase; throws on cancellation, payment failure, or
 * SDK unavailability. The caller is responsible for telling the user what
 * happened (toast for failure, polling get_coach_access_status for success).
 *
 * IMPORTANT: A successful resolve here does NOT mean the user's tier in
 * Supabase has flipped yet — that's the RC webhook's job. The caller must
 * poll get_coach_access_status until state changes (typically 2-5s).
 */
export async function purchaseCoachPackage(
  pkg: RCPackage,
): Promise<RevenueCatCustomerInfo> {
  const P = loadPurchases();
  if (!P) {
    throw new PurchasesUnavailableError(
      `In-app purchases need the ${STORE_NAME} version of Overload. ` +
      'Install it from there to upgrade.',
    );
  }
  try {
    const result = await P.purchasePackage(pkg);
    // RC v6+ returns { customerInfo, productIdentifier }
    // RC v5 returned CustomerInfo directly. Tolerate both.
    return result?.customerInfo ?? result;
  } catch (e: any) {
    if (e?.userCancelled || e?.code === 'PURCHASE_CANCELLED') {
      throw new PurchaseCancelledError(e);
    }
    // The store accepted the purchase and is waiting on the buyer's bank.
    // Not a failure: callers show a waiting state and keep polling.
    if (isPaymentPending(e)) throw new PurchasePendingError();
    throw e;
  }
}

/**
 * Fresh entitlements without a purchase. A pending payment never returns
 * customerInfo from purchasePackage, so after it lands this is the only way
 * to read whether the buyer is really on a trial.
 */
export async function getCustomerInfo(): Promise<RevenueCatCustomerInfo | null> {
  const P = loadPurchases();
  if (!P) return null;
  try {
    return await P.getCustomerInfo();
  } catch (e) {
    console.warn('[revenuecat] getCustomerInfo failed:', e);
    return null;
  }
}

/**
 * Restores a previous purchase — Apple HIG requires a "Restore Purchases"
 * affordance on any paywall. Returns the customer's entitlements so the UI
 * can show a confirmation.
 */
export async function restorePurchases(): Promise<RevenueCatCustomerInfo | null> {
  const P = loadPurchases();
  if (!P) return null;
  try {
    return await P.restorePurchases();
  } catch (e) {
    console.warn('[revenuecat] restore failed:', e);
    throw e;
  }
}

export class PurchasesUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PurchasesUnavailableError';
  }
}

export class PurchaseCancelledError extends Error {
  /** The store's own error, kept so analytics can read its fields. */
  // deno-lint-ignore no-explicit-any
  storeError: any;
  // deno-lint-ignore no-explicit-any
  constructor(storeError?: any) {
    super('User cancelled');
    this.name = 'PurchaseCancelledError';
    this.storeError = storeError;
  }
}

/**
 * The store accepted the purchase but the money has not moved yet (a bank
 * mandate, Ask to Buy, SEPA). Nothing is owed and nothing was refused, so
 * tapping buy again is wrong. See lib/purchaseErrors.ts.
 */
export class PurchasePendingError extends Error {
  constructor() {
    super('Payment pending approval');
    this.name = 'PurchasePendingError';
  }
}

export { cancelProps, describePurchaseError, PENDING_STILL_WAITING, type PurchaseErrorInfo } from './purchaseErrors';
