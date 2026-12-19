/**
 * Two reads for the spotlight provider, signed-in accounts only:
 *
 * 1. Which guides this account has seen (user_profiles.guides_seen), so each
 * shows once in the life of the account, on any phone. No guide starts before
 * the answer, so a failed read is tried again: twice soon after, then on each
 * return to the app.
 *
 * 2. Loads the guides we asked for from the server for this account
 * (guide_requests, lib/spotlightServer.ts) and hands them to the spotlight
 * provider. On mount and on each return to the app, at most once a minute.
 * Mounted once in app/(app)/_layout.tsx, signed-in accounts only.
 *
 * A row this build cannot show (a guide it does not know, a bad custom guide)
 * is left pending on the server, so a newer build may show it, and reported
 * once as spotlight_server_invalid.
 */
import { useEffect, useMemo, useRef } from 'react';
import { AppState } from 'react-native';
import { useSupabaseClient } from '@/lib/supabase';
import { parseServerGuide, type ServerGuide, type ServerGuideRow } from '@/lib/spotlightServer';
import { track, trackError } from '@/lib/analytics';
import { useSetAccountSeen, useSetServerGuides, type ServerApi } from './SpotlightProvider';

const MIN_GAP_MS = 60_000;
const FINISH_RETRY_MS = 5_000;
const SEEN_RETRY_MS = [5_000, 20_000];

export function ServerGuides({ userId }: { userId: string }) {
  const supabase = useSupabaseClient();
  const setServer = useSetServerGuides();
  const reported = useRef(new Set<string>());
  const setAccountSeen = useSetAccountSeen();

  useEffect(() => {
    if (!setAccountSeen) return;
    let live = true;
    let done = false;
    let busy = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Not saved (no internet, no profile row yet): the phone keeps it and the
    // next open sends it again.
    const mark = (ids: string[]) => {
      supabase.rpc('mark_guides_seen', { p_ids: ids })
        .then(({ data, error }) => {
          if (error) trackError(error, { where: 'mark_guides_seen' });
          // false: no profile row yet, or the list is full.
          else if (data === false) trackError(new Error('guides not saved'), { where: 'mark_guides_seen' });
        });
    };
    const read = async () => {
      if (done || busy) return;
      busy = true;
      let ids: string[] | null = null;
      try {
        const { data, error } = await supabase.rpc('my_guides_seen');
        if (!error && Array.isArray(data)) ids = data.filter((x): x is string => typeof x === 'string');
      } catch { /* tried again below */ }
      busy = false;
      if (!live) return;
      if (ids) { done = true; setAccountSeen(userId, ids, mark); return; }
      const wait = SEEN_RETRY_MS[tries++];
      if (wait) timer = setTimeout(read, wait);
    };
    read();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') read(); });
    return () => { live = false; clearTimeout(timer); sub.remove(); };
  }, [supabase, setAccountSeen, userId]);

  const api = useMemo<ServerApi>(() => ({
    shown: (id) => {
      supabase.rpc('guide_request_shown', { p_id: id })
        .then(({ error }) => { if (error) trackError(error, { where: 'guide_request_shown' }); });
    },
    finish: (id, how) => {
      // One retry a few seconds on (a blip at the moment of Skip); after that
      // the row stays pending and the guide comes back on the next open.
      const send = (retry: boolean) => {
        supabase.rpc('finish_guide_request', { p_id: id, p_how: how })
          .then(({ error }) => {
            if (!error) return;
            if (retry) setTimeout(() => send(false), FINISH_RETRY_MS);
            else trackError(error, { where: 'finish_guide_request' });
          });
      };
      send(true);
    },
  }), [supabase]);

  useEffect(() => {
    if (!setServer) return;
    let live = true;
    let last = 0;
    // One read at a time: a stalled read must not land after a newer one.
    let busy = false;
    const load = async () => {
      if (busy || Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      busy = true;
      try {
        const { data, error } = await supabase.rpc('pending_guide_requests');
        // A missing function (the app is ahead of the migration) or no network:
        // no server guides this time.
        // A failed read may try again on the next return to the app.
        if (error || !Array.isArray(data)) { last = 0; return; }
        if (!live) return;
        const guides: ServerGuide[] = [];
        for (const row of data as ServerGuideRow[]) {
          const r = parseServerGuide(row);
          if ('guide' in r) { guides.push(r.guide); continue; }
          if (!reported.current.has(row.id)) {
            reported.current.add(row.id);
            track('spotlight_server_invalid', { request: row.id, reason: r.error });
          }
        }
        setServer(guides, api);
      } catch {
        last = 0; // the next return to the app tries again
      } finally {
        busy = false;
      }
    };
    load();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') load(); });
    return () => { live = false; sub.remove(); };
  }, [supabase, setServer, api]);

  return null;
}
