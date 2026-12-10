// One exercise's progress across sessions, for the "Your progress" chart in the
// big exercise view. Pure: no React Native, no database.
//
// One point per session, oldest first: the heaviest weight lifted that day. An
// exercise done with no weight (push-ups, a plank) counts its best reps or its
// longest hold instead, so its line still moves.

export type ProgressUnit = 'kg' | 'reps' | 'sec';

export type ProgressPoint = { at: string; value: number };

export type ExerciseProgress = {
  unit: ProgressUnit;
  points: ProgressPoint[];
  latest: number | null;
  best: number | null;
  /** Latest minus first; null with fewer than two sessions. */
  change: number | null;
};

type SetRow = {
  exercise_id?: string | null;
  exercises?: { id?: string | null; name?: string | null; metric_type?: string | null } | null;
  weight_kg?: number | string | null;
  reps?: number | string | null;
  duration_seconds?: number | string | null;
  completed?: boolean | null;
  set_type?: string | null;
};

export type WorkoutRow = {
  started_at?: string | null;
  workout_sets?: SetRow[] | null;
  sets?: SetRow[] | null;
};

const num = (v: unknown): number => {
  const n = typeof v === 'string' ? Number(v) : (v as number);
  return Number.isFinite(n) ? n : 0;
};

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

/** The sets of one workout that belong to the exercise: by id, else by name. */
function setsFor(w: WorkoutRow, ex: { id?: string | null; name?: string | null }): SetRow[] {
  const rows = w.workout_sets ?? w.sets ?? [];
  const name = norm(ex.name);
  return rows.filter((s) => {
    if (s.completed === false) return false;
    // A warm-up is not a result.
    if (s.set_type === 'warmup') return false;
    if (ex.id && (s.exercise_id === ex.id || s.exercises?.id === ex.id)) return true;
    return !!name && norm(s.exercises?.name) === name;
  });
}

export function exerciseProgress(
  workouts: WorkoutRow[],
  ex: { id?: string | null; name?: string | null },
  maxPoints = 12,
): ExerciseProgress {
  const sessions = workouts
    .map((w) => ({ at: w.started_at ?? '', sets: setsFor(w, ex) }))
    .filter((s) => s.at && s.sets.length > 0)
    .sort((a, b) => a.at.localeCompare(b.at));

  // On an assisted exercise the weight is the help: more of it is not progress,
  // so the line counts reps there.
  const assisted = sessions.some((s) => s.sets.some((r) => r.exercises?.metric_type === 'assisted_bodyweight'));
  const anyWeight = !assisted && sessions.some((s) => s.sets.some((r) => num(r.weight_kg) > 0));
  const anyReps = sessions.some((s) => s.sets.some((r) => num(r.reps) > 0));
  const unit: ProgressUnit = anyWeight ? 'kg' : anyReps ? 'reps' : 'sec';
  const read = (r: SetRow) =>
    unit === 'kg' ? num(r.weight_kg) : unit === 'reps' ? num(r.reps) : num(r.duration_seconds);

  const points = sessions
    .map((s) => ({ at: s.at, value: Math.max(...s.sets.map(read)) }))
    .filter((p) => p.value > 0)
    .slice(-maxPoints);

  if (points.length === 0) return { unit, points, latest: null, best: null, change: null };
  const latest = points[points.length - 1].value;
  const best = Math.max(...points.map((p) => p.value));
  const change = points.length > 1 ? Math.round((latest - points[0].value) * 10) / 10 : null;
  return { unit, points, latest, best, change };
}
