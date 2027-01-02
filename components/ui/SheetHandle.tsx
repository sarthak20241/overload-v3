/**
 * SheetHandle — a bottom sheet's grab bar that also closes the sheet on a
 * swipe down. It draws the same bar as before (pass the sheet's own handle
 * style), inside a full-width strip a little taller than the bar, so the
 * swipe is easy to start. Only a drag that starts on this strip counts, so
 * the sheet's own scrolling lists and inputs keep their gestures.
 *
 * On release, a drag down of 60 pt, or a quick flick down, calls onClose.
 * Pass the same close the backdrop tap uses, so a swipe never skips a check
 * the tap has. With no onClose (a sheet that is saving), the bar is inert.
 */
import { useMemo, useRef } from 'react';
import { Keyboard, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { tr } from '@/lib/i18n';

const SLOP = 12;

export function SheetHandle({ style, onClose }: { style: StyleProp<ViewStyle>; onClose?: () => void }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const enabled = !!onClose;
  const close = useMemo(() => () => { Keyboard.dismiss(); closeRef.current?.(); }, []);
  const pan = useMemo(() => {
    return Gesture.Pan()
      .enabled(enabled)
      .activeOffsetY(8)
      .failOffsetX([-24, 24])
      .onEnd((e) => {
        if (e.translationY > 60 || (e.velocityY > 600 && e.translationY > 20)) runOnJS(close)();
      });
  }, [enabled, close]);
  return (
    <GestureDetector gesture={pan}>
      <View
        style={styles.zone}
        collapsable={false}
        accessibilityRole={enabled ? 'button' : undefined}
        accessibilityLabel={enabled ? tr('Close') : undefined}
        onAccessibilityTap={enabled ? close : undefined}
      >
        <View style={style} />
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // Wider and taller than the bar to grab, with the extra height cancelled by
  // negative margins, so the sheet's layout is exactly what it was.
  zone: { alignSelf: 'stretch', alignItems: 'center', paddingVertical: SLOP, marginVertical: -SLOP },
});
