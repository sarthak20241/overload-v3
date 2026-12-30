// Run with: deno test --allow-all lib/calorieBars.test.ts
//
// The Analytics calorie bars. Users said the old line chart (scaled to the
// period's own highs and lows, no goal) did not help; these pin how each day is
// judged against its own goal and what the summary counts.

import { assertEquals } from 'jsr:@std/assert@1';
import { calorieBars, canStepBack, daysFrom, daysIn, labelEvery, periodFor, rangeFor, statusFor, versusGoal, versusText, weekBars, WEEKS_DAYS } from './calorieBars.ts';

Deno.test('the range is the goal plus or minus 10%', () => {
  assertEquals(rangeFor(1800), { lo: 1620, hi: 1980 });
  assertEquals(rangeFor(0), { lo: 0, hi: 0 });
  assertEquals(rangeFor(Number.NaN), { lo: 0, hi: 0 });
});

Deno.test('a day is under, in or over its range, edges included', () => {
  assertEquals(statusFor(1619, 1800), 'under');
  assertEquals(statusFor(1620, 1800), 'in');
  assertEquals(statusFor(1980, 1800), 'in');
  assertEquals(statusFor(1981, 1800), 'over');
  assertEquals(statusFor(0, 1800), 'none');
});

Deno.test('a logged day with no goal is not called under or over', () => {
  assertEquals(statusFor(1500, 0), 'in');
});

Deno.test('each day is judged against its own goal, so a fuel day has its own range', () => {
  const goal = (d: string) => (d === '2026-10-21' ? 2200 : 1800);
  const { bars } = calorieBars(
    [{ dayIso: '2026-10-20', kcal: 2100 }, { dayIso: '2026-10-21', kcal: 2100 }],
    goal,
    '2026-10-23',
  );
  assertEquals(bars.map((b) => [b.goal, b.status]), [[1800, 'over'], [2200, 'in']]);
});

Deno.test('today is drawn but not counted: half a day under its goal is not a miss', () => {
  const { bars, summary } = calorieBars(
    [{ dayIso: '2026-10-22', kcal: 1800 }, { dayIso: '2026-10-23', kcal: 600 }],
    () => 1800,
    '2026-10-23',
  );
  assertEquals(bars.map((b) => b.today), [false, true]);
  assertEquals(bars[1].status, 'under');
  assertEquals(summary, { logged: 1, inRange: 1, avgKcal: 1800 });
});

Deno.test('days with nothing logged are not counted and do not pull the average down', () => {
  const { summary } = calorieBars(
    [
      { dayIso: '2026-10-19', kcal: 0 },
      { dayIso: '2026-10-20', kcal: 1700 },
      { dayIso: '2026-10-21', kcal: 2300 },
      { dayIso: '2026-10-22', kcal: 1500 },
    ],
    () => 1800,
    '2026-10-23',
  );
  assertEquals(summary, { logged: 3, inRange: 1, avgKcal: 1833 });
});

Deno.test('only today logged: nothing to sum up yet', () => {
  const { summary } = calorieBars([{ dayIso: '2026-10-23', kcal: 900 }], () => 1800, '2026-10-23');
  assertEquals(summary, { logged: 0, inRange: 0, avgKcal: null });
});

Deno.test('a day with no goal is not counted as in range', () => {
  const { summary } = calorieBars(
    [{ dayIso: '2026-10-21', kcal: 2600 }, { dayIso: '2026-10-22', kcal: 1800 }],
    (d) => (d === '2026-10-21' ? 0 : 1800),
    '2026-10-23',
  );
  // 2,600 with no goal says nothing about range: one day judged, and it landed.
  // It was still eaten, so it stays in the average.
  assertEquals(summary, { logged: 1, inRange: 1, avgKcal: 2200 });
});


const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

Deno.test('the current period ends today; each step back is one whole period earlier', () => {
  const today = new Date(2026, 9, 24);
  assertEquals([iso(periodFor(today, 14, 0).start), iso(periodFor(today, 14, 0).end)], ['2026-10-11', '2026-10-24']);
  assertEquals([iso(periodFor(today, 14, 1).start), iso(periodFor(today, 14, 1).end)], ['2026-09-27', '2026-10-10']);
  assertEquals([iso(periodFor(today, 7, 2).start), iso(periodFor(today, 7, 2).end)], ['2026-10-04', '2026-10-10']);
  // Across a month and a year boundary.
  assertEquals(iso(periodFor(new Date(2026, 0, 3), 30, 0).start), '2025-12-05');
});

Deno.test('stepping back stops at about a year', () => {
  assertEquals(canStepBack(30, 0), true);
  assertEquals(canStepBack(30, 10), true);  // 12 periods of 30 reach 359 days back
  assertEquals(canStepBack(30, 11), false); // a 13th would reach 389
  assertEquals(canStepBack(7, 50), true);
  assertEquals(canStepBack(7, 51), false);
});

Deno.test('about seven day labels fit whatever the period', () => {
  assertEquals([labelEvery(7), labelEvery(14), labelEvery(30)], [1, 2, 5]);
});

