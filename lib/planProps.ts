/**
 * The plan PostHog keeps on the person, read from the coach access answer
 * (`get_coach_access_status`, via hooks/useCoachAccess).
 *
 * Why not the older person props: `has_active_entitlement` comes from
 * RevenueCat only, so Pro given by hand, by a referral or by an offer code is
 * missing; `tier` is `user_profiles.tier` with no expiry check, so a lapsed
 * Pro still reads as Pro. The access RPC checks both, so it is the real plan.
 *
 * Pure (no React Native imports) so lib/planProps.test.ts runs under Deno.
 */

/** The fields of CoachAccess this reads. Structural, to keep this file pure. */
export interface PlanAccessInput {
  state: string;
  tier?: string;
  expiresAt?: string | null;
  connect?: boolean;
  connectPlan?: 'monthly' | 'annual' | 'lifetime';
}

export type Plan = 'pro' | 'connect' | 'free';
export type PlanState = 'paid' | 'trialing' | 'free';

export interface PlanProps {
  [key: string]: string | null;
  /** Pro beats Connect: Pro has everything Connect has. */
  plan: Plan;
  plan_state: PlanState;
  /** End of the Pro period. null = no end (lifetime) or not Pro. Sent as null,
   *  never left out, so a lapsed Pro does not keep its old date. */
  plan_ends_at: string | null;
  connect_plan: 'monthly' | 'annual' | 'lifetime' | null;
}

/** null = nothing known yet (or signed out): send nothing. */
export function planPropsFromAccess(access: PlanAccessInput): PlanProps | null {
  const connectPlan = access.connect ? access.connectPlan ?? null : null;
  if (access.state === 'paid' || access.state === 'trialing') {
    return {
      plan: 'pro',
      plan_state: access.state === 'paid' ? 'paid' : 'trialing',
      plan_ends_at: access.expiresAt ?? null,
      connect_plan: connectPlan,
    };
  }
  // 'free', plus the retired 'trial_ended' / 'eligible_for_trial' an old
  // cached answer can still carry for one render.
  if (access.state === 'free' || access.state === 'trial_ended' || access.state === 'eligible_for_trial') {
    return {
      plan: access.connect ? 'connect' : 'free',
      plan_state: 'free',
      plan_ends_at: null,
      connect_plan: connectPlan,
    };
  }
  return null;
}
