/**
 * The paywall's 30-minute offer: lower Pro prices (their own store products,
 * kept for as long as the buyer stays subscribed) for 30 minutes from the
 * first time an account sees the paywall. Then the regular prices, for good.
 *
 * The start time comes from the server (start_quick_offer, migration
 * 20261130120000_quick_offer.sql), so a second visit, a reinstall or a new
 * phone never starts it again. That is what makes "after 30 minutes the price
 * goes back" true. The offer's products live in the RevenueCat offering
 * QUICK_OFFERING_ID; with none set up, the paywall shows the regular prices.
 *
 * Pure (no native module), so lib/quickOffer.test.ts runs it.
 */
import type { PackageLike } from './planKeys.ts';

export const QUICK_OFFER_MS = 30 * 60 * 1000;
/** The RevenueCat offering that holds the offer's monthly and yearly. */
export const QUICK_OFFERING_ID = 'quick_offer';

/** Milliseconds left of the offer, 0 when it is over or never started. Never
 *  more than 30 minutes, even with a phone clock behind the server's. */
export function quickOfferLeft(startedAt: string | null | undefined, now: number): number {
  const start = startedAt ? Date.parse(startedAt) : NaN;
  if (!Number.isFinite(start)) return 0;
  return Math.min(QUICK_OFFER_MS, Math.max(0, start + QUICK_OFFER_MS - now));
}

/** "29:41". Rounded up, so the last second shows 0:01, not 0:00. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Which Pro period an offer package is. A Connect product is never sold here. */
export function quickPeriod(pkg: PackageLike): 'monthly' | 'annual' | null {
  if (String(pkg.product?.identifier ?? '').startsWith('overload_connect_')) return null;
  const id = pkg.identifier.toLowerCase();
  if (pkg.packageType === 'MONTHLY' || id.includes('monthly')) return 'monthly';
  if (pkg.packageType === 'ANNUAL' || id.includes('annual')) return 'annual';
  return null;
}
