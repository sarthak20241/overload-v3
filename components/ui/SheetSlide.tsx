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
 * A sheet that lifts itself above the keyboard uses hooks/useSheetSlide.
 * A sheet with much to draw uses hooks/useNativeSheet, which never waits for React.
 */
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { Easing, SlideInDown, SlideOutDown } from 'react-native-reanimated';

export function SheetSlide({ children, inMs = 320, outMs = 200 }: { children: ReactNode; inMs?: number; outMs?: number }) {
  return (
    <Animated.View
      entering={SlideInDown.duration(inMs).easing(Easing.out(Easing.cubic))}
      exiting={SlideOutDown.duration(outMs)}
      style={styles.fill}
      // The empty part above the sheet lets a tap through to the dim behind it.
      pointerEvents="box-none"
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'flex-end' },
});
