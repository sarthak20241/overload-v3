// deno test --allow-all lib/yogaOffer.test.ts
import { assert, assertEquals } from 'jsr:@std/assert@1';
import { NEW_OFFER, seeYoga, showYogaLine, tapYoga, yogaOn, type YogaOffer } from './yogaOffer.ts';

const day = (n: number) => new Date(Date.UTC(2026, 11, 1 + n)).toISOString().slice(0, 10);

Deno.test('a tap is for today only, and a second tap takes it back', () => {
  const on = tapYoga(NEW_OFFER, day(0));
  assert(yogaOn(on, day(0)) && !yogaOn(on, day(1)));
  const off = tapYoga(on, day(0));
  assert(!yogaOn(off, day(0)));
  assertEquals(off.taps, 0);
});

Deno.test('three days of taps keep it on; tapping on and off in one day does not', () => {
  let o: YogaOffer = NEW_OFFER;
  for (let i = 0; i < 8; i++) o = tapYoga(o, day(0));
  assert(!o.always);
  o = NEW_OFFER;
  for (const d of [0, 2, 4]) o = tapYoga(o, day(d));
  assert(o.always && yogaOn(o, day(30)) && showYogaLine(o, day(300)));
  // Off means off, from that day on, and the offer starts again.
  o = tapYoga(o, day(30));
  assert(!yogaOn(o, day(30)) && !yogaOn(o, day(31)) && showYogaLine(o, day(31)));
  assertEquals(o.taps, 0);
});

Deno.test('ignored for three weeks: gone. Barely opened the app: still there', () => {
  let o: YogaOffer = NEW_OFFER;
  for (let d = 0; d <= 20; d += 2) o = seeYoga(o, day(d));
  assert(showYogaLine(o, day(20)) && !showYogaLine(o, day(21)));
  let rare: YogaOffer = NEW_OFFER;
  for (const d of [0, 15]) rare = seeYoga(rare, day(d));
  assert(showYogaLine(rare, day(40)));
});

Deno.test('a day counts once, and a tap starts the three weeks again', () => {
  const o = seeYoga(NEW_OFFER, day(0));
  assertEquals(seeYoga(o, day(0)), o);
  assert(showYogaLine({ ...tapYoga({ ...o, seen: 9 }, day(20)), day: null }, day(35)));
});
