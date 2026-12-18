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
  title: 'Your Home Screen widget',
  body: 'You asked me to remind you. It takes a few seconds, and I show you each step.',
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
export const TAB: Record<WidgetKind, string> = { fuel: 'Food', training: 'Workout', today: 'Your day' };
const NAME = { training: 'Today’s workout', today: 'Your day' } as const;

/** With the mic the food widget logs by itself; without it, it shows the day and opens the app. */
export function pitch(kind: WidgetKind, a: { mic: boolean; phone: Phone }): { title: string; body: string } {
  if (kind === 'training') {
    return { title: 'See today’s workout', body: 'Your session and the muscles it trains, right on your Home Screen. One tap opens it.' };
  }
  if (kind === 'today') {
    return { title: 'Your whole day, one look', body: 'Today’s workout and what is left to eat, together on one big widget.' };
  }
  if (!a.mic) {
    return { title: 'Keep your day in sight', body: 'Put me on your Home Screen. You see what is left to eat, and one tap opens your log.' };
  }
  return {
    title: 'Next time, just say it',
    body: `Put me on your Home Screen. Tap the mic, say what you ate, and I write it down.${micAlone(a.phone) ? ' No need to open the app.' : ''}`,
  };
}

export function howTo(way: GuideWay, phone: Phone, kind: WidgetKind): { title: string; steps: string[] } {
  if (way === 'icon') return { title: 'Turn my icon into the widget', steps: ['Hold the Overload icon', 'Tap the wide shape'] };
  if (phone.os === 'android') {
    return {
      title: 'Add me next to your apps',
      steps: ['Hold an empty Home Screen spot', 'Tap Widgets', kind === 'fuel' ? 'Find Overload, drag out the wide one' : `Find Overload, drag out ${NAME[kind]}`],
    };
  }
  return {
    title: 'Add me next to your apps',
    steps: [
      'Hold an empty Home Screen spot',
      phone.version >= 18 ? 'Tap Edit, then Add Widget' : 'Tap the plus at the top',
      kind === 'fuel' ? 'Search Overload and add the wide one' : `Search Overload, swipe to ${NAME[kind]}`,
    ],
  };
}

export function added(kind: WidgetKind, mic: boolean): { title: string; body: string } {
  const body = kind === 'training' ? 'Each day I put your session there. One tap opens it.'
    : kind === 'today' ? 'Your workout and your food sit there together, and change as you log.'
    : mic ? 'Next meal, tap the mic and say it. If I get it wrong, tap the arrow and I take it off.'
    : 'Your numbers there change each time you log.';
  return { title: 'I’m on your Home Screen', body };
}
