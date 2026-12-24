// deno test --allow-all --unstable-sloppy-imports lib/weightTrend.test.ts
import { assertEquals, assertAlmostEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import {
  weightTrend, goalDirection, paceTone, dayIndex, msToNextLocalDay,
  inPeriod, periodChange, goalDay, dayNumberLabel, valueTicks, dateTicks,
} from './weightTrend.ts';

// Local noon on a given day, so the day never slips in any time zone.
const d = (y: number, m: number, day: number, h = 12) => new Date(y, m - 1, day, h).toISOString();

Deno.test('one reading per day: the last weigh-in of a day wins', () => {
  const t = weightTrend([
    { date: d(2026, 12, 1, 7), value: 80 },
    { date: d(2026, 12, 1, 21), value: 81 },
    { date: d(2026, 12, 2), value: 79.5 },
  ]);
  assertEquals(t.points.map((p) => p.value), [81, 79.5]);
});

Deno.test('points sit on real days: a gap of 10 days is 10 days wide', () => {
  const t = weightTrend([
    { date: d(2026, 11, 1), value: 80 },
    { date: d(2026, 11, 2), value: 80 },
    { date: d(2026, 11, 12), value: 79 },
  ]);
  assertEquals(t.points[1].day - t.points[0].day, 1);
  assertEquals(t.points[2].day - t.points[1].day, 10);
});

Deno.test('the 7-day average smooths one salty day', () => {
  // Six days at 80, then one spike to 82.
  const entries = [1, 2, 3, 4, 5, 6].map((day) => ({ date: d(2026, 11, day), value: 80 }));
  entries.push({ date: d(2026, 11, 7), value: 82 });
  const t = weightTrend(entries);
  const last = t.points[t.points.length - 1];
  assertEquals(last.value, 82);
  assertAlmostEquals(last.avg, 80 + 2 / 7, 1e-9);
});

Deno.test('the average looks back 7 days only', () => {
  const t = weightTrend([
    { date: d(2026, 11, 1), value: 90 },
    { date: d(2026, 11, 20), value: 80 },
  ]);
  assertEquals(t.points[1].avg, 80); // the reading 19 days ago is not in the window
});

Deno.test('weekly pace: a steady 0.1 a day is -0.7 a week', () => {
  const entries = Array.from({ length: 21 }, (_, i) => ({ date: d(2026, 11, 1 + i), value: 85 - 0.1 * i }));
  const t = weightTrend(entries);
  assertAlmostEquals(t.weeklyRate!, -0.7, 1e-6);
});

Deno.test('weekly pace needs a week of readings', () => {
  const t = weightTrend([
    { date: d(2026, 11, 1), value: 80 },
    { date: d(2026, 11, 3), value: 79 },
    { date: d(2026, 11, 5), value: 78 },
  ]);
  assertEquals(t.weeklyRate, null);
});

Deno.test('weekly pace reads the last 4 weeks, not the whole history', () => {
  // Down 1 a day for 10 days long ago, then flat for 30 days.
  const entries = [
    ...Array.from({ length: 10 }, (_, i) => ({ date: d(2026, 9, 1 + i), value: 90 - i })),
    ...Array.from({ length: 30 }, (_, i) => ({ date: d(2026, 11, 1 + i), value: 80 })),
  ];
  assertAlmostEquals(weightTrend(entries).weeklyRate!, 0, 1e-9);
});

Deno.test('no readings: nothing to show', () => {
  const t = weightTrend([]);
  assertEquals(t.points, []);
  assertEquals(t.latestAvg, null);
  assertEquals(t.weeklyRate, null);
});

Deno.test('goal direction: below the average is lose, above is gain, near is hold', () => {
  assertEquals(goalDirection(75, 80, 'kg'), 'lose');
  assertEquals(goalDirection(85, 80, 'kg'), 'gain');
  assertEquals(goalDirection(80.3, 80, 'kg'), 'hold');
  // 0.8 lbs is near in lbs, not 0.8 kg
  assertEquals(goalDirection(176.8, 176, 'lbs'), 'hold');
  assertEquals(goalDirection(null, 80, 'kg'), null);
  assertEquals(goalDirection(75, null, 'kg'), null);
});

Deno.test('pace color follows the goal: a gain is good when gaining', () => {
  assertEquals(paceTone(-0.4, 'lose', 'kg'), 'good');
  assertEquals(paceTone(0.4, 'lose', 'kg'), 'bad');
  assertEquals(paceTone(0.3, 'gain', 'kg'), 'good');
  assertEquals(paceTone(-0.3, 'gain', 'kg'), 'bad');
});

Deno.test('pace color: no goal, a tiny pace, or a hold that stays put is never red', () => {
  assertEquals(paceTone(0.8, null, 'kg'), 'neutral');
  assertEquals(paceTone(0.02, 'lose', 'kg'), 'neutral');
  assertEquals(paceTone(0.1, 'hold', 'kg'), 'good');
  assertEquals(paceTone(0.6, 'hold', 'kg'), 'bad');
  assertEquals(paceTone(null, 'lose', 'kg'), 'neutral');
});

Deno.test('dayIndex counts calendar days, across a DST change', () => {
  // US DST ended 2026-11-01; the day count still steps by 1.
  assertEquals(dayIndex(d(2026, 11, 2)) - dayIndex(d(2026, 11, 1)), 1);
  assertEquals(dayIndex(d(2026, 3, 9)) - dayIndex(d(2026, 3, 8)), 1);
});

// ─── Period picker ────────────────────────────────────────────────────────────

const hundredDays = Array.from({ length: 100 }, (_, i) => ({ date: d(2026, 9, 1 + i), value: 90 - 0.05 * i }));
const today = dayIndex(d(2026, 12, 9)); // the day of the last reading (Sep 1 + 99 days)

Deno.test('period: 1M keeps the last 30 days counted back from today', () => {
  const t = weightTrend(hundredDays);
  const pts = inPeriod(t.points, '1M', today);
  assertEquals(pts.length, 30); // Nov 10 .. Dec 9
  assertEquals(pts[0].day, today - 29);
});

Deno.test('period: ALL keeps everything, and 1Y keeps 100 days of a 100-day history', () => {
  const t = weightTrend(hundredDays);
  assertEquals(inPeriod(t.points, 'ALL', today).length, 100);
  assertEquals(inPeriod(t.points, '1Y', today).length, 100);
});

Deno.test('period: the average at the start of a period still uses the days before it', () => {
  const t = weightTrend(hundredDays);
  const pts = inPeriod(t.points, '1M', today);
  const full = t.points.find((p) => p.day === pts[0].day)!;
  assertEquals(pts[0].avg, full.avg); // not restarted at the period edge
});

Deno.test('period: no weigh-ins in the period gives an empty list, not old ones', () => {
  // Two readings in September; it is now December.
  const t = weightTrend([{ date: d(2026, 9, 18), value: 59 }, { date: d(2026, 9, 20), value: 58.6 }]);
  assertEquals(inPeriod(t.points, '1M', dayIndex(d(2026, 12, 8))), []);
  assertEquals(inPeriod(t.points, '3M', dayIndex(d(2026, 12, 8))).length, 2);
});

Deno.test('period change: last average minus first average in the period, null under 2 days', () => {
  const t = weightTrend(hundredDays);
  const pts = inPeriod(t.points, '1M', today);
  assertAlmostEquals(periodChange(pts)!, pts[pts.length - 1].avg - pts[0].avg, 1e-9);
  assertEquals(periodChange(pts.slice(0, 1)), null);
  assertEquals(periodChange([]), null);
});

// ─── Time zones, the hold band, labels, midnight ─────────────────────────────
// Run this file under a zone west of UTC too:
//   TZ=America/Los_Angeles deno test --allow-all --unstable-sloppy-imports lib/weightTrend.test.ts

Deno.test('a date-only day stored as UTC midnight stays on its own day in every zone', () => {
  // legacyDayOf's rule (lib/bodyLog.ts): "2026-09-10T00:00:00.000Z" means Sep 10.
  assertEquals(dayIndex('2026-09-10T00:00:00.000Z'), dayIndex(d(2026, 9, 10)));
  assertEquals(dayIndex('2026-09-10T00:00:00Z'), dayIndex(d(2026, 9, 10)));
  const t = weightTrend([
    { date: '2026-09-10T00:00:00.000Z', value: 80 },
    { date: d(2026, 9, 9, 20), value: 81 },
  ]);
  assertEquals(t.points.length, 2); // two days, not collapsed into one
});

Deno.test('near the goal, moving toward it is good, not red', () => {
  // 0.4 kg above a lose goal (inside the hold band), still losing 0.4 kg a week.
  assertEquals(paceTone(-0.4, 'hold', 'kg', 52 - 52.4), 'good');
  // Moving away fast inside the band is still off.
  assertEquals(paceTone(0.6, 'hold', 'kg', 52 - 52.4), 'bad');
  // Staying put is good.
  assertEquals(paceTone(0.1, 'hold', 'kg', 52 - 52.4), 'good');
});

Deno.test('a date-only day keeps its own label in every zone', () => {
  // Run under TZ=America/Los_Angeles too: new Date(iso) there reads Sep 9.
  assertEquals(dayNumberLabel(dayIndex('2026-09-10T00:00:00.000Z')), 'Sep 10');
  assertEquals(dayNumberLabel(dayIndex(d(2026, 9, 10))), 'Sep 10');
});

Deno.test('the card wakes at the next local midnight, not 24 h later', () => {
  const now = new Date(2026, 11, 8, 23, 59, 30);
  assertEquals(msToNextLocalDay(now), 30_000);
  assertEquals(msToNextLocalDay(new Date(2026, 11, 8, 0, 0, 0)), new Date(2026, 11, 9).getTime() - new Date(2026, 11, 8).getTime());
});

const D = (iso: string) => dayIndex(`${iso}T00:00:00.000Z`);

Deno.test('goal date: the pace carried on to the goal', () => {
  const today = D('2026-12-24');
  assertEquals(goalDay(-3.5, -0.5, today, 'kg'), today + 49);
  assertEquals(dayNumberLabel(today + 49), 'Feb 11');
  assertEquals(goalDay(3, 0.5, today, 'kg'), today + 42); // a gain works the same
});

Deno.test('goal date: none when moving away, standing still, there already, or over a year off', () => {
  const today = D('2026-12-24');
  assertEquals(goalDay(-3.5, 0.5, today, 'kg'), null);
  assertEquals(goalDay(-3.5, -0.01, today, 'kg'), null);
  assertEquals(goalDay(-0.3, -0.5, today, 'kg'), null);
  assertEquals(goalDay(-30, -0.1, today, 'kg'), null);
  assertEquals(goalDay(null, -0.5, today, 'kg'), null);
  assertEquals(goalDay(-3.5, null, today, 'kg'), null);
});

Deno.test('scale: round values inside the range, a round step apart', () => {
  assertEquals(valueTicks(77.1, 80.4), [78, 79, 80]);
  assertEquals(valueTicks(171.2, 186.9), [175, 180, 185]);
  assertEquals(valueTicks(77.6, 80), [78, 79, 80]);
  assertEquals(valueTicks(5, 5), []);
});

Deno.test('dates under the chart: days for a short span, months for a long one, five at most', () => {
  const last = D('2026-12-24');
  assertEquals(dateTicks(last - 30, last).map((t) => t.label), ['Nov 24', 'Dec 4', 'Dec 14', 'Dec 24']);
  assertEquals(dateTicks(last - 90, last).map((t) => t.label), ['Oct', 'Nov', 'Dec']);
  assertEquals(dateTicks(last - 700, last).length <= 5, true);
  assertEquals(dateTicks(last - 700, last).at(-1)?.label, 'Dec ’26');
  assertEquals(dateTicks(last, last), []);
});
