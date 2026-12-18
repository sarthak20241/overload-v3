// deno test --allow-all lib/iconScale.test.ts
import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { ICON_SCALE, iconStrokePx, snapIconSize } from './iconScale.ts';

Deno.test('a size on the scale stays as it is', () => {
  for (const s of ICON_SCALE) assertEquals(snapIconSize(s), s);
});

Deno.test('an odd size goes up to the next step, so 13 and 14 draw the same', () => {
  assertEquals([9, 11, 13, 15, 17].map(snapIconSize), [10, 12, 14, 16, 18]);
  assertEquals([22, 26].map(snapIconSize), [24, 28]);
});

Deno.test('a size outside the scale lands on its end', () => {
  assertEquals(snapIconSize(7), 10);
  assertEquals(snapIconSize(200), 40);
});

Deno.test('the line never goes under 1.25 px or over 2 px', () => {
  assertEquals(iconStrokePx(10), 1.25);
  assertEquals(iconStrokePx(12), 1.25);
  assertEquals(iconStrokePx(18), 1.5);
  assertEquals(iconStrokePx(24), 2);
  assertEquals(iconStrokePx(40), 2);
});
