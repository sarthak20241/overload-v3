/**
 * Overload workouts -> Apple Health, for people who switch it on (health screen).
 *
 * Only a session with lifting in it is written. A cardio-only session is not:
 * the watch or phone usually saved that run itself, and lib/healthCardioSync
 * would read ours back in as a new workout. Strength is never imported, so a
 * written session cannot come back.
 *
 * No calories are written: Overload does not measure them, and a guess would
 * move the user's Activity rings.
 *
 * Pure on purpose: no imports, so `deno test lib/healthExport.test.ts` reaches it.
 */

/**
 * First store version whose Info.plist says Overload writes workouts
 * (NSHealthUpdateUsageDescription). Older builds tell the user "It never
 * writes", so an OTA must not ask them.
 */
export const HEALTH_EXPORT_FROM_VERSION = [1, 0, 9] as const;

/** HKWorkoutActivityType.traditionalStrengthTraining */
export const STRENGTH_ACTIVITY = 50;

export function healthExportAllowed(s: { os: string; version: string | null; dev: boolean }): boolean {
  if (s.os !== 'ios') return false;
  if (s.dev) return true;
  if (!s.version || !/^\d+(\.\d+)*$/.test(s.version.trim())) return false;
  const parts = s.version.trim().split('.').map((n) => parseInt(n, 10));
  for (let i = 0; i < HEALTH_EXPORT_FROM_VERSION.length; i++) {
    const a = parts[i] ?? 0;
    const b = HEALTH_EXPORT_FROM_VERSION[i];
    if (a !== b) return a > b;
  }
  return true;
}

/** The part of a finished workout (lib/syncQueue PendingWorkout) this needs. */
export interface FinishedWorkout {
  clientId: string;
  name: string;
  startedAtIso: string;
  durationSeconds: number;
  exercises: { def: { muscle_group: string }; sets: unknown[] }[];
}

export interface HealthWorkout {
  activityType: number;
  startMs: number;
  endMs: number;
  metadata: Record<string, string | number>;
}

/** What to save in Apple Health, or null when this workout is not written. */
export function healthWorkoutFor(w: FinishedWorkout, nowMs: number): HealthWorkout | null {
  const lifted = w.exercises.some((e) => e.sets.length > 0 && e.def.muscle_group.trim().toLowerCase() !== 'cardio');
  if (!lifted) return null;
  const startMs = Date.parse(w.startedAtIso);
  if (!Number.isFinite(startMs) || !(w.durationSeconds > 0)) return null;
  // A start time moved by hand can put the end in the future.
  const endMs = Math.min(startMs + w.durationSeconds * 1000, nowMs);
  if (endMs <= startMs) return null;
  return {
    activityType: STRENGTH_ACTIVITY,
    startMs,
    endMs,
    metadata: {
      // The same sync id twice replaces the first copy instead of adding one.
      HKMetadataKeySyncIdentifier: `overload-workout-${w.clientId}`,
      HKMetadataKeySyncVersion: 1,
      HKWorkoutBrandName: w.name,
    },
  };
}
