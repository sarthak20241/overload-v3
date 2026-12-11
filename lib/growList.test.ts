import { assertEquals, assertStrictEquals } from 'jsr:@std/assert';
import { nextShown, takeGrouped } from './growList.ts';

Deno.test('each step adds rows and stops at the total', () => {
  assertEquals(nextShown(8, 84, 10), 18);
  assertEquals(nextShown(78, 84, 10), 84);
  assertEquals(nextShown(84, 84, 10), 84);
  assertEquals(nextShown(8, 3, 10), 3);
});

Deno.test('grouped rows are cut to the first rows overall, in order', () => {
  const groups = [
    { key: 'dec', items: [1, 2, 3] },
    { key: 'nov', items: [4, 5, 6, 7] },
    { key: 'oct', items: [8] },
  ];
  const cut = takeGrouped(groups, 5);
  assertEquals(cut.map((g) => [g.key, g.items]), [['dec', [1, 2, 3]], ['nov', [4, 5]]]);
});

Deno.test('a whole group keeps its own object; nothing shown gives no group', () => {
  const groups = [{ key: 'dec', items: [1, 2] }, { key: 'nov', items: [3] }];
  const cut = takeGrouped(groups, 3);
  assertStrictEquals(cut[0], groups[0]);
  assertStrictEquals(cut[1], groups[1]);
  assertEquals(takeGrouped(groups, 0), []);
});
