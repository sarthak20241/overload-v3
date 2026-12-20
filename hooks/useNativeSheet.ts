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
 *
 * `warm`: the owner keeps the closed sheet built, below the screen, so a tap only
 * has to move it. Building it after the tap kept the Today preview still for
 * 250 to 300 ms (trace on a OnePlus, 2026-12-20). Then give `onSheetLayout` the
 * key of what is in the sheet, put `dimStyle` on the dim, and call `begin(key)`
 * in the tap itself: true when the slide could start at once. Put the sheet in a
 * <SheetLayer> (components/ui) and call its `wake()` then.
 */
export function useNativeSheet(open: boolean, { lifts = false, warm = false, onSlideIn }: { lifts?: boolean; warm?: boolean; onSlideIn?: () => void } = {}) {
  const { height } = useWindowDimensions();
  // Below the screen until the sheet is measured, so it never flashes in place.
  const y = useRef(new Animated.Value(height)).current;
  // 0 = no dim. Only the owners that keep the sheet built need it.
  const dim = useRef(new Animated.Value(0)).current;
  const [mounted, setMounted] = useState(open);
  const [slid, setSlid] = useState(false);
  const onScreen = useRef(false);
  const waitsForLayout = useRef(false);
  const sheetHeight = useRef(height);
  // What was in the sheet when it was last measured, and whether begin() has
  // started this opening already.
  const measured = useRef<string | null>(null);
  const begun = useRef(false);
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
    if (reduceMotion) { dim.setValue(1); y.setValue(0); done({ finished: true }); return; }
    Animated.timing(dim, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    Animated.spring(y, { toValue: 0, ...SHEET_IN, useNativeDriver: true }).start(done);
  }, [y, dim, reduceMotion]);

  const begin = useCallback((key: string) => {
    if (onScreen.current || measured.current !== key) return false;
    onScreen.current = true;
    begun.current = true;
    wanted.current = true;
    y.setValue(sheetHeight.current);
    slideIn();
    return true;
  }, [y, slideIn]);

  const slideOut = useCallback(() => {
    waitsForLayout.current = false;
    const done = ({ finished }: { finished: boolean }) => {
      if (!finished) return;
      onScreen.current = false;
      dim.setValue(0);
      // Kept built: out of sight also when it grows.
      if (warm) y.setValue(height);
      setMounted(false);
      setSlid(false);
    };
    if (reduceMotion) { done({ finished: true }); return; }
    Animated.timing(dim, { toValue: 0, duration: 160, useNativeDriver: true }).start();
    Animated.spring(y, { toValue: lifts ? height : sheetHeight.current, ...SHEET_OUT, useNativeDriver: true }).start(done);
  }, [y, dim, warm, lifts, height, reduceMotion]);

  /** Takes a `begin` back that `open` has not followed yet (lib/lateOpen). */
  const undoBegin = useCallback(() => {
    if (!begun.current) return;
    begun.current = false;
    wanted.current = false;
    slideOut();
  }, [slideOut]);

  // A layout effect, so it runs before the sheet's first onLayout arrives.
  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      // Opened again before the close ended: up again from where it is.
      if (begun.current) begun.current = false;
      else if (onScreen.current) slideIn();
      else {
        onScreen.current = true;
        waitsForLayout.current = true;
        y.setValue(height);
        // The dim is the answer to the tap while the sheet is built.
        dim.setValue(1);
      }
    } else if (onScreen.current) {
      slideOut();
    }
    return () => {
      if (raf.current !== null) { cancelAnimationFrame(raf.current); raf.current = null; }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a turn of the phone must not slide it again
  }, [open]);

  const onSheetLayout = useCallback((e: LayoutChangeEvent, key?: string) => {
    measured.current = key ?? null;
    sheetHeight.current = e.nativeEvent.layout.height;
    // Kept built and the window got taller (a foldable): still out of sight.
    if (!onScreen.current) y.setValue(height);
    if (!waitsForLayout.current) return;
    waitsForLayout.current = false;
    // From its own top edge: a short sheet does not cross empty screen first.
    y.setValue(sheetHeight.current);
    raf.current = requestAnimationFrame(() => {
      raf.current = requestAnimationFrame(() => { raf.current = null; slideIn(); });
    });
  }, [slideIn, y, height]);

  return { mounted, slid, onSheetLayout, begin, undoBegin, dimStyle: { opacity: dim }, slideStyle: { transform: [{ translateY: y }] } };
}
