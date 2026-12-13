/**
 * Counts every tap on one of our notifications, once: in PostHog and on the
 * server (push_sends.opened_at, which the "they do not use it" pause reads).
 * At the app's root, not in the tabs: someone the paywall stops never reaches
 * the tabs, and their taps were lost. Opening the screen is PushSync's work.
 */
import { useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useClerkUser } from '@/hooks/useClerkUser';
import { track } from '@/lib/analytics';
import { watchNotificationTaps } from '@/lib/notifications';
import { pushRoute } from '@/lib/pushAsk';
import { tappedPush } from '@/lib/pushPrefs';
import { notePushOpened } from '@/lib/pushPrefsApi';

/** The last tap counted: iOS and Android can name the tap that started the app more than once. */
const KEY = 'push.lastTap.v1';

export function PushTaps() {
  const { isSignedIn } = useClerkUser();
  const last = useRef<string | null>(null);
  const [tap, setTap] = useState<{ id: string; data: Record<string, unknown> } | null>(null);

  useEffect(() => watchNotificationTaps((id, data) => {
    if (pushRoute(data) === null || last.current === id) return;
    last.current = id;
    void (async () => {
      try {
        if ((await AsyncStorage.getItem(KEY)) === id) return;
      } catch { /* counted twice at worst */ }
      setTap({ id, data });
    })();
  }), []);

  // At a cold start the tap is there before the account is. The id is kept only
  // once it is counted: an app closed in between counts it the next time.
  useEffect(() => {
    if (!tap || !isSignedIn) return;
    const { id, data } = tap;
    const row = tappedPush(data);
    track('push_opened', { type: String(data.type ?? ''), kind: row?.kind ?? 'local', key: row?.key ?? null, first: data.first === true });
    if (row) notePushOpened(row.kind, row.key);
    AsyncStorage.setItem(KEY, id).catch(() => { /* counted twice at worst */ });
    setTap(null);
  }, [tap, isSignedIn]);

  return null;
}
