/** One tool under the two photos: an icon with its word below. All of a row are the same width, so they stay on one line. */
import { Pressable, StyleSheet, Text } from 'react-native';
import { Icon, type IconName } from '@/components/ui/Icon';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';

export function Tool({ icon, label, on = false, onPress }: { icon: IconName; label: string; on?: boolean; onPress: () => void }) {
  const { C } = useTheme();
  const color = on ? C.primaryFg : C.foreground;
  return (
    <Pressable
      onPress={() => { haptics.selection(); onPress(); }}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      style={({ pressed }) => [s.tool, { backgroundColor: on ? C.primary : C.card, opacity: pressed ? 0.7 : 1 }]}
    >
      <Icon name={icon} size={20} color={color} />
      <Text style={[s.label, { color }]} maxFontSizeMultiplier={1.05} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  tool: { flex: 1, alignItems: 'center', gap: 6, borderRadius: Radius.lg, paddingVertical: Spacing.md, paddingHorizontal: 2 },
  label: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
});
