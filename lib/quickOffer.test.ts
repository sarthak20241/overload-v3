// deno test --allow-all lib/quickOffer.test.ts
import { assertEquals } from 'jsr:@std/assert';
import { countdown, QUICK_OFFER_MS, quickOfferLeft, quickPeriod } from './quickOffer.ts';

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
  // A phone clock behind the server never makes it longer than 30 minutes.
  assertEquals(quickOfferLeft(start, t0 - 10 * 60_000), QUICK_OFFER_MS);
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
});
