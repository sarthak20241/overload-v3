/**
 * One source of truth for what a `user_profiles.tier` value means.
 *
 * The list is NOT free-form. It mirrors the CHECK constraint on
 * user_profiles.tier, verified against production:
 *
 *   free | monthly | annual | founding_lifetime | appsumo_lifetime
 *
 * `founding_annual` existed in migration 0028 and was DROPPED by 0030. Code
 * that still switches on it is dead, and code that treats founding_lifetime as
 * the only lifetime tier silently mishandles appsumo_lifetime — an AppSumo
 * buyer was being offered a "Manage or cancel in the App Store" link for a
 * purchase that never went through a store. Both bugs existed in two screens
 * before this file, which is why the logic lives here now.
 */
import { tr } from './i18n.ts';
export type Tier =
  | 'free'
  | 'monthly'
  | 'annual'
  | 'founding_lifetime'
  | 'appsumo_lifetime';

/** Tiers bought once, with nothing to renew and nothing to cancel. */
const LIFETIME_TIERS = new Set<string>(['founding_lifetime', 'appsumo_lifetime']);

/**
 * True for a one-time purchase. Such a tier never appears under the store's
 * subscription management, so the UI must not offer to manage or cancel it.
 */
export function isLifetimeTier(tier: string | null | undefined): boolean {
  return !!tier && LIFETIME_TIERS.has(tier);
}

/** Tiers whose money went through the App Store or Play at some point. */
const STORE_TIERS = new Set<string>(['monthly', 'annual', 'founding_lifetime']);

/**
 * True when the store is the right place to send someone to manage or cancel.
 *
 * Two exclusions, and BOTH are inside this function on purpose:
 *   - appsumo_lifetime was redeemed with a code, so neither store has ever
 *     seen it.
 *   - founding_lifetime WAS bought in the App Store, but it is a
 *     non-consumable: it never appears under Manage Subscriptions and there is
 *     nothing to renew or cancel.
 *
 * The lifetime check used to sit at the call site as `&& !isLifetimeTier(...)`,
 * which is exactly the "logic spread across two places, only one of them
 * remembers" shape this module was created to remove. A second caller would
 * have reintroduced the bug for founding_lifetime.
 */
export function isStorePurchase(tier: string | null | undefined): boolean {
  return !!tier && STORE_TIERS.has(tier) && !isLifetimeTier(tier);
}

/** Human label for a tier. Falls back to "Active" for anything unrecognized. */
export function tierLabel(tier: string | null | undefined): string {
  switch (tier) {
    case 'monthly': return tr('Monthly');
    case 'annual': return tr('Annual');
    case 'founding_lifetime': return tr('Founding Lifetime');
    case 'appsumo_lifetime': return tr('AppSumo Lifetime');
    default: return tr('Active');
  }
}

/**
 * What Pro gives you, shared by the profile card and the plan page so the two
 * cannot drift.
 *
 * Kept apart from the paywall's own list (app/upgrade.tsx PRO_PATH): that
 * one sells to someone deciding, these two surfaces confirm it to someone who
 * already paid. Nothing enforces parity with the paywall, so if the offer
 * changes, both need editing.
 */
export const PLAN_BENEFITS = [
  tr('Unlimited coach chat'),
  tr('Unlimited AI food logs'),
  tr('Personalized plans, rewritten every week'),
];

/**
 * "7 days left" for a server trial. days_left comes from the server as a float
 * (epoch / 86400), so it is rounded up to whole days here.
 */
export function trialDaysLeftLabel(daysLeft: number | null | undefined): string {
  if (typeof daysLeft !== 'number' || !Number.isFinite(daysLeft)) return tr('… days left');
  const n = Math.max(0, Math.ceil(daysLeft));
  return (n === 1 ? tr('{n} day left', { n }) : tr('{n} days left', { n }));
}
