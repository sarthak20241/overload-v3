// The effort score on its way to the server: saved with the workout, and a
// database that has no `effort` column yet still gets the workout.
import { assertEquals } from 'jsr:@std/assert@1';
import { flushPendingWorkout, type PendingWorkout } from './syncQueue.ts';

const entry = (over: Partial<PendingWorkout> = {}): PendingWorkout => ({
  schema: 1, clientId: 'c1', ownerId: 'u1', name: 'Push', notes: null,
  startedAtIso: '2026-12-31T08:00:00.000Z', durationSeconds: 3600, totalVolumeKg: 0, linkedRoutineId: null,
  warmup: 'moves', warmupMoves: ['Cat-Cow'], effort: 8, exercises: [], phase: 'queued',
  serverWorkoutId: null, attempts: 0, nextAttemptAt: 0, createdAt: 0, ...over,
} as PendingWorkout);

/** Records each workouts insert, then stops the flush there. */
async function inserts(e: PendingWorkout, hasColumn: boolean): Promise<Record<string, unknown>[]> {
  const seen: Record<string, unknown>[] = [];
  const db = {
    from: () => ({
      insert: (row: Record<string, unknown>) => ({
        select: () => ({
          single: () => {
            seen.push(row);
            if ('effort' in row && !hasColumn) {
              return Promise.resolve({ data: null, error: { code: 'PGRST204', message: "Could not find the 'effort' column of 'workouts' in the schema cache" } });
            }
            return Promise.resolve({ data: null, error: { code: 'STOP1', message: 'stop here' } });
          },
        }),
      }),
    }),
  };
  // deno-lint-ignore no-explicit-any
  await flushPendingWorkout(db as any, 'u1', e).catch(() => {});
  return seen;
}

Deno.test('the score is saved with the workout', async () => {
  const [row, ...more] = await inserts(entry(), true);
  assertEquals([row.effort, more.length], [8, 0]);
});

Deno.test('no effort column yet: the same workout is sent again without it, warm-up kept', async () => {
  const rows = await inserts(entry(), false);
  assertEquals(rows.length, 2);
  const { effort: _, ...rest } = rows[0];
  assertEquals(rows[1], rest);
  assertEquals(rows[1].warmup_moves, ['Cat-Cow']);
});

Deno.test('a workout queued by an older app has no score and sends none', async () => {
  const rows = await inserts(entry({ effort: undefined }), false);
  assertEquals([rows.length, 'effort' in rows[0]], [1, false]);
});
