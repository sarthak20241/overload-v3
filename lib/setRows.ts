import type { SupabaseClient } from '@supabase/supabase-js';
import { missingColumn, withoutColumns } from './missingColumn';
import { setVolumeKg, type VolumeSet } from './sets';

const NEW_COLUMNS = ['weights_held'] as const;

/**
 * Insert workout_sets rows. A database before migration 20261213200000 has no
 * weights_held: save the sets without it, so no workout waits for the column.
 * Those sets then count one dumbbell. `countOne` gets the kg that takes off the
 * workout's total BEFORE they are sent, so the total and its sets agree even if
 * the app stops right after the save.
 */
export async function insertSetRows(supabase: SupabaseClient, rows: (VolumeSet & Record<string, unknown>)[], countOne: (kg: number) => Promise<void>): Promise<void> {
  let { error } = await supabase.from('workout_sets').insert(rows);
  if (error && missingColumn(error, NEW_COLUMNS)) {
    const plain = withoutColumns(rows, NEW_COLUMNS);
    await countOne(volume(rows) - volume(plain));
    ({ error } = await supabase.from('workout_sets').insert(plain));
  }
  if (error) throw error;
}

const volume = (rows: VolumeSet[]) => rows.reduce((sum, r) => sum + setVolumeKg(r), 0);

/** A queued workout whose sets count one dumbbell each. Run twice, it changes nothing more. */
export function countedOnce<E extends { sets: VolumeSet[] }>(entry: { exercises: E[]; totalVolumeKg: number }, kg: number) {
  return {
    totalVolumeKg: entry.totalVolumeKg - kg,
    exercises: entry.exercises.map((ex) => ({ ...ex, sets: ex.sets.map((s) => ({ ...s, weights_held: 1 })) })),
  };
}
