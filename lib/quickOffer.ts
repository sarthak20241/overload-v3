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

/**
 * An ISO time from Postgres ("2026-11-30T12:00:00.123456+00:00") as epoch
 * ms. The fraction is cut to milliseconds first: not every JS engine reads
 * six digits, and a NaN here would silently hide the offer. NaN when unreadable.
 */
export function parseTime(iso: string | null | undefined): number {
  if (!iso) return NaN;
  return Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
}

/**
 * The server's time now: its time at the reply plus the monotonic time
 * passed since (`performance.now()`), so the phone's date setting is never
 * read. NaN when the reply had no time.
 */
export function serverNow(serverNowAtReply: string | null | undefined, monoAtReply: number, monoNow: number): number {
  const t = parseTime(serverNowAtReply);
  return Number.isFinite(t) ? t + Math.max(0, monoNow - monoAtReply) : NaN;
}

/** Milliseconds left of the offer at `now` (the server's time, from
 *  serverNow), 0 when it is over, never started, or the time is unknown. */
export function quickOfferLeft(startedAt: string | null | undefined, now: number): number {
  const start = parseTime(startedAt);
  if (!Number.isFinite(start) || !Number.isFinite(now)) return 0;
  return Math.min(QUICK_OFFER_MS, Math.max(0, start + QUICK_OFFER_MS - now));
}

/** "29:41". Rounded up, so the last second shows 0:01, not 0:00. */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const MONTHLY_IDS = new Set(['$rc_monthly', 'monthly', 'quick_monthly']);
const ANNUAL_IDS = new Set(['$rc_annual', 'annual', 'quick_annual']);

/** Which Pro period an offer package is. A Connect product is never sold here. */
export function quickPeriod(pkg: PackageLike): 'monthly' | 'annual' | null {
  // Apple "overload_connect_monthly", Play "overload_connect:monthly" or
  // "overload_connect_annual:annual": the id before ":" starts with it.
  if (String(pkg.product?.identifier ?? '').split(':')[0].startsWith('overload_connect')) return null;
  if (pkg.packageType === 'MONTHLY' || MONTHLY_IDS.has(pkg.identifier)) return 'monthly';
  if (pkg.packageType === 'ANNUAL' || ANNUAL_IDS.has(pkg.identifier)) return 'annual';
  return null;
}
