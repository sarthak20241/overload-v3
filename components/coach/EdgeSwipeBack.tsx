/**
 * EdgeSwipeBack — swipe right from the left edge to go back, for a screen that
 * is not a navigation stack screen (Drona's chat lives in a full-screen Portal
 * sheet, so iOS gives it no swipe back of its own).
 *
 * The content follows the finger. Past a third of the width, or on a quick
 * flick, it calls onBack; otherwise it springs back. Only a pan that starts
 * within EDGE points of the left edge counts, so sliders, horizontal lists and
 * long-press selection elsewhere keep their gestures. Android's own back
 * gesture and back button reach the screen through BackHandler, not here.
 */
import { type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withDelay, withSpring, withTiming } from 'react-native-reanimated';

const EDGE = 28;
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

  const pan = Gesture.Pan()
    .enabled(enabled)
    .hitSlop({ left: 0, width: EDGE })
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
    <GestureDetector gesture={pan}>
      {/* VoiceOver's escape gesture (two-finger scrub) goes back too. */}
      <Animated.View style={[styles.fill, style]} onAccessibilityEscape={onBack}>{children}</Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
