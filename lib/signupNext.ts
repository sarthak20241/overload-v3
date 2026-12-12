// What comes after sign-up: the paywall first, then phase 1's workouts.
//
// Drona builds phase 1 only for someone who has Pro or a trial. Connect (your
// own ChatGPT or Claude) has no Drona in the app: the server refuses the build
// (_shared/connectAccess.ts), and their own AI makes the workouts instead. The
// note stays, so a later move to Pro opens the build. Until 2026-12-12 it was built before the paywall, and in the first
// 12 days of December 105 people got one and 4 bought: most of what Drona cost
// was spent on workouts nobody trained.
//
// The order is: plan reveal -> account -> paywall -> phase 1 build (the film
// tour plays on top while it runs) -> dashboard. The build is not optional.
// Sign-up leaves a note on the phone (lib/phaseOwed.ts), and the app layout
// opens the build from any door that leads past the paywall: the purchase, a
// restore, a code, or the app opened again later. The note goes when phase 1's
// routines are saved.
//
// Who still gets the build with no purchase, as before: an account from before
// the hard paywall (it keeps the free plan), and a build with no store in it
// (web, Expo Go), where nobody could buy.
//
// Pure on purpose (no imports), so `deno test lib/signupNext.test.ts` reaches it.

/** Right after a sign-up whose program is saved: where to? */
export function afterSignup(o: {
  /** Pro or a trial already (a returning payer). */
  hasPro: boolean;
  /** Overload Connect already. */
  hasConnect: boolean;
  /** This binary can sell (lib/revenuecat isPurchasesAvailable). */
  canBuy: boolean;
}): 'paywall' | 'build' | 'app' {
  if (o.hasPro || !o.canBuy) return 'build';
  return o.hasConnect ? 'app' : 'paywall';
}

/**
 * Does the app layout open the phase 1 build now? Asked once the hard paywall
 * has let the person in.
 */
export function opensOwedBuild(o: {
  /** The note is on the phone for this account. Null = still being read. */
  owed: boolean | null;
  /** Already opened since the app started: a build that failed never loops. */
  sentThisLaunch: boolean;
  /** A new account on a phone that can buy (the hard paywall's own test). */
  gateApplies: boolean;
  /** Pro or a trial, on a fresh server answer. Not Connect. */
  hasPro: boolean;
}): boolean {
  if (o.owed !== true || o.sentThisLaunch) return false;
  // Let in without Pro (Connect, the store was down, the access read failed):
  // the app opens, but phase 1 waits for Pro.
  return !o.gateApplies || o.hasPro;
}

/** The Goal screen visit that builds phase 1, then goes to the dashboard. */
export const PHASE1_BUILD_PARAMS = { build: 'phase', auto: '1', tour: '1', then: 'home' } as const;
