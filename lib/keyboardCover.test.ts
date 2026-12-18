import { assertEquals } from 'jsr:@std/assert';
import { coverHeight } from './keyboardCover.ts';

Deno.test('Android: the nav bar RN leaves out is added back', () => {
  // Gesture nav (~24 dp) and three-button nav (~48 dp).
  assertEquals(coverHeight(300, 'android', 24), 324);
  assertEquals(coverHeight(300, 'android', 48), 348);
});

Deno.test('iOS keeps the reported height', () => {
  assertEquals(coverHeight(336, 'ios', 34), 336);
});

Deno.test('a closed keyboard covers nothing, whatever the nav bar', () => {
  assertEquals(coverHeight(0, 'android', 48), 0);
  assertEquals(coverHeight(NaN, 'android', 48), 0);
  assertEquals(coverHeight(-5, 'android', 48), 0);
});

Deno.test('no nav bar inset known: the reported height alone', () => {
  assertEquals(coverHeight(300, 'android', 0), 300);
  assertEquals(coverHeight(300, 'android', NaN), 300);
});
