/**
 * What the person can train with (lib/exerciseKit): their saved list, or what
 * their sign-up answer says until Drona's server has saved one. Null = not
 * known, and then nothing is hidden: no session, no signal, or no clear answer.
 *
 * Read while the screen behind a list is open, so the list does not change
 * under a finger. It is read again when
 * `refreshKey` changes.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { loadProfileRow } from '@/lib/profileReads';
import { peek } from '@/lib/screenCache';
import { type Kit, kitFromWords, readKit } from '@/lib/exerciseKit';
import { unlessSame } from '@/lib/sameJson';

/** Not saved yet: their words, with what they told Drona since. Throws on a failed read. */
async function kitNow(supabase: ReturnType<typeof useSupabaseClient>, userId: string): Promise<Kit> {
  const row = await loadProfileRow(supabase, userId);
  const saved = readKit(row?.equipment);
  if (saved) return saved;
  const { data, error } = await supabase.from('coach_memory')
    .select('category, value, kind, updated_at').eq('user_id', userId).eq('status', 'active');
  if (error) throw error;
  return kitFromWords(row?.training_preferences, data);
}

export function useKit(enabled: boolean, refreshKey?: unknown): Kit {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const isGuest = useIsGuestSession();
  const userId = isGuest ? null : (user?.id ?? null);
  // Kept with its account: after a switch the last person's list is never used.
  const [read, setRead] = useState<{ userId: string; kit: Kit } | null>(null);

  useEffect(() => {
    if (!enabled || !userId || !isSupabaseConfigured) return;
    let cancelled = false;
    kitNow(supabase, userId)
      .then((now) => { if (!cancelled) setRead(unlessSame({ userId, kit: now })); })
      .catch(() => { /* offline: what we had stands */ });
    return () => { cancelled = true; };
  }, [enabled, userId, refreshKey]);

  const cached = useMemo(
    () => (userId ? readKit(peek<Record<string, unknown> | null>(`profile:${userId}`)?.equipment) : null),
    [userId],
  );
  return read && read.userId === userId ? read.kit : cached;
}
