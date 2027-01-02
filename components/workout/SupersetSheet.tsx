/**
 * Ad-hoc superset sheet. The "Superset" chip under the exercise header in the
 * active workout opens this: pick any other exercise(s) to pair with the open
 * one (they move next to it; rest fires after the round), or break the group
 * it's already in. One entry point for create / extend / break.
 *
 * Portal pattern (matches SetTypeSheet / ExercisePickerSheet) so it renders
 * flush to the bottom on Android edge-to-edge.
 */
import { useEffect, useState } from 'react';
import { View, Text, Pressable, ScrollView, TouchableOpacity, StyleSheet, BackHandler } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { Portal } from '@/components/ui/Portal';
import { haptics } from '@/lib/haptics';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { tr, trMuscle } from '@/lib/i18n';

export interface SupersetOption {
  /** Index into the live exercises array. */
  idx: number;
  name: string;
  muscleGroup?: string;
  /** Names of the OTHER superset this exercise currently belongs to, if any —
   * picking it pulls it out of that group, so the row must say so. */
  pairedWith?: string;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  /** The open exercise the picks pair with. */
  exerciseName: string;
  /** Names of the current group's members (2+ when grouped, [] when solo). */
  members: string[];
  /** Exercises that can join (not finished, not already in the group). */
  options: SupersetOption[];
  /** Called with the picked indices (1+). The sheet closes itself. */
  onConfirm: (picked: number[]) => void;
  /** Present when grouped: dissolve the whole superset. */
  onBreak?: () => void;
}

