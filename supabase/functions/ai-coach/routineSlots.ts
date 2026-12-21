/** coach_find_routines rows as Drona reads them: each exercise says its target. */
import { countsReps, type SlotTargets, slotTarget } from "../_shared/slotTarget.ts";

type Row = Record<string, unknown>;

/**
 * Adds `target` ("8-10", "30 min", "5 km", or "none set") to each exercise and
 * drops the filler reps of a run or a hold, which read as its real target.
 */
export function withSlotTargets(routine: unknown): unknown {
  const r = routine as Row;
  if (!Array.isArray(r?.routine_exercises)) return routine;
  return {
    ...r,
    routine_exercises: (r.routine_exercises as Row[]).map((slot) => {
      const ex = (Array.isArray(slot.exercises) ? slot.exercises[0] : slot.exercises) as Row | null | undefined;
      const s: SlotTargets = { ...slot, metric_type: ex?.metric_type ?? "weight_reps" };
      const { reps_min, reps_max, ...rest } = slot;
      return { ...rest, ...(countsReps(s) ? { reps_min, reps_max } : {}), target: slotTarget(s) || "none set" };
    }),
  };
}
