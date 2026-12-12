/**
 * The guide that shows how to put Overload on the Home Screen: when it opens by
 * itself, and what it says. iPhone only (an iPhone app cannot add its own widget:
 * the person does it, so we show how).
 *
 * It opens once, after a food log on the person's third logging day. By then the
 * widget has their numbers, and they know the small work it saves. Never on the day
 * Drona asks for notifications (lib/pushAsk, day two), never for someone who has one
 * of our widgets. After that, only the row in Profile opens it.
 *
 * Pure: no imports. Unit-tested in lib/widgetGuide.test.ts. The wiring is in
 * lib/widgetGuideHost.ts, the screens in components/widgets/WidgetGuide.tsx.
 */

export const GUIDE_FOOD_DAYS = 3;
/** Logs often come in a row (a tap for each usual food): wait until they stop. */
export const GUIDE_QUIET_MS = 2500;

/** `widgets`: what is on this phone ("fuel systemMedium"). Null: iOS did not say. */
export function guideDue(a: { foodDays: string[]; shownAt: string | null; widgets: string[] | null }): boolean {
  if (a.shownAt || !a.widgets || a.widgets.length > 0) return false;
  return new Set(a.foodDays).size >= GUIDE_FOOD_DAYS;
}

/** Only over a calm screen: never over a workout, the paywall or the camera. */
export const guideFits = (pathname: string) => pathname === '/' || pathname === '/nutrition';

/**
 * Did a food widget land on the Home Screen (not on the Lock Screen)? iOS lists a
 * size once, however many there are, and keeps a removed one for a while: so a size
 * that was not there before is the sign, never the count.
 */
export const foodWidgetCame = (before: string[] | null, now: string[] | null): boolean =>
  !!before && !!now && now.some((w) => /^(fuel|today) system/.test(w) && !before.includes(w));

/**
 * 'icon': hold the app's icon and pick a shape; the icon becomes the widget (iOS 18).
 * 'add': the long way. The icon stays, and it is the only way on iOS 17.
 */
export type GuideWay = 'icon' | 'add';
export const iosMajor = (version: string | number) => parseInt(String(version), 10) || 0;
export const firstWay = (ios: number): GuideWay => (ios >= 18 ? 'icon' : 'add');

/** With the mic the widget logs by itself; without it, it shows the day and opens the app. */
export function pitch(a: { mic: boolean; ios: number }): { title: string; body: string } {
  if (!a.mic) {
    return { title: 'Keep your day in sight', body: 'Put me on your Home Screen. You see what is left to eat, and one tap opens your log.' };
  }
  return {
    title: 'Next time, just say it',
    // Before iOS 18 the widget's mic opens the app.
    body: `Put me on your Home Screen. Tap the mic, say what you ate, and I write it down.${a.ios >= 18 ? ' No need to open the app.' : ''}`,
  };
}

export function howTo(way: GuideWay, ios: number): { title: string; steps: string[] } {
  if (way === 'icon') return { title: 'Turn my icon into the widget', steps: ['Hold the Overload icon', 'Tap the wide shape'] };
  return {
    title: 'Add me next to your apps',
    steps: [
      'Hold an empty Home Screen spot',
      ios >= 18 ? 'Tap Edit, then Add Widget' : 'Tap the plus at the top',
      'Search Overload and add the wide one',
    ],
  };
}

export function added(mic: boolean): { title: string; body: string } {
  return {
    title: 'I’m on your Home Screen',
    body: mic
      ? 'Next meal, tap the mic and say it. If I get it wrong, tap the arrow and I take it off.'
      : 'Your numbers there change each time you log.',
  };
}
