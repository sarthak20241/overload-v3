import { assert } from 'jsr:@std/assert@1';
import { SHEET_IN, SHEET_OUT } from './sheetSpring.ts';

type Spring = typeof SHEET_IN | typeof SHEET_OUT;

/** The critically damped spring of React Native's SpringAnimation.kt, one place per picture. */
function play(s: Spring, distance: number, hz: number) {
  const w = Math.sqrt(s.stiffness / s.mass);
  const places: number[] = [];
  for (let i = 0; ; i++) {
    const t = i / hz;
    const left = distance * (1 + w * t) * Math.exp(-w * t);
    const speed = distance * w * w * t * Math.exp(-w * t);
    places.push(left);
    if (i > 0 && left <= s.restDisplacementThreshold && speed <= s.restSpeedThreshold) return { places, ms: t * 1000 };
    assert(i < hz * 2, 'the spring never ends');
  }
}

Deno.test('no bounce: damping is exactly critical', () => {
  for (const s of [SHEET_IN, SHEET_OUT]) assert(s.damping / (2 * Math.sqrt(s.stiffness * s.mass)) === 1);
});

Deno.test('the sheet moves in every picture, on 60, 90 and 120 Hz', () => {
  for (const s of [SHEET_IN, SHEET_OUT]) for (const hz of [60, 90, 120]) {
    const { places } = play(s, 680, hz);
    for (let i = 1; i < places.length; i++) assert(places[i] < places[i - 1], `${hz} Hz, picture ${i}`);
  }
});

Deno.test('it ends in about the old time: 320 ms up, 200 ms down, on small and tall phones', () => {
  for (const distance of [500, 680, 800]) {
    const up = play(SHEET_IN, distance, 90).ms, down = play(SHEET_OUT, distance, 90).ms;
    assert(up > 280 && up < 400, `up ${up}`);
    assert(down > 160 && down < 260, `down ${down}`);
  }
});
