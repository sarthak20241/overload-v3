/**
 * Steps logged by hand, for people who do not connect Apple Health or Health
 * Connect (or whose phone missed a walk). One daily_metrics row per local day,
 * metric 'steps', source 'manual': it counts toward the step goal, the
 * dashboard card, History's Activity view, phase metrics and Drona exactly as a
 * synced reading does, and the health sync's manual-wins guard keeps a later
 * hub read from overwriting it.
 *
 * Written from the Readiness screen and the dashboard steps card
 * (components/health/StepsLogSheet) and from Drona's "Log steps" card
 * (lib/coachAppActionApply). Pure rules live in lib/stepsEntry.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { localDay } from '@/lib/activityView';
import { stepsSynced } from '@/lib/stepsWeek';
import { validSteps } from '@/lib/stepsEntry';
import { tr } from './i18n.ts';

export interface StepsToday {
  steps: number;
  /** 'manual' for a typed count; 'healthkit' / 'health_connect' when the phone sent it. */
  source: string;
}

/** Save a day's steps by hand (today by default) and refresh every steps card. */
export async function logStepsForDay(
  db: SupabaseClient,
  userId: string,
  steps: number,
  day: string = localDay(new Date()),
): Promise<void> {
  const value = validSteps(steps);
  if (!userId || value == null) throw new Error(tr('Enter a step count from 1 to 100,000.'));
  const { error } = await db
    .from('daily_metrics')
    .upsert(
      [{ user_id: userId, metric_date: day, metric_type: 'steps', value, unit: 'count', source: 'manual' }],
      { onConflict: 'user_id,metric_date,metric_type' },
    );
  if (error) throw error;
  stepsSynced(userId);
}

/** Today's steps row, or null when there is none yet. */
export async function loadStepsToday(db: SupabaseClient, userId: string): Promise<StepsToday | null> {
  if (!userId) return null;
  const { data, error } = await db
    .from('daily_metrics')
    .select('value, source')
    .eq('user_id', userId)
    .eq('metric_type', 'steps')
    .eq('metric_date', localDay(new Date()))
    .maybeSingle();
  if (error) throw error;
  const v = Number((data as { value?: unknown } | null)?.value);
  return data && Number.isFinite(v) && v > 0 ? { steps: Math.round(v), source: String((data as { source?: unknown }).source ?? 'manual') } : null;
}
