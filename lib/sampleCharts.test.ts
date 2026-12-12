import { assert, assertEquals } from 'jsr:@std/assert';
import { calorieBars } from './calorieBars.ts';
import { sampleCalorieDays, sampleWeight, sectionView } from './sampleCharts.ts';

Deno.test('an example shows only after a finished read found nothing', () => {
  assertEquals(sectionView(0, 'done'), 'example');
  assertEquals(sectionView(0, 'reading'), 'wait');
  assertEquals(sectionView(0, 'failed'), 'failed');
  // Real data always wins, whatever the read is doing.
  for (const r of ['reading', 'done', 'failed'] as const) assertEquals(sectionView(3, r), 'data');
});

Deno.test('the example weight goes the way the goal goes', () => {
  const change = (v: number[]) => v[v.length - 1] - v[0];
  assert(change(sampleWeight('lose')) < 0);
  assert(change(sampleWeight('gain')) > 0);
  assert(Math.abs(change(sampleWeight('hold'))) < 0.5);
  assert(change(sampleWeight(null)) < 0);
});

Deno.test('the example calorie days end today and show every kind of bar', () => {
  // Across a month end, with a different goal on one day (a fuel day).
  const today = new Date(2026, 2, 5);
  const s = sampleCalorieDays(today, (iso) => (iso === '2026-02-25' ? 2600 : 1800));
  assertEquals(s.days.length, 14);
  assertEquals(s.days[0].dayIso, '2026-02-20');
  assertEquals(s.days[13].dayIso, '2026-03-05');
  const { bars } = calorieBars(s.days, s.goal, '');
  assertEquals(new Set(bars.map((b) => b.status)), new Set(['in', 'under', 'over']));
});

Deno.test('no calorie goal yet: the example still has a range', () => {
  const s = sampleCalorieDays(new Date(2026, 11, 12), () => 0);
  assertEquals(s.goal('2026-12-12'), 2000);
  assert(s.days.every((d) => d.kcal > 1000));
});
