// deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/test-import-map.json lib/foodGlance.test.ts
import { assertEquals } from 'jsr:@std/assert@1';
import { heardNothing, runPresses, voiceAnswer, withAdded, withWaiting } from './foodGlance.ts';
import { isDropped } from './netRetry.ts';

const now = new Date(2026, 11, 12, 13, 0);
const item = (food_name: string, kcal: number) => ({ food_name, kcal, protein_g: 10.4, carb_g: 20, fat_g: 5 });
const parsed = (items: unknown[], more: object) => ({ kind: 'parsed', meal: { items, meal_type: 'lunch' }, ...more }) as never;
const logged = { sections: [{ mealType: 'lunch', mealId: 'm', entryIds: ['e1', 'e2'], createdMeal: false }] };

Deno.test('logged from the mic: the note names the food, and Undo holds its rows and numbers', () => {
  const { note, keepWords } = voiceAnswer(parsed([item('two eggs', 140), item('toast', 80)], { logged }), now, now);
  assertEquals([note.kind, note.text, note.sub, keepWords], ['added', 'Two eggs, toast', '+220 kcal', false]);
  assertEquals(JSON.parse(note.undo!), { ids: ['e1', 'e2'], kcal: 220, protein: 21, carb: 40, fat: 10 });
  const many = voiceAnswer(parsed(['rice', 'dal', 'curd', 'salad'].map((n) => item(n, 50)), { logged }), now, now);
  assertEquals(many.note.text, 'Rice, dal and 2 more');
});

Deno.test('logged for another day: the widget\'s number of today does not move on Undo', () => {
  const { note } = voiceAnswer(parsed([item('eggs', 140)], { logged }), new Date(2026, 11, 13), now);
  assertEquals([note.sub, JSON.parse(note.undo!).kcal], ['140 kcal for Sunday', 0]);
});

Deno.test('not logged: never "added"; the words wait for the app only when they are useful there', () => {
  const kinds = (r: unknown) => { const a = voiceAnswer(r as never, now, now); return [a.note.kind, a.keepWords, a.note.undo]; };
  assertEquals(kinds({ kind: 'parsed', meal: { items: [item('eggs', 9000)] }, logged: null, autoLogSkipped: 'implausible' }), ['ask', true, undefined]);
  assertEquals(kinds({ kind: 'declined', message: 'Which one?' }), ['ask', true, undefined]);
  // It may be in the diary already: sending the words again would log it twice.
  assertEquals(kinds({ kind: 'sent', message: '' }), ['failed', false, undefined]);
  assertEquals(kinds({ kind: 'error', message: '' }), ['failed', false, undefined]);
  assertEquals(kinds({ kind: 'cap', scope: 'free', message: '' }), ['failed', false, undefined]);
  assertEquals(heardNothing('nothing_heard', 0).text, "I didn't catch that");
});

type P = { id: string; kind: string; at: number };
function phone(presses: P[]) {
  const s = { list: [...presses], diary: [] as string[], totals: 0, waited: [] as string[], failed: [] as string[], error: null as string | null };
  const deps = {
    pending: () => s.list, ack: (id: string) => { s.list = s.list.filter((p) => p.id !== id); },
    handle: (p: P) => { if (s.error) return Promise.reject(new Error(s.error)); if (!s.diary.includes(p.id)) s.diary.push(p.id); return Promise.resolve(true); },
    totals: (waiting: P[]) => { s.totals++; s.waited = waiting.map((p) => p.id); assertEquals(s.list.length, waiting.length + 1); return Promise.resolve(); },
    failed: (p: P) => s.failed.push(p.id), dropped: isDropped,
  };
  return { s, deps };
}
const at = now.getTime() / 1000;
const clock = () => now.getTime();

Deno.test('taps go in one by one, and the true numbers are read once, before the last leaves', async () => {
  const { s, deps } = phone([{ id: 'a', kind: 'undo', at }, { id: 'b', kind: 'undo', at }]);
  assertEquals(await runPresses(deps, clock), true);
  assertEquals([s.diary, s.list, s.totals], [['a', 'b'], [], 1]);
});

