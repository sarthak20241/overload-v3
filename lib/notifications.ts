/**
 * Thin wrapper around `expo-notifications` that gracefully degrades when the
 * native module isn't in the binary (Expo Go, older dev clients). Mirrors the
 * lazy-require pattern in lib/revenuecat.ts: callers get a uniform API and
 * never need "is the module here?" checks.
 *
 * Server push (Drona's nudges) lives in lib/pushRegistration.ts and
 * supabase/functions/drona-push; this file only gives it the token. The local
 * scope: the paywall funnel's trial reminder (two days before the trial ends).
 * The reminder screen PROMISES a notification two days before the trial
 * ends ("I send you a reminder"), so this is a product
 * commitment, not a nice-to-have: scheduleTrialReminder() is called the
 * moment a trial purchase verifies, and cancelTrialReminder() if the user's
 * tier flips to a non-trial purchase or the sub is cancelled client-side.
 *
 * Local scheduling (not server push) on purpose: the phone that bought the
 * trial is the phone that needs the nudge, and a
 * local notification survives offline. If the user deletes the app the
 * reminder dies with it, which Apple's own day-5 trial email covers.
 */

import { Platform } from 'react-native';
import { track } from '@/lib/analytics';
import { reminderSeconds } from '@/lib/paywallPlans';
import { tr } from './i18n.ts';

const TRIAL_REMINDER_ID = 'overload-trial-day5';
// Connect has its own billing date, so its own reminder: a Connect trial must
// not replace a Pro trial's reminder, or the reverse.
const CONNECT_TRIAL_REMINDER_ID = 'overload-connect-trial-reminder';
const reminderId = (plan: 'pro' | 'connect') => (plan === 'connect' ? CONNECT_TRIAL_REMINDER_ID : TRIAL_REMINDER_ID);

// Loosely typed on purpose (same as lib/revenuecat.ts): the module may not
// be installed yet, and `typeof import(...)` would fail typecheck until it is.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let cachedModule: any | null | undefined;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function loadNotifications(): any | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    cachedModule = require('expo-notifications');
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

/** True when the native module is present (dev build / store build). */
export function isNotificationsAvailable(): boolean {
  return loadNotifications() !== null;
}

/**
 * Ask for notification permission. Returns true when granted (or already
 * granted), false when denied or when the module is missing. Safe to call
 * repeatedly: the OS prompt only ever shows once.
 */
export async function requestNotificationPermission(): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    const existing = await N.getPermissionsAsync();
    if (existing.granted) return true;
    if (!existing.canAskAgain) {
      track('notification_permission_result', { outcome: 'blocked' });
      return false;
    }
    const asked = await N.requestPermissionsAsync();
    track('notification_permission_result', { outcome: asked.granted ? 'granted' : 'denied' });
    return asked.granted;
  } catch {
    return false;
  }
}

/**
 * Schedule the trial reminder (two days before the end), replacing any
 * previously scheduled one. `copy` comes from lib/paywallPlans.ts
 * trialReminderCopy. No-ops (returning false) without the module or
 * permission: callers must then not promise the reminder. `start` is when the
 * trial began, for a reminder turned on later than the purchase.
 */
export async function scheduleTrialReminder(
  plan: 'pro' | 'connect',
  trialDays: number,
  copy: { title: string; body: string },
  start: Date = new Date(),
): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    // Cancel first: a reminder left from an earlier trial must not fire after
    // a new one, even when the new one gets no reminder.
    await N.cancelScheduledNotificationAsync(reminderId(plan)).catch(() => {});
    const seconds = reminderSeconds(trialDays, start, new Date());
    if (seconds === null) return false;
    const perms = await N.getPermissionsAsync();
    if (!perms.granted) return false;
    await N.scheduleNotificationAsync({
      identifier: reminderId(plan),
      content: copy,
      // SDK 53 time-interval trigger.
      trigger: { type: N.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds },
    });
    return true;
  } catch {
    return false;
  }
}

/** Cancel the pending trial reminders, Pro and Connect (sign-out, or a trial
 *  that will not renew: nothing will be charged, so nothing to warn about). */
export async function cancelTrialReminder(): Promise<void> {
  const N = loadNotifications();
  if (!N) return;
  for (const id of [TRIAL_REMINDER_ID, CONNECT_TRIAL_REMINDER_ID]) {
    await N.cancelScheduledNotificationAsync(id).catch(() => {});
  }
}

const OFFER_NOTICE_ID = 'overload-day2-offer';
/** Its own Android channel, so the phone's settings can turn off only this. */
const OFFER_CHANNEL_ID = 'offers';

/**
 * The one notification about the day 2 offer (lib/quickOffer.ts), replacing
 * one already set. Never asks for permission. Callers go through
 * lib/offerNotice.ts, which checks that the person agreed to it.
 */
