// deno test --allow-all lib/widgetGuide.test.ts
import { assert, assertEquals, assertFalse } from 'jsr:@std/assert@1';
import { noteFoodDay } from './pushAsk.ts';
import {
  added, firstKind, firstWay, guideDue, guideFits, homeKinds, howTo, phoneOf, pitch, remindAt, REMINDER, WIDGET_KINDS, widgetCame,
} from './widgetGuide.ts';

const days = ['2026-12-12', '2026-12-13'];
const now = new Date(2026, 11, 13, 13, 30);
const iso = (d: Date) => d.toISOString();

Deno.test('opens by itself once, from the second food day', () => {
  assertEquals(guideDue({ foodDays: days, state: {}, now }), 'food_log');
  assertEquals(guideDue({ foodDays: days.slice(1), state: {}, now }), null, 'day one');
  assertEquals(guideDue({ foodDays: [days[0], days[0], days[0]], state: {}, now }), null, 'three logs on one day');
  assertEquals(guideDue({ foodDays: days, state: { shownAt: iso(now) }, now }), null, 'seen');
  const kept = days.reduce<string[]>((list, day) => noteFoodDay(list, day), []);
  assertEquals(guideDue({ foodDays: kept, state: {}, now }), 'food_log', 'the saved list is long enough');
});

Deno.test('"Remind me later": one time more, four days on, and never after a notification', () => {
  const state = { shownAt: iso(now), remindAt: iso(remindAt(now)) };
  const on = (day: number, hour = 14) => new Date(2026, 11, day, hour);
  assertEquals(guideDue({ foodDays: days, state, now: on(16) }), null, 'day three');
  assertEquals(guideDue({ foodDays: days, state, now: on(17) }), 'reminder');
  assertEquals(guideDue({ foodDays: days, state, now: on(25) }), 'reminder', 'they were away');
  assertEquals(guideDue({ foodDays: days, state: { ...state, notified: true }, now: on(17) }), null);
});

Deno.test('the reminder comes four days later, in the daytime', () => {
  const at = (h: number, m = 0) => { const d = remindAt(new Date(2026, 11, 13, h, m)); return [d.getDate(), d.getHours(), d.getMinutes()]; };
  assertEquals(at(13, 30), [17, 13, 30]);
  assertEquals(at(0, 20), [17, 9, 0]);
  assertEquals(at(23, 50), [17, 20, 0]);
});

Deno.test('never opens over a workout, the paywall or the camera', () => {
  assert(guideFits('/') && guideFits('/nutrition'));
  for (const p of ['/workout/abc', '/paywall', '/meal-camera', '/profile']) assertFalse(guideFits(p));
});

Deno.test('starts with the first widget they do not have', () => {
  assertEquals(firstKind(homeKinds(null)), 'fuel');
  assertEquals(firstKind(homeKinds(['fuel accessoryCircular'])), 'fuel', 'a Lock Screen one does not count');
  assertEquals(firstKind(homeKinds(['fuel systemMedium'])), 'training');
  assertEquals(firstKind(homeKinds(['training systemSmall', 'fuel systemSmall'])), 'today');
  assertEquals(firstKind([...WIDGET_KINDS]), 'fuel');
});

Deno.test('"you did it": a widget that was not on the Home Screen before', () => {
  assertEquals(widgetCame([], ['fuel systemMedium']), 'fuel');
  assertEquals(widgetCame(['fuel systemMedium'], ['fuel systemMedium', 'today systemLarge']), 'today');
  // iOS still lists a small one that is gone: the count stays the same, the size is new.
  assertEquals(widgetCame(['fuel systemSmall', 'training systemMedium'], ['fuel systemMedium', 'training systemMedium']), 'fuel');
  assertEquals(widgetCame(['fuel systemMedium'], ['fuel systemMedium']), null);
  // Android names a second one of the same.
  assertEquals(widgetCame(['fuel systemMedium'], ['fuel systemMedium', 'fuel systemMedium 2']), 'fuel');
  assertEquals(widgetCame([], ['fuel accessoryCircular']), null, 'a Lock Screen one');
  assertEquals(widgetCame(null, ['fuel systemMedium']), null, 'not known what was there');
});