Deno.test('no internet: a tap waits and goes in later, once; something said is told at once', async () => {
  const { s, deps } = phone([{ id: 'a', kind: 'undo', at }, { id: 'v', kind: 'voice', at }]);
  s.error = 'TypeError: Network request failed';
  assertEquals(await runPresses(deps, clock), false);
  assertEquals([s.list.map((p) => p.id), s.failed, s.totals], [['a'], ['v'], 1]);
  assertEquals(s.waited, ['a']); // Its food stays off the number.
  s.error = null;
  assertEquals(await runPresses(deps, clock), true);
  assertEquals([s.diary, s.list], [['a'], []]);
});

Deno.test('a tap the diary refuses, or a day old, is let go with a message', async () => {
  const { s, deps } = phone([{ id: 'a', kind: 'undo', at }]);
  s.error = 'violates foreign key constraint';
  await runPresses(deps, clock);
  assertEquals([s.failed, s.list], [['a'], []]);
  const old = phone([{ id: 'o', kind: 'undo', at: at - 25 * 3600 }]);
  old.s.error = 'Network request failed';
  await runPresses(old.deps, clock);
  assertEquals([old.s.failed, old.s.list], [['o'], []]);
});

Deno.test('the number on the widget: the diary, less an Undo that still waits for the internet', () => {
  const tap = (kind: string, kcal: number, secs = at) => ({ kind, at: secs, payload: JSON.stringify({ ids: ['e'], kcal, protein: 10, carb: 5, fat: 40 }) });
  const diary = { kcal: 1000, protein: 50, carb: 100, fat: 30 };
  assertEquals(withWaiting(diary, [], '2026-12-12'), diary);
  assertEquals(withWaiting(diary, [tap('undo', 200)], '2026-12-12'), { kcal: 800, protein: 40, carb: 95, fat: 0 });
  // An Undo of yesterday is not in today's number, and a clip has no number yet.
  assertEquals(withWaiting(diary, [tap('undo', 130, at - 86_400), { kind: 'voice', at, payload: '{}' }], '2026-12-12'), diary);
});

Deno.test('a tap that will not leave the list is done once, not for ever', async () => {
  const { s, deps } = phone([{ id: 'v', kind: 'voice', at }, { id: 'a', kind: 'undo', at }]);
  let done = 0;
  const stuck = {
    ...deps, ack: () => {}, totals: (waiting: P[]) => { s.totals++; s.waited = waiting.map((p) => p.id); return Promise.resolve(); },
    pending: () => done > 5 ? [] : s.list, handle: (p: P) => { done++; return deps.handle(p); },
  };
  assertEquals(await runPresses(stuck, clock), true);
  assertEquals([s.diary, done, s.totals, s.waited], [['v', 'a'], 2, 1, []]);
});

Deno.test('a tap that can not be read does not stop the numbers', () => {
  const diary = { kcal: 1000, protein: 50, carb: 100, fat: 30 };
  for (const payload of ['', 'null', '{"ids":[]}']) assertEquals(withWaiting(diary, [{ kind: 'undo', at, payload }], '2026-12-12'), diary);
});

Deno.test('the widget gets the new kcal with the "added" message, not after it', () => {
  const goals = {};
  const fuel = (day: string) => ({ day, goals, eaten: { kcal: 1000, protein: 50, carb: 100, fat: 30 } });
  const { note } = voiceAnswer(parsed([item('rabri', 300)], { logged }), now, now);
  assertEquals(withAdded(fuel('2026-12-12'), note, '2026-12-12'), { day: '2026-12-12', goals, eaten: { kcal: 1300, protein: 60, carb: 120, fat: 35 } });
  assertEquals(withAdded(fuel('2026-12-11'), note, '2026-12-12')?.eaten.kcal, 300);
  const tomorrow = voiceAnswer(parsed([item('rabri', 300)], { logged }), new Date(2026, 11, 13), now).note;
  assertEquals(withAdded(fuel('2026-12-12'), tomorrow, '2026-12-12')?.eaten.kcal, 1000);
  assertEquals(withAdded(fuel('2026-12-12'), heardNothing('offline', 0), '2026-12-12'), null);
});
