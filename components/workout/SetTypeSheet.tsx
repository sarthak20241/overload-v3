/**
 * Set Type bottom sheet (Phase B). Tapping the SET-number cell in the active
 * workout opens this. Picking a type swaps the number for a colored letter
 * badge; "Normal" restores the number. "Remove set" lives here too.
 *
 * Portal pattern (matches WorkoutSettingsSheet / ExercisePickerSheet) so it
 * renders flush to the bottom on Android edge-to-edge.
 */
import { useEffect } from 'react';
import { View, Text, Pressable, ScrollView, Switch, TouchableOpacity, StyleSheet, BackHandler, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Colors, Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { Portal } from '@/components/ui/Portal';
import { haptics } from '@/lib/haptics';
import type { SetType } from '@/lib/types';
import { SET_TYPE_META, SET_TYPE_ORDER, SetTypeBadge } from '@/components/workout/SetTypeBadge';
import { SheetHandle } from '@/components/ui/SheetHandle';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { tr } from '@/lib/i18n';

interface Props {
  visible: boolean;
  currentType: SetType;
  onSelect: (t: SetType) => void;
  onRemove: () => void;
  onClose: () => void;
  /** Hide the destructive Remove row (e.g. for the not-yet-logged active set). */
  canRemove?: boolean;
  /** Unilateral "L+R" — orthogonal to the type list (a set can be failure AND unilateral). */
  unilateral?: boolean;
  onUnilateralChange?: (v: boolean) => void;
}

const COMMON = SET_TYPE_ORDER.filter((t) => SET_TYPE_META[t].tier === 'common');
const MORE = SET_TYPE_ORDER.filter((t) => SET_TYPE_META[t].tier === 'more');

export function SetTypeSheet({ visible, currentType, onSelect, onRemove, onClose, canRemove = true, unilateral = false, onUnilateralChange }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true; });
    return () => sub.remove();
  }, [visible, onClose]);

  const Row = ({ t }: { t: SetType }) => {
    const meta = SET_TYPE_META[t];
    const active = t === currentType;
    return (
      <TouchableOpacity
        style={[s.row, { borderColor: C.borderSubtle }]}
        activeOpacity={0.7}
        onPress={() => { haptics.selection(); onSelect(t); onClose(); }}
      >
        <View style={[s.badgeWrap, { backgroundColor: C.muted }]}>
          {meta.letter
            ? <SetTypeBadge type={t} size={26} />
            : <Icon name="hash" size={14} color={C.mutedFg} />}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[s.rowTitle, { color: C.foreground }]}>{meta.label}</Text>
          <Text style={[s.rowSub, { color: C.textMuted }]}>{meta.explainer}</Text>
        </View>
        {active && <Icon name="check" size={16} color={C.accentText} />}
      </TouchableOpacity>
    );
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
                    <Text style={[s.title, { color: C.foreground }]}>{tr('Set type')}</Text>
                    <Text style={[s.subtitle, { color: C.mutedFg }]}>{tr('Tag what this set was')}</Text>
                  </View>
                  <TouchableOpacity onPress={onClose} style={[s.closeBtn, { backgroundColor: C.closeBtn }]} hitSlop={8} accessibilityRole="button" accessibilityLabel={tr('Close')}>
                    <Icon name="x" size={15} color={C.foreground} />
                  </TouchableOpacity>
                </View>

                <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" canCancelContentTouches={false}>
                  <Text style={[s.sectionLabel, { color: C.textMuted }]}>{tr('Common')}</Text>
                  {COMMON.map((t) => <Row key={t} t={t} />)}
                  <Text style={[s.sectionLabel, { color: C.textMuted, marginTop: Spacing.md }]}>{tr('More')}</Text>
                  {MORE.map((t) => <Row key={t} t={t} />)}

                  {onUnilateralChange && (
                    <>
                      <Text style={[s.sectionLabel, { color: C.textMuted, marginTop: Spacing.md }]}>{tr('How you train it')}</Text>
                      <View style={[s.row, { borderColor: C.borderSubtle }]}>
                        <View style={[s.badgeWrap, { backgroundColor: C.muted }]}>
                          <Icon name="repeat" size={16} color={C.foreground} />
                        </View>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.rowTitle, { color: C.foreground }]}>{tr('One side at a time')}</Text>
                          <Text style={[s.rowSub, { color: C.textMuted }]}>{tr('Log left then right as one set (L+R). Works with any type.')}</Text>
                        </View>
                        <Switch
                          accessibilityLabel={tr('One side at a time')}
                          accessibilityHint={tr('Log the left side then the right as a single L+R set')}
                          value={unilateral}
                          onValueChange={(v) => { haptics.selection(); onUnilateralChange(v); }}
                          trackColor={{ true: C.primary, false: C.border }}
                          thumbColor={Platform.OS === 'android' ? (unilateral ? C.primaryFg : '#f4f4f5') : undefined}
                          ios_backgroundColor={C.border}
                        />
                      </View>
                    </>
                  )}

                  {canRemove && (
                    <TouchableOpacity
                      style={[s.row, s.removeRow, { borderColor: C.borderSubtle }]}
                      activeOpacity={0.7}
                      onPress={() => { haptics.warning(); onRemove(); onClose(); }}
                    >
                      <View style={[s.badgeWrap, { backgroundColor: Colors.dangerBg }]}>
                        <Icon name="trash-2" size={14} color={Colors.danger} />
                      </View>
                      <Text style={[s.rowTitle, { color: Colors.danger, flex: 1 }]}>{tr('Remove set')}</Text>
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
  removeRow: { marginTop: Spacing.sm },
  badgeWrap: { width: 36, height: 36, borderRadius: Radius.sm, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  rowSub: { fontSize: FontSize.sm, marginTop: 1 },
});
