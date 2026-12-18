// deno test --allow-all lib/quickOffer.test.ts
import { assertEquals } from 'jsr:@std/assert';
import { OFFER_NOTICE, offerLine, offerNoticeSeconds, parseTime, QUICK_OFFER_MS, quickOfferLeft, quickPlan, serverNow } from './quickOffer.ts';

const HOUR = 3600_000;

Deno.test('the offer lasts until the end time the server gives, then never again', () => {
  const end = '2026-12-01T10:00:00.000Z';
  const t0 = Date.parse(end) - 24 * HOUR;
  assertEquals(QUICK_OFFER_MS, 24 * HOUR);
  assertEquals(quickOfferLeft(end, t0), QUICK_OFFER_MS);
  assertEquals(quickOfferLeft(end, t0 + 60_000), QUICK_OFFER_MS - 60_000);
  assertEquals(quickOfferLeft(end, t0 + QUICK_OFFER_MS), 0);
  assertEquals(quickOfferLeft(end, t0 + 50 * HOUR), 0);
  // Never more than 24 hours, whatever the reply says.
  assertEquals(quickOfferLeft(end, t0 - HOUR), QUICK_OFFER_MS);
  // No end time (a first visit, no sign-in, server error): no offer.
  assertEquals(quickOfferLeft(null, t0), 0);
  assertEquals(quickOfferLeft('not a date', t0), 0);
});

Deno.test('time comes from the server plus a monotonic clock, never the phone date', () => {
  // The server said 10:05 when the reply came, at monotonic 1000 ms.
  const reply = '2026-11-30T10:05:00.000Z';
  const now = serverNow(reply, 1000, 1000 + 26 * 60_000);
  assertEquals(new Date(now).toISOString(), '2026-11-30T10:31:00.000Z');
  // Ends at 10:30: one minute later the offer is over, whatever the phone's own date says (it is not read at all).
  assertEquals(quickOfferLeft('2026-11-30T10:30:00.000Z', now), 0);
  assertEquals(quickOfferLeft('2026-11-30T10:30:00.000Z', serverNow(reply, 1000, 1000)), 25 * 60_000);
  assertEquals(serverNow('nope', 0, 0), NaN);
});

Deno.test('the line names the hour the offer ends, today or tomorrow, and no countdown', () => {
  const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
  const evening = new Date(2026, 11, 13, 18, 40, 30);
  const end = new Date(evening.getTime() + QUICK_OFFER_MS);
  assertEquals(offerLine(end, evening, hm), 'Welcome back price until 18:40 tomorrow');
  // Left open past midnight, or back the next morning: the same end, now "today".
  assertEquals(offerLine(end, new Date(2026, 11, 14, 0, 0, 5), hm), 'Welcome back price until 18:40 today');
});

Deno.test('the night the clocks change: the right day in the line, and no day skipped by the note', () => {
  const was = Deno.env.get('TZ');
  Deno.env.set('TZ', 'America/New_York');
  try {
    const late = new Date(2026, 2, 7, 23, 30); // the clocks go forward on March 8
    assertEquals(new Date(late.getTime() + QUICK_OFFER_MS).getDate(), 9); // the zone is really on
    const hm = (d: Date) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
    assertEquals(offerLine(new Date(late.getTime() + QUICK_OFFER_MS), late, hm), 'Welcome back price until 0:30 on Monday');
    for (let m = 0; m < 48 * 60; m += 7) {
      const first = new Date(2026, 2, 7, 0, m);
      const at = new Date(first.getTime() + offerNoticeSeconds(0, first)! * 1000);
      const next = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1);
      assertEquals(at.toDateString(), next.toDateString(), `first visit ${first}`);
      if (at.getTime() - first.getTime() < 18 * HOUR) throw new Error(`before the offer can open: ${first}`);
    }
  } finally {
    if (was === undefined) Deno.env.delete('TZ'); else Deno.env.set('TZ', was);
  }
});

