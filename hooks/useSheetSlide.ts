import { useMemo } from 'react';
import { useNativeSheet } from '@/hooks/useNativeSheet';

/**
 * The slide of a bottom sheet that lifts itself above the keyboard.
 *
 * Our sheets render through <Portal>, in the app's own window, which the OS
 * does not resize for the keyboard. So they lift with `marginBottom: kbHeight`
 * and cap themselves with `maxHeight`. Both are layout. Never give the sheet
 * Reanimated's `entering`/`exiting`: that pins its frame, the lift is dropped,
 * and the keyboard covers the sheet's input and its main button. This slide is
 * a transform on the native driver (hooks/useNativeSheet), so the lift works.
 *
 *   const { mounted, slide } = useSheetSlide(visible);
 *   <Portal>{mounted && (
 *     <View collapsable={false} style={{ flex: 1, justifyContent: 'flex-end' }} pointerEvents={visible ? 'auto' : 'none'}>
 *       {visible && <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />}
 *       <SheetView slide={slide} style={[styles.sheet, { marginBottom: kbHeight }]}>...</SheetView>
 *     </View>
 *   )}</Portal>
 *
 * `mounted` stays true until the sheet is down: gate the sheet on it, and the
 * dim on `visible`, so the dim clears the moment the person closes it.
 * Keep `collapsable={false}`: without it Android rebuilds the whole sheet when
 * pointerEvents changes, right as the close starts.
 */
export function useSheetSlide(visible: boolean) {
  const { mounted, onSheetLayout, slideStyle } = useNativeSheet(visible, { lifts: true });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- slideStyle always holds the same Animated.Value
  const slide = useMemo(() => ({ onLayout: onSheetLayout, style: slideStyle }), [onSheetLayout]);
  return { mounted, slide };
}

export type SheetSlideProps = ReturnType<typeof useSheetSlide>['slide'];
