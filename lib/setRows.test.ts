// deno test --allow-all --no-check --unstable-sloppy-imports lib/setRows.test.ts
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { insertSetRows } from './setRows.ts';

// deno-lint-ignore no-explicit-any
function db(errors: any[]): { calls: any[]; client: any } {
  // deno-lint-ignore no-explicit-any
  const calls: any[] = [];
  // deno-lint-ignore no-explicit-any
  return { calls, client: { from: () => ({ insert: (rows: any) => { calls.push(rows); return Promise.resolve({ error: errors[calls.length - 1] ?? null }); } }) } };
}
const row = { weight_kg: 5, reps: 10, weights_held: 2 };

Deno.test('a database without weights_held still gets the sets', async () => {
  const { calls, client } = db([{ code: 'PGRST204', message: "Could not find the 'weights_held' column of 'workout_sets' in the schema cache" }]);
  // 100 kg was counted, 50 kg is stored: the total gives 50 back.
  assertEquals(await insertSetRows(client, [row]), 50);
  assertEquals(calls, [[row], [{ weight_kg: 5, reps: 10 }]]);
});

Deno.test('a database with the column keeps the whole total', async () => {
  const { calls, client } = db([]);
  assertEquals(await insertSetRows(client, [row]), 0);
  assertEquals(calls, [[row]]);
});

Deno.test('any other error is thrown after one try', async () => {
  const { calls, client } = db([new Error('offline')]);
  await assertRejects(() => insertSetRows(client, [row]), Error, 'offline');
  assertEquals(calls.length, 1);
});
