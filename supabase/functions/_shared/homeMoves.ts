/**
 * Moves for a day with no equipment: the body, the floor, a wall, a chair, a
 * step, a towel. Picked by hand, because the shared exercise list cannot answer
 * this: ranked by its tags alone it offered a sprinter's jump for a leg press
 * and a neck hold for a lateral raise (2026-12-12, read over every real plan).
 *
 * Per muscle, best first. The movement (`pattern`) decides which one stands in
 * for which lift. Where the list has the exercise under the same name, that row
 * is used, with its picture and history; the others are made when the workout
 * starts, the way Drona's own one-day exercises already are.
 */
import type { EngineExercise } from './weekPlan.ts';

type Move = [name: string, group: string, target: string, pattern: string, metric?: string];

const MOVES: Move[] = [
  ['Push-up', 'Chest', 'Mid Chest', 'horizontal_press'],
  ['Decline Push-Up', 'Chest', 'Upper Chest', 'horizontal_press'],
  ['Push-Up Wide', 'Chest', 'Mid Chest', 'fly'],
  ['Incline Push-Up', 'Chest', 'Lower Chest', 'dip'],

  ['Pike Push-Up', 'Shoulders', 'Front Delts', 'vertical_press'],
  ['Prone Y Raise', 'Shoulders', 'Rear Delts', 'reverse_fly'],
  ['Wall Slide', 'Shoulders', 'Side Delts', 'raise'],

  ['Push-Ups - Close Triceps Position', 'Triceps', 'Triceps', 'elbow_extension'],
  ['Chair Dip', 'Triceps', 'Triceps', 'dip'],
  ['Body Tricep Press', 'Triceps', 'Triceps', 'horizontal_press'],

  ['Doorway Towel Row', 'Back', 'Upper Back', 'horizontal_pull'],
  ['Prone Lat Pulldown', 'Back', 'Lats', 'vertical_pull'],
  ['Superman', 'Back', 'Lower Back', 'back_extension'],
  ['Reverse Snow Angel', 'Back', 'Upper Back', 'pullover'],

  ['Towel Curl', 'Biceps', 'Biceps', 'curl'],

  ['Bodyweight Squat', 'Quads', 'Quads', 'squat'],
  ['Bodyweight Split Squat', 'Quads', 'Quads', 'lunge'],
  ['Wall Sit', 'Quads', 'Quads', 'leg_extension', 'duration'],
  ['Bodyweight Walking Lunge', 'Quads', 'Quads', 'lunge'],

  ['Single-Leg Bodyweight Romanian Deadlift', 'Hamstrings', 'Hamstrings', 'hinge'],
  ['Sliding Leg Curl', 'Hamstrings', 'Hamstrings', 'leg_curl'],
  ['Glute Bridge Walkout', 'Hamstrings', 'Hamstrings', 'back_extension'],

  ['Glute Bridge', 'Glutes', 'Glute Max', 'hip_thrust'],
  ['Glute Kickback', 'Glutes', 'Glute Max', 'hip_kickback'],
  ['Side-Lying Leg Raise', 'Glutes', 'Glute Med', 'hip_abduction'],

  ['Single Leg Standing Calf Raise', 'Calves', 'Gastrocnemius', 'calf_raise'],

  ['Crunches', 'Core', 'Abs', 'crunch'],
  ['Reverse Crunch', 'Core', 'Lower Abs', 'leg_raise'],
  ['Plank', 'Core', 'Core', 'plank', 'duration'],
  ['Russian Twist', 'Core', 'Obliques', 'rotation'],
  ['Dead Bug', 'Core', 'Core', 'rollout'],

  ['Outdoor Walk', 'Cardio', 'Cardio', 'cardio', 'distance_duration'],
];

const key = (s: string) => s.trim().toLowerCase();
export const HOME_MOVE_NAMES: ReadonlySet<string> = new Set(MOVES.map((m) => key(m[0])));

/** The moves as exercises, in list order, each on its own row of `catalog` when it has one. */
export function homeMoves(catalog: EngineExercise[]): EngineExercise[] {
  const rows = new Map(catalog.map((e) => [key(e.name), e] as const));
  return MOVES.map(([name, muscle_group, target_muscle, swap_pattern, metric_type]) => ({
    id: rows.get(key(name))?.id ?? `home:${key(name)}`,
    name: rows.get(key(name))?.name ?? name,
    muscle_group,
    target_muscle,
    swap_pattern,
    category: 'Bodyweight',
    metric_type: metric_type ?? 'bodyweight_reps',
  }));
}
