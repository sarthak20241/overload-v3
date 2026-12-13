// Per-set helpers shared across the live logger, the edit screen, the coach recap
// and the persisted/server volume math, so the four sites never drift apart.

/** The fields any set-shaped object needs for a volume contribution. */
export interface VolumeSet {
  weight_kg: number;
  reps: number;
  set_type?: string | null;
  is_unilateral?: boolean | null;
  reps_right?: number | null;
  /** Per-side weight (migration 0059). null/undefined => same as weight_kg. */
  weight_kg_right?: number | null;
  /** 2 = a dumbbell in each hand (weight_kg is ONE of them). Absent, as on every older set = 1. */
  weights_held?: number | null;
}

/**
 * Volume (kg) contributed by ONE set. Warmups contribute 0 (mirrors the server
 * recompute + all PR/volume math). A unilateral set adds the RIGHT side with its
 * own weight: weight_kg×reps + (weight_kg_right ?? weight_kg)×reps_right. Two
 * dumbbells count twice (weights_held), but never on a one-side set. Keep
 * this the single source of truth — the live memo, confirmFinish, the edit
 * recompute, analytics and the coach review total all call it, matching
 * recompute_user_volume_stat in SQL.
 */
export function setVolumeKg(s: VolumeSet): number {
  if (s.set_type === 'warmup') return 0;
  if (s.is_unilateral) return s.weight_kg * s.reps + (s.weight_kg_right ?? s.weight_kg) * (s.reps_right ?? 0);
  return s.weight_kg * s.reps * (s.weights_held ?? 1);
}

/** This set's volume counts two dumbbells: not a warm-up, not one side at a time. */
export function countsPair(s: VolumeSet): boolean {
  return s.weights_held === 2 && !s.is_unilateral && setVolumeKg(s) > 0;
}
