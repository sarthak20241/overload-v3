/**
 * The guide that shows how to put Overload on the Home Screen: when it opens by
 * itself, and what it says. No app can add its own widget: the person does it, so we
 * show how. On Android most Home Screens let us ask, and one tap there does it.
 *
 * It opens once, after a food log on the person's second logging day, also for
 * someone who has one of our widgets (it then starts with one they do not have).
 * Drona asks for notifications on that same day (lib/pushAsk): that question goes
 * first, and the guide comes after the answer. "Remind me later" brings it back one
 * time, four days later: a notification, or with no permission the next food log.
 * After that, only the row in Profile opens it.
 *
 * Pure: no imports. Unit-tested in lib/widgetGuide.test.ts. The wiring is in
 * lib/widgetGuideHost.ts, the screens in components/widgets/WidgetGuide.tsx.
 */

import { tr } from './i18n.ts';
export const GUIDE_FOOD_DAYS = 2;
/** Logs often come in a row (a tap for each usual food): wait until they stop. */
export const GUIDE_QUIET_MS = 2500;
export const REMIND_DAYS = 4;
/** A reminder comes in the daytime only. */
const REMIND_FROM_HOUR = 9;
const REMIND_UNTIL_HOUR = 20;

/** Our widgets, in the order of the guide. The names are the `kind`s in targets/widget. */
export const WIDGET_KINDS = ['fuel', 'training', 'today'] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];

/** What this phone remembers of the guide. */
export interface GuideState {
  /** When it opened by itself. */
  shownAt?: string;
  /** When to come back, after "Remind me later". Gone once that is done. */
  remindAt?: string;
  /** The phone has a notification set for it. */
  notified?: boolean;
  /** Our widgets at that moment: one more since then, and there is nothing to remind of. */
  had?: WidgetKind[];
}

/** Why the guide opens by itself after this food log, or null. */
export function guideDue(a: { foodDays: string[]; state: GuideState; now: Date }): 'food_log' | 'reminder' | null {
  const { state } = a;
  if (!state.shownAt) return new Set(a.foodDays).size >= GUIDE_FOOD_DAYS ? 'food_log' : null;
  // A notification already told them: never both.
  return state.remindAt && !state.notified && a.now.getTime() >= Date.parse(state.remindAt) ? 'reminder' : null;
}

/** Four days on by the calendar, at this hour, moved into the daytime. */
export function remindAt(now: Date): Date {
  const at = new Date(now);
  at.setDate(at.getDate() + REMIND_DAYS);
  if (at.getHours() < REMIND_FROM_HOUR) at.setHours(REMIND_FROM_HOUR, 0, 0, 0);
  else if (at.getHours() >= REMIND_UNTIL_HOUR) at.setHours(REMIND_UNTIL_HOUR, 0, 0, 0);
  return at;
}

export const REMINDER = {
  title: tr('Your Home Screen widget'),
  body: tr('You asked me to remind you. It takes a few seconds, and I show you each step.'),
} as const;

/** Only over a calm screen: never over a workout, the paywall or the camera. */
export const guideFits = (pathname: string) => pathname === '/' || pathname === '/nutrition';

/** Which of our widgets are on the Home Screen (not the Lock Screen). `widgets`: "fuel systemMedium". */
export const homeKinds = (widgets: string[] | null): WidgetKind[] =>
  WIDGET_KINDS.filter((k) => (widgets ?? []).some((w) => w.startsWith(`${k} system`)));

/** The first one they do not have; the food widget when they have them all. */
export const firstKind = (has: WidgetKind[]): WidgetKind => WIDGET_KINDS.find((k) => !has.includes(k)) ?? 'fuel';

/**
 * Which widget landed on the Home Screen? iOS lists a size once, however many there
 * are, and keeps a removed one for a while: so a size that was not there before is
 * the sign, never the count.
 */
export function widgetCame(before: string[] | null, now: string[] | null): WidgetKind | null {
  if (!before || !now) return null;
  return homeKinds(now.filter((w) => !before.includes(w)))[0] ?? null;
}

/**
 * 'icon': hold the app's icon and pick a shape; the icon becomes the widget (iOS 18).
 * iOS does that with the food widget only (the first one in OverloadWidgets.swift).
 * 'add': the long way. The icon stays, and it is the only way on iOS 17.
 */
export type GuideWay = 'icon' | 'add';
export interface Phone { os: 'ios' | 'android'; version: number }
export const phoneOf = (os: string, version: string | number): Phone =>
  ({ os: os === 'android' ? 'android' : 'ios', version: parseInt(String(version), 10) || 0 });
export const firstWay = (phone: Phone, kind: WidgetKind): GuideWay =>
  (phone.os === 'ios' && phone.version >= 18 && kind === 'fuel' ? 'icon' : 'add');
/** The widget's mic works with the app closed. Before iOS 18 it opens the app. */
const micAlone = (phone: Phone) => phone.os === 'android' || phone.version >= 18;

/** The name on the tab; `NAME` is the one in the phone's own list of widgets. */
export const TAB: Record<WidgetKind, string> = { fuel: tr('Food'), training: tr('Workout'), today: tr('Your day') };
const NAME = { training: tr('Today’s workout'), today: tr('Your day') } as const;

/** With the mic the food widget logs by itself; without it, it shows the day and opens the app. */
export function pitch(kind: WidgetKind, a: { mic: boolean; phone: Phone }): { title: string; body: string } {
  if (kind === 'training') {
    return { title: tr('See today’s workout'), body: tr('Your session and the muscles it trains, right on your Home Screen. One tap opens it.') };
  }
  if (kind === 'today') {
    return { title: tr('Your whole day, one look'), body: tr('Today’s workout and what is left to eat, together on one big widget.') };
  }
  if (!a.mic) {
    return { title: tr('Keep your day in sight'), body: tr('Put me on your Home Screen. You see what is left to eat, and one tap opens your log.') };
  }
  return {
    title: tr('Next time, just say it'),
    body: (micAlone(a.phone) ? tr('Put me on your Home Screen. Tap the mic, say what you ate, and I write it down. No need to open the app.') : tr('Put me on your Home Screen. Tap the mic, say what you ate, and I write it down.')),
  };
}

export function howTo(way: GuideWay, phone: Phone, kind: WidgetKind): { title: string; steps: string[] } {
  if (way === 'icon') return { title: tr('Turn my icon into the widget'), steps: [tr('Hold the Overload icon'), tr('Tap the wide shape')] };
  if (phone.os === 'android') {
    return {
      title: tr('Add me next to your apps'),
      steps: [tr('Hold an empty Home Screen spot'), tr('Tap Widgets'), kind === 'fuel' ? tr('Find Overload, drag out the wide one') : tr('Find Overload, drag out {x}', { x: NAME[kind] })],
    };
  }
  return {
    title: tr('Add me next to your apps'),
    steps: [
      tr('Hold an empty Home Screen spot'),
      phone.version >= 18 ? tr('Tap Edit, then Add Widget') : tr('Tap the plus at the top'),
      kind === 'fuel' ? tr('Search Overload and add the wide one') : tr('Search Overload, swipe to {x}', { x: NAME[kind] }),
    ],
  };
}

export function added(kind: WidgetKind, mic: boolean): { title: string; body: string } {
  const body = kind === 'training' ? tr('Each day I put your session there. One tap opens it.')
    : kind === 'today' ? tr('Your workout and your food sit there together, and change as you log.')
    : mic ? tr('Next meal, tap the mic and say it. If I get it wrong, tap the arrow and I take it off.')
    : tr('Your numbers there change each time you log.');
  return { title: tr('I’m on your Home Screen'), body };
}
