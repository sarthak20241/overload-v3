import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  ALMOST_AT_MS,
  HOLD_MS,
  holdWords,
  tickGapMs,
  floodRadius,
  floodMs,
} from './commitHold.ts';

Deno.test('the words change from "Keep holding!" to "Almost there…" partway through', () => {
  assertEquals(holdWords(0), 'Keep holding!');
  assertEquals(holdWords(ALMOST_AT_MS - 1), 'Keep holding!');
  assertEquals(holdWords(ALMOST_AT_MS), 'Almost there…');
  assertEquals(holdWords(HOLD_MS), 'Almost there…');
});

Deno.test('the hold lasts about 3 s, like the reference', () => {
  assert(HOLD_MS >= 2800 && HOLD_MS <= 3400);
  assert(ALMOST_AT_MS > HOLD_MS / 3 && ALMOST_AT_MS < HOLD_MS);
});

Deno.test('the haptic ticks come faster as the hold goes on', () => {
  const start = tickGapMs(0);
  const end = tickGapMs(HOLD_MS);
  assert(start > end, `start ${start} should be slower than end ${end}`);
  assert(end >= 50, 'never so fast that the phone merges the ticks');
  assert(start <= 160, 'the first ticks come soon after the finger lands');
  // Past the end it stays at the fastest gap, never goes negative.
  assertEquals(tickGapMs(HOLD_MS * 3), end);
});

Deno.test('the flood circle reaches the farthest corner from the button', () => {
  // Button near the bottom middle of a phone screen.
  const r = floodRadius({ x: 200, y: 600 }, { width: 400, height: 860 });
  // Farthest corner is a top corner: hypot(200, 600).
  assert(r >= Math.hypot(200, 600));
  // Button in a corner: the opposite corner is the full diagonal.
  assert(floodRadius({ x: 0, y: 0 }, { width: 400, height: 860 }) >= Math.hypot(400, 860));
});

Deno.test('the flood grows at one steady speed and fills a phone in about 1.5 s', () => {
  // Measured on the reference: about 400 points a second, no slow-down.
  const button = 62;
  const full = floodRadius({ x: 201, y: 553 }, { width: 402, height: 874 });
  const ms = floodMs(button, full);
  assert(ms >= 1200 && ms <= 1800, `fills in ${ms} ms`);
  // Steady speed: twice the distance takes twice the time.
  assertEquals(floodMs(0, 800), floodMs(0, 400) * 2);
  // Already covered: no time, never negative.
  assertEquals(floodMs(500, 400), 0);
});
