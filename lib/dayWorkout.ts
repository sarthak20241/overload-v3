/**
 * A workout for one day only, set by Drona from chat (`plan_day_workout`): a
 * changed version of a saved routine ("3 sets of bench today, leg press for
 * squats") or a brand-new one-off ("hotel gym today"). The saved routine is
 * never changed.
 *
 * Where it lives: planned_days.workout (the daily-suggestion function, mode
 * "plan", checks and saves it). The dashboard shows it on the TODAY card as a
 * routine-shaped object (dayWorkoutRoutine), the preview sheet draws it like
 * any routine, and Start hands it to the workout screen once
 * (setDayWorkoutStart), which builds the session from it.
 *
 * Pure apart from the one-shot hand-off; it imports only the shared rules and units.
 * Tested in lib/dayWorkout.test.ts.
 */
import { addDaysISO, cleanDayWorkout, isISODay, PLAN_DAYS_AHEAD, type DayWorkout, type DayWorkoutExercise } from '../supabase/functions/_shared/plannedDays';
import { distanceNum, loadableKg, weightText, type Units } from './unitPrefs';
import { tr } from './i18n.ts';

export type { DayWorkout, DayWorkoutExercise };

export interface RoutineRef {
  id: string;
  name?: string | null;
}

export interface CoachDayWorkout {
  summary: string;
  day: string;
  /** The saved routine it was made from. Null: a one-off. */
  base: RoutineRef | null;
  /** The routine name Drona gave, even when it matched nothing (for the reason). */
  baseName: string | null;
  workout: DayWorkout;
  /** Why the card cannot apply, for the user. Null = it can. */
  problem: string | null;
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

function matchRoutine(name: string, routines: ReadonlyArray<RoutineRef>): RoutineRef | null {
  const exact = routines.find((r) => (r.name ?? '') === name);
  if (exact) return exact;
  const loose = routines.filter((r) => norm(r.name ?? '') === norm(name));
  return loose.length === 1 ? loose[0] : null;
}

/**
 * Normalize a `plan_day_workout` tool input. Null when there is no workout to
 * show at all. A card that cannot apply (a routine they do not have, a day
 * that passed) still shows, with `problem`.
 */
export function parseCoachDayWorkout(
  input: Record<string, unknown> | null | undefined,
  routines: ReadonlyArray<RoutineRef>,
  today: string,
): CoachDayWorkout | null {
  if (!input || typeof input !== 'object') return null;
  const cleaned = cleanDayWorkout({ name: input.name, exercises: input.exercises });
  if ('error' in cleaned) return null;
  const rawDay = typeof input.date === 'string' ? input.date.trim() : '';
  const day = isISODay(rawDay) ? rawDay : today;
  const baseName = typeof input.based_on_routine === 'string' && input.based_on_routine.trim()
    ? input.based_on_routine.trim().slice(0, 80)
    : null;
  const base = baseName ? matchRoutine(baseName, routines) : null;
  const problems: string[] = [];
  if (baseName && !base) problems.push(tr('You have no saved routine called "{baseName}".', { baseName }));
  if (day < today) problems.push(tr('That day has passed.'));
  else if (day > addDaysISO(today, PLAN_DAYS_AHEAD)) problems.push(tr('That day is more than four weeks away.'));
  return {
    summary: typeof input.summary === 'string' ? input.summary.trim().slice(0, 300) : '',
    day,
    base,
    baseName,
    workout: cleaned.workout,
    problem: problems.length > 0 ? problems.join(' ') : null,
  };
}

/** "3 x 8-10 · 20 kg · rest 2:00", "3 x 45s", for the card and the preview. */
export function dayExerciseLine(e: DayWorkoutExercise, units: Pick<Units, 'lift' | 'distance'>): string {
  const amount = e.reps_min > 0
    ? (e.reps_min === e.reps_max ? `${e.reps_min}` : `${e.reps_min}-${e.reps_max}`)
    : e.target_duration_seconds
    ? `${e.target_duration_seconds}s`
    : e.target_distance_m
    ? `${e.target_distance_m >= 1000 ? `${distanceNum(e.target_distance_m, units.distance)} ${units.distance}` : `${e.target_distance_m} m`}`
    : '';
  const parts = [`${e.sets} x ${amount}`.trim()];
  if (e.weight_kg) parts.push(weightText(loadableKg(e.weight_kg, units.lift), units.lift, ' '));
  const m = Math.floor(e.rest_seconds / 60);
  const sec = e.rest_seconds % 60;
  parts.push(tr('rest {m}:{padStart}', { m, padStart: String(sec).padStart(2, '0') }));
  return parts.join(' · ');
}

/** What the daily-suggestion function's mode "plan" takes for this card. */
export function dayWorkoutChange(c: CoachDayWorkout): { day: string; action: 'workout'; routine_id: string | null; workout: DayWorkout } {
  return { day: c.day, action: 'workout', routine_id: c.base?.id ?? null, workout: c.workout };
}

/** The id a one-off starts under: the workout screen's blank session, so it links to no routine. */
export const ONE_OFF_ID = 'new';

/**
 * A day's workout in the routine shape the TODAY card, the preview sheet and
 * the workout screen read (routines with routine_exercises(exercises(*))).
 * A changed routine keeps its routine's id, so the finished session counts as
 * that routine; a one-off takes ONE_OFF_ID. Exercises the device knows keep
 * their real ids (`known`); the rest get temp ids, resolved by name when the
 * session starts, as a library add does.
 */
export function dayWorkoutRoutine(
  day: string,
  workout: DayWorkout,
  baseRoutineId: string | null,
  userId: string,
  known?: (name: string) => { id: string; name: string; muscle_group: string; category: string; metric_type?: string | null } | null,
) {
  return {
    id: baseRoutineId ?? ONE_OFF_ID,
    user_id: userId,
    name: workout.name,
    created_at: `${day}T00:00:00`,
    /** Marks it as a day's own workout, not a saved routine. */
    day_workout: day,
    routine_exercises: workout.exercises.map((e, i) => {
      const hit = known?.(e.name) ?? null;
      const id = hit?.id ?? `temp-day-${day}-${i}`;
      return {
        exercise_id: id,
        sets: e.sets,
        reps_min: e.reps_min,
        reps_max: e.reps_max,
        rest_seconds: e.rest_seconds,
        order: i,
        note: e.note,
        superset_group: null,
        target_duration_seconds: e.target_duration_seconds,
        target_distance_m: e.target_distance_m,
        target_weight_kg: e.weight_kg,
        exercises: hit
          ? { id, name: hit.name, muscle_group: hit.muscle_group, category: hit.category, metric_type: hit.metric_type ?? e.metric_type }
          : { id, name: e.name, muscle_group: e.muscle_group, category: e.category, metric_type: e.metric_type },
      };
    }),
  };
}

export type DayWorkoutRoutine = ReturnType<typeof dayWorkoutRoutine>;

// ── Start hand-off ──────────────────────────────────────────────────────────
// The TODAY preview hands the day's workout to the workout screen once, under
// the id it opens (the routine's, or 'new'). It goes stale after ten minutes,
// so a later plain start of that routine, or a blank workout, never picks it up.
export const DAY_START_TTL_MS = 10 * 60_000;
let pendingStart: { routine: DayWorkoutRoutine; at: number } | null = null;

export function setDayWorkoutStart(routine: DayWorkoutRoutine, now: number = Date.now()): void {
  pendingStart = { routine, at: now };
}

/** The handed-over workout for this screen id, without using it up. */
export function peekDayWorkoutStart(id: string, now: number = Date.now()): DayWorkoutRoutine | null {
  if (!pendingStart || pendingStart.routine.id !== id) return null;
  if (now - pendingStart.at > DAY_START_TTL_MS) {
    pendingStart = null;
    return null;
  }
  return pendingStart.routine;
}

export function clearDayWorkoutStart(): void {
  pendingStart = null;
}
