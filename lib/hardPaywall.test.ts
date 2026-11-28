import { assertEquals } from 'jsr:@std/assert';
import { appGateStep, drainMarksAccount, drainOnce, HARD_PAYWALL_FROM, isHardPaywallAccount, markStoreDown, mustPay, resetDrainOnce, resetStoreDown, storeRecentlyDown } from './hardPaywall.ts';

const NEW = new Date(HARD_PAYWALL_FROM + 60_000);
const OLD = new Date(HARD_PAYWALL_FROM - 60_000);

Deno.test('a new free account must pay', () => {
  assertEquals(mustPay({ createdAt: NEW, accessState: 'free', purchasesAvailable: true }), true);
});

Deno.test('an account from before the cutoff keeps the free plan', () => {
  assertEquals(mustPay({ createdAt: OLD, accessState: 'free', purchasesAvailable: true }), false);
});

Deno.test('paid and trialing are never locked', () => {
  for (const s of ['paid', 'trialing']) {
    assertEquals(mustPay({ createdAt: NEW, accessState: s, purchasesAvailable: true }), false, s);
  }
});

Deno.test('a Connect buyer is never locked, though their access state is free', () => {
  assertEquals(mustPay({ createdAt: NEW, accessState: 'free', purchasesAvailable: true, hasConnect: true }), false);
  assertEquals(mustPay({ createdAt: NEW, accessState: 'free', purchasesAvailable: true, hasConnect: false }), true);
});

Deno.test('unknown or signed-out access never locks (network blip)', () => {
  for (const s of ['unknown', 'unauthenticated']) {
    assertEquals(mustPay({ createdAt: NEW, accessState: s, purchasesAvailable: true }), false, s);
  }
});

Deno.test('legacy not-paying states lock a new account', () => {
  for (const s of ['trial_ended', 'eligible_for_trial']) {
    assertEquals(mustPay({ createdAt: NEW, accessState: s, purchasesAvailable: true }), true, s);
  }
});

Deno.test('no store (Expo Go, web) never locks: nobody could pay', () => {
  assertEquals(mustPay({ createdAt: NEW, accessState: 'free', purchasesAvailable: false }), false);
});

Deno.test('created date: exact cutoff counts, missing or bad date does not', () => {
  assertEquals(isHardPaywallAccount(HARD_PAYWALL_FROM), true);
  assertEquals(isHardPaywallAccount(new Date(HARD_PAYWALL_FROM).toISOString()), true);
  assertEquals(isHardPaywallAccount(null), false);
  assertEquals(isHardPaywallAccount(undefined), false);
  assertEquals(isHardPaywallAccount('not a date'), false);
});

Deno.test('store down: the gate opens for 10 minutes, then asks again', () => {
  resetStoreDown();
  assertEquals(storeRecentlyDown(1_000), false);
  markStoreDown(1_000);
  assertEquals(storeRecentlyDown(1_000 + 9 * 60_000), true);
  assertEquals(storeRecentlyDown(1_000 + 11 * 60_000), false);
  resetStoreDown();
});

Deno.test('a sign-up drain marks only the account signed in now', () => {
  // Normal: the drain finishes for the account that is signed in.
  assertEquals(drainMarksAccount('user_B', 'user_B'), true);
  // A drain for A that finishes after B signed in marks nobody.
  assertEquals(drainMarksAccount('user_A', 'user_B'), false);
  // No account id yet, or signed out by then: no mark.
  assertEquals(drainMarksAccount(null, 'user_B'), false);
  assertEquals(drainMarksAccount('user_A', null), false);
  assertEquals(drainMarksAccount(null, null), false);
});

const GATE = { gateApplies: true, drainedSignup: false, signupDraining: false, storeDown: false, gateFresh: true, accessWaitOver: false, mustPay: true };

Deno.test('a new unpaid account gets the paywall once its access is read', () => {
  assertEquals(appGateStep(GATE), 'paywall');
  assertEquals(appGateStep({ ...GATE, mustPay: false }), 'open');
  assertEquals(appGateStep({ ...GATE, gateFresh: false }), 'wait');
  assertEquals(appGateStep({ ...GATE, gateFresh: false, accessWaitOver: true }), 'paywall');
});

Deno.test('a sign-up still being saved waits: never the paywall before phase 1', () => {
  // The bug: the save took longer than the 6 s first-run cap, the gate read
  // access first and showed the paywall, then the save landed on phase 1.
  assertEquals(appGateStep({ ...GATE, signupDraining: true }), 'wait');
  assertEquals(appGateStep({ ...GATE, signupDraining: true, accessWaitOver: true }), 'wait');
  // Old accounts too: no flash of the dashboard while the save runs.
  assertEquals(appGateStep({ ...GATE, gateApplies: false, signupDraining: true }), 'wait');
  // Saved: this mount routes to phase 1, so the gate stays out of the way.
  assertEquals(appGateStep({ ...GATE, drainedSignup: true }), 'open');
});

Deno.test('a second drain while one runs joins it: one save, one route', async () => {
  resetDrainOnce();
  let runs = 0;
  let finish!: (v: string) => void;
  const first = drainOnce(() => { runs++; return new Promise<string>((r) => { finish = r; }); });
  const second = drainOnce(() => { runs++; return Promise.resolve('second'); });
  assertEquals(first.joined, false);
  assertEquals(second.joined, true);
  assertEquals(runs, 1);
  finish('saved');
  assertEquals(await second.result, 'saved');
  // Done: the next call runs a fresh drain.
  const third = drainOnce(() => { runs++; return Promise.resolve('next'); });
  assertEquals(third.joined, false);
  assertEquals(await third.result, 'next');
  assertEquals(runs, 2);
});
