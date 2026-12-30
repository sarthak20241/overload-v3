// Run with: deno test --allow-all lib/healthExport.test.ts
//
// Which finished workouts are written to Apple Health, and on which builds.

import { assertEquals } from "jsr:@std/assert@1";
import { cardioKind } from "./healthCardio.ts";
import { healthExportAllowed, healthWorkoutFor, STRENGTH_ACTIVITY, type FinishedWorkout } from "./healthExport.ts";

const T0 = Date.parse("2026-12-30T07:00:00Z");
const NOW = T0 + 3 * 3_600_000;
const w = (over: Partial<FinishedWorkout> = {}): FinishedWorkout => ({
  clientId: "abc",
  name: "Push",
  startedAtIso: new Date(T0).toISOString(),
  durationSeconds: 3600,
  exercises: [{ def: { muscle_group: "Chest" }, sets: [{}] }],
  ...over,
});
const cardio = { def: { muscle_group: "Cardio" }, sets: [{}] };

Deno.test("a lifting session is saved as strength training with its own times", () => {
  const h = healthWorkoutFor(w(), NOW)!;
  assertEquals([h.activityType, h.startMs, h.endMs], [STRENGTH_ACTIVITY, T0, T0 + 3_600_000]);
  assertEquals(h.metadata.HKMetadataKeySyncIdentifier, "overload-workout-abc");
});

Deno.test("cardio only, or no sets: not written; lifting plus cardio is", () => {
  assertEquals(healthWorkoutFor(w({ exercises: [cardio] }), NOW), null);
  assertEquals(healthWorkoutFor(w({ exercises: [{ def: { muscle_group: "Chest" }, sets: [] }] }), NOW), null);
  assertEquals(healthWorkoutFor(w({ exercises: [cardio, ...w().exercises] }), NOW) != null, true);
});

Deno.test("never ends in the future; bad times are not written", () => {
  assertEquals(healthWorkoutFor(w(), T0 + 60_000)!.endMs, T0 + 60_000);
  assertEquals(healthWorkoutFor(w(), T0 - 1), null);
  assertEquals(healthWorkoutFor(w({ startedAtIso: "x" }), NOW), null);
  assertEquals(healthWorkoutFor(w({ durationSeconds: 0 }), NOW), null);
});

Deno.test("what we write is never read back in as cardio", () => {
  assertEquals(cardioKind({ hub: "healthkit", activityType: STRENGTH_ACTIVITY }), null);
});

Deno.test("only on iPhone builds whose health text says we write", () => {
  const on = (version: string | null, os = "ios", dev = false) => healthExportAllowed({ os, version, dev });
  assertEquals([on("1.0.8"), on("1.0.9"), on("1.1"), on("1.0.10"), on(null), on("1.0.9", "android")], [false, true, true, true, false, false]);
  assertEquals(on("1.0.8", "ios", true), true);
});
