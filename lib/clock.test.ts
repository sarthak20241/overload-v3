import { assertEquals } from 'jsr:@std/assert';
import { clockText, createClock, restView } from './clock.ts';

Deno.test('a clock tells its listeners only about a real change', () => {
  const c = createClock();
  let calls = 0;
  const stop = c.subscribe(() => { calls++; });
  c.set(1); c.set(1); c.set(2);
  assertEquals([c.get(), calls], [2, 2]);
  stop();
  c.set(3);
  assertEquals(calls, 2);
});

Deno.test('a listener that leaves during a tick does not stop the others', () => {
  const c = createClock();
  const seen: string[] = [];
  const stopA = c.subscribe(() => { seen.push('a'); stopA(); });
  c.subscribe(() => seen.push('b'));
  c.set(1); c.set(2);
  assertEquals(seen, ['a', 'b', 'b']);
});

Deno.test('a rest counts down to its target, then up with a plus', () => {
  assertEquals(restView(0, 90), { done: false, lastSeconds: 0, percent: 0, shown: 90 });
  assertEquals(restView(87, 90).lastSeconds, 3);
  assertEquals(restView(89, 90).lastSeconds, 1);
  assertEquals(restView(90, 90), { done: true, lastSeconds: 0, percent: 100, shown: 0 });
  assertEquals(restView(95, 90).shown, 5);
});

Deno.test('a rest with no target only counts up', () => {
  assertEquals(restView(40, 0), { done: false, lastSeconds: 0, percent: 0, shown: 40 });
});

Deno.test('clock text', () => {
  assertEquals([clockText(7), clockText(307), clockText(3900)], ['00:07', '05:07', '1:05:00']);
});
