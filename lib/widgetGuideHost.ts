/** Opens the Home Screen widget guide (lib/widgetGuide says when; components/widgets/WidgetGuide draws it). */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { homeWidgets } from '@/lib/glance';
import { cancelWidgetReminder, scheduleWidgetReminder } from '@/lib/notifications';
import { GUIDE_QUIET_MS, guideDue, homeKinds, remindAt, REMINDER, type GuideState } from '@/lib/widgetGuide';

// Kept through a sign-out: the Home Screen belongs to the phone, not to the account.
const KEY = 'widgets.guide.v1';

export type GuideSource = 'food_log' | 'reminder' | 'profile';
/** True when it opened. */
type Opener = (source: GuideSource) => boolean;
let opener: Opener | null = null;

export function setWidgetGuideOpener(fn: Opener): () => void {
  opener = fn;
  return () => { if (opener === fn) opener = null; };
}

async function read(): Promise<GuideState> {
  return JSON.parse((await AsyncStorage.getItem(KEY)) ?? '{}') as GuideState;
}
const save = (state: GuideState) => AsyncStorage.setItem(KEY, JSON.stringify(state));

let opened = false;
export function openWidgetGuide(source: GuideSource): boolean {
  const ok = opener?.(source) ?? false;
  if (ok) opened = true;
  return ok;
}
/** The guide was this visit's popup: the feedback question waits for another (components/feedback/FeedbackAsk). */
export const widgetGuideShown = () => opened;

let timer: ReturnType<typeof setTimeout> | undefined;
/** Food was logged. Opens the guide when it is due and the logging has stopped. */
export function offerWidgetGuide(foodDays: string[]): void {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      if (!opener) return;
      const state = await read();
      const now = new Date();
      const why = guideDue({ foodDays, state, now });
      // Not a good moment (a workout, typing): the next food log tries again.
      if (!why || !openWidgetGuide(why)) return;
      await save({ shownAt: state.shownAt ?? now.toISOString() });
    } catch {
      /* never in the way of a food log */
    }
  }, GUIDE_QUIET_MS);
}

/** "Remind me later": one notification, or with no permission one more guide after a food log. */
export async function remindLater(): Promise<void> {
  try {
    const now = new Date();
    const at = remindAt(now);
    const had = homeKinds(await homeWidgets());
    const notified = await scheduleWidgetReminder(REMINDER, Math.round((at.getTime() - now.getTime()) / 1000));
    await save({ shownAt: (await read()).shownAt ?? now.toISOString(), remindAt: at.toISOString(), notified, had });
  } catch {
    /* no reminder; the row in Profile stays */
  }
}

/** The reminder did its work (tapped, or the widget is there), or the account signed out. */
export async function dropReminder(): Promise<void> {
  try {
    await cancelWidgetReminder();
    const { shownAt, remindAt: waiting } = await read();
    if (waiting) await save({ shownAt });
  } catch { /* the notification is gone at least */ }
}

/** They added a widget by themselves in the days between: nothing to remind of. */
export async function checkReminder(): Promise<void> {
  try {
    const { remindAt: waiting, had } = await read();
    if (waiting && homeKinds(await homeWidgets()).some((k) => !had?.includes(k))) await dropReminder();
  } catch { /* it comes as planned */ }
}
