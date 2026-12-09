import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { fitsOneLineWithTick, splitTodayTitle, todayTitleSize } from './todayTitle.ts';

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

Deno.test('a name is cut at its own marks: the day label, the name, the note in brackets', () => {
  assertEquals(splitTodayTitle('Day 1 — Upper Power (Shoulder Emphasis)'), { lead: 'Day 1', main: 'Upper Power', note: 'Shoulder Emphasis' });
  assertEquals(splitTodayTitle('Week 2: Legs'), { lead: 'Week 2', main: 'Legs', note: null });
  assertEquals(splitTodayTitle('Push A - Chest Focus'), { lead: 'Push A', main: 'Chest Focus', note: null });
  assertEquals(splitTodayTitle('Pull (heavy)'), { lead: null, main: 'Pull', note: 'heavy' });
});

Deno.test('a plain name, a long first part, or a hyphen inside a word stays whole', () => {
  assertEquals(splitTodayTitle('Full Body'), { lead: null, main: 'Full Body', note: null });
  assertEquals(splitTodayTitle('Upper Body Strength — Heavy'), { lead: null, main: 'Upper Body Strength — Heavy', note: null });
  assertEquals(splitTodayTitle('Push-Pull'), { lead: null, main: 'Push-Pull', note: null });
  assertEquals(splitTodayTitle('(Deload)'), { lead: null, main: '(Deload)', note: null });
});
