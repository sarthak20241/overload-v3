import { assertEquals } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { heroLayout, oneLineWithTick, splitTodayTitle, titleWidth, todayTitleSize } from './todayTitle.ts';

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
  const room = heroLayout(402, 20, 16).column + 14;
  assertEquals(oneLineWithTick('Full Body', room)?.fontSize, 40);
  assertEquals(oneLineWithTick('Upper Body', room), null);
});

// Phone widths: small Android, the common 360 px Android (Realme, Redmi, Galaxy
// A), an iPhone, a big phone. With the text size setting at normal and at its
// biggest common step.
const SCREENS = [320, 360, 375, 393, 412, 430];
const NAMES = ['Full Body Bodyweight', 'Hypertrophy', 'Upper Body Strength', 'Cardiovascular', 'Shoulder Hypertrophy Focus', 'Push A', 'Conditioning'];

Deno.test('no word of a name is cut in two, on any phone width or text size', () => {
  for (const screen of SCREENS) {
    const { column } = heroLayout(screen, 20, 16);
    for (const scale of [1, 1.15, 1.3, 2]) {
      for (const name of NAMES) {
        const { fontSize } = todayTitleSize(name, column, scale);
        for (const word of name.split(' ')) {
          const w = titleWidth(word, fontSize);
          if (w > column) throw new Error(`"${word}" is ${w} px in a ${column} px column (${screen} px screen, text x${scale})`);
        }
      }
    }
  }
});

Deno.test('the name from the Realme report is still a headline on a 360 px phone', () => {
  const { column } = heroLayout(360, 20, 16);
  const { fontSize } = todayTitleSize('Full Body Bodyweight', column);
  assertEquals(fontSize >= 30, true);
});

Deno.test('a big phone keeps the sizes it had, and the body its full size', () => {
  const { artWidth, artHeight, column } = heroLayout(402, 20, 16);
  assertEquals([artWidth, artHeight], [150, 194]);
  assertEquals(todayTitleSize('Full Body', column).fontSize, 40);
  assertEquals(todayTitleSize('Full Body Bodyweight', column).fontSize, 32);
});

Deno.test('the done tick is counted with the last word', () => {
  const { column } = heroLayout(360, 20, 16);
  const plain = todayTitleSize('Full Body Bodyweight', column).fontSize;
  const ticked = todayTitleSize('Full Body Bodyweight', column, 1, 30).fontSize;
  assertEquals(ticked < plain, true);
});

Deno.test('on a narrow phone a short name gets a little smaller beside the tick, then wraps', () => {
  const at = (screen: number, scale = 1) => oneLineWithTick('Full Body', heroLayout(screen, 20, 16).column + 14, scale)?.fontSize;
  assertEquals(at(360), 37);
  assertEquals(at(360, 1.3), 37);
  assertEquals(at(320), 35);
  assertEquals(oneLineWithTick('Wednesday', heroLayout(320, 20, 16).column + 14), null);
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