Deno.test('holding the icon is an iOS 18 thing, and makes the food widget only', () => {
  assertEquals(firstWay(phoneOf('ios', '26.4'), 'fuel'), 'icon');
  assertEquals(firstWay(phoneOf('ios', '18.0.1'), 'fuel'), 'icon');
  assertEquals(firstWay(phoneOf('ios', '17.6'), 'fuel'), 'add');
  assertEquals(firstWay(phoneOf('ios', '26.4'), 'training'), 'add');
  assert(howTo('add', phoneOf('ios', 18), 'fuel').steps[1].includes('Edit'));
  assertFalse(howTo('add', phoneOf('ios', 17), 'fuel').steps[1].includes('Edit'), 'iOS 17 has a plus there');
});

Deno.test('the steps use the names that iOS shows in its list of widgets', async () => {
  const swift = async (f: string) => (await Deno.readTextFile(new URL(`../targets/widget/${f}.swift`, import.meta.url))).match(/configurationDisplayName\("(.+)"\)/)![1];
  const plain = (s: string) => s.replaceAll('’', "'");
  assert(plain(howTo('add', phoneOf('ios', 26), 'training').steps[2]).endsWith(await swift('TrainingWidget')));
  assert(howTo('add', phoneOf('ios', 26), 'today').steps[2].endsWith(await swift('TodayWidget')));
});

Deno.test('Android: its own steps, with the names from its list of widgets', async () => {
  const android = phoneOf('android', 36);
  const names = await Deno.readTextFile(new URL('../modules/glance/android/src/main/res/values/glance.xml', import.meta.url));
  const name = (key: string) => names.match(new RegExp(`name="${key}">(.+)</string>`))![1].replaceAll("\\'", '’');
  for (const k of WIDGET_KINDS) assertEquals(firstWay(android, k), 'add', 'no widget out of the app icon there');
  assert(howTo('add', android, 'training').steps[2].endsWith(name('glance_training')));
  assert(howTo('add', android, 'today').steps[2].endsWith(name('glance_today')));
  assert(pitch('fuel', { mic: true, phone: android }).body.includes('No need to open the app'));
  for (const k of WIDGET_KINDS) for (const s of howTo('add', android, k).steps) assert(s.length <= 44 && !/Edit|Add Widget/.test(s), s);
});

Deno.test('the words promise only what this phone can do', () => {
  assert(pitch('fuel', { mic: true, phone: phoneOf('ios', 26) }).body.includes('No need to open the app'));
  assertFalse(pitch('fuel', { mic: true, phone: phoneOf('ios', 17) }).body.includes('No need'));
  for (const k of WIDGET_KINDS) {
    for (const s of [pitch(k, { mic: false, phone: phoneOf('ios', 26) }), added(k, false)]) assertFalse(/mic|say/.test(s.title + s.body));
  }
});

Deno.test('coach voice: no em dash, no straight apostrophe, short', () => {
  const all = WIDGET_KINDS.flatMap((k) => [true, false].flatMap((mic) => [pitch(k, { mic, phone: phoneOf('ios', mic ? 26 : 17) }), added(k, mic)]));
  for (const { title, body } of [...all, REMINDER]) {
    assert(title.length <= 28 && body.length <= 130, title);
    assertFalse(/[—']/.test(title + body));
  }
  for (const k of WIDGET_KINDS) {
    for (const s of [...howTo('icon', phoneOf('ios', 26), k).steps, ...howTo('add', phoneOf('ios', 26), k).steps, ...howTo('add', phoneOf('ios', 17), k).steps]) assert(s.length <= 44, s);
  }
});
