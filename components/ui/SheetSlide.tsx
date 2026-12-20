/**
 * SheetSlide: the slide up and down of a bottom sheet with no keyboard in it.
 *
 * Put the sheet inside it, and never give the sheet itself `entering`:
 *
 *   <View style={{ flex: 1 }}>
 *     <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />   // the dim
 *     <SheetSlide>
 *       <View style={styles.sheet}>...</View>
 *     </SheetSlide>
 *   </View>
 *
 * Why: Reanimated pins the place of a view that has `entering`. A sheet as tall
 * as its content grows when late content lands (an exercise's how-to steps, a
 * loaded list). With the slide on the sheet, the sheet got taller but kept its
 * first top edge, so its end, with its buttons, went below the screen and no
 * scroll could reach it. Seen on a Realme phone on 2026-12-12: "Find videos"
 * and "Find images" were cut off. This wrapper always fills the screen, so
 * there is nothing to pin, and the sheet inside stays on the bottom edge.
 *
 * The way up is a spring on React Native's own native driver: on Android a
 * Reanimated slide waits while React puts other work on screen, and the sheet
 * stands still or jumps (lib/sheetSpring, hooks/useNativeSheet). It starts when
 * the sheet is there, from the sheet's own top edge. The way down is Reanimated's
 * `exiting`, because the owner takes the sheet away at once and only that can
 * still move it.
 *
 * A sheet that lifts itself above the keyboard uses hooks/useSheetSlide.
 * A sheet with much to draw uses hooks/useNativeSheet.
 */
import { cloneElement, useCallback, useEffect, useRef, type ReactElement } from 'react';
import { Animated as NativeAnimated, StyleSheet, useWindowDimensions, type LayoutChangeEvent, type ViewProps } from 'react-native';
import Animated, { SlideOutDown, useReducedMotion } from 'react-native-reanimated';
import { SHEET_IN } from '@/lib/sheetSpring';

export function SheetSlide({ children, outMs = 200 }: { children: ReactElement<ViewProps>; outMs?: number }) {
  const { height } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  // Below the screen until the sheet is measured, so it never flashes in place.
  const y = useRef(new NativeAnimated.Value(height)).current;
  const started = useRef(false);
  const raf = useRef<number | null>(null);
  useEffect(() => () => { if (raf.current !== null) cancelAnimationFrame(raf.current); }, []);

  const ownLayout = children.props.onLayout;
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    ownLayout?.(e);
    if (started.current) return;
    started.current = true;
    if (reduceMotion) { y.setValue(0); return; }
    y.setValue(e.nativeEvent.layout.height);
    // Two frames, so the sheet is on screen before it moves.
    raf.current = requestAnimationFrame(() => {
      raf.current = requestAnimationFrame(() => {
        raf.current = null;
        NativeAnimated.spring(y, { toValue: 0, ...SHEET_IN, useNativeDriver: true }).start();
      });
    });
  }, [ownLayout, reduceMotion, y]);

  return (
    // The empty part above the sheet lets a tap through to the dim behind it.
    <Animated.View exiting={SlideOutDown.duration(outMs)} style={styles.fill} pointerEvents="box-none">
      <NativeAnimated.View style={[styles.fill, { transform: [{ translateY: y }] }]} pointerEvents="box-none">
        {cloneElement(children, { onLayout })}
      </NativeAnimated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
});
