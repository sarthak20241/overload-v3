/**
 * The full-screen layer of a bottom sheet that is kept built while it is closed
 * (hooks/useNativeSheet `warm`). It holds "takes taps" itself, so a sheet that
 * slides before React has drawn it (`begin`) takes them after one small redraw:
 * call `wake()` then (`rest()` when that opening is taken back). Without it a tap on the moving sheet went to the screen
 * behind.
 */
import { forwardRef, useEffect, useImperativeHandle, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

export type SheetLayerHandle = { wake: () => void; rest: () => void };

export const SheetLayer = forwardRef<SheetLayerHandle, { open: boolean; children: ReactNode }>(function SheetLayer({ open, children }, ref) {
  const [awake, setAwake] = useState(false);
  useImperativeHandle(ref, () => ({ wake: () => setAwake(true), rest: () => setAwake(false) }), []);
  useEffect(() => { if (open) setAwake(false); }, [open]);
  const on = open || awake;
  return (
    <View
      // A view with only a layout gets no native view of its own on Android,
      // until pointerEvents turns 'none'. It was then put in at the start of the
      // close, and every view of the sheet moved into it, clips too: one picture
      // of 150 ms (trace on a OnePlus, 2026-12-20).
      collapsable={false}
      style={s.layer}
      pointerEvents={on ? 'auto' : 'none'}
      // Built but not open: a screen reader must not find it.
      accessibilityElementsHidden={!on}
      importantForAccessibility={on ? 'auto' : 'no-hide-descendants'}
    >
      {children}
    </View>
  );
});

const s = StyleSheet.create({ layer: { flex: 1 } });
