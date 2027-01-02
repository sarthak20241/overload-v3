/**
 * The two rows of filter pills over an exercise list: the muscle, then the
 * equipment. Both can be on at once. Used by the Add Exercise sheet and the
 * Exercise Library (the rules are in lib/exerciseSearch).
 */
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { EquipmentFilter } from '@/lib/exerciseSearch';
import { tr, trMuscle } from '@/lib/i18n';

interface Props {
  muscles: readonly string[];
  muscle: string | null;
  onMuscle: (m: string | null) => void;
  equipment: readonly EquipmentFilter[];
  tool: EquipmentFilter | null;
  onTool: (t: EquipmentFilter | null) => void;
}

export function ExerciseFilters({ muscles, muscle, onMuscle, equipment, tool, onTool }: Props) {
  return (
    <View style={s.wrap}>
      <PillRow all={tr('All')} options={muscles} value={muscle} onChange={onMuscle} />
      {equipment.length > 0 && <PillRow all={tr('Any equipment')} options={equipment} value={tool} onChange={onTool} />}
    </View>
  );
}

function PillRow<T extends string>({ all, options, value, onChange }: {
  all: string; options: readonly T[]; value: T | null; onChange: (v: T | null) => void;
}) {
  const { C } = useTheme();
  const pill = (label: string, on: boolean, onPress: () => void) => (
    <TouchableOpacity
      key={label}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[s.pill, { borderColor: on ? C.primary : C.border }, on && { backgroundColor: C.primary }]}
    >
      <Text style={[s.pillText, { color: on ? C.primaryFg : C.mutedFg }]}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      // Without this the first tap on a pill mid-search only closes the keyboard.
      keyboardShouldPersistTaps="handled"
      style={s.row}
      contentContainerStyle={s.rowContent}
    >
      {pill(all, value === null, () => onChange(null))}
      {options.map((o) => pill(trMuscle(o), value === o, () => onChange(value === o ? null : o)))}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  // Never squeezed: with the keyboard up the sheet is short, and a ScrollView
  // that may shrink fell to a sliver. The exercise list takes the squeeze.
  wrap: { flexGrow: 0, flexShrink: 0 },
  row: { flexGrow: 0, flexShrink: 0 },
  rowContent: { paddingHorizontal: Spacing.xl, gap: 6, paddingBottom: 8 },
  pill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: Radius.full, borderWidth: 1 },
  pillText: { fontSize: 11, fontWeight: FontWeight.semibold },
});
