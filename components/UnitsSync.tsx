/**
 * Keeps the unit choices (lib/unitPrefs.ts) and the account together: a change
 * here goes to user_profiles.unit_prefs, and a phone that has no change of its
 * own takes what the account has. Runs on mount, on each change and on each
 * return to the app. Best effort: a database without the column, or no
 * network, leaves the phone's choices as they are and tries again next time.
 * Mounted once in app/(app)/_layout.tsx, signed-in accounts only.
 */
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { useSupabaseClient } from '@/lib/supabase';
import { useBasicInfo } from '@/hooks/useBasicInfo';
import { invalidateProfile, loadProfileRow } from '@/lib/profileReads';
import { loadUnits, saveUnits } from '@/lib/unitStore';
import { METRIC, pendingFor, readUnits, sameUnits } from '@/lib/unitPrefs';

export function UnitsSync({ userId }: { userId: string }) {
  const supabase = useSupabaseClient();
  const { units, ready, adoptUnits } = useBasicInfo();
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const busy = useRef(false);
  const again = useRef(false);

  const sync = useCallback(async () => {
    if (busy.current) { again.current = true; return; }
    busy.current = true;
    try {
      const local = await loadUnits();
      const mine = pendingFor(local, userId);
      // Signed with its account before any network call: it can wait offline past a sign-out.
      if (mine && !local.owner) await saveUnits(unitsRef.current, { pending: true, owner: userId });
      if (!mine) {
        const row = await loadProfileRow(supabase, userId);
        const theirs = readUnits(row?.unit_prefs, METRIC);
        // A tap during the read is newer than what the account holds.
        if (theirs && sameUnits(unitsRef.current, local.units)) { adoptUnits(theirs); return; }
      }
      const sent = unitsRef.current;
      const { data, error } = await supabase.from('user_profiles')
        .update({ unit_prefs: sent })
        .eq('clerk_user_id', userId)
        .select('clerk_user_id');
      // No row yet (sign-up still saving) or no column yet: stays pending.
      if (error || !data?.length) return;
      invalidateProfile(userId);
      if (sameUnits(unitsRef.current, sent)) await saveUnits(sent, { pending: false });
      else again.current = true;
    } catch { /* offline: the next open tries again */ } finally {
      busy.current = false;
      if (again.current) { again.current = false; void sync(); }
    }
  }, [supabase, userId, adoptUnits]);

  useEffect(() => { if (ready) void sync(); }, [ready, units, sync]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void sync(); });
    return () => sub.remove();
  }, [sync]);

  return null;
}
