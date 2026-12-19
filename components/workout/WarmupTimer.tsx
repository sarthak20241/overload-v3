/**
 * The warm-up run by a timer: one move at a time with a countdown, a moment to
 * get in place before each, and a chime in the last 3 seconds, so nobody has to
 * look at the phone in a yoga pose. The parts and their lengths: timerSteps
 * (lib/warmup). A move that ran to its end gets its tick; so does one left with
 * Next after at least half of it.
 */
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { ExerciseClipLoop, clipStageColor } from '@/components/exercises/ExerciseClip';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { SheetSlide } from '@/components/ui/SheetSlide';
import { FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { exerciseClipId } from '@/lib/exerciseClips';
import { everydaySteps } from '@/lib/exerciseSteps';
import { haptics } from '@/lib/haptics';
import { endRestEndCue, startRestEndCue } from '@/lib/restCue';
import { timerSteps, type WarmupMove } from '@/lib/warmup';

interface Props {
  moves: WarmupMove[];
  cue: boolean;
  onMoveDone: (name: string) => void;
  onClose: () => void;
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

export function WarmupTimer({ moves: open, cue, onMoveDone, onClose }: Props) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Fixed at the start: each tick makes the caller's list shorter.
  const [moves] = useState(open);
  const [steps] = useState(() => timerSteps(moves));
  const [at, setAt] = useState(0);
  const [leftMs, setLeftMs] = useState(steps[0].seconds * 1000);
  const [paused, setPaused] = useState(false);
  const step = steps[at];
  const left = Math.ceil(leftMs / 1000);

  const goTo = (i: number) => {
    if (i >= steps.length) { onClose(); return; }
    setAt(i);
    setLeftMs(steps[i].seconds * 1000);
  };

  useEffect(() => {
    if (paused) return;
    let before = Date.now();
    const t = setInterval(() => {
      const now = Date.now();
      // At most a second at a time: after a call or another app, it goes on where it was.
      const gone = Math.min(now - before, 1000);
      before = now;
      setLeftMs((ms) => Math.max(0, ms - gone));
    }, 200);
    return () => clearInterval(t);
  }, [paused, at]);

  useEffect(() => {
    if (leftMs > 0) return;
    if (step.kind === 'go') haptics.success();
    if (step.last) onMoveDone(step.move.name);
    goTo(at + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftMs]);

  // Next: straight to the following move.
  const next = () => {
    haptics.tap();
    const mine = steps.map((x, i) => ({ ...x, i })).filter((x) => x.move === step.move && x.kind === 'go');
    const done = mine.reduce((n, x) => n + (x.i < at ? x.seconds : x.i === at ? x.seconds - leftMs / 1000 : 0), 0);
    if (done >= step.move.seconds / 2) onMoveDone(step.move.name);
    const i = steps.findIndex((x, n) => n > at && x.move !== step.move);
    goTo(i < 0 ? steps.length : i);
  };

  const ending = cue && !paused && step.kind === 'go' && left <= 3;
  useEffect(() => {
    if (!ending) return;
    startRestEndCue();
    return endRestEndCue;
  }, [ending]);

  useEffect(() => {
    void activateKeepAwakeAsync('warmup');
    return () => { void deactivateKeepAwake('warmup'); };
  }, []);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { close.current(); return true; });
    return () => sub.remove();
  }, []);

  const clipId = exerciseClipId({ name: step.move.name });
  const stage = Math.min(width - Spacing.xl * 2, 220, Math.round(height * 0.28));
  const following = moves[moves.indexOf(step.move) + 1];

  return (
    <Portal>
      <View style={[s.root, { backgroundColor: C.overlay }]}>
        <SheetSlide>
          <View style={[s.sheet, { backgroundColor: C.card, maxHeight: height - insets.top - Spacing.xl, paddingBottom: insets.bottom + Spacing.lg }]}>
            <View style={s.top}>
              <Text style={[s.small, { color: C.textMuted, flex: 1 }]}>{`${moves.indexOf(step.move) + 1} of ${moves.length}`}</Text>
              <Pressable onPress={onClose} hitSlop={10} style={[s.close, { backgroundColor: C.closeBtn }]} accessibilityRole="button" accessibilityLabel="Close the timer">
                <Icon name="x" size={14} color={C.foreground} />
              </Pressable>
            </View>
            <ScrollView bounces={false} showsVerticalScrollIndicator={false} style={s.scroll}>
              {clipId ? (
                <View style={[s.stage, { width: stage, height: stage, backgroundColor: clipStageColor(clipId) }]}>
                  <ExerciseClipLoop key={clipId} clipId={clipId} />
                </View>
              ) : null}
              <Text style={[s.name, { color: C.foreground }]}>{step.move.name}</Text>
              <Text style={[s.small, s.center, { color: C.textMuted }]}>{step.side ?? step.move.dose}</Text>
              <Text
                style={[s.count, { color: step.kind === 'go' ? C.foreground : C.textMuted }]}
                maxFontSizeMultiplier={1.2}
                accessibilityLabel={`${left} seconds`}
              >
                {clock(left)}
              </Text>
              <Text style={[s.small, s.center, { color: C.textMuted }]}>
                {paused ? 'Paused' : step.kind === 'go' ? ' ' : step.side === 'Other side' ? 'Change sides' : 'Get in place'}
              </Text>
              <View style={s.steps}>
                {everydaySteps(step.move.name).map((line) => (
                  <Text key={line} style={[s.step, { color: C.textSecondary }]}>{line}</Text>
                ))}
              </View>
            </ScrollView>
            <View style={s.buttons}>
              <TouchableOpacity
                onPress={() => { haptics.selection(); setPaused((p) => !p); }}
                style={[s.button, { backgroundColor: C.primary }]}
                accessibilityRole="button"
              >
                <Icon name={paused ? 'play' : 'pause'} size={16} color={C.primaryFg} />
                <Text style={[s.buttonText, { color: C.primaryFg }]} maxFontSizeMultiplier={1.3}>{paused ? 'Go on' : 'Pause'}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={next} style={[s.button, { backgroundColor: C.muted }]} accessibilityRole="button">
                <Text style={[s.buttonText, { color: C.foreground }]} maxFontSizeMultiplier={1.3}>{following ? 'Next' : 'Finish'}</Text>
                <Icon name="chevron-right" size={16} color={C.foreground} />
              </TouchableOpacity>
            </View>
            <Text style={[s.small, s.center, { color: C.textMuted }]}>{following ? `Then ${following.name}` : 'Last one'}</Text>
          </View>
        </SheetSlide>
      </View>
    </Portal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1 },
  sheet: { borderTopLeftRadius: Radius.xxl, borderTopRightRadius: Radius.xxl, padding: Spacing.lg, gap: Spacing.md },
  top: { flexDirection: 'row', alignItems: 'center' },
  close: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  stage: { alignSelf: 'center', borderRadius: Radius.xl, overflow: 'hidden', marginBottom: Spacing.md },
  name: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, textAlign: 'center' },
  small: { fontSize: FontSize.md, fontWeight: FontWeight.medium },
  center: { textAlign: 'center' },
  count: { fontSize: 72, lineHeight: 84, fontWeight: FontWeight.bold, textAlign: 'center', fontVariant: ['tabular-nums'] },
  steps: { gap: 6, marginTop: Spacing.md },
  step: { fontSize: FontSize.base, lineHeight: 20, textAlign: 'center' },
  buttons: { flexDirection: 'row', gap: Spacing.sm },
  button: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, borderRadius: Radius.full },
  buttonText: { fontSize: FontSize.lg, fontWeight: FontWeight.bold },
});
