/**
 * The warm-up at the top of a workout's first page: 4 to 6 easy moves (or the
 * yoga flow), Done and Skip. Nothing to type and nothing to wait for: the first
 * exercise sits right under it, and starting that one puts this away. A move can
 * be ticked by itself, and the timer (WarmupTimer) runs the ones still open.
 *
 * A move opens the same big view as an exercise: the clip when there is one,
 * the steps, and the YouTube and Google links. Rules: lib/warmup.ts.
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { WarmupTimer } from '@/components/workout/WarmupTimer';
import { openExerciseDetails } from '@/components/exercises/ExerciseClip';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { warmupLabel, warmupMinutes, warmupMovesToSave, warmupTitle, type WarmupState } from '@/lib/warmup';
import { tr } from '@/lib/i18n';

interface Props {
  warmup: WarmupState;
  /** The chime at the end of each move: the person's "Rest ending heads-up" choice. */
  cue: boolean;
  onDone: () => void;
  /** One move ticked; `on` left out flips it. */
  onTick: (name: string, on?: boolean) => void;
  onSkip: () => void;
  /** Shows the moves again: after Done by mistake, or for someone who turned them off. */
  onOpen: () => void;
}

export function WarmupBlock({ warmup, cue, onDone, onTick, onSkip, onOpen }: Props) {
  const { C } = useTheme();
  const { kind, moves, status, ticked = [] } = warmup;
  const label = warmupLabel(kind, warmupMovesToSave(warmup));
  const [timing, setTiming] = useState(false);
  if (status === 'skipped') return null;

  if (status !== 'open') {
    const done = status === 'done';
    return (
      <TouchableOpacity
        onPress={() => { haptics.selection(); onOpen(); }}
        style={s.line}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={done ? tr('{label}. Undo', { label }) : tr('Add a warm-up')}
      >
        <Icon name={done ? 'check-circle' : 'plus'} size={14} color={done ? C.successText : C.textMuted} />
        <Text style={[s.lineText, { color: done ? C.foreground : C.textMuted }]}>{done ? label : tr('Add a warm-up')}</Text>
        {done ? <Text style={[s.lineText, s.undo, { color: C.textMuted }]}>{tr('Undo')}</Text> : null}
      </TouchableOpacity>
    );
  }

  return (
    <View style={[s.card, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
      <View style={s.head}>
        <Text style={[s.title, { color: C.foreground }]}>
          {warmupTitle(warmup)}
          <Text style={{ color: C.textMuted, fontWeight: FontWeight.medium }}>{`  ${warmupMinutes(moves)} min`}</Text>
        </Text>
        <View style={s.buttons}>
          {/* With a move ticked there is nothing to skip: Done keeps the ticked ones. */}
          {ticked.length === 0 ? (
            <TouchableOpacity
              onPress={onSkip}
              style={[s.button, { backgroundColor: C.muted }]}
              accessibilityRole="button"
              accessibilityLabel={tr('Skip the warm-up')}
            >
              <Text style={[s.buttonText, { color: C.mutedFg }]} maxFontSizeMultiplier={1.3}>{tr('Skip')}</Text>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={onDone}
            style={[s.button, { backgroundColor: C.primary }]}
            accessibilityRole="button"
            accessibilityLabel={tr('Warm-up done')}
          >
            <Icon name="check" size={14} color={C.primaryFg} />
            <Text style={[s.buttonText, { color: C.primaryFg }]} maxFontSizeMultiplier={1.3}>{tr('Done')}</Text>
          </TouchableOpacity>
        </View>
      </View>
      <View style={s.moves}>
        {moves.map((m) => {
          const on = ticked.includes(m.name);
          return (
            <View key={m.name} style={s.row}>
              <Pressable
                onPress={() => onTick(m.name)}
                style={s.tick}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={tr('{name} done', { name: tr(m.name) })}
              >
                <Icon name={on ? 'check-circle' : 'circle'} size={18} color={on ? C.successText : C.textMuted} />
              </Pressable>
              <Pressable
                onPress={() => { haptics.selection(); openExerciseDetails({ name: m.name }, { from: 'warmup' }); }}
                style={({ pressed }) => [s.move, pressed && { opacity: 0.6 }]}
                accessibilityRole="button"
                accessibilityLabel={`${tr(m.name)}, ${tr(m.dose)}`}
                accessibilityHint={tr('Shows how to do it')}
              >
                <Text style={[s.name, { color: on ? C.textMuted : C.foreground }]}>
                  {tr(m.name)}{'\u00A0'}
                  <Icon name="chevron-right" size={12} color={C.textMuted} />
                </Text>
                <Text style={[s.dose, { color: C.textMuted }]}>{tr(m.dose)}</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      {ticked.length < moves.length ? (
      <TouchableOpacity
        onPress={() => { haptics.selection(); setTiming(true); }}
        style={[s.button, s.timer, { backgroundColor: C.muted }]}
        accessibilityRole="button"
      >
        <Icon name="play" size={14} color={C.foreground} />
        <Text style={[s.buttonText, { color: C.foreground }]}>{kind === 'yoga' ? (ticked.length ? tr('Continue yoga') : tr('Start yoga')) : ticked.length ? tr('Continue warm-up') : tr('Start warm-up')}</Text>
      </TouchableOpacity>
      ) : null}
      {timing && ticked.length < moves.length ? (
        <WarmupTimer
          kind={kind}
          moves={moves.filter((m) => !ticked.includes(m.name))}
          cue={cue}
          onMoveDone={(name) => onTick(name, true)}
          onClose={() => setTiming(false)}
        />
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: Radius.lg, borderWidth: 1, padding: Spacing.md, marginBottom: Spacing.lg, alignSelf: 'stretch' },
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: Spacing.sm, rowGap: Spacing.sm },
  title: { flexGrow: 1, fontSize: FontSize.lg, fontWeight: FontWeight.bold },
  moves: { marginTop: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center' },
  // Wide and as tall as the row, so a finger finds it; the text lines up with the title.
  tick: { alignSelf: 'stretch', justifyContent: 'center', paddingRight: Spacing.md, paddingLeft: Spacing.md, marginLeft: -Spacing.md },
  move: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: 34, paddingVertical: 3 },
  name: { flex: 1, fontSize: FontSize.base, fontWeight: FontWeight.medium },
  dose: { flexShrink: 0, maxWidth: '45%', textAlign: 'right', fontSize: FontSize.sm },
  buttons: { flexDirection: 'row', gap: Spacing.sm },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 34, paddingHorizontal: Spacing.md, borderRadius: Radius.full },
  timer: { marginTop: Spacing.sm },
  buttonText: { fontSize: FontSize.md, fontWeight: FontWeight.bold },
  line: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: 6, marginBottom: Spacing.lg },
  undo: { flexShrink: 0 },
  lineText: { flexShrink: 1, fontSize: FontSize.sm, fontWeight: FontWeight.medium },
});
