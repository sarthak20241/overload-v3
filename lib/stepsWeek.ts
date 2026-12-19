/**
 * The last 7 days of steps, as the phone's health sync mirrored them into
 * daily_metrics (lib/healthSync: Apple Health on iOS, Health Connect on
 * Android). Read by the dashboard's steps card and History's Activity view,
 * shared through lib/screenCache so the two screens read it once.
 *
 * The foreground health sync (lib/readinessSync) calls stepsSynced() after it
 * wrote new readings: the cache entry is dropped and any card on screen reads
 * again, so today's count moves without a tab switch.
 *
 * Fails open: a failed read gives null and the card stays hidden. A wrong
 * "0 steps" is worse than no card.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchShared, invalidate, peek } from '@/lib/screenCache';
import { localDay, stepsByDay, stepsDays, type StepsByDay, type StepsDay } from '@/lib/activityView';
import { GRID_WEEKS } from '@/lib/workoutWindows';

const FRESH_MS = 60_000;
const key = (clerkId: string, today: string) => `steps7:${clerkId}:${today}`;

/** The 7 days ending today, or null when the read failed. */
export async function loadStepsWeek(
  supabase: SupabaseClient<any, any, any>,
  clerkId: string,
  opts?: { fresh?: boolean },
): Promise<StepsDay[] | null> {
  const now = new Date();
  const today = localDay(now);
  const from = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
  try {
    const rows = await fetchShared(key(clerkId, today), async () => {
      const { data, error } = await supabase
        .from('daily_metrics')
        .select('metric_date, value')
        .eq('user_id', clerkId)
        .eq('metric_type', 'steps')
        .gte('metric_date', from)
        .lte('metric_date', today);
      if (error) throw error;
      return (data ?? []) as { metric_date: string; value: unknown }[];
    }, opts?.fresh ? undefined : { maxAgeMs: FRESH_MS });
    return stepsDays(rows, now);
  } catch (e) {
    console.warn('[steps] week read failed', e);
    return null;
  }
}

/** What a screen already holds for today, to paint before the read. */
export function peekStepsWeek(clerkId: string): StepsDay[] | undefined {
  const rows = peek<{ metric_date: string; value: unknown }[]>(key(clerkId, localDay(new Date())));
  return rows ? stepsDays(rows) : undefined;
}

type StepsRow = { metric_date: string; value: unknown };
const yearKey = (clerkId: string, today: string) => `stepsYear:${clerkId}:${today}`;

/** Every day with steps in History's year grid, or null when the read failed. */
export async function loadStepsYear(
  supabase: SupabaseClient<any, any, any>,
  clerkId: string,
  opts?: { fresh?: boolean },
): Promise<StepsByDay | null> {
  const now = new Date();
  const today = localDay(now);
  const from = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - GRID_WEEKS * 7));
  try {
    const rows = await fetchShared(yearKey(clerkId, today), async () => {
      const { data, error } = await supabase
        .from('daily_metrics')
        .select('metric_date, value')
        .eq('user_id', clerkId)
        .eq('metric_type', 'steps')
        .gte('metric_date', from)
        .lte('metric_date', today);
      if (error) throw error;
      return (data ?? []) as StepsRow[];
    }, opts?.fresh ? undefined : { maxAgeMs: FRESH_MS });
    return stepsByDay(rows);
  } catch (e) {
    console.warn('[steps] year read failed', e);
    return null;
  }
}

/** What the app already holds of the year, to paint before the read. */
export function peekStepsYear(clerkId: string): StepsByDay | undefined {
  const rows = peek<StepsRow[]>(yearKey(clerkId, localDay(new Date())));
  return rows ? stepsByDay(rows) : undefined;
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** Call me when the health sync has written new readings or imported sessions. */
export function stepsSynced(clerkId: string): void {
  invalidate(`steps7:${clerkId}`);
  invalidate(`stepsYear:${clerkId}`);
  for (const l of [...listeners]) {
    try { l(); } catch { /* one card's error never stops the others */ }
  }
}

/** Run `fn` after each health sync that brought something new. Returns the unsubscribe. */
export function onStepsSynced(fn: Listener): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
