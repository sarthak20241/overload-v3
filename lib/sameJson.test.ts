import { assertEquals, assertStrictEquals } from 'jsr:@std/assert';
import { sameJson, unlessSame } from './sameJson.ts';

Deno.test('the same data read again is the same', () => {
  assertEquals(sameJson([{ id: 1, n: 'a' }], [{ id: 1, n: 'a' }]), true);
  assertEquals(sameJson([{ id: 1 }], [{ id: 2 }]), false);
  assertEquals(sameJson(null, null), true);
  assertEquals(sameJson(null, { a: 1 }), false);
});

Deno.test('unlessSame keeps the old value for the same data, so React skips the redraw', () => {
  const prev = { rows: [1, 2, 3] };
  assertStrictEquals(unlessSame({ rows: [1, 2, 3] })(prev), prev);
  const next = { rows: [1, 2, 4] };
  assertStrictEquals(unlessSame(next)(prev), next);
});
