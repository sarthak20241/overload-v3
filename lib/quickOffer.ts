/**
 * The paywall's day 2 offer: lower Pro and Connect prices (their own store products, kept
 * for as long as the buyer stays subscribed) for someone who saw the prices,
 * left, and came back on a later day. It lasts 24 hours from that second
 * visit. Then the regular prices, for good.
 *
 * Until 2026-12-13 the offer ran for 30 minutes on the FIRST visit, with a
 * ticking clock. That rushed people on a page that says "no payment today",
 * and someone who slept on it came back to a higher price.
 *
 * The server decides when it opens and when it ends (day2_offer, migration
 * 20261213100000_day2_offer.sql), so another visit, a reinstall or
 * a new phone never starts it again. That is what makes "until 6:40 PM
 * tomorrow" true. The offer's products live in the RevenueCat offering
 * QUICK_OFFERING_ID; with none set up, the paywall shows the regular prices.
 *
 * One notification tells the person about it (offerNoticeSeconds here,
 * lib/offerNotice.ts for the wiring), only if they agreed to it.
 *
 * Pure (no native module), so lib/quickOffer.test.ts runs it.
 */
import type { PackageLike } from './planKeys.ts';
import { locale, tr } from './i18n.ts';

/** How long it lasts. The server's ends_at decides (an old 30-minute offer
 *  keeps its 30 minutes); this is the most the app ever shows. */
export const QUICK_OFFER_MS = 24 * 60 * 60 * 1000;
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
 *  serverNow), 0 when it is over, never opened, or the time is unknown. */
export function quickOfferLeft(endsAt: string | null | undefined, now: number): number {
  const end = parseTime(endsAt);
  if (!Number.isFinite(end) || !Number.isFinite(now)) return 0;
  return Math.min(QUICK_OFFER_MS, Math.max(0, end - now));
}

/**
 * The one quiet line over the prices: "Welcome back price until 6:40 PM
 * tomorrow". A clock time, not a countdown. Both are the phone's time: the
 * end is worked out once from the server's time left, and only names the
 * moment the way the phone's own clock will. The minute is cut, not rounded,
 * so the line never promises a minute the offer does not have.
 */
export function offerLine(end: Date, now: Date, time: (d: Date) => string = clockTime): string {
  return tr('Welcome back price until {end} {end2}', { end: time(end), end2: dayWord(end, now) });
}

/** "on Monday" is for the one night a year when the clocks go forward and 24
 *  hours reach the day after tomorrow. */
function dayWord(end: Date, now: Date): string {
  if (end.toDateString() === now.toDateString()) return tr('today');
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (end.toDateString() === next.toDateString()) return tr('tomorrow');
  return tr('on {day}', { day: tr(['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][end.getDay()]) });
}

/** "6:40 PM", or "18:40" where the phone counts to 24. */
function clockTime(d: Date): string {
  return d.toLocaleTimeString(locale(), { hour: 'numeric', minute: '2-digit' });
}

// ── The notification ───────────────────────────────────────────────────────

/** Drona never writes at night: 9 in the morning until 8 in the evening. */
const NOTICE_FROM_HOUR = 9;
const NOTICE_UNTIL_HOUR = 20;

/** True whenever it is read: the 24 hours start when the person comes back. */
export const OFFER_NOTICE = {
  title: tr('Your plan is ready when you are'),
  body: tr('I have a lower price for you. It stays for 24 hours after you open the app.'),
} as const;

/**
 * Seconds from now until the notification, or null when its time has passed:
 * the same hour the next day, moved into the daytime (an evening first visit
 * gets 8 PM the next day, one after midnight gets 9 AM the next morning or
 * later). Never sooner than 19 hours after the first visit (20, less the hour
 * lost when the clocks go forward), and the server
 * opens the offer after 18, so it never points at an offer that is not there.
 *
 * `sinceFirstSeenMs` is the server's count; `now` is the phone's clock.
 */
export function offerNoticeSeconds(sinceFirstSeenMs: number, now: Date): number | null {
  if (!Number.isFinite(sinceFirstSeenMs) || sinceFirstSeenMs < 0) return null;
  const at = new Date(now.getTime() - sinceFirstSeenMs);
  at.setDate(at.getDate() + 1); // the next day by the calendar, not 24 hours
  if (at.getHours() < NOTICE_FROM_HOUR) at.setHours(NOTICE_FROM_HOUR, 0, 0, 0);
  else if (at.getHours() >= NOTICE_UNTIL_HOUR) at.setHours(NOTICE_UNTIL_HOUR, 0, 0, 0);
  const seconds = Math.round((at.getTime() - now.getTime()) / 1000);
  return seconds > 60 ? seconds : null;
}

const MONTHLY_IDS = new Set(['$rc_monthly', 'monthly', 'quick_monthly']);
const ANNUAL_IDS = new Set(['$rc_annual', 'annual', 'quick_annual']);

/** The plans the offer sells at a lower price. */
export type QuickPlan = 'monthly' | 'annual' | 'connect_monthly' | 'connect_annual';

/** Connect's own offer products, by store id (Play adds ":base plan"). */
const CONNECT_QUICK: Record<string, QuickPlan> = {
  overload_connect_monthly_quick: 'connect_monthly',
  overload_connect_annual_quick: 'connect_annual',
};

/**
 * Which plan an offer package is. Connect is known by its store product id
 * alone, so it is never sold as Pro, whatever the package is called. A regular
 * Connect product in the offer is an error in the setup: nothing is sold.
 */
export function quickPlan(pkg: PackageLike): QuickPlan | null {
  const id = String(pkg.product?.identifier ?? '').split(':')[0];
  if (id.startsWith('overload_connect')) return CONNECT_QUICK[id] ?? null;
  if (pkg.packageType === 'MONTHLY' || MONTHLY_IDS.has(pkg.identifier)) return 'monthly';
  if (pkg.packageType === 'ANNUAL' || ANNUAL_IDS.has(pkg.identifier)) return 'annual';
  return null;
}
