/**
 * What the Train screen's week needs (lib/trainWeek.ts): the same routines,
 * workouts, saved pick and planned days the dashboard's TODAY card reads, from
 * the same shared reads and caches, so the two screens cannot disagree.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { localDayISO, readSavedSuggestion, type SavedSuggestion } from '@/lib/dailySuggestion';
import { pickProgramFrom, type DashboardProgramSource } from '@/lib/dashboardProgram';
import { applyEditsToDashboardRows } from '@/lib/editQueue';
import { readCache } from '@/lib/localCache';
import { pendingToDashboardWorkout } from '@/lib/pendingAdapters';
import { loadRecentWorkouts } from '@/lib/recentWorkouts';
import { mergePendingRoutines } from '@/lib/routineQueue';
import { getPendingWorkouts } from '@/lib/syncQueue';
import { trainWeek, type TrainWeekDay } from '@/lib/trainWeek';
import type { PlannedDay } from '../supabase/functions/_shared/plannedDays';

/** Server rows with the sessions and edits still waiting to sync, as the dashboard shows them. */
function withPending(clerkId: string, rows: any[]): any[] {
  const known = new Set(rows.map((w) => w?.client_id).filter(Boolean));
  const pending = getPendingWorkouts(clerkId).filter((e) => !known.has(e.clientId));
  return applyEditsToDashboardRows(clerkId, [...pending.map(pendingToDashboardWorkout), ...rows]);
}

/** The dashboard's saved pick and Drona's workout for today, when they are today's. */
function cachedToday(clerkId: string): { saved: SavedSuggestion | null; planned: PlannedDay[] } {
  const day = localDayISO();
  const row = readCache<{ row: SavedSuggestion | null }>('todayPick', clerkId)?.row ?? null;
  const plan = readCache<{ day: string; plan: Omit<PlannedDay, 'kind'> | null }>('todayPlan', clerkId);
  return {
    saved: row?.day === day ? row : null,
    planned: plan?.day === day && plan.plan ? [{ ...plan.plan, kind: 'session' }] : [],
  };
}

/** The week from what the dashboard left on the phone, or null when it left nothing. */
export function peekTrainWeek(clerkId: string | null, program: DashboardProgramSource | null): TrainWeekDay[] | null {
  const routines = readCache<any[]>('routines', clerkId);
  const workouts = readCache<any[]>('dashboardWorkouts', clerkId);
  if (!clerkId || !program || !routines || !workouts) return null;
  return trainWeek({
    routines: mergePendingRoutines(routines, clerkId),
    workouts: withPending(clerkId, workouts),
    program: pickProgramFrom(program),
    ...cachedToday(clerkId),
  });
}

/** The week from the server. Throws when the routines or workouts cannot be read; callers keep what they had. */
export async function loadTrainWeek(
  supabase: SupabaseClient<any, any, any>,
  clerkId: string,
  program: DashboardProgramSource,
  opts?: { fresh?: boolean },
): Promise<TrainWeekDay[]> {
  const day = localDayISO();
  const [rts, workouts, saved, plan] = await Promise.all([
    supabase.from('routines').select('*, routine_exercises(*, exercises(*))').eq('user_id', clerkId).order('created_at', { ascending: false }),
    loadRecentWorkouts(supabase, clerkId, opts),
    readSavedSuggestion(supabase, clerkId, day),
    supabase.from('planned_days').select('day, kind, routine_id, workout').eq('user_id', clerkId).gte('day', day).order('day').limit(7),
  ]);
  if (rts.error) throw rts.error;
  // The two small reads fail soft, onto what the dashboard last had.
  const cached = cachedToday(clerkId);
  return trainWeek({
    routines: mergePendingRoutines((rts.data as any[]) ?? [], clerkId),
    workouts: withPending(clerkId, workouts),
    program: pickProgramFrom(program),
    saved: saved === undefined ? cached.saved : saved,
    planned: plan.error ? cached.planned : (plan.data as PlannedDay[]) ?? [],
  });
}
