import type { UserResource } from '@clerk/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { wipeProgressPhotos } from '@/lib/progressPhotoStore';
import { isSupabaseConfigured } from '@/lib/supabase';
import { tr } from './i18n.ts';

export async function deleteOverloadAccount(
  db: SupabaseClient,
  user: UserResource | null,
  signOut: () => Promise<void>,
): Promise<void> {
  if (isSupabaseConfigured && user?.id) {
    // The function wipes the signed-in account and removes it from Clerk.
    const { error } = await db.functions.invoke('delete-account');
    if (error) {
      // Its own text is "Edge Function returned a non-2xx status code". Every step
      // on the server can run again, also when a part of the data is already gone.
      console.warn('[delete-account]', error.message);
      throw new Error(tr("Your account isn't fully deleted yet. Check your internet and tap delete again to finish."));
    }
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
