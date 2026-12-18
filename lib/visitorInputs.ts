/**
 * What a visitor asked Drona to change on the plan reveal, before they had an
 * account, is kept under their phone's id. After sign-up this moves it to the
 * account, so Drona still knows it ("no running, my knee is bad").
 *
 * Best-effort: it never blocks or fails the sign-up.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export async function claimVisitorInputs(client: Pick<SupabaseClient, 'rpc'>, deviceId: () => Promise<string>): Promise<void> {
  try {
    await client.rpc('claim_visitor_inputs', { p_device_id: await deviceId() });
  } catch {
    /* best-effort */
  }
}
