import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { bandRate, paceBand, paceDurationText, paceTrackStops, paceValueText } from './paceBand.ts';

// Sign-up's real bounds: a cut for an 80 kg person, a gain for a 70 kg person.
const CUT = { min: 0.1, max: 1.0, recommended: 0.4 };
const GAIN = { min: 0.1, max: 0.5, recommended: 0.2 };
const third = (f: number) => (f < 1 / 3 ? 'slow' : f > 2 / 3 ? 'fast' : 'rec');
const idxOf = (rate: number, b: { min: number }) => Math.round((rate - b.min) / 0.05);

Deno.test('the recommended pace and one step each side read as Recommended', () => {
  assertEquals(paceBand(0.4, 0.4), 'rec');
  assertEquals(paceBand(0.35, 0.4), 'rec');
  assertEquals(paceBand(0.45, 0.4), 'rec');
});

Deno.test('two steps away is Slow or Fast', () => {
  assertEquals(paceBand(0.3, 0.4), 'slow');
  assertEquals(paceBand(0.5, 0.4), 'fast');
});

Deno.test('a slider value with float noise keeps its band', () => {
  // 0.1 + 5 * 0.05 is 0.35000000000000003 and 0.1 + 7 * 0.05 is 0.45000000000000007.
  assertEquals(paceBand(0.1 + 5 * 0.05, 0.4), 'rec');
  assertEquals(paceBand(0.1 + 7 * 0.05, 0.4), 'rec');
  assertEquals(paceBand(0.1 + 4 * 0.05, 0.4), 'slow');
});

Deno.test('a tap on a picture lands inside its own band', () => {
  for (const b of [CUT, GAIN]) {
    assertEquals(paceBand(bandRate('slow', b), b.recommended), 'slow');
    assertEquals(bandRate('rec', b), b.recommended);
    assertEquals(paceBand(bandRate('fast', b), b.recommended), 'fast');
  }
});

Deno.test('a tap puts the slider right under the picture, on the slider grid', () => {
  assertEquals(bandRate('slow', CUT), 0.2);
  assertEquals(bandRate('fast', CUT), 0.75);
  assertEquals(bandRate('fast', GAIN), 0.4);
  // Under the picture: the picture centres are at 1/6 and 5/6 of the track.
  const stops = paceTrackStops(CUT);
  assertEquals(Math.abs(stops[idxOf(bandRate('slow', CUT), CUT)] - 1 / 6) < 0.05, true);
  assertEquals(Math.abs(stops[idxOf(bandRate('fast', CUT), CUT)] - 5 / 6) < 0.05, true);
});

Deno.test('a band with no room goes to the end of the slider', () => {
  // Recommended sits one step from the slow end: Slow has only the end left.
  assertEquals(bandRate('slow', { min: 0.1, max: 0.5, recommended: 0.15 }), 0.1);
  assertEquals(bandRate('fast', { min: 0.1, max: 0.5, recommended: 0.5 }), 0.5);
});

Deno.test('the big number drops a last zero only', () => {
  assertEquals(paceValueText(0.5), '0.5');
  assertEquals(paceValueText(0.55), '0.55');
  assertEquals(paceValueText(1), '1.0');
});

Deno.test('a lbs user reads the same pace in lbs, one decimal', () => {
  assertEquals(paceValueText(0.5, 'lbs'), '1.1');
  assertEquals(paceValueText(0.35, 'lbs'), '0.8');
  assertEquals(paceValueText(1, 'lbs'), '2.2');
});

// The slider sits under the three pictures: each band owns one third of it.

Deno.test('every slider step sits in the third under its own picture', () => {
  for (const b of [CUT, GAIN, { min: 0.1, max: 1.2, recommended: 0.75 }]) {
    const stops = paceTrackStops(b);
    assertEquals(stops.length, idxOf(b.max, b) + 1);
    stops.forEach((f, i) => assertEquals(third(f), paceBand(b.min + i * 0.05, b.recommended), `step ${i}`));
  }
});

Deno.test('the recommended pace sits in the middle, the ends at the ends', () => {
  const stops = paceTrackStops(CUT);
  assertEquals(stops[0], 0);
  assertEquals(stops[idxOf(CUT.recommended, CUT)], 0.5);
  assertEquals(stops[stops.length - 1], 1);
});

Deno.test('the slider only moves right as the pace goes up', () => {
  for (const b of [CUT, GAIN, { min: 0.1, max: 0.5, recommended: 0.1 }, { min: 0.1, max: 0.5, recommended: 0.5 }]) {
    const stops = paceTrackStops(b);
    for (let i = 1; i < stops.length; i++) assertEquals(stops[i] > stops[i - 1], true, `step ${i}`);
  }
});

Deno.test('the time to the goal reads in months, or weeks and days when it is near', () => {
  assertEquals(paceDurationText(180), '6 months');
  assertEquals(paceDurationText(395), '13 months');
  assertEquals(paceDurationText(61), '2 months');
  assertEquals(paceDurationText(49), '7 weeks');
  assertEquals(paceDurationText(14), '2 weeks');
  assertEquals(paceDurationText(10), '10 days');
});

Deno.test('one of a thing has no "s"', () => {
  assertEquals(paceDurationText(1), '1 day');
  assertEquals(paceDurationText(0), '1 day');
});
