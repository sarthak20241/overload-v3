/**
 * The days a person's own sessions follow (supabase/functions/_shared/ownPattern.ts),
 * and the TODAY card's offer to save it as routines.
 *
 * The offer shows while the TODAY pick comes from history and they have no
 * routines. Saving makes one routine per day they keep coming back to, with the
 * same exercises the card shows, through the routine write queue like any routine the user
 * saves by hand. Nothing is saved until they tap Save. "Not now" holds until
 * the split itself changes (a new day joins or one drops out).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { applyRoutineToCache, enqueueRoutine, getPendingRoutines, hydrateRoutineQueue, type PendingRoutine } from '@/lib/routineQueue';
import { readCache } from '@/lib/localCache';
import { newClientId } from '@/lib/syncQueue';
import { targetsFor } from '@/lib/routineTargets';
import type { MetricType } from '@/lib/exercises';
import { splitSignature, type HistorySplit } from '../supabase/functions/_shared/historySplit';
import { tr } from './i18n.ts';

export * from '../supabase/functions/_shared/historySplit';
export { patternLine } from '../supabase/functions/_shared/ownPattern';

type Known = (name: string) => { id: string } | null;

/**
 * One routine per day of the split, in rotation order (the day trained
 * longest ago first), each a second apart so the routine list keeps that order.
 * Exercises the device knows keep their ids; the rest resolve by name when the
 * routine syncs, as any routine save does.
 */
export function historySplitRoutines(
  split: HistorySplit,
  userId: string,
  known: Known,
  now: Date = new Date(),
  newId: () => string = newClientId,
): PendingRoutine[] {
  return split.rotation.map((day, d) => ({
    schema: 1 as const,
    routineId: newId(),
    ownerId: userId,
    name: day.name,
    description: tr('Saved from your logged sessions.'),
    color: null,
    createdAtIso: new Date(now.getTime() + d * 1000).toISOString(),
    exercises: day.workout.exercises.map((e, i) => ({
      def: {
        name: e.name,
        muscle_group: e.muscle_group || 'Other',
        category: e.category || 'Custom',
        metric_type: e.metric_type as MetricType,
      },
      resolvedExerciseId: known(e.name)?.id ?? null,
      order: i,
      sets: e.sets,
      reps_min: e.reps_min,
      reps_max: e.reps_max,
      rest_seconds: e.rest_seconds,
      note: null,
      superset_group: null,
      ...targetsFor(e.metric_type, {
        target_duration_seconds: e.target_duration_seconds,
        target_distance_m: e.target_distance_m,
      }),
    })),
    phase: 'queued' as const,
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: Date.now() + d,
  }));
}

/**
 * Save the split as routines: cache first (they show at once), then the write
 * queue. Writes nothing (returns 0) when the account has routines by now, so a
 * second tap, or an offer shown before the routines loaded, never duplicates them.
 */
export async function saveHistorySplit(userId: string, split: HistorySplit, known: Known): Promise<number> {
  await hydrateRoutineQueue(userId);
  const cached = readCache<unknown[]>('routines', userId) ?? [];
  if (cached.length > 0 || getPendingRoutines(userId).length > 0) return 0;
  const entries = historySplitRoutines(split, userId, known);
  // Queue them all before any shows, so a failed write leaves no half split
  // in the list (which would also stop a retry from the offer).
  for (const entry of entries) await enqueueRoutine(userId, entry);
  for (const entry of entries) applyRoutineToCache(userId, entry);
  return entries.length;
}

const KEY = (userId: string) => `history_split_prompt_v1::${userId}`;

/** The split signature the person said "Not now" to, if any. */
export async function readSplitPromptDismissed(userId: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(KEY(userId));
  } catch {
    return null;
  }
}

/** Hide the offer for this split; a changed split offers again. */
export async function dismissSplitPrompt(userId: string, split: HistorySplit): Promise<string> {
  const sig = splitSignature(split);
  try {
    await AsyncStorage.setItem(KEY(userId), sig);
  } catch {
    /* the offer shows again next time; nothing is lost */
  }
  return sig;
}