export function SupersetSheet({ visible, onClose, exerciseName, members, options, onConfirm, onBreak }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const [picked, setPicked] = useState<number[]>([]);
  const grouped = members.length >= 2;

  // Fresh picks every open — a stale selection must not survive a reopen.
  useEffect(() => { if (visible) setPicked([]); }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);

  const toggle = (idx: number) => {
    haptics.selection();
    setPicked((prev) => (prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx]));
  };

  return (
    <Portal>
      {visible && (
        <Pressable style={[s.backdrop, { backgroundColor: C.overlay }]} onPress={onClose}>
          <SheetSlide outMs={200}>
            <View
              style={[s.sheet, { backgroundColor: C.elevated, paddingBottom: insets.bottom + Spacing.md }]}
            >
              <Pressable style={{ flexShrink: 1 }}>
                <SheetHandle style={[s.handle, { backgroundColor: C.handle }]} onClose={onClose} />
                <View style={s.header}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.title, { color: C.foreground }]}>{tr('Superset')}</Text>
                    <Text style={[s.subtitle, { color: C.mutedFg }]} numberOfLines={1}>
                      {grouped ? members.join(' + ') : tr('Pair {exerciseName} with another lift', { exerciseName })}
                    </Text>
                  </View>
                  <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Close')}>
                    <Icon name="x" size={15} color={C.foreground} />
                  </TouchableOpacity>
                </View>

                {/* No canCancelContentTouches={false} here: unlike the fixed-height
                    sheets this list can outgrow the screen, and iOS needs to cancel a
                    row press to start a drag — otherwise full-width rows swallow every
                    scroll gesture and the CTA below the fold is unreachable. */}
                <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                  {options.length > 0 ? (
                    <>
                      <Text style={[s.sectionLabel, { color: C.textMuted }]}>
                        {grouped ? tr('Add to the superset') : tr('Superset {exerciseName} with', { exerciseName })}
                      </Text>
                      {options.map((o) => {
                        const on = picked.includes(o.idx);
                        return (
                          <TouchableOpacity
                            key={o.idx}
                            style={[s.row, { borderColor: C.borderSubtle }]}
                            activeOpacity={0.7}
                            onPress={() => toggle(o.idx)}
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: on }}
                          >
                            <View style={[s.checkWrap, on
                              ? { backgroundColor: C.primary, borderColor: C.primary }
                              : { borderColor: C.border }]}
                            >
                              {on && <Icon name="check" size={13} color={C.primaryFg} />}
                            </View>
                            <View style={{ flex: 1 }}>
                              <Text style={[s.rowTitle, { color: C.foreground }]}>{o.name}</Text>
                              {o.pairedWith ? (
                                <Text style={[s.rowSub, { color: C.textMuted }]} numberOfLines={1}>
                                  {tr('In a superset with {pairedWith}. Picking it pulls it out.', { pairedWith: o.pairedWith })}
                                </Text>
                              ) : null}
                            </View>
                            {o.muscleGroup ? (
                              <Text style={[s.rowMuscle, { color: C.textMuted }]}>{trMuscle(o.muscleGroup)}</Text>
                            ) : null}
                          </TouchableOpacity>
                        );
                      })}
                      <Text style={[s.hint, { color: C.textMuted }]}>
                        {tr('They move next to {exerciseName}. You alternate sets and rest after each round.', { exerciseName })}
                      </Text>
                      <TouchableOpacity
                        disabled={picked.length === 0}
                        onPress={() => { haptics.success(); onConfirm(picked); onClose(); }}
                        style={[s.cta, { backgroundColor: picked.length > 0 ? C.primary : colorWithAlpha(C.primary, 0.35) }]}
                        accessibilityRole="button"
                        accessibilityLabel={grouped ? tr('Add to superset') : tr('Create superset')}
                      >
                        <Text style={[s.ctaText, { color: C.primaryFg }]}>{grouped ? tr('Add to superset') : tr('Create superset')}</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <Text style={[s.hint, { color: C.textMuted }]}>
                      {tr('Every other exercise is finished or already in this superset.')}
                    </Text>
                  )}

                  {grouped && onBreak && (
                    <TouchableOpacity
                      style={[s.row, s.breakRow, { borderColor: C.borderSubtle }]}
                      activeOpacity={0.7}
                      onPress={() => { haptics.warning(); onBreak(); onClose(); }}
                      accessibilityRole="button"
                      accessibilityLabel={tr('Break superset')}
                    >
                      <View style={[s.checkWrap, { backgroundColor: Colors.dangerBg, borderColor: 'transparent' }]}>
                        <Icon name="x" size={13} color={Colors.danger} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.rowTitle, { color: Colors.danger }]}>{tr('Break superset')}</Text>
                        <Text style={[s.rowSub, { color: C.textMuted }]}>{tr('Every member goes back to training solo.')}</Text>
                      </View>
                    </TouchableOpacity>
                  )}
                </ScrollView>
              </Pressable>
            </View>
          </SheetSlide>
        </Pressable>
      )}
    </Portal>
  );
}

const s = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFillObject, justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, paddingHorizontal: Spacing.xl, paddingTop: Spacing.sm, maxHeight: '90%' },
  handle: { width: 40, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: Spacing.md },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: Spacing.sm },
  title: { fontSize: FontSize.xl, fontWeight: FontWeight.black },
  subtitle: { fontSize: FontSize.sm, marginTop: 2 },
  closeBtn: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  sectionLabel: { fontSize: FontSize.xs, fontWeight: FontWeight.bold, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: Spacing.xs, marginTop: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.md, borderTopWidth: StyleSheet.hairlineWidth },
  checkWrap: { width: 24, height: 24, borderRadius: Radius.sm, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  rowSub: { fontSize: FontSize.sm, marginTop: 1 },
  rowMuscle: { fontSize: FontSize.xs },
  hint: { fontSize: FontSize.sm, marginTop: Spacing.sm, marginBottom: Spacing.md, lineHeight: 18 },
  cta: { borderRadius: Radius.xl, paddingVertical: 14, alignItems: 'center' },
  ctaText: { fontSize: FontSize.base, fontWeight: FontWeight.black, color: Colors.primaryFg },
  breakRow: { marginTop: Spacing.md },
});
