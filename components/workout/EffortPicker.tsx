/**
 * The workout's effort, 1 to 10, on the finish sheet (lib/workoutEffort). It
 * comes filled in; a tap on a bar, or a screen reader's up and down, changes it.
 */
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Spacing, Radius, FontSize, FontWeight } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { effortWord } from '@/lib/workoutEffort';
import { tr } from '@/lib/i18n';

const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export function EffortPicker({ value, guessed, onChange }: {
  value: number | null;
  /** The number is still ours: the person has not picked one. */
  guessed: boolean;
  onChange: (score: number) => void;
}) {
  const { C } = useTheme();
  const pick = (n: number) => {
    if (n === value) return;
    haptics.tick();
    onChange(n);
  };
  return (
    <View
      style={[s.card, { backgroundColor: C.muted }]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={tr('Workout effort')}
      accessibilityValue={value == null ? { text: tr('Not set') } : { min: 1, max: 10, now: value, text: tr('{value} out of 10, {value2}', { value, value2: effortWord(value) }) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={(e) => {
        const step = e.nativeEvent.actionName === 'increment' ? 1 : -1;
        pick(Math.min(10, Math.max(1, (value ?? 5) + step)));
      }}
    >
      <View style={s.head}>
        <Text style={[s.title, { color: C.foreground }]}>{tr('Effort')}</Text>
        <Text style={[s.value, { color: C.foreground }]}>
          {value == null ? tr('Not set') : `${value}/10 · ${effortWord(value)}`}
        </Text>
      </View>
      <View style={s.bars}>
        {SCORES.map((n) => (
          <Pressable key={n} onPress={() => pick(n)} style={s.hit}>
            <View style={[s.bar, { height: 8 + n * 2, backgroundColor: value != null && n <= value ? C.primary : C.border }]} />
          </Pressable>
        ))}
      </View>
      <Text style={[s.hint, { color: C.textMuted }]}>
        {guessed && value != null ? tr('My guess from your sets. Tap to change it.') : tr('How hard was the whole workout?')}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.xl, padding: 12, marginBottom: Spacing.lg },
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'baseline', columnGap: 8 },
  title: { fontSize: FontSize.sm, fontWeight: FontWeight.semibold },
  value: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
  bars: { flexDirection: 'row' },
  // The whole column takes the tap, 44 high; the bar is only its picture.
  hit: { flex: 1, height: 44, justifyContent: 'flex-end', paddingHorizontal: 2 },
  bar: { borderRadius: Radius.sm },
  hint: { fontSize: FontSize.xs, marginTop: 8 },
});
