// deno test --allow-all lib/quickOffer.test.ts
import { assertEquals } from 'jsr:@std/assert';
import { countdown, parseTime, QUICK_OFFER_MS, quickOfferLeft, quickPeriod, serverNow } from './quickOffer.ts';

Deno.test('the offer lasts 30 minutes from the server start time, then never again', () => {
  const start = '2026-11-30T10:00:00.000Z';
  const t0 = Date.parse(start);
  assertEquals(QUICK_OFFER_MS, 30 * 60 * 1000);
  assertEquals(quickOfferLeft(start, t0), QUICK_OFFER_MS);
  assertEquals(quickOfferLeft(start, t0 + 60_000), QUICK_OFFER_MS - 60_000);
  assertEquals(quickOfferLeft(start, t0 + QUICK_OFFER_MS), 0);
  assertEquals(quickOfferLeft(start, t0 + 5 * 3600_000), 0);
  // No start time (no sign-in, server error): no offer.
  assertEquals(quickOfferLeft(null, t0), 0);
  assertEquals(quickOfferLeft('not a date', t0), 0);
});

Deno.test('time comes from the server plus a monotonic clock, never the phone date', () => {
  // The server said 10:05 when the reply came, at monotonic 1000 ms.
  const reply = '2026-11-30T10:05:00.000Z';
  const now = serverNow(reply, 1000, 1000 + 26 * 60_000);
  assertEquals(new Date(now).toISOString(), '2026-11-30T10:31:00.000Z');
  // Started at 10:00: one minute after 10:30 the offer is over, whatever the
  // phone's own date says (it is not read at all).
  assertEquals(quickOfferLeft('2026-11-30T10:00:00.000Z', now), 0);
  assertEquals(quickOfferLeft('2026-11-30T10:00:00.000Z', serverNow(reply, 1000, 1000)), 25 * 60_000);
  assertEquals(serverNow('nope', 0, 0), NaN);
});

Deno.test('countdown reads as minutes and seconds', () => {
  assertEquals(countdown(QUICK_OFFER_MS), '30:00');
  assertEquals(countdown(29 * 60_000 + 41_000), '29:41');
  assertEquals(countdown(9_500), '0:10');
  assertEquals(countdown(0), '0:00');
});

Deno.test('offer packages map to Pro monthly or yearly; a Connect product never does', () => {
  assertEquals(quickPeriod({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_monthly_quick' } }), 'monthly');
  assertEquals(quickPeriod({ identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'overload_annual_quick' } }), 'annual');
  assertEquals(quickPeriod({ identifier: 'quick_annual', packageType: 'CUSTOM', product: { identifier: 'x' } }), 'annual');
  assertEquals(quickPeriod({ identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'overload_connect_annual' } }), null);
  assertEquals(quickPeriod({ identifier: '$rc_lifetime', packageType: 'LIFETIME', product: { identifier: 'y' } }), null);
  // Play's Connect ids ("overload_connect:monthly") are never Pro either.
  assertEquals(quickPeriod({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_connect:monthly' } }), null);
  assertEquals(quickPeriod({ identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'overload_connect_annual:annual' } }), null);
  assertEquals(quickPeriod({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_monthly_quick:monthly' } }), 'monthly');
  // Only exact package ids or the store types count, not any id with the word in it.
  assertEquals(quickPeriod({ identifier: 'not_monthly_really', packageType: 'CUSTOM', product: { identifier: 'z' } }), null);
});

Deno.test('Postgres times with microseconds parse the same on every engine', () => {
  // jsonb_build_object writes timestamptz like this; some engines reject 6 digits.
  assertEquals(parseTime('2026-11-30T12:00:00.123456+00:00'), Date.UTC(2026, 10, 30, 12, 0, 0, 123));
  assertEquals(parseTime('2026-11-30T12:00:00+00:00'), Date.UTC(2026, 10, 30, 12, 0, 0, 0));
  assertEquals(parseTime('2026-11-30T12:00:00.5Z'), Date.UTC(2026, 10, 30, 12, 0, 0, 500));
  assertEquals(parseTime('nope'), NaN);
  assertEquals(serverNow('2026-11-30T12:00:00.999999+00:00', 0, 1), Date.UTC(2026, 10, 30, 12, 0, 0, 999) + 1);
  assertEquals(quickOfferLeft('2026-11-30T12:00:00.000001+00:00', Date.UTC(2026, 10, 30, 12, 10)), 20 * 60_000);
});
