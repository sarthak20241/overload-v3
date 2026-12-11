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
import { type ReactNode, useEffect } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';

// Under the 20 pt side padding of the screens it wraps, so it covers no button.
const EDGE = 18;
const FLICK = 700;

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
          runOnJS(onBack)();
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
    <View style={styles.fill} onAccessibilityEscape={onBack}>
      <Animated.View style={[styles.fill, style]}>{children}</Animated.View>
      {enabled && (
        <GestureDetector gesture={pan}>
          <View style={styles.edge} collapsable={false} accessible={false} importantForAccessibility="no" />
        </GestureDetector>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  edge: { position: 'absolute', left: 0, top: 0, bottom: 0, width: EDGE },
});
