/** The parts of the finish sheet (app/workout/[id].tsx): its scroll, the numbers in one strip, and one card of rows. */
import { Children, useCallback, useRef, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

/**
 * The sheet's scroll. The keyboard makes it short, and iPhone then leaves the
 * box being typed in below the edge (Android moves it up by itself). So on
 * iPhone we bring that box back: when the scroll gets shorter, when the box
 * grows by a line, and when another box is chosen.
 */
export function FinishScroll({ children }: { children: ReactNode }) {
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  const showBox = useCallback(() => {
    if (Platform.OS !== 'ios') return;
    const box = TextInput.State.currentlyFocusedInput();
    if (!box) return;
    scroll.current?.getNativeScrollRef()?.measureInWindow((_x, top, _w, height) => {
      box.measureInWindow((_bx, boxTop, _bw, boxHeight) => {
        const under = boxTop + boxHeight - (top + height);
        const over = top - boxTop;
        if (under > 0) scroll.current?.scrollTo({ y: offset.current + under, animated: true });
        else if (over > 0 && boxHeight <= height) scroll.current?.scrollTo({ y: offset.current - over, animated: true });
      });
    });
  }, []);
  return (
    <ScrollView
      ref={scroll}
      keyboardDismissMode="on-drag"
      style={{ flexGrow: 0, flexShrink: 1 }}
      contentContainerStyle={s.body}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      alwaysBounceVertical={false}
      onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; }}
      scrollEventThrottle={16}
      onLayout={showBox}
      onContentSizeChange={showBox}
      onFocus={showBox}
    >
      {children}
    </ScrollView>
  );
}

export function FinishStats({ items }: { items: { label: string; value: ReactNode; unit?: string }[] }) {
  const { C } = useTheme();
  return (
    <View style={[s.card, s.stats, { backgroundColor: C.muted }]}>
      {items.map((it, i) => (
        <View key={it.label} style={[s.stat, i > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: C.border }]}>
          <Text style={[s.statValue, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {it.value}
            {it.unit ? <Text style={[s.statUnit, { color: C.textMuted }]}>{` ${it.unit}`}</Text> : null}
          </Text>
          <Text style={[s.statLabel, { color: C.textMuted }]} numberOfLines={1}>{it.label}</Text>
        </View>
      ))}
    </View>
  );
}

/** One card, with a thin line between its rows. */
export function FinishRows({ children }: { children: ReactNode }) {
  const { C } = useTheme();
  return (
    <View style={[s.card, { backgroundColor: C.muted }]}>
      {Children.toArray(children).map((row, i) => (
        <View key={i} style={i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.border }}>{row}</View>
      ))}
    </View>
  );
}

/** A row with its name on the left. What the person fills in goes on the right. */
export function FinishRow({ label, children }: { label: string; children: ReactNode }) {
  const { C } = useTheme();
  return (
    <View style={finishRow.row}>
      <Text style={[finishRow.label, { color: C.textMuted }]}>{label}</Text>
      {children}
    </View>
  );
}

export function FinishCheckRow({ label, checked, onPress }: { label: string; checked: boolean; onPress: () => void }) {
  const { C } = useTheme();
  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      style={[finishRow.row, { justifyContent: 'space-between' }]}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
    >
      <Text style={[finishRow.value, { color: C.foreground }]}>{label}</Text>
      <View style={[s.box, { borderColor: checked ? C.primary : C.textDim, backgroundColor: checked ? C.primary : 'transparent' }]}>
        {checked && <Icon name="check" size={12} color={C.primaryFg} />}
      </View>
    </TouchableOpacity>
  );
}

/** Shared with StartTimeEditor, so its row is one of these. */
export const finishRow = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingHorizontal: Spacing.lg },
  label: { width: 76, fontSize: FontSize.base, fontWeight: FontWeight.medium },
  value: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  input: { flex: 1, minHeight: 50, paddingHorizontal: 0, paddingVertical: 14, fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  /** Added for a box of many lines: iPhone starts its text at the top, 2 points above the label's. */
  lines: { paddingTop: Platform.OS === 'ios' ? 16 : 14 },
});

const s = StyleSheet.create({
  body: { paddingHorizontal: Spacing.xl, paddingBottom: Spacing.lg, gap: Spacing.md },
  card: { borderRadius: Radius.xl, overflow: 'hidden' },
  stats: { flexDirection: 'row', paddingVertical: 14 },
  stat: { flex: 1, alignItems: 'center', paddingHorizontal: 6 },
  statValue: { fontSize: FontSize.xl, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
  statUnit: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  statLabel: { fontSize: FontSize.sm, marginTop: 2 },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
});