export async function scheduleOfferNotice(copy: { title: string; body: string }, seconds: number): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    await N.cancelScheduledNotificationAsync(OFFER_NOTICE_ID).catch(() => {});
    const perms = await N.getPermissionsAsync();
    if (!perms.granted) return false;
    if (Platform.OS === 'android') {
      await N.setNotificationChannelAsync(OFFER_CHANNEL_ID, {
        name: tr('Price offers'),
        importance: N.AndroidImportance?.DEFAULT ?? 3,
      });
    }
    await N.scheduleNotificationAsync({
      identifier: OFFER_NOTICE_ID,
      // No route: the app opens on the paywall by itself for the people who
      // get this one, and a pushed second paywall would have a close button.
      content: { ...copy, data: { type: 'offer' } },
      trigger: {
        type: N.SchedulableTriggerInputTypes.TIME_INTERVAL,
        seconds,
        ...(Platform.OS === 'android' ? { channelId: OFFER_CHANNEL_ID } : {}),
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Drop the offer notification (they paid, came back, said no, or signed out). */
export async function cancelOfferNotice(): Promise<void> {
  const N = loadNotifications();
  if (!N) return;
  await N.cancelScheduledNotificationAsync(OFFER_NOTICE_ID).catch(() => {});
}

const WIDGET_REMINDER_ID = 'overload-widget-guide';

/** The one reminder the widget guide promises (lib/widgetGuideHost.ts). Never asks for permission. */
export async function scheduleWidgetReminder(copy: { title: string; body: string }, seconds: number): Promise<boolean> {
  const N = loadNotifications();
  if (!N) return false;
  try {
    if (!(await N.getPermissionsAsync()).granted) return false;
    await N.scheduleNotificationAsync({
      identifier: WIDGET_REMINDER_ID,
      content: { ...copy, data: { type: 'widget_guide' } },
      trigger: { type: N.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds },
    });
    return true;
  } catch {
    return false;
  }
}

export async function cancelWidgetReminder(): Promise<void> {
  await loadNotifications()?.cancelScheduledNotificationAsync(WIDGET_REMINDER_ID).catch(() => {});
}

const REST_OVER_ID = 'overload-rest-over';
let restOver: Promise<void> = Promise.resolve();

/**
 * iPhone: the notification at the end of a rest (lib/workoutAlone noteRestOver); null takes it
 * away. iOS gives it with the app asleep, and hides it while the app is open. One after the
 * other, so a change never puts an old one back. Never asks for permission.
 */
export function setRestOver(note: { atMs: number; title: string; body: string } | null): Promise<void> {
  restOver = restOver.then(async () => {
    const N = loadNotifications();
    if (!N) return;
    await N.cancelScheduledNotificationAsync(REST_OVER_ID).catch(() => {});
    await N.dismissNotificationAsync(REST_OVER_ID).catch(() => {});
    const seconds = note ? Math.round((note.atMs - Date.now()) / 1000) : 0;
    if (!note || seconds < 1 || !(await N.getPermissionsAsync()).granted) return;
    await N.scheduleNotificationAsync({
      identifier: REST_OVER_ID,
      content: { title: note.title, body: note.body, sound: 'default', data: { type: 'rest_over' } },
      trigger: { type: N.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds },
    });
  }).catch(() => {});
  return restOver;
}

/**
 * Show a notification now: Drona finished something while the app was in the
 * background (lib/readyNotice.ts). `data` rides along to the tap listener.
 * Resolves to its id, or null without the module or permission. Never asks:
 * the ask happens when the user first leaves a running build (CoachSheetHost).
 */
export async function presentNotificationNow(
  title: string,
  body: string,
  data: Record<string, unknown>,
): Promise<string | null> {
  const N = loadNotifications();
  if (!N) return null;
  try {
    const perms = await N.getPermissionsAsync();
    if (!perms.granted) return null;
    const id: string = await N.scheduleNotificationAsync({ content: { title, body, data }, trigger: null });
    return id;
  } catch {
    return null;
  }
}

/** Take a shown notification out of the list (its news reached the user another way). */
export async function dismissNotification(id: string): Promise<void> {
  const N = loadNotifications();
  if (!N) return;
  try {
    await N.dismissNotificationAsync(id);
  } catch {
    /* already gone */
  }
}

/**
 * Without a handler, expo-notifications shows nothing for a notification that
 * arrives while the app is open: a server push sent while someone is in the
 * app was dropped without a trace (Dec 9 announcement). This shows the ones
 * `shouldShow` picks (our server pushes) as a banner and in the list, with
 * sound; anything else stays hidden, as before. Returns the undo.
 */
export function showPushesWhileOpen(shouldShow: (data: Record<string, unknown>) => boolean): () => void {
  const N = loadNotifications();
  if (!N?.setNotificationHandler) return () => {};
  try {
    N.setNotificationHandler({
      handleNotification: async (n: { request?: { content?: { data?: unknown } } }) => {
        const raw = n?.request?.content?.data;
        const show = !!raw && typeof raw === 'object' && shouldShow(raw as Record<string, unknown>);
        return {
          shouldShowBanner: show,
          shouldShowList: show,
          shouldShowAlert: show, // older module versions read this one
          shouldPlaySound: show,
          shouldSetBadge: false,
        };
      },
    });
    return () => {
      try { N.setNotificationHandler(null); } catch { /* module gone */ }
    };
  } catch {
    return () => {};
  }
}

/**
 * Calls `onTap` with a tapped notification's data, for taps while the app is
 * running or suspended. A tap that cold-starts the app is not routed: the
 * kept sheet it named died with the app, and routing during start-up races
 * the sign-in redirect. Returns the unsubscribe.
 */
export function addNotificationTapListener(onTap: (data: Record<string, unknown>) => void): () => void {
  const N = loadNotifications();
  if (!N) return () => {};
  try {
    const sub = N.addNotificationResponseReceivedListener(
      (response: { notification?: { request?: { content?: { data?: unknown } } } }) => {
        const data = response?.notification?.request?.content?.data;
        if (data && typeof data === 'object') onTap(data as Record<string, unknown>);
      },
    );
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

/**
 * Every notification tap with the notification's own id, the one that started
 * the app too. It takes nothing away from the other listeners (takeLaunchTapData).
 */
export function watchNotificationTaps(onTap: (id: string, data: Record<string, unknown>) => void): () => void {
  const N = loadNotifications();
  if (!N) return () => {};
  type Response = { notification?: { date?: number; request?: { identifier?: string; content?: { data?: unknown } } } } | null;
  const read = (r: Response) => {
    const data = r?.notification?.request?.content?.data;
    if (data && typeof data === 'object') onTap(`${r?.notification?.request?.identifier}:${r?.notification?.date}`, data as Record<string, unknown>);
  };
  try {
    const sub = N.addNotificationResponseReceivedListener(read);
    void N.getLastNotificationResponseAsync?.().then(read).catch(() => {});
    return () => sub.remove();
  } catch {
    return () => {};
  }
}

/** Push permission as lib/pushAsk.ts reads it. 'denied' also covers "asked, and the OS will not ask again". */
export async function getPushPermission(): Promise<'granted' | 'undetermined' | 'denied' | 'missing'> {
  const N = loadNotifications();
  if (!N) return 'missing';
  try {
    const p = await N.getPermissionsAsync();
    if (p.granted) return 'granted';
    return p.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'missing';
  }
}

/**
 * This phone's Expo push token, for the server (lib/pushRegistration.ts), or
 * why there is none: 'no_module', 'no_permission', 'no_project', or the
 * phone's own error (a simulator, no push entitlement, Google Play services
 * that did not answer). Never asks.
 */
export async function readExpoPushToken(projectId: string | undefined): Promise<{ token: string } | { error: unknown }> {
  const N = loadNotifications();
  if (!N) return { error: 'no_module' };
  if (!projectId) return { error: 'no_project' };
  try {
    const perms = await N.getPermissionsAsync();
    if (!perms.granted) return { error: 'no_permission' };
    if (Platform.OS === 'android') {
      // Android 8+ shows nothing without a channel. The server sends on 'default'.
      await N.setNotificationChannelAsync('default', {
        name: 'Drona AI',
        importance: N.AndroidImportance?.DEFAULT ?? 3,
      }).catch(() => {});
    }
    const res = await N.getExpoPushTokenAsync({ projectId });
    return typeof res?.data === 'string' ? { token: res.data } : { error: 'empty_token' };
  } catch (e) {
    return { error: e instanceof Error ? e : String(e) };
  }
}

/**
 * The data of the notification whose tap opened the app from cold, once,
 * when `isOurs` says it is a server push (a kept-sheet notice is left alone).
 * Unlike the kept-sheet notices above, a server push names a screen, which
 * survives the restart, so its cold-start tap is routed too (by PushSync,
 * which mounts only once the signed-in app is up).
 */
export async function takeLaunchTapData(
  isOurs: (data: Record<string, unknown>) => boolean,
): Promise<Record<string, unknown> | null> {
  const N = loadNotifications();
  if (!N?.getLastNotificationResponseAsync) return null;
  try {
    const response = await N.getLastNotificationResponseAsync();
    const raw = response?.notification?.request?.content?.data;
    const data = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
    if (!data || !isOurs(data)) return null; // someone else's tap: leave it be
    await N.clearLastNotificationResponseAsync?.().catch(() => {});
    return data;
  } catch {
    return null;
  }
}
