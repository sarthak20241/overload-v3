/**
 * A UX gate, not server enforcement: the app routes a new unpaid account to
 * the paywall; the server keeps its own Pro checks and free-plan meters.
 *
 * Hard paywall (built 2026-11-08, starting 2026-11-09): accounts made on or after HARD_PAYWALL_FROM must
 * start a trial or subscribe to use the app. Older accounts keep the metered
 * free plan they signed up for.
 *
 * Pure, so the rule is unit-tested (lib/hardPaywall.test.ts) and the app
 * layout, the paywall and anything else ask the same question.
 */

/**
 * The first day of the hard paywall, in UTC. Accounts created before it keep
 * the free plan. Set it to the day the update reaches phones, so nobody who
 * signed up under the free plan is locked out by it.
 */
export const HARD_PAYWALL_FROM = Date.parse('2026-11-09T00:00:00Z');

/** Access states that mean "no Pro, no trial". The two legacy ones still
 *  come from an old cached blob for one render. */
const NOT_PAYING = new Set(['free', 'trial_ended', 'eligible_for_trial']);

function toMs(createdAt: Date | number | string | null | undefined): number | null {
  if (createdAt == null) return null;
  const ms = createdAt instanceof Date ? createdAt.getTime() : typeof createdAt === 'number' ? createdAt : Date.parse(createdAt);
  return Number.isFinite(ms) ? ms : null;
}

/** Was this account made under the hard paywall? Unknown date = no. */
export function isHardPaywallAccount(createdAt: Date | number | string | null | undefined): boolean {
  const ms = toMs(createdAt);
  return ms !== null && ms >= HARD_PAYWALL_FROM;
}

/**
 * Must this person pay before they see the app?
 *
 * Only when all hold: the account is new, the store can sell here (not Expo
 * Go or web, where nobody could pay), and access says not paying. 'unknown'
 * (still loading, or the server is down) never locks: a network blip must not
 * shut a paying user out.
 */
export function mustPay(opts: {
  createdAt: Date | number | string | null | undefined;
  accessState: string;
  purchasesAvailable: boolean;
  /** An active Overload Connect plan. Its access state is 'free' (no Drona),
   *  but the buyer paid, so the app opens for them. */
  hasConnect?: boolean;
}): boolean {
  return (
    opts.purchasesAvailable &&
    !opts.hasConnect &&
    isHardPaywallAccount(opts.createdAt) &&
    NOT_PAYING.has(opts.accessState)
  );
}

// The store's plans did not load on the paywall: nobody can buy, so the gate
// lets a new account in for a while instead of trapping it on a paywall with
// nothing to buy (the same fail-open as a failed access read). In memory only:
// a restart asks the store again.
const STORE_DOWN_GRACE_MS = 10 * 60 * 1000;
let storeDownAt: number | null = null;

export function markStoreDown(now = Date.now()): void {
  storeDownAt = now;
}

export function storeRecentlyDown(now = Date.now()): boolean {
  return storeDownAt !== null && now - storeDownAt < STORE_DOWN_GRACE_MS;
}

/** Test seam. */
export function resetStoreDown(): void {
  storeDownAt = null;
}

/**
 * May a finished sign-up drain mark its account as "just signed up" (which
 * exempts it from the hard-paywall gate for this mount)? Only when it is the
 * account signed in right now: a drain for account A that finishes after B
 * signed in must not mark anyone. A cancelled run for the current account
 * still may, since the blob it used up is gone for any later run.
 */
export function drainMarksAccount(drainedFor: string | null, signedInNow: string | null): boolean {
  return drainedFor != null && drainedFor === signedInNow;
}

export type AppGateStep = 'wait' | 'paywall' | 'open';

/**
 * What the app layout shows a signed-in person once the first-run check is
 * done: a spinner ('wait'), the paywall, or the app.
 */
export function appGateStep(o: {
  /** A new account on a phone that can buy (isHardPaywallAccount + store). */
  gateApplies: boolean;
  /** This mount finished saving this account's sign-up: it routes to phase 1 itself. */
  drainedSignup: boolean;
  /** This account's sign-up is still being saved (lib/pendingOnboarding.ts). */
  signupDraining: boolean;
  storeDown: boolean;
  gateFresh: boolean;
  accessWaitOver: boolean;
  /** mustPay() on the access in hand. */
  mustPay: boolean;
}): AppGateStep {
  // First: while the sign-up saves, nobody knows yet that this mount will
  // route to phase 1, so the gate must not decide (it would flash the
  // paywall, then jump to the build when the save lands).
  if (o.signupDraining) return 'wait';
  if (!o.gateApplies || o.drainedSignup || o.storeDown) return 'open';
  if (!o.gateFresh && !o.accessWaitOver) return 'wait';
  return o.mustPay ? 'paywall' : 'open';
}

// One sign-up drain at a time (see drainOnce).
let drainInFlight: {
  key: string | null;
  at: number;
  promise: Promise<unknown>;
  started: boolean;
  onStart: Set<() => void>;
} | null = null;

/**
 * Runs the sign-up drain once per account (`key`: the Clerk id, null for a
 * guest). A second call for the same account while one runs (the layout's
 * effect ran again, or the layout mounted again) joins it instead of saving
 * the sign-up a second time; only the first call routes. A call for another
 * account never joins: it runs its own drain.
 *
 * `run` gets `started`, to call once a stashed sign-up is found. Every
 * caller's `onStart` hears it, a joiner that comes in later at once.
 *
 * A drain older than DRAIN_JOIN_MS is not joined: if it hung, a later call
 * runs a fresh one instead of waiting on it until the app restarts. The
 * trade-off: a save that is only slow, past this, could be saved twice. A
 * real save is a few seconds even on a poor network, so a minute means hung.
 */
export const DRAIN_JOIN_MS = 60_000;

export function drainOnce<T>(
  key: string | null,
  run: (started: () => void) => Promise<T>,
  onStart?: () => void,
  now = Date.now(),
): { joined: boolean; result: Promise<T> } {
  const cur = drainInFlight;
  if (cur && cur.key === key && now - cur.at < DRAIN_JOIN_MS) {
    if (onStart) {
      if (cur.started) onStart();
      else cur.onStart.add(onStart);
    }
    return { joined: true, result: cur.promise as Promise<T> };
  }
  const entry = { key, at: now, promise: null as unknown as Promise<T>, started: false, onStart: new Set<() => void>() };
  if (onStart) entry.onStart.add(onStart);
  const started = () => {
    if (entry.started) return;
    entry.started = true;
    for (const f of entry.onStart) f();
  };
  const p = run(started);
  entry.promise = p;
  drainInFlight = entry;
  const done = () => { if (drainInFlight === entry) drainInFlight = null; };
  p.then(done, done);
  return { joined: false, result: p };
}

/** Test seam. */
export function resetDrainOnce(): void {
  drainInFlight = null;
}
