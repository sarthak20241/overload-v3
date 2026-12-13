import type { SupabaseClient } from '@supabase/supabase-js';
import { missingColumn, withoutColumns } from './missingColumn';

const NEW_COLUMNS = ['weights_held'] as const;

/**
 * Insert workout_sets rows. A database before migration 20261213200000 has no
 * weights_held: save the sets without it, so no workout waits for the column.
 */
export async function insertSetRows(supabase: SupabaseClient, rows: Record<string, unknown>[]): Promise<void> {
  let { error } = await supabase.from('workout_sets').insert(rows);
  if (error && missingColumn(error, NEW_COLUMNS)) {
    ({ error } = await supabase.from('workout_sets').insert(withoutColumns(rows, NEW_COLUMNS)));
  }
  if (error) throw error;
}
