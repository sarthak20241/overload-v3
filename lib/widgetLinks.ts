/**
 * Where a tap on a widget or on the live workout card goes. The links are
 * written in targets/widget/Parts.swift and components/workout/WorkoutGlance.tsx:
 *
 *   overload:///(app)?today=open    today's session, the same as the dashboard's card
 *   overload:///(app)?today=start   today's session, started
 *   overload:///(app)?today=live    back to the workout that runs
 *   overload:///nutrition?focus=ai  the food box
 *   ...?focus=mic, focus=camera     the food box's mic, the meal camera
 *   ...?focus=said                  the words the widget heard and could not log by itself
 */
import * as Linking from 'expo-linking';
import { workoutCardStore } from '@/lib/workoutCardStore';

const isLive = (url: string | null | undefined) => !!url && /[?&]today=live(&|#|$)/.test(url);

/** The app was started by a tap on the live workout card. */
export function openedFromLiveCard(): boolean {
  try { return isLive(Linking.getLinkingURL()); } catch { return false; }
}

/** The workout screen is already open: a tap on its card must only bring the app back, not open it again. */
export function widgetLinkTarget(path: string, initial: boolean): string | null {
  return !initial && isLive(path) && workoutCardStore.handler() ? null : path;
}
