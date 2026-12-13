// The weight and distance boxes of a workout hold text in the person's own unit.
// The workout screen and the live card (components/workout/WorkoutGlance.tsx)
// both turn that text back into kg and metres with these.
import type { ActiveWorkoutExercise } from '@/lib/types';
import { distanceTextIn, liftTextIn, type DistanceUnit, type WeightUnit } from './unitPrefs.ts';

// The kg and metres an exercise's boxes can have been filled from. A value
// logged as it was shown then saves as the exact one it came from (parseLift).
export function knownWeights(ex: ActiveWorkoutExercise | undefined): (number | null | undefined)[] {
  if (!ex) return [];
  return [
    ...(ex.previousSets ?? []).map((s) => s.weight_kg),
    ...ex.sets.flatMap((s) => [s.weight_kg, s.weight_kg_right]),
    ex.allTimeBestWeight,
  ];
}
export function knownDistances(ex: ActiveWorkoutExercise | undefined): (number | null | undefined)[] {
  return ex ? [...ex.sets.map((s) => s.distance_m), ex.targetDistanceM] : [];
}

export type InputUnits = { lift: WeightUnit; distance: DistanceUnit };
/** The half-typed boxes of each exercise (lib/activeWorkoutPersistence InputDraft), moved to another unit. */
export function draftsInUnits<D extends { weight: string; distance?: string }>(
  drafts: Record<string, D>, was: InputUnits, now: InputUnits, exercises: ActiveWorkoutExercise[],
): Record<string, D> {
  return Object.fromEntries(Object.entries(drafts).map(([id, d]) => {
    const ex = exercises.find((e) => e.exercise.id === id);
    return [id, {
      ...d,
      weight: liftTextIn(d.weight, was.lift, now.lift, knownWeights(ex)),
      ...(d.distance != null && { distance: distanceTextIn(d.distance, was.distance, now.distance, knownDistances(ex)) }),
    }];
  }));
}
