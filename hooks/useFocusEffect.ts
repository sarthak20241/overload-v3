/**
 * Use these two on our screens, not expo-router's. Expo's own read the state of
 * the whole navigator, so each screen that used one redrew on every tab switch,
 * also a screen that only left or stays hidden (Home: 150 to 450 ms on Android
 * phones, 2026-12-19). These read only this screen's navigation object, which
 * stays the same. The effect runs at the same moments: focus, and back on blur.
 *
 * @react-navigation/native comes with expo-router and is not in package.json:
 * expo-router must own the version, as two copies break navigation. Check this
 * import after an expo-router upgrade. This useNavigation takes no parent path.
 *
 * A screen gets no free redraw on a visit any more. If it shows something that
 * depends on the day, read it with useFocusDay.
 */
import { useCallback, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';

export { useFocusEffect, useNavigation };

/** Today as "Sun Dec 20 2026", read again on each visit. Redraws only on a new day. */
export function useFocusDay(): string {
  const [day, setDay] = useState(() => new Date().toDateString());
  useFocusEffect(useCallback(() => setDay(new Date().toDateString()), []));
  return day;
}
