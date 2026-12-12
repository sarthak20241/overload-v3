import { Platform, type KeyboardEvent } from 'react-native';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { coverHeight } from '@/lib/keyboardCover';

// The nav bar's height, kept current by <KeyboardInsetSync /> in the root
// layout. Seeded from the launch metrics so a listener that fires before the
// first render still gets it.
let navInset = initialWindowMetrics?.insets.bottom ?? 0;

/** Mount once inside SafeAreaProvider: keeps the nav bar height current
 *  (it changes when the user switches gesture / three-button navigation). */
export function KeyboardInsetSync(): null {
  const { bottom } = useSafeAreaInsets();
  navInset = bottom;
  return null;
}

/**
 * How far the keyboard in this event reaches up from the screen's bottom edge.
 * Use it wherever a view is lifted by the keyboard (`bottom`, `marginBottom`,
 * scroll padding) instead of `e.endCoordinates.height`, which on Android
 * leaves out the nav bar (see lib/keyboardCover.ts).
 */
export function keyboardCover(e: KeyboardEvent | undefined | null): number {
  return coverHeight(e?.endCoordinates?.height ?? 0, Platform.OS, navInset);
}
