/**
 * What the swap list ranks from: every exercise the person can pick (the
 * shared catalog and their own), with ids and swap tags, plus the names they
 * have logged before, the equipment they have, and the lifts their plan or
 * injury note says no to.
 *
 * Cache-first, then one read per app run: the list must open with no wait in
 * the gym, and it must work with no signal once it has loaded one time.
 * Guests have no session to read with, so they get an empty list and the
 * preview shows no swap button.
 */
import { useEffect, useMemo, useState } from 'react';
import { useSupabaseClient, isSupabaseConfigured } from '@/lib/supabase';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import { hydrateCache, readCache, writeCache } from '@/lib/localCache';
import { getLocalPreviousPerformance } from '@/lib/previousPerformance';
import type { SwapExercise } from '@/lib/exerciseSwaps';
import { missingColumn } from '@/lib/missingColumn';
import { useKit } from '@/hooks/useKit';
import { useRuledOut } from '@/hooks/useRuledOut';

export type SwapCatalogRow = SwapExercise & { muscle_group: string; category: string };

const COLUMNS = 'id, name, muscle_group, category, metric_type, created_by, target_muscle, swap_pattern';
// With migration 20261221100000. Without it nothing is hidden.
const WITH_KIT = `${COLUMNS}, equipment`;

// One read per app run per account. The catalog changes rarely; a custom
// exercise made today shows up on the next app start (untagged rows still
// rank by their muscle group).
const readThisRun = new Set<string>();

/**
 * `listOpen`: the swap list itself is on screen. "Done before" is worked out
 * each time it opens, and only then: it goes through every workout on this
 * device, and the Today preview did that before its drawer could move
 * (2026-12-20). A session finished earlier in the same app run counts too.
 * `kitKey`: when it changes, the equipment is read again (useKit).
 * `read`: false = only what this phone has saved, no network (a drawer that is
 * built before it is opened).
 * `phaseId`: the phase whose limits count (useRuledOut); absent = today's.
 */
export function useSwapCatalog(enabled: boolean, listOpen: boolean, kitKey?: unknown, read = enabled, phaseId?: string) {
  const supabase = useSupabaseClient();
  const { user } = useClerkUser();
  const isGuest = useIsGuestSession();
  const userId = isGuest ? null : (user?.id ?? null);
  const kit = useKit(read, kitKey);
  const ruledOut = useRuledOut(read, phaseId, kitKey);
  const [rows, setRows] = useState<SwapCatalogRow[]>(() => (userId ? readCache<SwapCatalogRow[]>('swapCatalog', userId) ?? [] : []));

  useEffect(() => {
    if (!enabled || !userId || !isSupabaseConfigured) return;
    let cancelled = false;
    // One page of the list. The API gateway sometimes answers a read with an
    // HTML error page instead of rows (seen while testing this hook); one
    // retry a moment later clears it.
    let columns = WITH_KIT;
    const readPage = async (from: number): Promise<SwapCatalogRow[]> => {
      for (let attempt = 0; ; attempt += 1) {
        const { data, error } = await supabase.from('exercises').select(columns).order('id').range(from, from + 999);
        if (!error) return (data ?? []) as unknown as SwapCatalogRow[];
        if (columns !== COLUMNS && missingColumn(error, ['equipment'])) {
          columns = COLUMNS;
          continue;
        }
        if (attempt >= 1 || cancelled) throw error;
        await new Promise((r) => setTimeout(r, 1500));
      }
    };
    (async () => {
      await hydrateCache(userId);
      const cached = readCache<SwapCatalogRow[]>('swapCatalog', userId);
      if (!cancelled && cached?.length) setRows(cached);
      if (!read || (readThisRun.has(userId) && cached?.length)) return;
      try {
        // RLS returns the catalog and this account's own rows, nobody else's.
        const all: SwapCatalogRow[] = [];
        for (let from = 0; ; from += 1000) {
          const data = await readPage(from);
          all.push(...data);
          if (data.length < 1000) break;
        }
        if (cancelled || all.length === 0) return;
        readThisRun.add(userId);
        writeCache('swapCatalog', userId, all);
        setRows(all);
      } catch {
        // Offline: the cached list stands.
      }
    })();
    return () => { cancelled = true; };
  }, [enabled, read, userId]);

  // Ids of rows whose name the person has logged before, from this device's
  // workouts (no network). Worked out only while the list is wanted.
  const doneIds = useMemo(() => {
    if (!enabled || !listOpen || !userId || rows.length === 0) return new Set<string>();
    const logged = getLocalPreviousPerformance(userId, rows.map((r) => r.name));
    const names = new Set(Object.keys(logged));
    return new Set(rows.filter((r) => names.has(r.name)).map((r) => r.id));
  }, [enabled, listOpen, userId, rows]);

  return { exercises: rows, doneIds, kit, ruledOut, available: !!userId && rows.length > 0 };
}
