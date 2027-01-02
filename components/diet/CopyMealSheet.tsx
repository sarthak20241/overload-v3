/**
 * CopyMealSheet: copy one meal from the day before into the day on screen.
 *
 * Opened from the clipboard icon in a meal section's header. Lists the day
 * before's lines for that meal, every one ticked; untick what you did not have
 * again, then Copy. Lines already in today's meal start unticked, so copying
 * twice never doubles the food. Each line keeps its own portion and numbers:
 * this is the same food, not a fresh estimate. Portal sheet, no typing.
 */
import { useEffect, useState } from 'react';
import { View, Text, Pressable, TouchableOpacity, ScrollView, StyleSheet, BackHandler, Keyboard } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { useUnits } from '@/hooks/useBasicInfo';
import { Portal } from '@/components/ui/Portal';
import { formatServing } from '@/lib/foods';
import { copyableFromDay, type HistoryEntry } from '@/lib/foodPatterns';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { tr } from '@/lib/i18n';

interface Props {
  open: boolean;
  /** "Yesterday's breakfast" / "Tuesday's breakfast". */
  title: string;
  /** Where it lands: "Copies into today's breakfast". */
  subtitle: string;
  lines: HistoryEntry[];
  /** What the target meal already holds, to start those lines unticked. */
  current: { food_name: string }[];
  onClose: () => void;
  onCopy: (lines: HistoryEntry[]) => void;
}

export function CopyMealSheet({ open, title, subtitle, lines, current, onClose, onCopy }: Props) {
  const { C } = useTheme();
  const { food: foodUnit } = useUnits();
  const insets = useSafeAreaInsets();
  // The list is frozen when the sheet opens (or switches meal). Ticks are row
  // indexes, so a reload of the day behind an open sheet must not swap the
  // rows under them, and must not reset what the user just unticked either.
  // Taken during render, React's derive-on-key-change pattern, so the first
  // frame of a newly opened sheet already shows the right rows.
  const openKey = open ? title : '';
  const [snapKey, setSnapKey] = useState('');
  const [snap, setSnap] = useState<{ lines: HistoryEntry[]; fresh: Set<number> }>({ lines: [], fresh: new Set() });
  const [picked, setPicked] = useState<Set<number>>(new Set());
  if (openKey !== snapKey) {
    const fresh = new Set(copyableFromDay(lines, current));
    setSnapKey(openKey);
    setSnap({ lines, fresh });
    setPicked(new Set(fresh));
  }
  const shown = openKey === snapKey ? snap : { lines, fresh: new Set(copyableFromDay(lines, current)) };
  const fresh = shown.fresh;
  useEffect(() => { if (open) Keyboard.dismiss(); }, [open]);
  useEffect(() => {
    if (!open) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [open, onClose]);

  if (!open) return <Portal>{null}</Portal>;

  const chosen = shown.lines.filter((_, i) => picked.has(i));
  const kcal = Math.round(chosen.reduce((t, l) => t + l.kcal, 0));
  const protein = Math.round(chosen.reduce((t, l) => t + l.protein_g, 0));
  const toggle = (i: number) => setPicked((p) => {
    const n = new Set(p);
    if (n.has(i)) n.delete(i); else n.add(i);
    return n;
  });

  return (
    <Portal>
      <Pressable style={[s.backdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
        <SheetSlide outMs={180}>
          <View
            style={[s.sheet, { backgroundColor: C.elevated, paddingBottom: insets.bottom + Spacing.md }]}
          >
            <Pressable style={{ flexShrink: 1 }}>
              <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />
              <View style={s.header}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.title, { color: C.foreground }]}>{title}</Text>
                  <Text style={[s.subtitle, { color: C.mutedFg }]}>{subtitle}</Text>
                </View>
                <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} accessibilityLabel={tr('Close')}>
                  <Icon name="x" size={15} color={C.foreground} />
                </TouchableOpacity>
              </View>

              <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false}>
                {shown.lines.map((l, i) => {
                  const on = picked.has(i);
                  const already = !fresh.has(i);
                  return (
                    <Pressable
                      key={`${i}:${l.food_name}`}
                      onPress={() => toggle(i)}
                      style={[s.row, { borderColor: C.borderSubtle }]}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: on }}
                      accessibilityLabel={(already ? tr('{food_name}, {quantity}, {round} calories, already in this meal', { food_name: l.food_name, quantity: formatServing(l.quantity, l.serving_unit, foodUnit), round: Math.round(l.kcal) }) : tr('{food_name}, {quantity}, {round} calories', { food_name: l.food_name, quantity: formatServing(l.quantity, l.serving_unit, foodUnit), round: Math.round(l.kcal) }))}
                    >
                      <View style={[s.check, on
                        ? { backgroundColor: C.primary, borderColor: C.primary }
                        : { borderColor: C.border }]}
                      >
                        {on && <Icon name="check" size={11} color={C.primaryFg} />}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.name, { color: on ? C.foreground : C.textMuted }]} numberOfLines={1}>
                          {l.food_name} <Text style={[s.serving, { color: C.textMuted }]}>· {formatServing(l.quantity, l.serving_unit, foodUnit)}</Text>
                        </Text>
                        <Text style={[s.meta, { color: C.textMuted }]}>
                          {tr('{round} cal · {round2}g P', { round: Math.round(l.kcal), round2: Math.round(l.protein_g) })}
                          {already ? tr('  ·  already in') : ''}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Pressable
                onPress={() => onCopy(chosen)}
                disabled={chosen.length === 0}
                style={[s.copyBtn, { backgroundColor: C.accent, opacity: chosen.length === 0 ? 0.45 : 1 }]}
                accessibilityRole="button"
              >
                <Icon name="copy" size={15} color={C.primaryFg} />
                <Text style={[s.copyTxt, { color: C.primaryFg }]}>
                  {chosen.length === 0
                    ? tr('Pick what you had')
                    : tr('Copy {n} · {kcal} kcal · {protein}g P', { n: chosen.length, kcal, protein })}
                </Text>
              </Pressable>
            </Pressable>
          </View>
        </SheetSlide>
      </Pressable>
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm, maxHeight: '82%' },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.sm },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  check: { width: 20, height: 20, borderRadius: 6, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: FontSize.base, fontWeight: FontWeight.medium },
  serving: { fontSize: FontSize.sm, fontWeight: FontWeight.regular },
  meta: { fontSize: FontSize.xs, marginTop: 2, fontVariant: ['tabular-nums'] },
  copyBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: Radius.lg, paddingVertical: 14, marginTop: Spacing.md },
  copyTxt: { fontSize: FontSize.base, color: Colors.primaryFg, fontWeight: FontWeight.bold, fontVariant: ['tabular-nums'] },
});
