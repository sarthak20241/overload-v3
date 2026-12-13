// deno test --allow-all --no-check --unstable-sloppy-imports lib/setRows.test.ts
import { assertEquals, assertRejects } from 'jsr:@std/assert@1';
import { countedOnce, insertSetRows } from './setRows.ts';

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
  // 100 kg was counted, 50 kg is stored: the total gives 50 back, before the sets go out.
  const told: number[][] = [];
  await insertSetRows(client, [row], async (kg) => { told.push([kg, calls.length]); });
  assertEquals(told, [[50, 1]]);
  assertEquals(calls, [[row], [{ weight_kg: 5, reps: 10 }]]);
});

Deno.test('a database with the column keeps the whole total', async () => {
  const { calls, client } = db([]);
  await insertSetRows(client, [row], () => { throw new Error('not called'); });
  assertEquals(calls, [[row]]);
});

Deno.test('any other error is thrown after one try', async () => {
  const { calls, client } = db([new Error('offline')]);
  await assertRejects(() => insertSetRows(client, [row], async () => {}), Error, 'offline');
  assertEquals(calls.length, 1);
});

Deno.test('a save that stopped half way and runs again takes the kg off once', async () => {
  const missing = { code: 'PGRST204', message: "Could not find the 'weights_held' column of 'workout_sets' in the schema cache" };
  let entry = { totalVolumeKg: 100, exercises: [{ sets: [row] }] };
  for (const second of [new Error('offline'), null]) {
    const { client } = db([missing, second]);
    const run = insertSetRows(client, entry.exercises[0].sets, async (kg) => { entry = countedOnce(entry, kg); });
    if (second) await assertRejects(() => run); else await run;
    assertEquals(entry.totalVolumeKg, 50);
  }
});
