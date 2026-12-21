/**
 * What one set of a routine slot asks for, in words: "8-10", "30 min", "45s",
 * "5 km", "30 min / 5 km".
 *
 * Every row has reps_min and reps_max, also a run or a plank: the columns are
 * not null, so those rows carry a filler (8-8, 8-12). Read as reps, a 30 min
 * treadmill said "8-8" and Drona told a user their 30 minutes were missing. So
 * reps count only for a type that is counted in reps.
 *
 * The SQL twin is private.slot_target (20261222140000_routine_targets_for_coach.sql).
 * No imports.
 */

/** exercises.metric_type values that log reps (lib/exercises.ts METRIC_TYPES). */
const REP_TYPES = new Set(["weight_reps", "bodyweight_reps", "weighted_bodyweight", "assisted_bodyweight"]);

export interface SlotTargets {
  metric_type?: unknown;
  reps_min?: unknown;
  reps_max?: unknown;
  target_duration_seconds?: unknown;
  target_distance_m?: unknown;
}

const pos = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
};
const short = (n: number) => String(Math.round(n * 100) / 100);

/** Is this slot counted in reps? With no type known, a time or distance says no. */
export function countsReps(s: SlotTargets): boolean {
  if (typeof s.metric_type === "string" && s.metric_type) return REP_TYPES.has(s.metric_type);
  return !pos(s.target_duration_seconds) && !pos(s.target_distance_m);
}

export function repsRange(s: SlotTargets): string {
  const [lo, hi] = [pos(s.reps_min), pos(s.reps_max)];
  return !lo || !hi || lo === hi ? (hi || lo ? `${hi || lo}` : "") : `${lo}-${hi}`;
}

export function durationText(seconds: unknown): string {
  const s = Math.round(pos(seconds));
  return !s ? "" : s % 60 === 0 ? `${s / 60} min` : `${s}s`;
}

export function distanceText(meters: unknown): string {
  const m = pos(meters);
  return !m ? "" : m >= 1000 ? `${Math.round(m / 10) / 100} km` : `${short(m)} m`;
}

/** One set's target, or "" when the slot sets none. */
export function slotTarget(s: SlotTargets): string {
  return [countsReps(s) ? repsRange(s) : "", durationText(s.target_duration_seconds), distanceText(s.target_distance_m)]
    .filter(Boolean).join(" / ");
}

/** "3x8-10", "1x30 min", or "3 sets, no time or distance set". */
export function setsTimesTarget(s: SlotTargets & { sets?: unknown }): string {
  const target = slotTarget(s);
  if (target) return `${s.sets ?? "?"}x${target}`;
  return `${s.sets ?? "?"} sets, no ${countsReps(s) ? "reps" : "time or distance"} set`;
}
