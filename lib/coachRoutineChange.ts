import { WORKOUT_ID } from './coachFinishedWorkout';

export interface RoutineSlotChange {
  exerciseId: string;
  sets: number;
  repsMin: number;
  repsMax: number;
  restSeconds: number;
  durationSeconds: number | null;
  distanceM: number | null;
  supersetGroup: number | null;
  note: string | null;
}

export interface CoachRoutineChange {
  id?: string;
  name?: string;
  description?: string | null;
  slots?: RoutineSlotChange[];
}

export function parseRoutineChange(input: Record<string, unknown>, editing: boolean): CoachRoutineChange | null {
  const id = input.id;
  if (editing && (typeof id !== 'string' || !WORKOUT_ID.test(id))) return null;
  const name = input.name;
  const description = input.description;
  if ((!editing || name !== undefined) && (typeof name !== 'string' || !name.trim() || name.trim().length > 80)) return null;
  if (description != null && (typeof description !== 'string' || description.trim().length > 500)) return null;
  const list = input.slots;
  if (list === undefined && (!editing || (name === undefined && description === undefined))) return null;
  if (list !== undefined && (!Array.isArray(list) || list.length < 1 || list.length > 30)) return null;
  const slots: RoutineSlotChange[] = [];
  const ids = new Set<string>();
  for (const row of list ?? []) {
    if (!row || typeof row !== 'object' || typeof row.exercise_id !== 'string' || !WORKOUT_ID.test(row.exercise_id) || ids.has(row.exercise_id)) return null;
    const values = [
      [row.sets, 1, 20], [row.reps_min, 1, 200], [row.reps_max, 1, 200], [row.rest_seconds, 0, 1800],
      [row.duration_seconds, 1, 86400], [row.distance_m, 1, 1000000], [row.superset_group, 1, 30],
    ];
    if (values.some(([value, min, max]) => value != null && (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max))) return null;
    const repsMin = row.reps_min ?? row.reps_max ?? 8;
    const repsMax = row.reps_max ?? repsMin;
    if (repsMax < repsMin || (row.note != null && (typeof row.note !== 'string' || row.note.trim().length > 250))) return null;
    ids.add(row.exercise_id);
    slots.push({
      exerciseId: row.exercise_id, sets: row.sets ?? 3, repsMin, repsMax, restSeconds: row.rest_seconds ?? 90,
      durationSeconds: row.duration_seconds ?? null, distanceM: row.distance_m ?? null,
      supersetGroup: row.superset_group ?? null, note: row.note?.trim() || null,
    });
  }
  return {
    ...(editing ? { id: id as string } : {}),
    ...(typeof name === 'string' ? { name: name.trim() } : {}),
    ...(description !== undefined ? { description: description?.trim() || null } : {}),
    ...(list !== undefined ? { slots } : {}),
  };
}
