import { assertEquals } from 'jsr:@std/assert';
import { appGateStep, DRAIN_JOIN_MS, drainMarksAccount, drainOnce, HARD_PAYWALL_FROM, isHardPaywallAccount, markStoreDown, mustPay, resetDrainOnce, resetStoreDown, storeRecentlyDown } from './hardPaywall.ts';

const NEW = new Date(HARD_PAYWALL_FROM + 60_000);
const OLD = new Date(HARD_PAYWALL_FROM - 60_000);

// The server keeps its own copy of the date: for the in-app AI and for pushes.
Deno.test('the SQL copies of the cutoff say the same day', () => {
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = [...Deno.readDirSync(dir)].map((f) => f.name).filter((n) => n.endsWith('.sql')).sort();
  const cutoff = new Date(HARD_PAYWALL_FROM).toISOString().replace('.000Z', 'Z');
  for (const fn of ['get_coach_access_status', 'push_has_access']) {
    // The last migration that creates it is the live one.
    const bodies = files.map((n) => Deno.readTextFileSync(new URL(n, dir)))
      .flatMap((sql) => sql.split(/create or replace function /i).filter((p) => p.startsWith(`public.${fn}(`)));
    assertEquals(bodies.at(-1)?.includes(`'${cutoff}'`), true, fn);
  }
});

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
  const first = drainOnce('user_A', () => { runs++; return new Promise<string>((r) => { finish = r; }); });
  const second = drainOnce('user_A', () => { runs++; return Promise.resolve('second'); });
  assertEquals(first.joined, false);
  assertEquals(second.joined, true);
  assertEquals(runs, 1);
  finish('saved');
  assertEquals(await second.result, 'saved');
  // Done: the next call runs a fresh drain.
  const third = drainOnce('user_A', () => { runs++; return Promise.resolve('next'); });
  assertEquals(third.joined, false);
  assertEquals(await third.result, 'next');
  assertEquals(runs, 2);
});

Deno.test('a drain for another account never joins: it runs its own', async () => {
  resetDrainOnce();
  let finishA!: (v: string) => void;
  const a = drainOnce('user_A', () => new Promise<string>((r) => { finishA = r; }));
  const b = drainOnce('user_B', () => Promise.resolve('B saved'));
  assertEquals(a.joined, false);
  assertEquals(b.joined, false);
  assertEquals(await b.result, 'B saved');
  // A guest (no id) does not join an account's drain either.
  const g = drainOnce(null, () => Promise.resolve('guest'));
  assertEquals(g.joined, false);
  finishA('A saved');
  assertEquals(await a.result, 'A saved');
});

Deno.test('onStart: every caller hears it once a sign-up is found, a late joiner at once', async () => {
  resetDrainOnce();
  const heard: string[] = [];
  let start!: () => void;
  let finish!: (v: string) => void;
  const first = drainOnce('user_A', (started) => { start = started; return new Promise<string>((r) => { finish = r; }); }, () => heard.push('first'));
  // Joins before the drain found anything: no spinner yet.
  drainOnce('user_A', () => Promise.resolve('x'), () => heard.push('early joiner'));
  assertEquals(heard, []);
  start();
  start(); // once only
  assertEquals(heard, ['first', 'early joiner']);
  // Joins after: hears it at once.
  drainOnce('user_A', () => Promise.resolve('x'), () => heard.push('late joiner'));
  assertEquals(heard, ['first', 'early joiner', 'late joiner']);
  finish('saved');
  await first.result;
});

Deno.test('a joiner hears back only after the first run has routed', async () => {
  resetDrainOnce();
  const order: string[] = [];
  let finishSave!: (v: string) => void;
  // As the layout runs it: the route is part of the shared drain.
  const first = drainOnce('user_A', () =>
    new Promise<string>((r) => { finishSave = r; }).then(async (v) => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 5));
      order.push('routed');
      return v;
    }));
  const joiner = drainOnce('user_A', () => Promise.resolve('x'));
  const joinerDone = joiner.result.then(() => order.push('joiner lifts spinner'));
  finishSave('saved');
  await Promise.all([first.result, joinerDone]);
  assertEquals(order, ['routed', 'joiner lifts spinner']);
});

Deno.test('a drain that hung is not joined after 30 s: a later call saves again', async () => {
  resetDrainOnce();
  const t0 = 1_000_000;
  drainOnce('user_A', () => new Promise<string>(() => {}), undefined, t0); // never settles
  const soon = drainOnce('user_A', () => Promise.resolve('x'), undefined, t0 + DRAIN_JOIN_MS - 1);
  assertEquals(soon.joined, true);
  const late = drainOnce('user_A', () => Promise.resolve('retried'), undefined, t0 + DRAIN_JOIN_MS);
  assertEquals(late.joined, false);
  assertEquals(await late.result, 'retried');
});
