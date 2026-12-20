import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Animated, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { SHEET_IN, SHEET_OUT } from '@/lib/sheetSpring';

/**
 * The slide of a bottom sheet, moved by React Native's native driver. A sheet
 * that lifts above the keyboard puts its marginBottom on the inner View.
 * On Android a Reanimated slide (components/ui/SheetSlide)
 * waits while React puts other work on screen, so a sheet with much to draw
 * stands still or jumps (trace on a OnePlus, 2026-12-20).
 *
 *   const sheet = useNativeSheet(open);
 *   if (!open && !sheet.mounted) return null;
 *   <View collapsable={false} style={{ flex: 1 }} pointerEvents={open ? 'auto' : 'none'}>
 *     <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />   // the dim
 *     <Animated.View style={[{ flex: 1, justifyContent: 'flex-end' }, sheet.slideStyle]} pointerEvents="box-none">
 *       <View onLayout={sheet.onSheetLayout}>...</View>
 *     </Animated.View>
 *   </View>
 *
 * Build first, slide second: the slide starts two frames after the sheet's own
 * first layout. Keep heavy parts (video players, long lists) out until `slid`.
 * Keep `collapsable={false}`: without it Android rebuilds the whole sheet when
 * pointerEvents changes, right as the close starts.
 * `mounted` stays true until the sheet is down, so keep its content till then.
 * `lifts`: the sheet can stand above the keyboard, so it must go down further
 * than its own height to be gone.
 * `onSlideIn` runs just after the slide up has begun: what it redraws does not
 * keep the sheet waiting.
 */
export function useNativeSheet(open: boolean, { lifts = false, onSlideIn }: { lifts?: boolean; onSlideIn?: () => void } = {}) {
  const { height } = useWindowDimensions();
  // Below the screen until the sheet is measured, so it never flashes in place.
  const y = useRef(new Animated.Value(height)).current;
  const [mounted, setMounted] = useState(open);
  const [slid, setSlid] = useState(false);
  const onScreen = useRef(false);
  const waitsForLayout = useRef(false);
  const sheetHeight = useRef(height);
  const raf = useRef<number | null>(null);
  const reduceMotion = useReducedMotion();

  const tellSlideIn = useRef(onSlideIn);
  tellSlideIn.current = onSlideIn;
  const wanted = useRef(open);
  wanted.current = open;

  const slideIn = useCallback(() => {
    // A task of its own, so the spring reaches the native side first.
    setTimeout(() => { if (wanted.current) tellSlideIn.current?.(); }, 0);
    const done = ({ finished }: { finished: boolean }) => { if (finished) setSlid(true); };
    if (reduceMotion) { y.setValue(0); done({ finished: true }); return; }
    Animated.spring(y, { toValue: 0, ...SHEET_IN, useNativeDriver: true }).start(done);
  }, [y, reduceMotion]);

  // A layout effect, so it runs before the sheet's first onLayout arrives.
  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      // Opened again before the close ended: up again from where it is.
      if (onScreen.current) slideIn();
      else { onScreen.current = true; waitsForLayout.current = true; y.setValue(height); }
    } else if (onScreen.current) {
      waitsForLayout.current = false;
      const done = ({ finished }: { finished: boolean }) => {
        if (!finished) return;
        onScreen.current = false;
        setMounted(false);
        setSlid(false);
      };
      if (reduceMotion) done({ finished: true });
      else {
        Animated.spring(y, { toValue: lifts ? height : sheetHeight.current, ...SHEET_OUT, useNativeDriver: true }).start(done);
      }
    }
    return () => {
      if (raf.current !== null) { cancelAnimationFrame(raf.current); raf.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a turn of the phone must not slide it again
  }, [open]);

  const onSheetLayout = useCallback((e: LayoutChangeEvent) => {
    sheetHeight.current = e.nativeEvent.layout.height;
    if (!waitsForLayout.current) return;
    waitsForLayout.current = false;
    // From its own top edge: a short sheet does not cross empty screen first.
    y.setValue(sheetHeight.current);
    raf.current = requestAnimationFrame(() => {
      raf.current = requestAnimationFrame(() => { raf.current = null; slideIn(); });
    });
  }, [slideIn, y]);

  return { mounted, slid, onSheetLayout, slideStyle: { transform: [{ translateY: y }] } };
}
