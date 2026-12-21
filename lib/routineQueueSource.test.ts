// Run with: deno test --allow-all --no-check --unstable-sloppy-imports --import-map=lib/routineQueue.test-import-map.json lib/routineQueueSource.test.ts
//
// A routine saved from Drona's chat card goes through the offline queue. It
// was sent with no tag, so the plan log said "manual" and Drona told the user
// they had changed the routine alone.

import { assertEquals } from "jsr:@std/assert@1";
import { enqueueRoutine, flushRoutineQueue, type PendingRoutine } from "./routineQueue.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
function fakeDb() {
  const writes: [string, string, string | undefined][] = [];
  const request = (table: string, op: string): Any => {
    let source: string | undefined;
    const req: Any = {
      setHeader(_n: string, v: string) { source = v; return req; },
      eq: () => req,
      then(done: (v: unknown) => void) { writes.push([table, op, source]); done({ data: null, error: null }); },
    };
    return req;
  };
  const from = (t: string) => Object.fromEntries(["insert", "update", "upsert", "delete"].map((op) => [op, () => request(t, op)]));
  return { db: { from } as Any, writes };
}
const entry = (source?: "chat"): PendingRoutine => ({
  schema: 1, routineId: "r1", ownerId: "u", name: "Monday", description: null, color: null, createdAtIso: "",
  programPhaseId: "p1", phase: "queued", attempts: 0, nextAttemptAt: 0, createdAt: 0, ...(source ? { source } : {}),
  exercises: [{ def: { name: "Treadmill Run", muscle_group: "Cardio", category: "Cardio" }, resolvedExerciseId: "e1", order: 0,
    sets: 1, reps_min: 8, reps_max: 8, rest_seconds: 0, note: null, superset_group: null, target_duration_seconds: 1800 }],
});
const ALL = [["routines", "upsert"], ["routines", "update"], ["routine_exercises", "delete"], ["routine_exercises", "insert"]];

Deno.test("a routine saved from Drona's card is logged as chat, in every write", async () => {
  const { db, writes } = fakeDb();
  await enqueueRoutine("u", entry("chat"));
  assertEquals((await flushRoutineQueue(db, "u")).lastError, null);
  assertEquals(writes, ALL.map(([t, o]) => [t, o, "chat"]) as Any);
});

Deno.test("a routine the user saved on a screen stays untagged, which the database logs as manual", async () => {
  const { db, writes } = fakeDb();
  await enqueueRoutine("u", entry());
  await flushRoutineQueue(db, "u");
  assertEquals(writes, ALL.map(([t, o]) => [t, o, undefined]) as Any);
});
