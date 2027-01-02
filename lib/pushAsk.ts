/**
 * When the app asks for push permission, and where a tapped server push lands.
 *
 * The ask comes after a food log on the person's second logging day: they have
 * seen what logging gives them, and the nudge Drona sends (a quiet food log)
 * only means something to someone who logs. Never on first open. A short
 * Drona note goes first (ASK_COPY) with ONE Continue button that always goes
 * on to the phone's ask (App Review 5.1.1(iv): no "Not now" that closes it
 * before the phone asks). Permission already granted (trial reminder, a kept Drona
 * build) just saves the token.
 *
 * Pure: no imports. Unit-tested in lib/pushAsk.test.ts. The wiring is in
 * lib/pushRegistration.ts.
 */

/** Food days kept for the ask; only "two or more" matters. */
import { tr } from './i18n.ts';
const KEEP_DAYS = 14;
/** An ask that never reached the phone's prompt (the app closed under it) comes back this many days later. */
export const REASK_AFTER_DAYS = 30;

export type PushPerm = 'granted' | 'undetermined' | 'denied' | 'missing';
export type AskDecision = 'sync' | 'ask' | 'wait' | 'never';

export function noteFoodDay(days: string[], day: string): string[] {
  const next = days.includes(day) ? days : [...days, day];
  return [...next].sort().slice(-KEEP_DAYS);
}

export function askDecision(a: { days: string[]; askedAt: string | null; perm: PushPerm; now: string }): AskDecision {
  if (a.perm === 'granted') return 'sync';
  if (a.perm !== 'undetermined') return 'never';
  if (new Set(a.days).size < 2) return 'wait';
  if (a.askedAt && Date.parse(a.now) - Date.parse(a.askedAt) < REASK_AFTER_DAYS * 86_400_000) return 'wait';
  return 'ask';
}

/**
 * Ask for permission; on a yes, start saving the token at once. Every ask goes
 * through this (lib/pushRegistration.ts requestPushPermission). The saver that
 * runs on app open (PushTaps, at the app's root) only tries on mount and on a
 * return to the app, so a yes given on sign-up's plan screen or the paywall
 * would wait for the next open. The ask never waits on the save, and a failed
 * save is never an error: it is tried again on app open.
 */
export async function askThenSave(ask: () => Promise<boolean>, save: () => Promise<unknown>): Promise<boolean> {
  const granted = await ask();
  // Through a resolved promise so a save that throws at once is caught too.
  if (granted) Promise.resolve().then(save).catch(() => {});
  return granted;
}

/**
 * Why a phone that said yes is not in push_tokens. The save never throws and
 * never shows an error, so without this a lost phone is silent (on Android a
 * third of the yeses never arrived). `step`: 'token' = the phone gave no push
 * token, 'save' = the server did not take it.
 */
export type TokenFail = { step: 'token' | 'save'; detail: string };
/** The same reason is reported again after this long: the save is tried on every return to the app. */
export const REPORT_AGAIN_MS = 24 * 60 * 60 * 1000;
const DETAIL_MAX = 120;

/** null: not a failure (no permission yet, or a build with no notifications). Never carries the token. */
export function tokenFail(step: TokenFail['step'], why: unknown): TokenFail | null {
  const raw = why instanceof Error ? why.message : typeof why === 'string' ? why : 'unknown';
  if (raw === 'no_permission' || raw === 'no_module') return null;
  const detail = raw.replace(/Expo(nent)?PushToken\[[^\]]*\]/g, '[token]')
    // A raw FCM or device token has no wrapper: any long run of token letters goes too.
    .replace(/[A-Za-z0-9_:-]{32,}/g, '[token]')
    .replace(/\s+/g, ' ').trim().slice(0, DETAIL_MAX);
  return { step, detail: detail || 'unknown' };
}

export const tokenFailKey = (f: TokenFail): string => `${f.step}:${f.detail}`;

/** Whether this failure goes to analytics: a new reason, or the last one a day ago. */
export function reportTokenFail(last: { key: string; at: number } | null, fail: TokenFail, now: number): boolean {
  return !last || last.key !== tokenFailKey(fail) || now - last.at >= REPORT_AGAIN_MS;
}

/**
 * The screen a tapped server push opens, or null when the push is not one of
 * these. 'drona' is our own message (drona-push mode "send"): it names a
 * screen, and an unknown one lands on home. 'connect' is the ChatGPT/Claude
 * setup, for a Connect buyer who never finished it. 'widget_guide' is the phone's
 * own reminder: PushSync opens the guide over home. 'workout' is the workout
 * reminder: the dashboard opens today's session (its `today` param).
 */
export function pushRoute(data: Record<string, unknown>): '/nutrition' | '/connect-ai' | '/' | '/(app)?today=push' | null {
  if (data.type === 'widget_guide') return '/';
  if (data.type === 'food_lapse') return '/nutrition';
  if (data.type === 'workout') return '/(app)?today=push';
  if (data.type === 'drona') {
    if (data.screen === 'nutrition') return '/nutrition';
    if (data.screen === 'connect') return '/connect-ai';
    return '/';
  }
  return null;
}

/**
 * Whether a notification that arrives while the app is open is shown. Only
 * our server pushes and the widget reminder (the ones pushRoute knows): a kept-sheet notice
 * (lib/readyNotice.ts) is for when the app is away, so it stays hidden.
 */
export function showWhileOpen(data: Record<string, unknown>): boolean {
  return pushRoute(data) !== null;
}

export const ASK_COPY = {
  title: tr('Mind if I check in?'),
  body: tr('A reminder on training days, a nudge when no food is logged, and some news. Never at night. You can change it in Profile.'),
  yes: tr('Continue'),
} as const;
