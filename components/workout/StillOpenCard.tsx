/**
 * "Push is still open": a session of the goal plan that was up on an earlier
 * day and was not trained. A Drona card (DronaCardPopup) with two ways on: do
 * it today, or let Drona replan the week. Later, or ignored, nothing changes:
 * the session is today's anyway, so the card is not filed behind the bell.
 *
 * It shows on one day per session (lib/stillOpen showStillOpen). What was shown
 * is kept on the phone.
 */
import { useEffect, useState, type RefObject } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DronaCardPopup } from '@/components/coach/DronaCardPopup';
import { track } from '@/lib/analytics';
import type { SavedDronaCard } from '@/lib/dronaCard';
import { haptics } from '@/lib/haptics';
import { showStillOpen, stillOpenWords, type StillOpen, type StillOpenSeen } from '@/lib/stillOpen';
import { tr } from '@/lib/i18n';

const key = (userId: string) => `still_open_v1::${userId}`;
const noop = () => {};

export function StillOpenCard({ userId, open, name, today, allowed, focused, waiting, onNotShown, onWaiting, onUp, onToday, onReplan }: {
  userId: string;
  open: StillOpen;
  /** The session's name. */
  name: string;
  /** Their local day, YYYY-MM-DD. */
  today: string;
  /** False while something else holds the screen: the card waits its turn. */
  allowed: boolean;
  /** The dashboard is in front: a popup must not cover another tab. */
  focused: boolean;
  /** Whether the card is still to be answered: a tapped reminder then leaves the choice to it. */
  waiting: RefObject<boolean | null>;
  /** The card was answered before, or stays quiet: it will not come up. */
  onNotShown: () => void;
  /** The card is up, or waits for `allowed`: other asks stand back. */
  onWaiting: (waiting: boolean) => void;
  /** The card is on the screen: no other popup may come over it. */
  onUp: (up: boolean) => void;
  onToday: () => void;
  onReplan: () => void;
}) {
  const [show, setShow] = useState(false);
  const [up, setUp] = useState(false);
  const { due, late, rested } = open;

  useEffect(() => {
    let live = true;
    void (async () => {
      let seen: StillOpenSeen | null = null;
      try {
        const raw = await AsyncStorage.getItem(key(userId));
        seen = raw ? JSON.parse(raw) : null;
      } catch { /* not readable: show it */ }
      if (!live) return;
      const yes = showStillOpen(open, seen, today);
      waiting.current = yes;
      setShow(yes);
      if (!yes) onNotShown();
    })();
    return () => { live = false; waiting.current = null; setShow(false); setUp(false); };
    // The facts in `open`, not the object: it is made again on every refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, due, late, rested, today]);

  // Once up it stays until answered; only then is it written down as shown.
  useEffect(() => {
    if (!show || up || !allowed || !focused) return;
    setUp(true);
    track('still_open_shown', { late, rested });
    void AsyncStorage.setItem(key(userId), JSON.stringify({ due, day: today, answered: false })).catch(() => {});
  }, [show, up, allowed, focused, late, rested, userId, due, today]);

  useEffect(() => { onWaiting(show); }, [show, onWaiting]);
  useEffect(() => { onUp(up); }, [up, onUp]);
  useEffect(() => () => { onWaiting(false); onUp(false); }, [onWaiting, onUp]);

  if (!show || !up || !focused) return null;

  const answer = (choice: 'today' | 'replan' | 'later') => {
    if (choice !== 'later') haptics.tap();
    track('still_open_answered', { choice, late, rested });
    waiting.current = false;
    setShow(false);
    setUp(false);
    void AsyncStorage.setItem(key(userId), JSON.stringify({ due, day: today, answered: true })).catch(() => {});
    if (choice === 'today') onToday();
    if (choice === 'replan') onReplan();
  };
  const card: SavedDronaCard = {
    id: `still-open-${due}`,
    week_start: '',
    slot: 'moment',
    kind: 'request',
    topic: 'still_open',
    ...stillOpenWords(open, name),
    evidence: [],
    payload: {},
    status: 'pending',
    deferred_at: null,
    expires_at: null,
    decided_at: null,
    created_at: null,
  };
  return (
    <DronaCardPopup
      card={card}
      primaryLabel={tr('Do it today')}
      secondary={{ label: tr('Replan my week'), press: () => answer('replan') }}
      flyToBell={false}
      onAct={() => answer('today')}
      onDismiss={noop}
      onUndo={noop}
      onLater={() => answer('later')}
    />
  );
}
