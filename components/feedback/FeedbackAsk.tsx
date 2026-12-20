/**
 * Opens the feedback sheet by itself on the days lib/feedbackAsk.ts picks.
 * Drawn on the dashboard, which says when nothing else owns the screen. A
 * launch that had a popup of its own is left alone: one question a visit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useSpotlightShowing } from '@/components/spotlight/SpotlightProvider';
import { shouldAskFeedback } from '@/lib/feedbackAsk';
import { readFeedbackAt, writeFeedbackAt } from '@/lib/feedbackStore';
import { widgetGuideShown } from '@/lib/widgetGuideHost';
import { track } from '@/lib/analytics';
import { FeedbackSheet } from './FeedbackSheet';

/** Long enough for the dashboard's own popups to arrive first. */
const SETTLE_MS = 4000;

export function FeedbackAsk({ ready, popup, covered, onVisibleChange }: {
  ready: boolean;
  popup: boolean;
  /** Asked at the last moment: a drawer opened that `ready` does not know of yet. */
  covered: () => boolean;
  onVisibleChange: (visible: boolean) => void;
}) {
  const { user } = useClerkUser();
  const userId = user?.id ?? null;
  const createdRef = useRef(user?.createdAt);
  createdRef.current = user?.createdAt;
  const tourShowing = useSpotlightShowing();
  const [open, setOpen] = useState(false);
  const hadPopup = useRef(false);
  if (popup) hadPopup.current = true;
  // Also kept here: a phone whose storage fails to save must not ask again at once.
  const askedRef = useRef<Record<string, number>>({});

  useEffect(() => { onVisibleChange(open); }, [open, onVisibleChange]);

  useEffect(() => {
    if (!ready || !userId || open) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const lastAt = askedRef.current[userId] ?? await readFeedbackAt(userId);
      if (gone || hadPopup.current || covered() || tourShowing() || widgetGuideShown()) return;
      if (!shouldAskFeedback({ createdAt: createdRef.current, lastAt, now: new Date() })) return;
      // Counted when it opens, so closing it or the app does not bring it back.
      askedRef.current[userId] = Date.now();
      void writeFeedbackAt(userId);
      track('feedback_ask_shown');
      setOpen(true);
    }, SETTLE_MS);
    return () => { gone = true; clearTimeout(timer); };
  }, [ready, userId, open, tourShowing, covered]);

  const close = useCallback(() => setOpen(false), []);
  return <FeedbackSheet visible={open} source="prompt" onClose={close} />;
}
