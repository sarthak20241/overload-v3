// deno test --allow-all lib/planProps.test.ts
//
// The plan PostHog sees on the person, from the coach access answer
// (get_coach_access_status). PostHog cohorts for Pro / Connect / Free read
// `plan`, so a hand-given Pro month, a referral or an offer code must show as
// Pro (RevenueCat's has_active_entitlement misses those), and an expired
// tier must not (user_profiles.tier has no expiry check).
import { assertEquals } from 'jsr:@std/assert';
import { planPropsFromAccess } from './planProps.ts';

Deno.test('paid is Pro, with its end date', () => {
  assertEquals(planPropsFromAccess({ state: 'paid', tier: 'pro', expiresAt: '2026-12-31T00:00:00Z' }), {
    plan: 'pro',
    plan_state: 'paid',
    plan_ends_at: '2026-12-31T00:00:00Z',
    connect_plan: null,
  });
});

Deno.test('paid with no end date (lifetime) sends null, not a stale date', () => {
  assertEquals(planPropsFromAccess({ state: 'paid', tier: 'pro', expiresAt: null })?.plan_ends_at, null);
  assertEquals(planPropsFromAccess({ state: 'paid', tier: 'pro' })?.plan_ends_at, null);
});

Deno.test('a server trial is Pro, trialing', () => {
  assertEquals(planPropsFromAccess({ state: 'trialing', expiresAt: '2026-12-05T00:00:00Z' }), {
    plan: 'pro',
    plan_state: 'trialing',
    plan_ends_at: '2026-12-05T00:00:00Z',
    connect_plan: null,
  });
});

Deno.test('Pro plus Connect counts as Pro, keeps the Connect plan', () => {
  const p = planPropsFromAccess({ state: 'paid', tier: 'pro', expiresAt: null, connect: true, connectPlan: 'annual' });
  assertEquals(p?.plan, 'pro');
  assertEquals(p?.connect_plan, 'connect_annual');
});

Deno.test('free with an active Connect plan is Connect', () => {
  assertEquals(planPropsFromAccess({ state: 'free', connect: true, connectPlan: 'monthly' }), {
    plan: 'connect',
    plan_state: 'free',
    plan_ends_at: null,
    connect_plan: 'connect_monthly',
  });
});

Deno.test('free is Free, and clears an old end date', () => {
  assertEquals(planPropsFromAccess({ state: 'free', connect: false }), {
    plan: 'free',
    plan_state: 'free',
    plan_ends_at: null,
    connect_plan: null,
  });
});

Deno.test('retired states from an old cached answer read as Free', () => {
  assertEquals(planPropsFromAccess({ state: 'trial_ended' })?.plan, 'free');
  assertEquals(planPropsFromAccess({ state: 'eligible_for_trial' })?.plan_state, 'free');
});

Deno.test('no answer yet, or signed out: send nothing', () => {
  assertEquals(planPropsFromAccess({ state: 'unknown' }), null);
  assertEquals(planPropsFromAccess({ state: 'unauthenticated' }), null);
});

// A cold start paints the last saved answer before the server replies. A saved
// Pro whose end date has passed must not be sent as Pro: send nothing, and let
// the server's answer set the plan.
Deno.test('a saved Pro answer past its end date sends nothing', () => {
  const now = Date.parse('2026-12-10T00:00:00Z');
  assertEquals(planPropsFromAccess({ state: 'paid', expiresAt: '2026-12-01T00:00:00Z' }, now), null);
  assertEquals(planPropsFromAccess({ state: 'trialing', expiresAt: '2026-12-09T23:59:59Z' }, now), null);
  assertEquals(planPropsFromAccess({ state: 'paid', expiresAt: '2026-12-31T00:00:00Z' }, now)?.plan, 'pro');
  assertEquals(planPropsFromAccess({ state: 'paid', expiresAt: null }, now)?.plan, 'pro');
});
