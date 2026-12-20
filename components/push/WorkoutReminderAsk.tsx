/**
 * The workout reminder is on by default. This asks for the phone's permission
 * and then the time, on the dashboard, when the phone was never asked and
 * nothing else owns the screen (lib/pushPrefs reminderAsk). It comes before the
 * feedback question, which then waits for another visit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useClerkUser } from '@/hooks/useClerkUser';
import { useSpotlightShowing } from '@/components/spotlight/SpotlightProvider';
import { track } from '@/lib/analytics';
import { getPushPermission } from '@/lib/notifications';
import { REMINDER_ASK_COPY, reminderAsk, type PushPrefs } from '@/lib/pushPrefs';
import { getPushPrefs } from '@/lib/pushPrefsApi';
import { requestPushPermission } from '@/lib/pushRegistration';
import { widgetGuideShown } from '@/lib/widgetGuideHost';
import { NotificationsSheet } from './NotificationsSheet';

/** After the dashboard's own popups, before the feedback question (4 s). */
const SETTLE_MS = 2500;

export function WorkoutReminderAsk({ ready, popup, covered, onVisibleChange }: {
  ready: boolean;
  popup: boolean;
  /** Asked at the last moment: a drawer opened that `ready` does not know of yet. */
  covered: () => boolean;
  onVisibleChange: (visible: boolean) => void;
}) {
  const { user } = useClerkUser();
  const userId = user?.id ?? null;
  const tourShowing = useSpotlightShowing();
  const [prefs, setPrefs] = useState<PushPrefs | null>(null);
  const [open, setOpen] = useState(false);
  const hadPopup = useRef(false);
  if (popup) hadPopup.current = true;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  // Looked at for this account on this visit: the server is asked once.
  const looked = useRef<string | null>(null);

  useEffect(() => {
    if (!ready || !userId || looked.current === userId) return;
    const timer = setTimeout(async () => {
      if (hadPopup.current || covered() || tourShowing() || widgetGuideShown()) return;
      looked.current = userId;
      const key = `push.reminderAsked.v1:${userId}`;
      const [read, perm, asked] = await Promise.all([getPushPrefs(), getPushPermission(), AsyncStorage.getItem(key).catch(() => null)]);
      const due = reminderAsk({ prefs: read, perm, askedAt: asked ? Number(asked) : null, now: Date.now() });
      // They went on to something else while we read.
      if (!due || !readyRef.current || hadPopup.current || covered()) return;
      void AsyncStorage.setItem(key, String(Date.now())).catch(() => {});
      track('workout_reminder_ask_shown', { first: 'permission' });
      setPrefs(read);
      onVisibleChange(true);
      Alert.alert(REMINDER_ASK_COPY.title, REMINDER_ASK_COPY.body, [{
        text: REMINDER_ASK_COPY.yes,
        onPress: () => void requestPushPermission(userId).then((yes) => { if (yes) setOpen(true); else onVisibleChange(false); }),
      }]);
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [ready, userId, tourShowing, covered, onVisibleChange]);

  const close = useCallback(() => { setOpen(false); onVisibleChange(false); }, [onVisibleChange]);
  return <NotificationsSheet visible={open} ask={prefs} onClose={close} />;
}
