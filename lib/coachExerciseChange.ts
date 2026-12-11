import { ALL_MUSCLE_GROUPS, CATEGORIES, METRIC_TYPES, type MetricType } from './exercises';
import { WORKOUT_ID } from './coachFinishedWorkout';

export type CustomExerciseFields = { name: string; muscle_group: string; category: string; metric_type: MetricType };
export type CoachExerciseChange =
  | { mode: 'create'; patch: CustomExerciseFields }
  | { mode: 'edit'; id: string; patch: Partial<CustomExerciseFields> }
  | { mode: 'delete'; id: string };

export function parseExerciseChange(input: Record<string, unknown>, mode: CoachExerciseChange['mode']): CoachExerciseChange | null {
  const id = input.id;
  if (mode !== 'create' && (typeof id !== 'string' || !WORKOUT_ID.test(id))) return null;
  if (mode === 'delete') return { mode, id: id as string };
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  const muscle = ALL_MUSCLE_GROUPS.find((group) => group === input.muscle_group);
  const category = CATEGORIES.find((equipment) => equipment === input.category);
  const metric = METRIC_TYPES.find((type) => type.value === input.metric_type)?.value;
  if ((input.name !== undefined && (!name || name.length > 100)) || (input.muscle_group !== undefined && !muscle) ||
      (input.category !== undefined && !category) || (input.metric_type !== undefined && !metric)) return null;
  if (mode === 'create') {
    return name && muscle && category && metric ? { mode, patch: { name, muscle_group: muscle, category, metric_type: metric } } : null;
  }
  const patch = { ...(name ? { name } : {}), ...(muscle ? { muscle_group: muscle } : {}),
    ...(category ? { category } : {}), ...(metric ? { metric_type: metric } : {}) };
  return Object.keys(patch).length ? { mode, id: id as string, patch } : null;
}
