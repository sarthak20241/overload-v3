import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fitsOneLineWithTick, todayTitleSize } from './todayTitle.ts';

Deno.test('a short name is big', () => {
  assertEquals(todayTitleSize('Full Body').fontSize, 40);
  assertEquals(todayTitleSize('Push A').fontSize, 40);
});

Deno.test('a long word makes the name smaller, so the word is not cut', () => {
  assertEquals(todayTitleSize('Hypertrophy').fontSize, 32);
  assertEquals(todayTitleSize('Shoulder Hypertrophy Focus').fontSize, 32);
});

Deno.test('a long name is smaller', () => {
  assertEquals(todayTitleSize('Day 1 — Lower Focus').fontSize, 40);
  assertEquals(todayTitleSize('Day 3 — Strength Focus').fontSize, 32);
  assertEquals(todayTitleSize('Day 1 — Upper Power (Shoulder Emphasis)').fontSize, 26);
});

Deno.test('a very long word gets the small size', () => {
  assertEquals(todayTitleSize('Cardiovascular').fontSize, 26);
});

Deno.test('only a short name shares its line with the done tick', () => {
  assertEquals(fitsOneLineWithTick('Full Body'), true);
  assertEquals(fitsOneLineWithTick('Upper Body'), false);
});
