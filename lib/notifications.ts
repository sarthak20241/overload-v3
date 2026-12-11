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
 * converts ("I'll remind you before you pay"), so this is a product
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

const TRIAL_REMINDER_ID = 'overload-trial-day5';
// Connect has its own billing date, so its own reminder: a Connect trial must
// not replace a Pro trial's reminder, or the reverse.
const CONNECT_TRIAL_REMINDER_ID = 'overload-connect-trial-reminder';
const reminderId = (plan: 'pro' | 'connect') => (plan === 'connect' ? CONNECT_TRIAL_REMINDER_ID : TRIAL_REMINDER_ID);
const TRIAL_REMINDER_DAY = 5; // only when the trial length is unknown: day 5 of the usual 7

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
 * Schedule the "your trial converts in 2 days" reminder (two days before the end), replacing any
 * previously scheduled one. No-ops (returning false) without the module or
 * permission, so callers never branch. A Connect trial has no Drona, so it
 * gets the plain reminder instead of Drona's voice.
 */
export async function scheduleTrialReminder(plan: 'pro' | 'connect' = 'pro', trialDays = 0): Promise<boolean> {
  // trialDays 0 = unknown: day 5 of the usual 7. A known trial too short for
  // "two days left" gets no reminder, never one after the charge.
  const N = loadNotifications();
  if (!N) return false;
  try {
    // Cancel first: a reminder left from an earlier trial must not fire after
    // a new one, even when the new one gets no reminder.
    await N.cancelScheduledNotificationAsync(reminderId(plan)).catch(() => {});
    if (trialDays > 0 && trialDays < 3) return false;
    const perms = await N.getPermissionsAsync();
    if (!perms.granted) return false;
    await N.scheduleNotificationAsync({
      identifier: reminderId(plan),
      content: {
        // "two days" matches the trigger below (trialDays - 2). Change both together.
        title: 'Two days left on your trial',
        body: plan === 'connect'
          ? 'Your Overload Connect trial converts in two days. To keep it, do nothing. To stop it, cancel in Settings.'
          : "Drona AI here. Your trial converts in two days. Staying is one tap of nothing; leaving is two taps in Settings. Either way, you were warned like I promised.",
      },
      trigger: {
        // SDK 53 time-interval trigger. Seconds from now to two days before the end.
        type: N.SchedulableTriggerInputTypes.TIME_INTERVAL,
        // Two days before the trial ends; day 5 when the length is unknown.
        seconds: (trialDays > 0 ? trialDays - 2 : TRIAL_REMINDER_DAY) * 24 * 60 * 60,
      },
    });
    return true;
  } catch {
    return false;
  }
}

/** Cancel the pending trial reminders, Pro and Connect (sign-out). */
export async function cancelTrialReminder(): Promise<void> {
  const N = loadNotifications();
  if (!N) return;
  for (const id of [TRIAL_REMINDER_ID, CONNECT_TRIAL_REMINDER_ID]) {
    await N.cancelScheduledNotificationAsync(id).catch(() => {});
  }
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
 * This phone's Expo push token, for the server (lib/pushRegistration.ts).
 * Null without the module, without permission, on a simulator, or when the
 * build has no push entitlement. Never asks.
 */
export async function getExpoPushToken(projectId: string | undefined): Promise<string | null> {
  const N = loadNotifications();
  if (!N || !projectId) return null;
  try {
    const perms = await N.getPermissionsAsync();
    if (!perms.granted) return null;
    if (Platform.OS === 'android') {
      // Android 8+ shows nothing without a channel. The server sends on 'default'.
      await N.setNotificationChannelAsync('default', {
        name: 'Drona AI',
        importance: N.AndroidImportance?.DEFAULT ?? 3,
      }).catch(() => {});
    }
    const res = await N.getExpoPushTokenAsync({ projectId });
    return typeof res?.data === 'string' ? res.data : null;
  } catch {
    return null;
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
