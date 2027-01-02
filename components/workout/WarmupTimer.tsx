/**
 * The warm-up run by a timer, as a full-screen player: the clip, one short tip
 * at a time, a big countdown, and previous / pause / next. One move at a time,
 * with a moment to get in place before each and a chime in the last 3 seconds,
 * so nobody has to look at the phone in a yoga pose. The parts, the tips and
 * where the buttons go: lib/warmup. A move that ran to its end gets its tick;
 * so does one left with Next after at least half of it.
 *
 * Dark in every theme, like a video player: most clips have a dark stage.
 */
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { ExerciseClipLoop } from '@/components/exercises/ExerciseClip';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { Colors, FontSize, FontWeight, Radius, Spacing } from '@/constants/theme';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useTheme } from '@/hooks/useTheme';
import { exerciseClipId, exerciseClipIsDark } from '@/lib/exerciseClips';
import { haptics } from '@/lib/haptics';
import { endRestEndCue, startRestEndCue } from '@/lib/restCue';
import { mirrored, moveFill, nextStep, previousStep, timerSteps, tipAt, type WarmupKind, type WarmupMove } from '@/lib/warmup';
import { tr } from '@/lib/i18n';

interface Props {
  kind: WarmupKind;
  moves: WarmupMove[];
  cue: boolean;
  onMoveDone: (name: string) => void;
  onClose: () => void;
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** The floor and wall behind the figure in our clips, so the clip has no edge. */
const STAGE = '#1b1c1c';

export function WarmupTimer({ kind, moves: open, cue, onMoveDone, onClose }: Props) {
  const { C: theme, mode } = useTheme();
  const C = mode === 'light' ? Colors.dark : theme;
  const insets = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const [room, setRoom] = useState(width);
  useBodyPause(true); // mounted only while it shows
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
    if (moveFill(steps, at, leftMs / 1000) >= 0.5) onMoveDone(step.move.name);
    goTo(nextStep(steps, at));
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
  // A dark clip runs into the screen. A white one is a tile, shaded so it does not glare.
  const dark = !!clipId && exerciseClipIsDark(clipId);
  const size = dark ? room : Math.min(room, width - Spacing.xl * 2);
  const nth = moves.indexOf(step.move);
  const following = moves[nth + 1];
  const tip = paused ? tr('Paused') : tipAt(step, leftMs / 1000);
  const go = step.kind === 'go';

  return (
    <Portal>
      <StatusBar style="light" />
      <Animated.View
        entering={FadeIn.duration(180)}
        style={[s.root, { paddingTop: insets.top + Spacing.sm, paddingBottom: insets.bottom + Spacing.md }]}
        accessibilityViewIsModal
      >
        <View style={s.top}>
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button" accessibilityLabel={tr('Close the timer')}>
            <Icon name="x" size={24} color={C.foreground} />
          </Pressable>
          <View style={s.bars} accessible accessibilityLabel={tr('{nth} of {n}', { nth: nth + 1, n: moves.length })}>
            {moves.map((m, i) => (
              <View key={m.name} style={s.bar}>
                <View style={[s.fill, { width: `${(i < nth ? 1 : i > nth ? 0 : moveFill(steps, at, leftMs / 1000)) * 100}%` }]} />
              </View>
            ))}
          </View>
        </View>
        {/* As wide as the screen. On a short phone, or with big text, it gives its height to the rest. */}
        <View
          style={[s.clip, { height: width }]}
          onLayout={(e) => setRoom(Math.min(width, e.nativeEvent.layout.height))}
        >
          {clipId ? (
            <View style={[{ width: size, height: size, opacity: go ? 1 : 0.55 }, !dark && s.light, mirrored(step) && s.mirrored]}>
              <ExerciseClipLoop key={clipId} clipId={clipId} hd paused={paused} />
              {dark ? (
                <LinearGradient colors={[`${STAGE}00`, STAGE]} style={s.foot} pointerEvents="none" />
              ) : (
                <View style={s.shade} pointerEvents="none" />
              )}
            </View>
          ) : null}
        </View>
        <View style={[s.tipBox, { minHeight: 46 * Math.min(fontScale, 1.6) }]}>
          <Animated.Text key={tip} entering={FadeIn.duration(250)} style={[s.tip, { color: C.textSecondary }]} maxFontSizeMultiplier={1.6}>
            {tip}
          </Animated.Text>
        </View>
        <Text style={[s.name, { color: C.foreground }]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.4}>
          {tr(step.move.name)}
        </Text>
        <Text style={[s.small, { color: C.textMuted }]} maxFontSizeMultiplier={1.6}>{tr(step.side ?? step.move.dose)}</Text>
        <Text
          style={[s.count, { color: go ? C.foreground : C.textMuted }]}
          maxFontSizeMultiplier={1.1}
          accessibilityLabel={tr('{left} seconds', { left })}
        >
          {go ? clock(left) : left}
        </Text>
        <View style={s.controls}>
          <TouchableOpacity
            onPress={() => { haptics.tap(); goTo(previousStep(steps, at)); }}
            style={s.side}
            accessibilityRole="button"
            accessibilityLabel={tr('Start this one again, or go back')}
          >
            <Icon name="skip-back" size={24} color={C.foreground} />
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => { haptics.selection(); setPaused((p) => !p); }}
            style={[s.pause, { backgroundColor: C.accent }]}
            accessibilityRole="button"
            accessibilityLabel={paused ? tr('Go on') : tr('Pause')}
          >
            <Icon name={paused ? 'play' : 'pause'} size={28} color={C.accentFg} filled />
          </TouchableOpacity>
          <TouchableOpacity onPress={next} style={s.side} accessibilityRole="button" accessibilityLabel={following ? tr('Next') : tr('Finish')}>
            <Icon name="skip-forward" size={24} color={C.foreground} />
          </TouchableOpacity>
        </View>
        <Text style={[s.small, s.following, { color: C.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.4}>
          {following ? tr('Next: {name}', { name: following.name }) : kind === 'yoga' ? tr('Last pose') : tr('Last move')}
        </Text>
      </Animated.View>
    </Portal>
  );
}

const s = StyleSheet.create({
  root: { ...StyleSheet.absoluteFillObject, backgroundColor: STAGE },
  top: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingHorizontal: Spacing.lg, marginBottom: Spacing.sm },
  bars: { flex: 1, flexDirection: 'row', gap: 4 },
  bar: { flex: 1, height: 3, borderRadius: 2, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.18)' },
  fill: { height: 3, backgroundColor: '#ffffff' },
  clip: { flexShrink: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  foot: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 40 },
  // The clip shows one side. Turned around, it shows the other.
  mirrored: { transform: [{ scaleX: -1 }] },
  light: { borderRadius: Radius.xl, overflow: 'hidden' },
  shade: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(27,28,28,0.14)' },
  tipBox: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.xl },
  tip: { fontSize: FontSize.lg, lineHeight: 22, textAlign: 'center' },
  name: { fontSize: FontSize.xxl, fontWeight: FontWeight.bold, textAlign: 'center', paddingHorizontal: Spacing.xl },
  small: { fontSize: FontSize.md, textAlign: 'center', marginTop: 4 },
  count: { fontSize: 76, lineHeight: 92, fontWeight: FontWeight.semibold, textAlign: 'center', fontVariant: ['tabular-nums'], letterSpacing: -2 },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 34, marginTop: 6 },
  side: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  pause: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  following: { marginTop: 'auto', paddingTop: Spacing.sm, paddingHorizontal: Spacing.xl },
});