Deno.test('the notification comes the next day, in the daytime, after the offer can open', async () => {
  const at = (first: Date, now = first) => {
    const s = offerNoticeSeconds(now.getTime() - first.getTime(), now);
    return s === null ? null : new Date(now.getTime() + s * 1000);
  };
  const day = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);
  assertEquals(at(day(13, 15, 20)), day(14, 15, 20)); // the same hour, the next day
  assertEquals(at(day(13, 23, 50)), day(14, 20)); // not at night
  assertEquals(at(day(13, 2, 0)), day(14, 9)); // not before 9
  // A second visit the same evening does not move it.
  assertEquals(at(day(13, 15, 20), day(13, 21)), day(14, 15, 20));
  // Its time has passed, or the server's times make no sense: none.
  assertEquals(at(day(13, 15, 20), day(14, 16)), null);
  assertEquals(offerNoticeSeconds(NaN, day(13, 12)), null);
  assertEquals(offerNoticeSeconds(-1, day(13, 12)), null);

  // Whatever the hour of the first visit, the server has the offer ready.
  const sql = await Deno.readTextFile(new URL('../supabase/migrations/20261213100000_day2_offer.sql', import.meta.url));
  const opensAfter = Number(sql.match(/interval '(\d+) hours'/)![1]) * HOUR;
  assertEquals(sql.includes(`interval '${QUICK_OFFER_MS / HOUR} hours'`), true); // and it stays as long as the note says
  for (let m = 0; m < 24 * 60; m += 7) {
    const first = day(13, 0, m);
    const notice = at(first)!;
    if (notice.getTime() - first.getTime() < opensAfter) throw new Error(`too soon for a first visit at ${first}`);
    if (notice.getHours() < 9 || notice.getHours() > 20) throw new Error(`at night for ${first}`);
  }
});

Deno.test('the notification says how long the price really stays, and is plain', () => {
  assertEquals(OFFER_NOTICE.body.includes(`${QUICK_OFFER_MS / HOUR} hours`), true);
  assertEquals(/[\u2014!%]/.test(OFFER_NOTICE.title + OFFER_NOTICE.body), false);
});

Deno.test('offer packages map to their plan; a Connect product is never Pro', () => {
  assertEquals(quickPlan({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_monthly_quick' } }), 'monthly');
  assertEquals(quickPlan({ identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'overload_annual_quick' } }), 'annual');
  assertEquals(quickPlan({ identifier: 'quick_annual', packageType: 'CUSTOM', product: { identifier: 'x' } }), 'annual');
  assertEquals(quickPlan({ identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'overload_connect_annual' } }), null);
  assertEquals(quickPlan({ identifier: '$rc_lifetime', packageType: 'LIFETIME', product: { identifier: 'y' } }), null);
  // Play's Connect ids ("overload_connect:monthly") are never Pro either.
  assertEquals(quickPlan({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_connect:monthly' } }), null);
  assertEquals(quickPlan({ identifier: '$rc_annual', packageType: 'ANNUAL', product: { identifier: 'overload_connect_annual:annual' } }), null);
  assertEquals(quickPlan({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_monthly_quick:monthly' } }), 'monthly');
  // Only exact package ids or the store types count, not any id with the word in it.
  // Connect's own offer products, also under a standard package name.
  assertEquals(quickPlan({ identifier: '$rc_monthly', packageType: 'MONTHLY', product: { identifier: 'overload_connect_monthly_quick' } }), 'connect_monthly');
  assertEquals(quickPlan({ identifier: 'connect_annual', packageType: 'CUSTOM', product: { identifier: 'overload_connect_annual_quick:annual' } }), 'connect_annual');
  assertEquals(quickPlan({ identifier: 'not_monthly_really', packageType: 'CUSTOM', product: { identifier: 'z' } }), null);
});

Deno.test('Postgres times with microseconds parse the same on every engine', () => {
  // jsonb_build_object writes timestamptz like this; some engines reject 6 digits.
  assertEquals(parseTime('2026-11-30T12:00:00.123456+00:00'), Date.UTC(2026, 10, 30, 12, 0, 0, 123));
  assertEquals(parseTime('2026-11-30T12:00:00+00:00'), Date.UTC(2026, 10, 30, 12, 0, 0, 0));
  assertEquals(parseTime('2026-11-30T12:00:00.5Z'), Date.UTC(2026, 10, 30, 12, 0, 0, 500));
  assertEquals(parseTime('nope'), NaN);
  assertEquals(serverNow('2026-11-30T12:00:00.999999+00:00', 0, 1), Date.UTC(2026, 10, 30, 12, 0, 0, 999) + 1);
  assertEquals(quickOfferLeft('2026-11-30T12:10:00.000001+00:00', Date.UTC(2026, 10, 30, 12, 0)), 10 * 60_000);
});
