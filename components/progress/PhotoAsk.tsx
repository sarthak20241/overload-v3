/**
 * The ask for a progress photo (PhotoAskCard), on the days lib/progressAsk.ts picks:
 * the before photo (everyone once, and a new plan), or four weeks since the last one. Drawn on the
 * dashboard, which says when nothing else owns the screen. A visit that had a
 * popup of its own is left alone: one question a visit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { PhotoAskCard } from '@/components/progress/PhotoAskCard';
import { useSpotlightShowing } from '@/components/spotlight/SpotlightProvider';
import { useProgressPhotos } from '@/hooks/useProgressPhotos';
import { track } from '@/lib/analytics';
import { localDayISO } from '@/lib/bodyLog';
import { haptics } from '@/lib/haptics';
import { asked, photoAsk, photoAskWords, type PhotoAskKind } from '@/lib/progressAsk';
import { canAddPhoto, readAsks, writeAsks } from '@/lib/progressPhotoStore';
import { widgetGuideShown } from '@/lib/widgetGuideHost';

/** Long enough for the dashboard's other popups to arrive first. */
const SETTLE_MS = 5000;

export function PhotoAsk({ program, ready, focused, popup, covered, onUp }: {
  program: { id: string; startDate: string } | null;
  ready: boolean;
  focused: boolean;
  /** Another popup is up or waits. */
  popup: boolean;
  /** Asked at the last moment: a drawer opened that `ready` does not know of yet. */
  covered: () => boolean;
  onUp: (up: boolean) => void;
}) {
  const { userId, photos, ready: read, failed } = useProgressPhotos();
  const tourShowing = useSpotlightShowing();
  const [up, setUp] = useState<{ userId: string; kind: PhotoAskKind; title: string; line: string; saved: string | null } | null>(null);
  const hadPopup = useRef(false);
  if (popup) hadPopup.current = true;
  // Once per app run, also on a phone whose storage fails to save.
  const askedFor = useRef<string | null>(null);

  // Not shown to a second person who signs in while it is up.
  const showing = up && up.userId === userId ? up : null;
  useEffect(() => { onUp(!!showing); }, [showing, onUp]);
  useEffect(() => () => onUp(false), [onUp]);

  const programId = program?.id ?? null;
  const startDate = program?.startDate ?? null;
  useEffect(() => {
    if (!ready || !userId || !read || failed || up || askedFor.current === userId) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const asks = await readAsks(userId);
      if (gone || !asks || !canAddPhoto() || hadPopup.current || covered() || tourShowing() || widgetGuideShown()) return;
      const facts = { photos, asks, today: localDayISO() };
      const kind = photoAsk({ ...facts, program: programId && startDate ? { id: programId, startDate } : null });
      if (!kind) return;
      // Counted when it opens, so closing the app does not bring it back.
      askedFor.current = userId;
      void writeAsks(userId, asked(kind, facts, programId ?? undefined));
      track('progress_ask_shown', { ask: kind });
      setUp({ userId, kind, ...photoAskWords(kind, photos, facts.today) });
    }, SETTLE_MS);
    return () => { gone = true; clearTimeout(timer); };
  }, [ready, userId, read, failed, up, photos, programId, startDate, covered, tourShowing]);

  const kind = showing?.kind;
  const answer = useCallback((add: boolean) => {
    if (!kind) return;
    track('progress_ask_answered', { ask: kind, add });
    setUp(null);
    if (!add) return;
    haptics.tap();
    router.push({ pathname: '/progress-photos', params: { add: kind } });
  }, [kind]);
  const later = useCallback(() => answer(false), [answer]);

  if (!showing || !focused) return null;
  return <PhotoAskCard title={showing.title} line={showing.line} saved={showing.saved} onAdd={() => answer(true)} onLater={later} />;
}
