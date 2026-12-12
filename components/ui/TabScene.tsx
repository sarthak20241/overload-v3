import { createContext, useCallback, useContext, useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import Animated, { Easing, makeMutable, runOnUI, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/hooks/useTheme';
import {
  getSettledTab, getShownTab, setTabMover, subscribeShownTab, tabBlurred, tabFocused, tabSceneBuilt, TAB_ORDER,
} from '@/lib/tabShown';

// The main tab a component sits in (null outside the five main tabs).
const TabNameContext = createContext<string | null>(null);

/**
 * May this tab's moving pictures run now? True when the tab is on show and its
 * slide is over (lib/tabShown.ts: TAB_SETTLE_MS). False from the tap that
 * takes it off screen, and during the slide that brings it back, so a looping
 * picture (the dashboard body, Drona's ring) never draws during a slide.
 * Outside the main tabs (a sheet, a stack screen) it is always true.
 *
 * Re-renders only when this tab's own answer changes, not on every switch.
 */
export function useTabLive(): boolean {
  const name = useContext(TabNameContext);
  const read = useCallback(() => name === null || getSettledTab() === name, [name]);
  return useSyncExternalStore(subscribeShownTab, read, read);
}

/** How long a tab takes to slide in. */
export const TAB_SLIDE_MS = 240;
/** A tapped tab's library switch waits this long, so the slide runs first. */
export const TAB_NAV_WAIT_MS = TAB_SLIDE_MS + 30;

// The slide runs on the UI thread, so it starts on the tap and stays smooth
// while the JS thread is busy with the tab library's render. One slide at a
// time: the tab going out (`from`), the tab coming in (`to`), and how far
// along it is (0 to 1). Tabs are numbered by their place in TAB_ORDER; -1 is
// none. The dashboard is the tab the app opens on.
const slideFrom = makeMutable(-1);
const slideTo = makeMutable(TAB_ORDER.indexOf('index'));
const slideDir = makeMutable(1);
const slideAt = makeMutable(1);

setTabMover(({ from, to, slide, dir }) => {
  const fromIdx = from ? TAB_ORDER.indexOf(from) : -1;
  const toIdx = to ? TAB_ORDER.indexOf(to) : -1;
  // All four values in one UI-thread step. Set one by one from here they can
  // land in different frames, and a frame with half of them shows no tab.
  runOnUI(() => {
    'worklet';
    slideFrom.value = fromIdx;
    slideTo.value = toIdx;
    slideDir.value = dir;
    if (slide) {
      slideAt.value = 0;
      // With Reduce Motion on, withTiming goes straight to the end.
      slideAt.value = withTiming(1, { duration: TAB_SLIDE_MS, easing: Easing.out(Easing.cubic) });
    } else {
      slideAt.value = 1;
    }
  })();
});

/**
 * Wraps each main tab screen (app/(app)/_layout.tsx). The tab on show is the
 * one the tap named (lib/tabShown.ts), or else the focused one. A tapped tab
 * slides in from its side of the bar while the old one slides out, as one
 * page; this does not wait for the tab library's render.
 *
 * The fill is here and not on the library's scene: the scene of the tab you
 * leave stays on top until the library catches up, so it must be see-through.
 */
export function TabScene({ name, children }: { name: string; children: ReactNode }) {
  const { C } = useTheme();
  const { width } = useWindowDimensions();
  const focused = useIsFocused();
  // Only this tab's own yes or no: a switch between two other tabs does not
  // redraw this wrapper (all five used to redraw on every switch).
  const readShown = useCallback(() => getShownTab() === name, [name]);
  const isShown = useSyncExternalStore(subscribeShownTab, readShown, readShown);
  const idx = TAB_ORDER.indexOf(name);
  useEffect(() => tabSceneBuilt(name), [name]);
  useEffect(() => {
    if (!focused) return;
    tabFocused(name);
    return () => tabBlurred(name);
  }, [focused, name]);
  const style = useAnimatedStyle(() => {
    const at = slideAt.value;
    if (slideTo.value === idx) {
      return { opacity: 1, transform: [{ translateX: slideDir.value * (1 - at) * width }] };
    }
    if (slideFrom.value === idx && at < 1) {
      return { opacity: 1, transform: [{ translateX: -slideDir.value * at * width }] };
    }
    // Off screen: opacity 0, which Android and iOS skip when drawing.
    return { opacity: 0, transform: [{ translateX: 0 }] };
  }, [idx, width]);
  return (
    <Animated.View
      style={[{ flex: 1, backgroundColor: C.background }, style]}
      // A tab that is not on show takes no touches. Without this, the tab
      // you left (still on top for a moment) would be pressed through.
      pointerEvents={isShown ? 'auto' : 'none'}
      accessibilityElementsHidden={!isShown}
      importantForAccessibility={isShown ? 'auto' : 'no-hide-descendants'}
    >
      <TabNameContext.Provider value={name}>{children}</TabNameContext.Provider>
    </Animated.View>
  );
}
