/** The server calls of the notification switches (20261214100000_push_prefs). None of them throws. */
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { readPrefs, type PushPrefs } from '@/lib/pushPrefs';

async function call(fn: string, args?: Record<string, unknown>): Promise<unknown> {
  if (!isSupabaseConfigured) return null;
  try {
    const { data, error } = await supabase.rpc(fn, args);
    return error ? null : data;
  } catch {
    return null;
  }
}

/** null: could not read them. */
export const getPushPrefs = async (): Promise<PushPrefs | null> => readPrefs(await call('get_push_prefs'));

/** Only the named switches change. False: nothing was saved. */
export async function savePushPrefs(p: { workout?: boolean; workoutAt?: string; food?: boolean; news?: boolean }): Promise<boolean> {
  let tz: string | null = null;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null; } catch { /* no zone */ }
  return (await call('set_push_prefs', {
    p_workout: p.workout ?? null, p_workout_at: p.workoutAt ?? null, p_food: p.food ?? null, p_news: p.news ?? null, p_tz: tz,
  })) === true;
}

/** They began to train: today's reminder must not come in the middle of it. */
export const holdWorkoutPush = (): void => { void call('hold_workout_push'); };

export const notePushOpened = (kind: string, key: string): void => { void call('note_push_opened', { p_kind: kind, p_key: key }); };
