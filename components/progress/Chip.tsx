import { Pressable, StyleSheet, Text } from 'react-native';
import { Icon, type IconName } from '@/components/ui/Icon';
import { FontSize, FontWeight, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';

export function Chip({ label, on, onPress, icon }: { label: string; on: boolean; onPress: () => void; icon?: IconName }) {
  const { C } = useTheme();
  const color = on ? C.primaryFg : C.foreground;
  return (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={[s.chip, { backgroundColor: on ? C.primary : C.muted, borderColor: on ? C.primary : C.border }]}
    >
      {icon && <Icon name={icon} size={14} color={color} />}
      <Text style={[s.text, { color }]} maxFontSizeMultiplier={1.2} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: Radius.full, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 8 },
  text: { fontSize: FontSize.md, fontWeight: FontWeight.medium },
});