Deno.test('protein is a minimum: more than the goal is never over, and near it counts', () => {
  assertEquals(statusFor(143, 160, 'atLeast'), 'under');
  assertEquals(statusFor(144, 160, 'atLeast'), 'in');
  assertEquals(statusFor(260, 160, 'atLeast'), 'in');
  assertEquals(statusFor(0, 160, 'atLeast'), 'none');
});

Deno.test('carbs and fat are shown, not judged', () => {
  assertEquals(statusFor(20, 250, 'none'), 'in');
  assertEquals(statusFor(600, 250, 'none'), 'in');
});

Deno.test('the average against the goal uses the same days for both, without today', () => {
  const goal = (d: string) => (d === '2026-10-21' ? 2400 : 1800);
  const { bars } = calorieBars(
    [
      { dayIso: '2026-10-19', kcal: 0 },
      { dayIso: '2026-10-20', kcal: 1700 },
      { dayIso: '2026-10-21', kcal: 2300 },
      { dayIso: '2026-10-22', kcal: 300 },
    ],
    goal,
    '2026-10-22',
  );
  assertEquals(versusGoal(bars), { avgGoal: 2100, diff: -100 });
  assertEquals(versusGoal([]), null);
});

Deno.test('the words for the gap to the goal', () => {
  assertEquals(versusText(-158, 2100), '158 under goal');
  assertEquals(versusText(1200, 2100), '1,200 over goal');
  assertEquals(versusText(-30, 2100), 'On goal');
  assertEquals(versusText(-22, 160, 'g'), '22g under goal');
  assertEquals(versusText(0, 0), '');
});

Deno.test('3 months is 13 whole weeks from Monday, the last one up to today', () => {
  const thursday = new Date(2026, 11, 24);
  const now = periodFor(thursday, WEEKS_DAYS, 0);
  assertEquals([iso(now.start), iso(now.end), daysIn(now)], ['2026-09-28', '2026-12-24', 88]);
  // The period before ends on the Sunday before that, and is full.
  const before = periodFor(thursday, WEEKS_DAYS, 1);
  assertEquals([iso(before.start), iso(before.end), daysIn(before)], ['2026-06-29', '2026-09-27', 91]);
  // On a Sunday the week is still this one; on a Monday a new one starts.
  assertEquals(iso(periodFor(new Date(2026, 11, 27), WEEKS_DAYS, 0).start), '2026-09-28');
  assertEquals(iso(periodFor(new Date(2026, 11, 28), WEEKS_DAYS, 0).start), '2026-10-05');
  assertEquals(daysIn(periodFor(new Date(2026, 11, 28), WEEKS_DAYS, 0)), 85);
});

Deno.test('a week is its average finished logged day against the average goal of all its days', () => {
  // Monday Dec 14 to Wednesday Dec 23, which is today. Saturday is a fuel day.
  const goal = (d: string) => (new Date(`${d}T12:00:00`).getDay() === 6 ? 2800 : 2100);
  const kcal = [2000, 0, 2200, 2100, 0, 2700, 2000, /* this week */ 1500, 1700, 400];
  const days = kcal.map((k, i) => ({ dayIso: `2026-12-${14 + i}`, kcal: k }));
  const { bars } = calorieBars(days, goal, '2026-12-23');
  const weeks = weekBars(bars, goal);
  assertEquals(
    weeks.map((w) => [w.dayIso, w.kcal, w.goal, w.status, w.logged, w.days, w.today]),
    [
      ['2026-12-14', 2200, 2200, 'in', 5, 7, false],
      // Today's 400 so far does not pull the week down.
      ['2026-12-21', 1600, 2200, 'under', 2, 2, true],
    ],
  );
});

Deno.test('a week with nothing logged, or with only today, has no bar', () => {
  const { bars } = calorieBars(
    [...Array(7)].map((_, i) => ({ dayIso: `2026-12-${14 + i}`, kcal: 0 })).concat([{ dayIso: '2026-12-21', kcal: 900 }]),
    () => 2000, '2026-12-21',
  );
  assertEquals(weekBars(bars, () => 2000).map((w) => [w.status, w.logged, w.days]), [['none', 0, 7], ['none', 0, 0]]);
});

Deno.test('every short period is cut from the 3 months already read; a day outside is a miss, never a gap', () => {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  // A Monday and a Sunday: the long period is at its shortest and its longest.
  for (const today of [new Date(2026, 11, 28), new Date(2027, 0, 3)]) {
    const long = periodFor(today, WEEKS_DAYS, 0);
    const held = Array.from({ length: daysIn(long) }, (_, i) => ({
      dayIso: iso(new Date(long.start.getFullYear(), long.start.getMonth(), long.start.getDate() + i)),
    }));
    for (const days of [7, 14, 30, WEEKS_DAYS]) {
      const span = periodFor(today, days, 0);
      const cut = daysFrom(held, iso(span.start), daysIn(span));
      assertEquals(cut?.length, daysIn(span));
      assertEquals(cut?.at(-1)?.dayIso, iso(today));
    }
    const before = periodFor(today, WEEKS_DAYS, 1);
    assertEquals(daysFrom(held, iso(before.start), daysIn(before)), null);
    // Kept days that end yesterday do not pass for days up to today.
    const week = periodFor(today, 7, 0);
    assertEquals(daysFrom(held.slice(0, -1), iso(week.start), 7), null);
  }
  assertEquals(daysFrom(null, '2026-12-28', 7), null);
});
