// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/glance.test-import-map.json lib/glance.test.ts
import { assertEquals } from 'jsr:@std/assert@1';

const box = { json: null as string | null, sent: {}, cards: 1, mic: 'thinking' as string | null, presses: [] as { id: string; kind: string; at?: number; payload: string }[] };
(globalThis as Record<string, unknown>).glanceNative = {
  // As modules/glance/ios/GlanceModule.swift: null takes a part out.
  mergeWidgets: (parts: string) => {
    box.sent = JSON.parse(parts);
    box.json = JSON.stringify(Object.fromEntries(Object.entries({ ...JSON.parse(box.json ?? '{}'), ...box.sent }).filter(([, v]) => v !== null)));
  },
  getWidgets: () => box.json, endCard: () => { box.cards = 0; return Promise.resolve(); },
  foodSaid: () => { box.mic = null; },
  pendingFood: () => box.presses, ackFood: (id: string) => { box.presses = box.presses.filter((p) => p.id !== id); },
};
const { clearWidgets, updateWidgetFuel, updateWidgetQuick, updateWidgets } = await import('./glance.ts');
const fuel = (kcal: number) => ({ day: '2026-12-12', eaten: { kcal, protein: 0, carb: 0, fat: 0 }, goals: {} });
const data = () => JSON.parse(box.json ?? '{}');

Deno.test('a screen\'s numbers always go in; an Undo the diary does not have yet stays off them', () => {
  updateWidgetFuel(fuel(500));
  const at = new Date(2026, 11, 12, 13).getTime() / 1000;
  box.presses = [{ id: 'a', kind: 'undo', at, payload: JSON.stringify({ ids: ['e'], kcal: 130, protein: 0, carb: 0, fat: 0 }) }];
  updateWidgetFuel(fuel(630)); // It waits for the internet, and more was logged since.
  assertEquals(data().fuel.eaten.kcal, 500);
  box.presses = [{ id: 'v', kind: 'voice', at, payload: '{}' }];
  updateWidgetFuel(fuel(700));
  assertEquals(data().fuel.eaten.kcal, 700);
  box.presses = [];
});

Deno.test('each screen sends only its own part', () => {
  updateWidgets({ theme: 'dark' });
  assertEquals(box.sent, { theme: 'dark' });
  assertEquals(data().fuel.eaten.kcal, 700);
});

Deno.test('sign-out: no number, message, workout, waiting tap or voice of the last person stays', () => {
  updateWidgets({ theme: 'volt', training: { sessions: [] }, live: { name: 'Push' }, note: { kind: 'added', text: 'Oats', sub: '', until: 0 } } as never);
  updateWidgetQuick({ mic: true });
  box.presses = [{ id: 'x', kind: 'voice', payload: '' }, { id: 'a', kind: 'undo', payload: '{}' },
    { id: 'c', kind: 'voice', payload: '{"path":"/Documents/diary.db"}' }, { id: 'd', kind: 'voice', payload: '{"path":"/tmp/food-b.m4a/../keep.m4a"}' }, { id: 'e', kind: 'voice', payload: '{"path":"/Documents/../tmp/food-e.m4a"}' }, { id: 'f', kind: 'voice', payload: '{"path":"notes/tmp/food-f.m4a"}' }, { id: 'b', kind: 'voice', payload: '{"path":"/tmp/food-b.m4a","voicedMs":900}' }];
  const deleted: string[] = [];
  clearWidgets((uri) => deleted.push(uri));
  assertEquals([data(), box.cards, box.mic], [{ theme: 'volt' }, 0, null]);
  assertEquals([box.presses, deleted], [[], ['file:///tmp/food-b.m4a']]); // Nor their voice; and only a clip of the widget's mic is ever deleted.
});
