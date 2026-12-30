/**
 * Did a plan card save after all? The card's request can lose its answer (a
 * slow phone network, the time limit) after the server saved the days. On
 * 2026-12-30 a card said "Not set. No connection" while the server had answered
 * 200. So before the app says a change failed, lib/dailySuggestion reads
 * planned_days back and asks here.
 *
 * It compares what the days hold, not when they were written: the phone's clock
 * can be wrong, and a day that already holds what the card asks for is set.
 *
 * Pure. Its only import is the shared plan rules. Tested in lib/planSaved.test.ts.
 */
import { cleanDayWorkout } from '../supabase/functions/_shared/plannedDays';

/** One day a card sets, as it was sent (dailySuggestion PlanChangeRequest). */
export interface SentChange {
  day: string;
  action: 'session' | 'rest' | 'clear' | 'workout';
  routine_id?: string | null;
  workout?: unknown;
}

/** A planned_days row, as the app reads it. */
export interface PlannedRow {
  day: string;
  kind: string;
  routine_id: string | null;
  workout?: unknown;
}

/** A workout as text to compare. The muscle and category are left out: the server fills those in (fillMuscles). */
function workoutKey(raw: unknown): string | null {
  const cleaned = cleanDayWorkout(raw);
  if ('error' in cleaned) return null;
  const { name, exercises } = cleaned.workout;
  return JSON.stringify([name, exercises.map((e) => [
    e.name, e.metric_type, e.sets, e.reps_min, e.reps_max, e.rest_seconds, e.weight_kg, e.target_duration_seconds, e.target_distance_m, e.note,
  ])]);
}

/** True when every day of the card already holds what the card asked for. */
export function planIsSaved(changes: ReadonlyArray<SentChange>, rows: ReadonlyArray<PlannedRow>): boolean {
  if (changes.length === 0) return false;
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return changes.every((c) => {
    const row = byDay.get(c.day);
    if (c.action === 'clear') return !row;
    if (!row) return false;
    if (c.action === 'rest') return row.kind === 'rest';
    if (row.kind !== 'session' || (row.routine_id ?? null) !== (c.routine_id ?? null)) return false;
    if (c.action === 'session') return !row.workout;
    const sent = workoutKey(c.workout);
    return sent !== null && sent === workoutKey(row.workout);
  });
}
