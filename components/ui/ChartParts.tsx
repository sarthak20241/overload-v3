/**
 * The parts the Analytics charts share, so Nutrition and Weight look and work
 * the same: the period picker, and the touch layer that reads a chart.
 */
import { useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { FontSize, FontWeight, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';

/** One full-width row of periods: 7D 14D 30D ... */
export function PeriodPicker<T extends string | number>({ options, selected, onSelect }: {
  options: { key: T; label: string; spoken: string }[];
  selected: T;
  onSelect: (key: T) => void;
}) {
  const { C } = useTheme();
  return (
    <View style={[s.wrap, { backgroundColor: C.muted }]}>
      {options.map((o) => {
        const on = o.key === selected;
        return (
          <TouchableOpacity
            key={String(o.key)}
            onPress={() => { if (!on) { haptics.selection(); onSelect(o.key); } }}
            style={[s.pill, on && { backgroundColor: C.primary }]}
            hitSlop={{ top: 8, bottom: 8 }}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.spoken}
          >
            <Text
              style={[s.text, { color: on ? C.primaryFg : C.textSecondary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
            >
              {o.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

/**
 * A clear layer over a drawing that turns a touch into an item: tap one to keep
 * it (tap it again to let go), or slide sideways to read along the chart, which
 * lets go at the end. An up or down move still scrolls the page. It lies ON TOP
 * of the Svg: wrapped around it, the native svg view takes every touch on iOS.
 */
export function ChartTouch({ indexAt, active, onChange, label, valueText, count }: {
  indexAt: (x: number, y: number) => number | null;
  active: number | null;
  onChange: (index: number | null) => void;
  label: string;
  /** What is picked, read out by a screen reader. */
  valueText?: string;
  count: number;
}) {
  // The gesture is made once; it reads the newest props from here.
  const live = useRef({ indexAt, active, onChange });
  live.current = { indexAt, active, onChange };
  const sliding = useRef<number | null>(null);

  const gesture = useMemo(() => {
    const move = (x: number, y: number) => {
      const i = live.current.indexAt(x, y);
      if (i == null || i === sliding.current) return;
      sliding.current = i;
      haptics.selection();
      live.current.onChange(i);
    };
    const pan = Gesture.Pan()
      .runOnJS(true)
      .activeOffsetX([-8, 8])
      .failOffsetY([-10, 10])
      .onStart((e) => { sliding.current = null; move(e.x, e.y); })
      .onUpdate((e) => move(e.x, e.y))
      .onEnd(() => { sliding.current = null; live.current.onChange(null); });
    const tap = Gesture.Tap().runOnJS(true).onEnd((e, ok) => {
      if (!ok) return;
      const i = live.current.indexAt(e.x, e.y);
      if (i == null) return;
      haptics.selection();
      live.current.onChange(i === live.current.active ? null : i);
    });
    return Gesture.Race(pan, tap);
  }, []);

  const step = (by: number) => onChange(Math.max(0, Math.min(count - 1, (active ?? count - (by > 0 ? 1 : 0)) + by)));

  return (
    <GestureDetector gesture={gesture}>
      <View
        style={StyleSheet.absoluteFill}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={valueText ? { text: valueText } : undefined}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
      />
    </GestureDetector>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', borderRadius: Radius.md, padding: 3 },
  pill: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 7, borderRadius: Radius.sm + 1 },
  text: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
});
