/**
 * Swipe right to go back, for screens that are not native stack screens, so
 * iOS gives them no swipe back of its own: Drona's chat (a full-screen Portal
 * sheet), the hidden tab routes (Nutrition, food search, Plan and the rest live
 * in the (app) Tabs navigator, which has no swipe) and full-screen Portal pages.
 *
 * Since iOS 26 an iPhone goes back on a right swipe that starts anywhere on the
 * screen, not only at the left edge. These screens used to listen on an 18 pt
 * strip at the edge alone, so a swipe from the middle did nothing.
 *
 * The catch is the scroll view. On iOS a native ScrollView claims any drag that
 * starts inside it, so a pan on a parent view never starts there. The fix is to
 * let the two run together: the scroll view is wrapped in BackSwipeScroll, whose
 * native gesture is marked simultaneous with the back pan. A vertical drag
 * scrolls (the pan fails past 12 pt up or down), a right drag goes back. A
 * horizontal scroll view that is not wrapped keeps its own drags, as on iOS.
 *
 * Android's own back gesture and button reach these screens through router
 * history or a BackHandler, so the pan is iOS only.
 */
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import { Keyboard, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector, type GestureType } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';

// Under the 20 pt side padding of the screens it wraps, so it covers no button.
const EDGE = 18;
const FLICK = 700;
// A header row with a back button, so the strip starts under it and the
// button keeps its taps.
const HEADER = 64;
// A right drag of this much starts the back swipe. A drag that moves this much
// up or down first is a scroll, and the swipe fails.
const START_X = 16;
const FAIL_Y = 12;
const IOS = Platform.OS === 'ios';

/** The back pan of the screen around, for BackSwipeScroll. */
const BackPanContext = createContext<GestureType | null>(null);

/** The right-swipe pan both wrappers use. `x` follows the finger when given. */
function useBackPan(onBack: () => void, enabled: boolean, x?: SharedValue<number>) {
  const { width } = useWindowDimensions();
  // Read through a ref so the gesture is built once, yet always calls the
  // screen's current back.
  const backRef = useRef(onBack);
  backRef.current = onBack;
  return useMemo(() => {
    const back = () => { Keyboard.dismiss(); backRef.current(); };
    return Gesture.Pan()
      .enabled(IOS && enabled)
      // A single positive number: only a drag to the right starts it.
      .activeOffsetX(START_X)
      .failOffsetY([-FAIL_Y, FAIL_Y])
      .onUpdate((e) => {
        if (x) x.value = Math.max(0, e.translationX);
      })
      .onEnd((e, success) => {
        const go = success && (e.translationX > width / 3 || (e.velocityX > FLICK && e.translationX > 40));
        if (!x) {
          if (go) runOnJS(back)();
          return;
        }
        if (go) {
          x.value = withTiming(width, { duration: 160 }, () => {
            runOnJS(back)();
            // Back usually unmounts this screen. If it doesn't, come back in
            // after the sheet has had time to move, never in the same frame.
            x.value = withDelay(400, withTiming(0, { duration: 0 }));
          });
        } else {
          x.value = withSpring(0, { damping: 20, stiffness: 220 });
        }
      });
  }, [width, enabled, x]);
}

/**
 * EdgeSwipeBack — the whole screen follows the finger on a right swipe that
 * starts anywhere, and past a third of the width (or on a quick flick) it calls
 * onBack; otherwise it springs back. Wrap the screen's scroll views in
 * BackSwipeScroll so a swipe that starts on them counts too.
 */
export function EdgeSwipeBack({
  onBack,
  enabled = true,
  children,
}: {
  onBack: () => void;
  /** Off while something covers the screen (the chats drawer). */
  enabled?: boolean;
  children: ReactNode;
}) {
  const x = useSharedValue(0);
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const pan = useBackPan(onBack, enabled, x);

  // A drag cut off by the screen being covered never ends, so put the content
  // back in place.
  useEffect(() => {
    if (!enabled) x.value = 0;
  }, [enabled, x]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    <BackPanContext.Provider value={IOS && enabled ? pan : null}>
      <GestureDetector gesture={pan}>
        {/* VoiceOver's escape gesture (two-finger scrub) goes back too. */}
        <View style={styles.fill} collapsable={false} onAccessibilityEscape={() => { Keyboard.dismiss(); backRef.current(); }}>
          <Animated.View style={[styles.fill, style]}>{children}</Animated.View>
        </View>
      </GestureDetector>
    </BackPanContext.Provider>
  );
}

/**
 * BackSwipeScroll — wrap a vertical ScrollView or FlatList (its only child) so a
 * right swipe that starts on it goes back. Inside EdgeSwipeBack it joins that
 * screen's pan. Elsewhere give it onBack (the same back as the screen's
 * EdgeBackStrip) and it runs its own pan on the scroll view; nothing slides.
 */
export function BackSwipeScroll({
  onBack,
  enabled = true,
  children,
}: {
  onBack?: () => void;
  enabled?: boolean;
  children: ReactNode;
}) {
  const outer = useContext(BackPanContext);
  // Hooks run either way; with no onBack this pan stays off and unused.
  const own = useBackPan(onBack ?? noop, !!onBack && enabled);
  const gesture = useMemo(() => {
    if (!IOS) return null;
    if (onBack) return enabled ? Gesture.Simultaneous(own, Gesture.Native()) : null;
    return outer ? Gesture.Native().simultaneousWithExternalGesture(outer) : null;
  }, [onBack, enabled, own, outer]);
  if (!gesture) return <>{children}</>;
  return <GestureDetector gesture={gesture}>{children}</GestureDetector>;
}

const noop = () => {};

/**
 * EdgeBackStrip — the same left-edge swipe as EdgeSwipeBack, for a screen that
 * iOS gives no swipe back: a hidden tab route (Nutrition, food search, Plan
 * and the rest live in the (app) Tabs navigator, which has no swipe) or a
 * full-screen Portal page. Put it as a direct child of the screen's root
 * View, never inside the header: it is absolutely placed against its parent,
 * and its zIndex keeps it above the screen's scroll views and inputs.
 *
 * iOS only: Android's own back gesture and button already reach these screens
 * through router history or a BackHandler. Nothing slides; past a third of the
 * width, or on a quick flick, it closes the keyboard and calls onBack, which
 * should do exactly what the screen's on-screen back does.
 *
 * The strip starts below the status bar and a header row, so a back button's
 * hit area near the edge still takes its taps.
 */
export function EdgeBackStrip({
  onBack,
  enabled = true,
  top,
}: {
  onBack: () => void;
  enabled?: boolean;
  /** Where the strip starts, from the top of the screen. Default: below the
   *  status bar and a standard header row. */
  top?: number;
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // Read through a ref so the gesture is built once, yet always calls the
  // screen's current back.
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const pan = useMemo(() => {
    const back = () => { Keyboard.dismiss(); backRef.current(); };
    return Gesture.Pan()
      .activeOffsetX(12)
      .failOffsetY([-14, 14])
      .onEnd((e) => {
        if (e.translationX > width / 3 || (e.velocityX > FLICK && e.translationX > 40)) runOnJS(back)();
      });
  }, [width]);
  if (Platform.OS !== 'ios' || !enabled) return null;
  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.edge, { top: top ?? insets.top + HEADER }]} collapsable={false} accessible={false} importantForAccessibility="no" />
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // zIndex: drawn above the screen's scroll views wherever it sits among them.
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: EDGE, zIndex: 20 },
});
