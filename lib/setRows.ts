import type { SupabaseClient } from '@supabase/supabase-js';
import { missingColumn, withoutColumns } from './missingColumn';
import { setVolumeKg, type VolumeSet } from './sets';

const NEW_COLUMNS = ['weights_held'] as const;

/**
 * Insert workout_sets rows. A database before migration 20261213200000 has no
 * weights_held: save the sets without it, so no workout waits for the column.
 * Those sets then count one dumbbell, so this returns the kg to take off the
 * workout's total (0 as a rule): the total and its sets must agree.
 */
export async function insertSetRows(supabase: SupabaseClient, rows: (VolumeSet & Record<string, unknown>)[]): Promise<number> {
  let { error } = await supabase.from('workout_sets').insert(rows);
  if (error && missingColumn(error, NEW_COLUMNS)) {
    const plain = withoutColumns(rows, NEW_COLUMNS);
    ({ error } = await supabase.from('workout_sets').insert(plain));
    if (error) throw error;
    return volume(rows) - volume(plain);
  }
  if (error) throw error;
  return 0;
}

const volume = (rows: VolumeSet[]) => rows.reduce((sum, r) => sum + setVolumeKg(r), 0);
