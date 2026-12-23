/** The prescription, not a live routine reference. Shared by Deno and Expo:
 * keep this module free of runtime-specific imports. */
export type RecommendationSnapshot = {
  kind: 'planned' | 'rest' | 'new';
  source: 'plan' | 'routine' | 'history' | 'drona' | 'rest' | 'none';
  name: string | null;
  reason: string | null;
  exercises: RecommendationExercise[];
  /** This is the first day after the plan first asked for it: the workout reminder says so (stillOpen.ts). */
  still_open?: true;
};
type RecommendationExercise = {
  name: string;
  sets: number | null;
  reps_min: number | null;
  reps_max: number | null;
  target_duration_seconds: number | null;
  target_distance_m: number | null;
};
type Slot = Partial<Omit<RecommendationExercise, 'name'>> & {
  name?: string | null;
  order?: number | null;
  metric_type?: string | null;
  exercises?: { name?: string | null; metric_type?: string | null }
    | { name?: string | null; metric_type?: string | null }[] | null;
};
const positive = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

export function recommendationSnapshot(input: {
  kind: RecommendationSnapshot['kind'];
  source: RecommendationSnapshot['source'];
  name?: string | null;
  reason?: string | null;
  slots?: readonly Slot[] | null;
  stillOpen?: boolean;
}): RecommendationSnapshot {
  const exercises = [...(input.slots ?? [])]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .flatMap((slot): RecommendationExercise[] => {
      const exercise = Array.isArray(slot.exercises) ? slot.exercises[0] : slot.exercises;
      const name = (exercise?.name ?? slot.name)?.trim().slice(0, 240);
      if (!name) return [];
      const metric = exercise?.metric_type ?? slot.metric_type;
      const reps = !metric || /reps|bodyweight/.test(metric);
      return [{
        name,
        sets: positive(slot.sets),
        reps_min: reps ? positive(slot.reps_min) : null,
        reps_max: reps ? positive(slot.reps_max) : null,
        target_duration_seconds: positive(slot.target_duration_seconds),
        target_distance_m: positive(slot.target_distance_m),
      }];
    });
  return {
    kind: input.kind,
    source: input.source,
    name: input.name?.trim().slice(0, 240) || null,
    reason: input.reason?.trim().slice(0, 1000) || null,
    exercises: input.kind === 'planned' ? exercises : [],
    ...(input.stillOpen ? { still_open: true as const } : {}),
  };
}
