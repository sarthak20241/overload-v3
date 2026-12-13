// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/foodPresses.test-import-map.json lib/foodPresses.test.ts
// Android: the mic and Undo of the food widgets with the app closed. No screen is there to say who is signed in.
import { assertEquals } from 'jsr:@std/assert@1';
import { out, signOut } from './test-shims/foodPresses.ts';

// deno-lint-ignore no-explicit-any
const phone = { presses: [] as any[], widgets: {} as any, said: [] as string[] };
(globalThis as Record<string, unknown>).glanceNative = {
  mergeWidgets: (p: string) => { Object.assign(phone.widgets, JSON.parse(p)); },
  getWidgets: () => JSON.stringify(phone.widgets),
  pendingFood: () => [...phone.presses],
  ackFood: (id: string) => { phone.presses = phone.presses.filter((p) => p.id !== id); },
  foodSaid: (_kind: string, text: string) => { phone.said.push(text); },
};
const { runFoodAlone } = await import('./foodPresses.ts');

const CLIP = '/data/user/0/app/cache/tmp/food-a1.m4a';
const voice = { id: 'v1', kind: 'voice', at: Date.now() / 1000, payload: JSON.stringify({ path: CLIP, voicedMs: 900 }) };
const undo = { id: 'u', kind: 'undo', at: Date.now() / 1000, payload: JSON.stringify({ ids: ['e1'], kcal: 140, protein: 0, carb: 0, fat: 0 }) };
const reset = (over: object, ...presses: unknown[]) => {
  signOut();
  Object.assign(out, { user: 'u1', loads: true, heard: { ok: true, text: 'two eggs' }, undoError: null, undone: [], sent: [], deleted: [], duringParse: null,
    parsed: { kind: 'parsed', meal: { items: [{ food_name: 'eggs', kcal: 140, protein_g: 12, carb_g: 1, fat_g: 10 }] }, logged: { sections: [{ entryIds: ['e1'] }] } } }, over);
  Object.assign(phone, { presses, said: [], widgets: { fuel: { day: '', eaten: { kcal: 500, protein: 0, carb: 0, fat: 0 }, goals: {} } } });
};

Deno.test('said with the app closed: signed in by itself, logged under the id of the tap, and the widget has the diary\'s number', async () => {
  reset({}, voice);
  await Promise.all([runFoodAlone(), runFoodAlone()]);
  assertEquals([out.sent.length, out.sent[0].autoLog.clientId, out.sent[0].text], [1, 'v1', 'two eggs']);
  assertEquals([phone.widgets.note.kind, phone.widgets.fuel.eaten.kcal, phone.said], ['added', 640, ['Eggs']]);
  assertEquals([phone.presses, out.deleted, typeof out.token], [[], [`file://${CLIP}`], 'function']);
});

Deno.test('signed out: nothing is sent, they are told, and the clip is deleted', async () => {
  reset({ user: null }, voice);
  await runFoodAlone();
  assertEquals([out.sent, phone.said, phone.presses, out.deleted], [[], ['You are signed out'], [], [`file://${CLIP}`]]);
});

Deno.test('no internet: they are told that, not that they are signed out; an Undo waits', async () => {
  reset({ loads: false }, voice, undo);
  await runFoodAlone();
  assertEquals([phone.said.includes('You are signed out'), phone.said.length, phone.presses.map((p) => p.id), out.undone], [false, 1, ['u'], []]);
});

Deno.test('Undo with the app closed takes the rows out', async () => {
  reset({}, undo);
  await runFoodAlone();
  assertEquals([out.undone, phone.presses, phone.widgets.fuel.eaten.kcal], [[['e1']], [], 640]);
});

Deno.test('signed out while the words are on their way: no food name of theirs on the widget', async () => {
  reset({ duringParse: signOut }, voice);
  await runFoodAlone();
  assertEquals([phone.widgets.note, phone.widgets.fuel.eaten.kcal, phone.said], [undefined, 500, ['You are signed out']]);
});
