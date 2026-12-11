/**
 * EdgeSwipeBack — swipe right from the left edge to go back, for a screen that
 * is not a navigation stack screen (Drona's chat lives in a full-screen Portal
 * sheet, so iOS gives it no swipe back of its own).
 *
 * The content follows the finger. Past a third of the width, or on a quick
 * flick, it calls onBack; otherwise it springs back. Android's own back
 * gesture and back button reach the screen through BackHandler, not here.
 *
 * The pan lives on its own thin strip laid over the left edge, not on the
 * content. On iOS a native ScrollView claims any drag that starts inside it,
 * before our pan's 12 pt start distance, so a pan wrapped around the chat's
 * message list never started there (Android lets it through, which is why
 * the swipe worked only on Android). A touch that lands on the strip never
 * reaches the list. The strip is narrower than the screens' side padding, so
 * no button sits under it, and it stays put while the content slides.
 */
import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { Keyboard, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';

// Under the 20 pt side padding of the screens it wraps, so it covers no button.
const EDGE = 18;
const FLICK = 700;
// A header row with a back button, so the strip starts under it and the
// button keeps its taps.
const HEADER = 64;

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
  const { width } = useWindowDimensions();
  const x = useSharedValue(0);
  const back = () => { Keyboard.dismiss(); onBack(); };

  // The strip goes away while the screen is covered (the chats drawer). A
  // drag cut off that way never ends, so put the content back in place.
  useEffect(() => {
    if (!enabled) x.value = 0;
  }, [enabled, x]);

  const pan = Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX(12)
    .failOffsetY([-14, 14])
    .onUpdate((e) => {
      x.value = Math.max(0, e.translationX);
    })
    .onEnd((e) => {
      const go = e.translationX > width / 3 || (e.velocityX > FLICK && e.translationX > 40);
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

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));

  return (
    // VoiceOver's escape gesture (two-finger scrub) goes back too.
    <View style={styles.fill} onAccessibilityEscape={back}>
      <Animated.View style={[styles.fill, style]}>{children}</Animated.View>
      {enabled && (
        <GestureDetector gesture={pan}>
          <View style={styles.edge} collapsable={false} accessible={false} importantForAccessibility="no" />
        </GestureDetector>
      )}
    </View>
  );
}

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
