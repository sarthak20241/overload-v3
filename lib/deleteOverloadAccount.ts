import type { UserResource } from '@clerk/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { wipeProgressPhotos } from '@/lib/progressPhotoStore';
import { isSupabaseConfigured } from '@/lib/supabase';

export async function deleteOverloadAccount(
  db: SupabaseClient,
  user: UserResource | null,
  signOut: () => Promise<void>,
): Promise<void> {
  if (isSupabaseConfigured && user?.id) {
    // The function wipes the signed-in account and removes it from Clerk.
    const { error } = await db.functions.invoke('delete-account');
    if (error) throw error;
    await wipeProgressPhotos(user.id);
  }
  if (user && typeof user.delete === 'function') {
    try {
      await user.delete();
    } catch (error) {
      // Supabase already deleted the Clerk user. In a Clerk-only build the
      // error is the result of the deletion itself, so surface it.
      if (!isSupabaseConfigured) throw error;
    }
  } else {
    await signOut();
  }
}
