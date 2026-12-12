/** Opens the Home Screen widget guide (lib/widgetGuide says when; components/widgets/WidgetGuide draws it). */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { homeWidgets } from '@/lib/glance';
import { GUIDE_QUIET_MS, guideDue } from '@/lib/widgetGuide';

// Kept through a sign-out: the Home Screen belongs to the phone, not to the account.
const SHOWN_KEY = 'widgets.guideShownAt.v1';

export type GuideSource = 'food_log' | 'profile';
/** True when it opened. */
type Opener = (source: GuideSource) => boolean;
let opener: Opener | null = null;

export function setWidgetGuideOpener(fn: Opener): () => void {
  opener = fn;
  return () => { if (opener === fn) opener = null; };
}

export const openWidgetGuide = (source: GuideSource): boolean => opener?.(source) ?? false;

let timer: ReturnType<typeof setTimeout> | undefined;
/** Food was logged. Opens the guide when it is due and the logging has stopped. */
export function offerWidgetGuide(foodDays: string[]): void {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const shownAt = await AsyncStorage.getItem(SHOWN_KEY);
      if (shownAt || !opener) return;
      if (!guideDue({ foodDays, shownAt, widgets: await homeWidgets() })) return;
      // Not a good moment (a workout, typing): the next food log tries again.
      if (openWidgetGuide('food_log')) await AsyncStorage.setItem(SHOWN_KEY, new Date().toISOString());
    } catch {
      /* never in the way of a food log */
    }
  }, GUIDE_QUIET_MS);
}
