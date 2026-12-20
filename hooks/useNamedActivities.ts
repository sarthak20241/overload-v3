/**
 * The yoga and the sports this person named, from their training preferences
 * and Drona's live notes (coach_memory, own rows only). Null until both are
 * read; a failed read stays null, so a line that depends on it stays away.
 */
import { useCallback, useState } from 'react';
import { useFocusEffect } from '@/hooks/useFocusEffect';
import { useSupabaseClient } from '@/lib/supabase';
import { loadProfileRow } from '@/lib/profileReads';
import { todayLocalISO } from '@/lib/programDates';
import { namedCardio, namesYoga } from '@/lib/namedActivities';
import { fetchShared } from '@/lib/screenCache';

export interface NamedActivities {
  yoga: boolean;
  cardio: string[];
}

const FRESH_MS = 10 * 60_000;

export function useNamedActivities(clerkId: string | null | undefined): NamedActivities | null {
  const supabase = useSupabaseClient();
  const [named, setNamed] = useState<{ who: string; what: NamedActivities } | null>(null);
  useFocusEffect(useCallback(() => {
    if (!clerkId) return;
    let live = true;
    Promise.all([
      loadProfileRow(supabase, clerkId),
      fetchShared(`named-activities:${clerkId}`, async () => {
        const { data, error } = await supabase.from('coach_memory')
          .select('value, expires_on').eq('user_id', clerkId).eq('status', 'active');
        if (error) throw error;
        return data as { value: string; expires_on: string | null }[];
      }, { maxAgeMs: FRESH_MS }),
    ]).then(([profile, notes]) => {
      if (!live) return;
      const today = todayLocalISO();
      const texts = [
        profile?.training_preferences as string | null | undefined,
        ...notes.filter((n) => !n.expires_on || n.expires_on >= today).map((n) => n.value),
      ];
      const what = { yoga: namesYoga(texts), cardio: namedCardio(texts) };
      setNamed((was) => (was?.who === clerkId && JSON.stringify(was.what) === JSON.stringify(what) ? was : { who: clerkId, what }));
    }).catch(() => {});
    return () => { live = false; };
  }, [supabase, clerkId]));
  return named && named.who === clerkId ? named.what : null;
}
