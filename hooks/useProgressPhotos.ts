/** The signed-in person's progress photos, for any screen. Redraws when the list changes. */
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useIsGuestSession } from '@/lib/guestMode';
import type { ProgressPhoto } from '@/lib/progressPhotos';
import { bookFor, cloudOffered, onPhotosChanged, photoCloud, readPhotoAi, setPhotoAi } from '@/lib/progressPhotoStore';
import { useSupabaseClient } from '@/lib/supabase';

export function useProgressPhotos() {
  const { user, isLoaded } = useClerkUser();
  const guest = useIsGuestSession();
  const userId = isLoaded && !guest ? user?.id ?? null : null;
  const [read, setRead] = useState<{ userId: string; photos: ProgressPhoto[]; failed: boolean } | null>(null);

  useEffect(() => {
    if (!userId) { setRead(null); return; }
    let live = true;
    const load = () => bookFor(userId).list().then(
      (photos) => { if (live) setRead({ userId, photos, failed: false }); },
      () => { if (live) setRead((r) => ({ userId, photos: r?.userId === userId ? r.photos : [], failed: true })); },
    );
    void load();
    const off = onPhotosChanged(() => { void load(); });
    return () => { live = false; off(); };
  }, [userId]);

  // Another person's list is never shown, not even for one frame.
  const mine = read && read.userId === userId ? read : null;
  return { userId, photos: mine?.photos ?? [], ready: !!mine, failed: !!mine?.failed };
}

/**
 * The cloud copy: is it offered, is it on, and a run to bring it up to date
 * when the screen opens, the list changes or the app comes back.
 */
export function useProgressCloud(userId: string | null, photos: ProgressPhoto[]) {
  const supabase = useSupabaseClient();
  const [offered, setOffered] = useState(false);
  const [on, setOn] = useState(false);
  const [known, setKnown] = useState(false);
  const [failed, setFailed] = useState(0);
  const [busy, setBusy] = useState(false);
  const [ai, setAi] = useState(false);

  const run = useCallback(async (job: 'sync' | 'on' | 'off', withAi = false): Promise<{ ok: boolean; ai: boolean }> => {
    if (!userId) return { ok: false, ai: false };
    const cloud = photoCloud(supabase, userId);
    const book = bookFor(userId);
    if (job !== 'sync') setBusy(true);
    let aiOn = false;
    try {
      if (job === 'off') { await book.turnOff(cloud); setOn(false); setAi(false); setFailed(0); }
      else if (job === 'on') {
        setFailed((await book.turnOn(cloud)).failed);
        setOn(true);
        // Still busy, so no sync reads the old answer in between. The photos are up
        // even when this write fails; the caller says so.
        if (withAi) aiOn = await setPhotoAi(supabase, userId, true).then(() => true, () => false);
        setAi(aiOn);
      }
      else { const r = await book.sync(cloud); setOn(r.state === 'on'); setFailed(r.failed); setAi(r.state === 'on' && await readPhotoAi(supabase, userId)); }
      setKnown(true);
      return { ok: true, ai: aiOn };
    } catch {
      if (job !== 'sync') {
        // The job can have stopped halfway: ask the server what is true now.
        await cloud.state().then((s) => setOn(s === 'on'), () => {});
      }
      return { ok: false, ai: false };
    } finally {
      if (job !== 'sync') setBusy(false);
    }
  }, [supabase, userId]);

  useEffect(() => {
    let live = true;
    setOn(false); setAi(false); setKnown(false); setFailed(0); setOffered(false);
    if (userId) void cloudOffered().then((v) => { if (live) setOffered(v); });
    return () => { live = false; };
  }, [userId]);

  // One run at a time, a moment after the last change.
  const stamp = photos.reduce((s, p) => Math.max(s, p.editedAt), 0);
  useEffect(() => {
    if (!offered || busy) return;
    const t = setTimeout(() => { void run('sync'); }, known ? 1200 : 0);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') void run('sync'); });
    return () => { clearTimeout(t); sub.remove(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `known` only picks the wait
  }, [offered, busy, run, stamp, photos.length]);

  /** The switch moves at once, and back when the server did not take it. */
  const changeAi = async (v: boolean): Promise<boolean> => {
    if (!userId) return false;
    setAi(v);
    try { await setPhotoAi(supabase, userId, v); return true; } catch { setAi(!v); return false; }
  };

  return {
    offered, on, known, failed, busy, ai, changeAi,
    /** `withAi`: the person also said yes to their own AI, in the same question. */
    turnOn: (withAi: boolean) => run('on', withAi),
    turnOff: async () => (await run('off')).ok,
  };
}
