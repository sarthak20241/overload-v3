/**
 * The notification switches (table push_prefs) and the workout reminder: when
 * the app offers it, and the time it suggests. Pure: unit-tested in
 * lib/pushPrefs.test.ts. The calls are in lib/pushPrefsApi.ts, the sheet is
 * components/push/NotificationsSheet, the sender is the drona-push function.
 */

import { tr } from './i18n.ts';
export type PushPrefs = {
  /** The reminder is open to this account (server list push_workout_people). */
  workoutAvailable: boolean;
  /** null: they never chose, and then it is on. */
  workout: boolean | null;
  /** "18:00" on their own clock: the time in use. Null only from a failed read. */
  workoutAt: string | null;
  food: boolean;
  news: boolean;
  hasRoutine: boolean;
  /** When their last live sessions began, in minutes of the day. */
  starts: number[];
};

export function readPrefs(raw: unknown): PushPrefs | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    workoutAvailable: r.workout_available === true,
    workout: typeof r.workout === 'boolean' ? r.workout : null,
    workoutAt: typeof r.workout_at === 'string' ? r.workout_at : null,
    food: r.food !== false,
    news: r.news !== false,
    hasRoutine: r.has_routine === true,
    starts: Array.isArray(r.starts) ? r.starts.filter((n): n is number => typeof n === 'number') : [],
  };
}

/** The server takes the same range (set_push_prefs). */
const FIRST = 5 * 60;
const LAST = 21 * 60 + 30;
const STEP = 30;
export const DEFAULT_AT = '17:00';
export const TIME_CHIPS = [
  { label: tr('Morning'), at: '06:30' },
  { label: tr('Midday'), at: '12:00' },
  { label: tr('Evening'), at: '17:30' },
] as const;

const mins = (at: string) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));
const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Half an hour up or down, held inside the range. */
export function stepTime(at: string, dir: 1 | -1): string {
  return text(Math.min(LAST, Math.max(FIRST, mins(at) + dir * STEP)));
}

/**
 * An hour before they usually start, when there is a usual time: at least six
 * sessions, six in ten of them within two hours of the middle one. Else null:
 * a wrong guess is worse than a question.
 */
export function usualReminder(starts: number[]): string | null {
  if (starts.length < 6) return null;
  const sorted = [...starts].sort((a, b) => a - b);
  const middle = sorted[Math.floor(sorted.length / 2)];
  if (sorted.filter((s) => Math.abs(s - middle) <= 120).length < sorted.length * 0.6) return null;
  return text(Math.min(LAST, Math.max(FIRST, Math.floor((middle - 60) / STEP) * STEP)));
}

/** "18:00" as this phone writes a time. */
export function timeLabel(at: string, locale?: string): string {
  const m = mins(at);
  return new Date(2026, 0, 1, Math.floor(m / 60), m % 60).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

export const ASK_AGAIN_DAYS = 30;

/** The reminder is on unless they switched it off. */
export const reminderOn = (p: PushPrefs): boolean => p.workout !== false;

/**
 * Whether the dashboard asks on this visit. The reminder is on by default, so
 * someone who allowed notifications is not asked anything. Someone the phone
 * never asked gets Drona's note, the phone's ask, then the time. Only after a
 * first workout, so they know what it is for.
 */
export function reminderAsk(a: {
  prefs: PushPrefs | null;
  perm: 'granted' | 'undetermined' | 'denied' | 'missing';
  askedAt: number | null;
  now: number;
}): boolean {
  const p = a.prefs;
  if (!p || !p.workoutAvailable || !reminderOn(p) || !p.hasRoutine) return false;
  if (a.askedAt !== null && a.now - a.askedAt < ASK_AGAIN_DAYS * 86_400_000) return false;
  return a.perm === 'undetermined' && p.starts.length > 0;
}

/** One Continue button that always goes on to the phone's ask (App Review 5.1.1(iv)). */
export const REMINDER_ASK_COPY = {
  title: tr('Want a nudge on training days?'),
  body: tr("I'll tell you what's up today, at a time you pick. Nothing on rest days, and nothing once you've trained."),
  yes: tr('Continue'),
} as const;

/** The push_sends row a tapped push came from, or null for one the phone set itself. */
export function tappedPush(data: Record<string, unknown>): { kind: string; key: string } | null {
  const kind = data.kind === 'cardio' ? 'cardio' : data.type === 'drona' ? 'manual' : data.kind === 'food_day' ? 'food_day' : data.type === 'food_lapse' || data.type === 'workout' ? data.type : null;
  const key = data.key ?? data.campaign;
  return kind && typeof key === 'string' && key ? { kind, key } : null;
}
