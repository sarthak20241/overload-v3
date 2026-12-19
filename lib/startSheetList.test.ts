import { assertEquals } from 'jsr:@std/assert@1';
import { oldestFirst } from './startSheetList.ts';

const r = (id: string, created_at?: string | null) => ({ id, created_at });
const ids = (rows: { id: string }[]) => rows.map((x) => x.id).join('');

Deno.test('the saved list (newest first) and the network list give the same order', () => {
  const saved = [r('c', '2026-03-01T00:00:00Z'), r('b', '2026-02-01T00:00:00Z'), r('a', '2026-01-01T00:00:00Z')];
  assertEquals(ids(oldestFirst(saved)), 'abc');
  assertEquals(ids(oldestFirst([...saved].reverse())), 'abc');
  assertEquals(ids(saved), 'cba');
});

Deno.test('a routine with no date goes last; equal dates keep their order', () => {
  const rows = [r('x', null), r('y'), r('b', '2026-01-01T00:00:00Z'), r('a', '2026-01-01T00:00:00Z')];
  assertEquals(ids(oldestFirst(rows)), 'baxy');
});
