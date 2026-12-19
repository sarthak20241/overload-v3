import { assertEquals } from 'jsr:@std/assert';
import { bodyHeld, HERO_SETTLE_MS, HERO_TOP_SLACK, HERO_TOUCH_MS } from './heroScroll.ts';

Deno.test('the body turns only while the page rests at its top', () => {
  assertEquals(bodyHeld(0, false), false);
  assertEquals(bodyHeld(HERO_TOP_SLACK, false), false);
});

Deno.test('the body stands still during a scroll, also at the top', () => {
  assertEquals(bodyHeld(0, true), true);
  assertEquals(bodyHeld(-40, true), true);
});

Deno.test('the body stands still while the sheet is up, also at rest', () => {
  assertEquals(bodyHeld(HERO_TOP_SLACK + 1, false), true);
  assertEquals(bodyHeld(600, false), true);
});

Deno.test('a refresh pull does not hold the body once the finger is off', () => {
  assertEquals(bodyHeld(-60, false), false);
});

Deno.test('a touch holds the body longer than a scroll step does', () => {
  // Android starts a scroll only after the finger moved some pixels. A slow
  // finger needs more than one scroll step's time for that.
  assertEquals(HERO_TOUCH_MS >= 2 * HERO_SETTLE_MS, true);
  assertEquals(HERO_TOUCH_MS <= 600, true);
});
