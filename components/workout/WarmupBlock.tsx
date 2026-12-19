/**
 * The warm-up at the top of a workout's first page: 4 or 5 easy moves (or the
 * yoga flow), Done and Skip. Nothing to type and nothing to wait for: the first
 * exercise sits right under it, and starting that one puts this away.
 *
 * A move opens the same big view as an exercise: the clip when there is one,
 * the steps, and the YouTube and Google links. Rules: lib/warmup.ts.
 */
import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { openExerciseDetails } from '@/components/exercises/ExerciseClip';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { warmupLabel, warmupMinutes, type WarmupState } from '@/lib/warmup';

interface Props {
  warmup: WarmupState;
  onDone: () => void;
  onSkip: () => void;
  /** Shows the moves again: after Done by mistake, or for someone who turned them off. */
  onOpen: () => void;
}

export function WarmupBlock({ warmup, onDone, onSkip, onOpen }: Props) {
  const { C } = useTheme();
  const { kind, moves, status } = warmup;
  if (status === 'skipped') return null;

  if (status !== 'open') {
    const done = status === 'done';
    return (
      <TouchableOpacity
        onPress={() => { haptics.selection(); onOpen(); }}
        style={s.line}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={done ? `${warmupLabel(kind)}. Undo` : 'Add a warm-up'}
      >
        <Icon name={done ? 'check-circle' : 'plus'} size={14} color={done ? C.successText : C.textMuted} />
        <Text style={[s.lineText, { color: done ? C.foreground : C.textMuted }]}>{done ? warmupLabel(kind) : 'Add a warm-up'}</Text>
        {done ? <Text style={[s.lineText, { color: C.textMuted }]}>Undo</Text> : null}
      </TouchableOpacity>
    );
  }

  return (
    <View style={[s.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <View style={s.head}>
        <Text style={[s.title, { color: C.foreground }]}>
          {kind === 'yoga' ? 'Yoga warm-up' : 'Warm-up'}
          <Text style={{ color: C.textMuted, fontWeight: FontWeight.medium }}>{`  ${warmupMinutes(moves)} min`}</Text>
        </Text>
        <View style={s.buttons}>
          <TouchableOpacity
            onPress={onSkip}
            style={[s.button, { backgroundColor: C.muted }]}
            accessibilityRole="button"
            accessibilityLabel="Skip the warm-up"
          >
            <Text style={[s.buttonText, { color: C.mutedFg }]} maxFontSizeMultiplier={1.3}>Skip</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onDone}
            style={[s.button, { backgroundColor: C.primary }]}
            accessibilityRole="button"
            accessibilityLabel="Warm-up done"
          >
            <Icon name="check" size={14} color={C.primaryFg} />
            <Text style={[s.buttonText, { color: C.primaryFg }]} maxFontSizeMultiplier={1.3}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>
      <View style={s.moves}>
        {moves.map((m) => (
          <Pressable
            key={m.name}
            onPress={() => { haptics.selection(); openExerciseDetails({ name: m.name }, { from: 'warmup' }); }}
            style={({ pressed }) => [s.move, pressed && { opacity: 0.6 }]}
            accessibilityRole="button"
            accessibilityLabel={`${m.name}, ${m.dose}`}
            accessibilityHint="Shows how to do it"
          >
            <Text style={[s.name, { color: C.foreground }]}>
              {m.name}{'\u00A0'}
              <Icon name="chevron-right" size={12} color={C.textMuted} />
            </Text>
            <Text style={[s.dose, { color: C.textMuted }]}>{m.dose}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.md, marginBottom: Spacing.lg, alignSelf: 'stretch' },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: Spacing.sm, rowGap: Spacing.sm },
  title: { flexGrow: 1, fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  moves: { marginTop: Spacing.sm },
  move: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: 30, paddingVertical: 3 },
  name: { flex: 1, fontSize: FontSize.base, fontWeight: FontWeight.medium },
  dose: { flexShrink: 0, maxWidth: '45%', textAlign: 'right', fontSize: FontSize.sm },
  buttons: { flexDirection: 'row', gap: Spacing.sm },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 34, paddingHorizontal: Spacing.md, borderRadius: Radius.full },
  buttonText: { fontSize: FontSize.md, fontWeight: FontWeight.bold },
  line: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, marginBottom: Spacing.lg },
  lineText: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
});
