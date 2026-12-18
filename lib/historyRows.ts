/**
 * History's rows: a server workout as the cards draw it, and the year its
 * grid shows put together from two reads (lib/recentWorkouts). Pure, so
 * `deno test lib/historyRows.test.ts` covers it.
 */
import { sameJson } from './sameJson.ts';

/** Set columns a card reads. The year read (lib/recentWorkouts) selects these same ones. */
export const SET_FIELDS = [
  'completed', 'duration_seconds', 'distance_m', 'resistance', 'set_type', 'rpe',
  'is_unilateral', 'reps_right', 'rpe_right', 'weight_kg_right', 'superset_group', 'weights_held',
] as const;

/**
 * One set with the fields a card reads. An empty one is left out: a year of
 * sets is kept on the phone. Weight and reps always stay (lib/previousPerformance
 * does Number() on them, and an absent one would be NaN).
 */
function historySet(s: any): any {
  const out: any = { weight_kg: s.weight_kg ?? null, reps: s.reps ?? null };
  for (const f of SET_FIELDS) if (s[f] != null) out[f] = s[f];
  if (out.weights_held === 1) delete out.weights_held; // absent means one
  return out;
}

/** A workout row with its sets grouped by exercise, and each session note on its exercise. */
export function toHistoryRow(w: any): any {
  // Per-exercise session notes, keyed by exercise so the grouping below can
  // hang each one off its exercise. Most match an exercise that has sets; one
  // written on an exercise with no completed sets has no set rows at all, and
  // is appended as a sets-less entry after the grouping.
  const noteByExercise: Record<string, any> = {};
  for (const n of w.workout_exercise_notes || []) {
    if (n?.exercise_id && typeof n.note === 'string') noteByExercise[n.exercise_id] = n;
  }
  // The server gives a workout's sets in no promised order. The offline editor
  // saves them back in the order shown, so put them as they were logged.
  const sets = [...(w.workout_sets || [])].sort((a: any, b: any) => (a.order ?? 0) - (b.order ?? 0));
  const byExercise: Record<string, any> = {};
  for (const s of sets) {
    const id = s.exercise_id;
    byExercise[id] ??= {
      exercise_id: id,
      name: s.exercises?.name || 'Exercise',
      muscle_group: s.exercises?.muscle_group,
      metric_type: s.exercises?.metric_type,
      note: noteByExercise[id]?.note ?? null,
      sets: [],
    };
    byExercise[id].sets.push(historySet(s));
  }
  // Notes written on an exercise the user logged no sets for ("shoulders felt
  // sore so I skipped this"). The row renders name + note only.
  for (const [id, n] of Object.entries(noteByExercise)) {
    byExercise[id] ??= {
      exercise_id: id,
      name: n.exercises?.name || 'Exercise',
      muscle_group: n.exercises?.muscle_group,
      metric_type: n.exercises?.metric_type,
      note: n.note,
      sets: [],
    };
  }
  return {
    ...w,
    exercises: Object.values(byExercise),
    workout_sets: sets.map((s: any) => ({ id: s.id })),
  };
}

/** Same rows in the same order. Rows that are the same object cost nothing, so a year compares fast. */
export function sameRows(a: unknown[], b: unknown[]): boolean {
  return a.length === b.length && a.every((row, i) => row === b[i] || sameJson(row, b[i]));
}
