// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/glance.test-import-map.json lib/glance.test.ts
import { assertEquals } from 'jsr:@std/assert@1';

const box = { json: null as string | null, presses: [] as { id: string; kind?: string; payload?: string }[] };
(globalThis as Record<string, unknown>).glanceNative = {
  setWidgets: (json: string) => { box.json = json; }, getWidgets: () => box.json,
  pendingFood: () => box.presses, ackFood: (id: string) => { box.presses = box.presses.filter((p) => p.id !== id); },
};
const { clearWidgets, updateWidgetFuel, updateWidgetQuick, updateWidgets } = await import('./glance.ts');
const fuel = (kcal: number) => ({ day: '2026-12-12', eaten: { kcal, protein: 0, carb: 0, fat: 0 }, goals: {} });
const data = () => JSON.parse(box.json ?? '{}');

Deno.test('a screen does not write older food numbers while a widget tap is on its way', () => {
  updateWidgetFuel(fuel(500));
  box.presses = [{ id: 'a' }];
  updateWidgetFuel(fuel(400));
  assertEquals(data().fuel.eaten.kcal, 500);
  box.presses = [];
  updateWidgetFuel(fuel(630));
  assertEquals(data().fuel.eaten.kcal, 630);
});

Deno.test('sign-out: no number, message, workout, waiting tap or voice of the last person stays', () => {
  updateWidgets({ theme: 'volt', training: { sessions: [] }, live: { name: 'Push' }, note: { kind: 'added', text: 'Oats', sub: '', until: 0 } } as never);
  updateWidgetQuick({ mic: true });
  box.presses = [{ id: 'a', kind: 'undo', payload: '{}' }, { id: 'b', kind: 'voice', payload: '{"path":"/tmp/food-b.m4a","voicedMs":900}' }];
  const deleted: string[] = [];
  clearWidgets((uri) => deleted.push(uri));
  assertEquals(data(), { theme: 'volt', fuel: null, training: null, live: null, quick: null, note: null });
  assertEquals([box.presses, deleted], [[], ['file:///tmp/food-b.m4a']]); // Nor their voice.
});
