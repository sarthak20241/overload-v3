/**
 * The box under the pace card when the pace is fast: the share of body weight
 * as the title, then at most two facts (lib/paceFacts). Amber for a fast pace,
 * red for a very fast one or one the 1200-calorie floor slows. It informs, it
 * never blocks: the slider stays free.
 */
import { Text, View, StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Feather } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { FontSize, FontWeight, IconSize, Radius, Spacing } from '@/constants/theme';
import type { PaceFacts } from '@/lib/paceFacts';

export function PaceWarning({ pace }: { pace: PaceFacts | null }) {
  const { C } = useTheme();
  if (!pace || !pace.tone || !pace.headline || pace.facts.length === 0) return null;
  const color = pace.tone === 'danger' ? C.dangerText : C.warningText;
  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      style={[st.box, { backgroundColor: `${color}1A`, borderColor: `${color}66` }]}
      accessibilityRole="alert"
    >
      <View style={st.titleRow}>
        <Feather name="alert-triangle" size={IconSize.sm} color={color} />
        <Text style={[st.title, { color }]}>{pace.headline}</Text>
      </View>
      {pace.facts.map((line) => (
        <Text key={line} style={[st.line, { color: C.foreground }]}>{line}</Text>
      ))}
    </Animated.View>
  );
}

const st = StyleSheet.create({
  box: {
    marginTop: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.lg,
    gap: Spacing.xs,
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  title: { fontSize: FontSize.base, fontWeight: FontWeight.semibold },
  line: { fontSize: FontSize.md, lineHeight: 18 },
});
