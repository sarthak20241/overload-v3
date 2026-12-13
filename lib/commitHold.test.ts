import { assert, assertEquals } from 'jsr:@std/assert@1';
import {
  ALMOST_AT_MS,
  BEAT_MS,
  HOLD_MS,
  holdWords,
  tickTimesMs,
  floodRadius,
  floodMs,
} from './commitHold.ts';

Deno.test('the words change from "Keep holding!" to "Almost there…" partway through', () => {
  assertEquals(holdWords(0), 'Keep holding!');
  assertEquals(holdWords(ALMOST_AT_MS - 1), 'Keep holding!');
  assertEquals(holdWords(ALMOST_AT_MS), 'Almost there…');
  assertEquals(holdWords(HOLD_MS), 'Almost there…');
});

Deno.test('the hold lasts 2.5 s, and the flood has filled the phone by then', () => {
  assertEquals(HOLD_MS, 2500);
  assert(ALMOST_AT_MS > HOLD_MS / 3 && ALMOST_AT_MS < HOLD_MS);
  // A big phone, where the flood has the farthest to go.
  assert(floodMs(62, floodRadius({ x: 220, y: 610 }, { width: 440, height: 956 })) < HOLD_MS);
});

Deno.test('one tick at touch-down, quiet until 1 s, then a steady beat into the success haptic', () => {
  assertEquals(tickTimesMs(), [0, 1000, 1300, 1600, 1900, 2200]);
  // "Committed" lands on the next beat, not on top of the last tick.
  assertEquals(HOLD_MS - tickTimesMs().at(-1)!, BEAT_MS);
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
