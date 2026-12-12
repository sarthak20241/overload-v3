// deno test --allow-all lib/widgetGuide.test.ts
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { noteFoodDay } from './pushAsk.ts';
import { added, firstWay, foodWidgetCame, guideDue, guideFits, howTo, iosMajor, pitch } from './widgetGuide.ts';

const days = ['2026-12-10', '2026-12-11', '2026-12-12'];

Deno.test('opens by itself once, from the third food day, and only with no widget of ours', () => {
  assert(guideDue({ foodDays: days, shownAt: null, widgets: [] }));
  assertFalse(guideDue({ foodDays: days.slice(1), shownAt: null, widgets: [] }), 'day two is for the notification ask');
  assertFalse(guideDue({ foodDays: [days[0], days[0], days[0]], shownAt: null, widgets: [] }), 'three logs on one day');
  assertFalse(guideDue({ foodDays: days, shownAt: '2026-12-12T10:00:00Z', widgets: [] }));
  assertFalse(guideDue({ foodDays: days, shownAt: null, widgets: ['training systemSmall'] }), 'knows widgets already');
  assertFalse(guideDue({ foodDays: days, shownAt: null, widgets: null }), 'not known: say nothing');
});

Deno.test('the saved list of food days is long enough to reach the third day', () => {
  const kept = days.reduce<string[]>((list, day) => noteFoodDay(list, day), []);
  assert(guideDue({ foodDays: kept, shownAt: null, widgets: [] }));
});

Deno.test('never opens over a workout, the paywall or the camera', () => {
  assert(guideFits('/') && guideFits('/nutrition'));
  for (const p of ['/workout/abc', '/paywall', '/meal-camera', '/profile']) assertFalse(guideFits(p));
});

Deno.test('"you did it": a food widget that was not on the Home Screen before', () => {
  assert(foodWidgetCame([], ['fuel systemMedium']));
  // iOS still lists a small one that is gone: the count stays the same, the size is new.
  assert(foodWidgetCame(['fuel systemSmall', 'training systemMedium'], ['fuel systemMedium', 'training systemMedium']));
  assertFalse(foodWidgetCame(['fuel systemMedium'], ['fuel systemMedium']));
  assertFalse(foodWidgetCame([], ['training systemSmall', 'fuel accessoryCircular']), 'a workout or a Lock Screen one');
  assertFalse(foodWidgetCame(null, ['fuel systemMedium']), 'not known what was there');
});

Deno.test('holding the icon is an iOS 18 thing: before it, only the long way is shown', () => {
  assertEquals(firstWay(iosMajor('26.4')), 'icon');
  assertEquals(firstWay(iosMajor('18.0.1')), 'icon');
  assertEquals(firstWay(iosMajor('17.6')), 'add');
  assert(howTo('add', 18).steps[1].includes('Edit'));
  assertFalse(howTo('add', 17).steps[1].includes('Edit'), 'iOS 17 has a plus there');
});

Deno.test('the words promise only what this phone can do', () => {
  assert(pitch({ mic: true, ios: 26 }).body.includes('No need to open the app'));
  assertFalse(pitch({ mic: true, ios: 17 }).body.includes('No need'));
  for (const s of [pitch({ mic: false, ios: 26 }), added(false)]) assertFalse(/mic|say/.test(s.title + s.body));
});

Deno.test('coach voice: no em dash, no straight apostrophe, short', () => {
  const all = [pitch({ mic: true, ios: 26 }), pitch({ mic: false, ios: 17 }), added(true), added(false)];
  for (const { title, body } of all) {
    assert(title.length <= 28 && body.length <= 130, title);
    assertFalse(/[—']/.test(title + body));
  }
  for (const s of [...howTo('icon', 26).steps, ...howTo('add', 26).steps, ...howTo('add', 17).steps]) assert(s.length <= 40, s);
});
