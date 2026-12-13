/**
 * Sign-up's commit step: a pledge card and a lime tap-and-hold button.
 *
 * Holding grows a lime circle out of the button until it covers the whole
 * screen (status bar too). The words read "Keep holding!", then "Almost
 * there…", while a light haptic ticks faster and faster. After HOLD_MS the
 * success haptic fires, the words become "Committed 🤝" and confetti rains
 * from the top. COMMITTED_MS later the flood fades away and onDone moves the
 * owner on. Letting go early shrinks the flood back into the button.
 *
 * Timing numbers live in lib/commitHold.ts (tested). The flood is drawn in
 * the root Portal with no touches, so the finger stays on the button below.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Dimensions, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Canvas, Circle, Group, Path, Skia } from '@shopify/react-native-skia';
import Animated, {
  Easing,
  FadeIn,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { Confetti, type ConfettiMethods } from 'react-native-fast-confetti';
import { Colors, FontFamily, FontSize, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import {
  ALMOST_AT_MS,
  COMMITTED_MS,
  HOLD_MS,
  floodMs,
  floodRadius,
  holdWords,
  tickGapMs,
} from '@/lib/commitHold';
import { Portal } from '@/components/ui/Portal';
import { RINGS, type PrintStroke } from './commitPrintArt';

const SIZE = 124;
/** The button art shrinks to this while the flood covers the screen. */
const HELD_SCALE = 0.56;
/** How long flakes take to fall from their start into view. */
const CONFETTI_LEAD_MS = 550;
const LIME = Colors.primary;
/** Ink on lime, in either theme. */
const INK = '#0a0a0a';
// Lime is the background now, so no lime flakes.
const CONFETTI_COLORS = ['#ff4d6d', '#ffb703', '#3a86ff', '#8338ec', '#00b894', '#ff7a00', '#ffffff', INK];

type Phase = 'idle' | 'holding' | 'committed';

export function CommitmentHold({
  goal,
  promise,
  onCommitted,
  onDone,
}: {
  /** Bold part of "I am committed to my goal of …". */
  goal: string;
  /** The second line of the card. */
  promise: string;
  /** The hold completed (the owner blocks Back from here). */
  onCommitted: () => void;
  /** The flood has faded: move on. */
  onDone: () => void;
}) {
  const { C } = useTheme();
  const [phase, setPhase] = useState<Phase>('idle');
  const [words, setWords] = useState(holdWords(0));
  const [center, setCenter] = useState({ x: 0, y: 0 });

  const buttonRef = useRef<View>(null);
  const layerRef = useRef<View>(null);
  const confettiRef = useRef<ConfettiMethods>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const tickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedAt = useRef(0);

  // The flood's radius in points; 0 = hidden. The layer is built when the
  // step opens, so the first frame of a hold already draws.
  const flood = useSharedValue(0);
  const fullR = useSharedValue(800);
  const growMs = useSharedValue(floodMs(R, 800));
  const fade = useSharedValue(1);
  const done = useSharedValue(false);
  // When the finger went down, read on the UI thread at release.
  const downAt = useSharedValue(0);

  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    if (tickTimer.current) clearTimeout(tickTimer.current);
    tickTimer.current = null;
  }, []);
  useEffect(() => clearTimers, [clearTimers]);

  // The button's centre inside the flood's layer, not inside the window: on
  // Android, measureInWindow leaves out the status bar, so a window position
  // drew the held print a status bar above the finger.
  const measure = useCallback(() => {
    layerRef.current?.measureInWindow((lx, ly) => {
      buttonRef.current?.measureInWindow((x, y, w, h) => {
        if (w <= 0) return;
        const c = { x: x - lx + w / 2, y: y - ly + h / 2 };
        setCenter(c);
        const r = floodRadius(c, Dimensions.get('screen'));
        fullR.value = r;
        growMs.value = floodMs(R, r);
      });
    });
  }, [fullR, growMs]);
  // The step slides in, so the first layout can report a moving button.
  // Measure again once it has settled, before anyone can hold.
  useEffect(() => {
    const a = setTimeout(measure, 450);
    const b = setTimeout(measure, 1000);
    return () => {
      clearTimeout(a);
      clearTimeout(b);
    };
  }, [measure]);

  const tick = useCallback(() => {
    haptics.tap();
    const elapsed = Date.now() - startedAt.current;
    if (elapsed >= HOLD_MS) return;
    tickTimer.current = setTimeout(tick, tickGapMs(elapsed));
  }, []);

  const finish = useCallback(() => {
    fade.value = withTiming(0, { duration: 450 }, (ok) => {
      'worklet';
      if (ok) runOnJS(onDone)();
    });
  }, [fade, onDone]);

  const complete = useCallback(() => {
    done.value = true;
    clearTimers();
    haptics.success();
    setPhase('committed');
    onCommitted();
    timers.current.push(setTimeout(finish, COMMITTED_MS));
  }, [clearTimers, done, finish, onCommitted]);

  const start = useCallback(() => {
    measure();
    startedAt.current = Date.now();
    setWords(holdWords(0));
    setPhase('holding');
    tick();
    timers.current.push(setTimeout(() => setWords(holdWords(ALMOST_AT_MS)), ALMOST_AT_MS));
    timers.current.push(setTimeout(complete, HOLD_MS));
    // Flakes start above the screen; fire them early so the first ones land
    // in view with "Committed".
    timers.current.push(setTimeout(() => confettiRef.current?.restart(), HOLD_MS - CONFETTI_LEAD_MS));
  }, [complete, measure, tick]);

  const release = useCallback(() => {
    clearTimers();
    confettiRef.current?.reset();
  }, [clearTimers]);
  const backToIdle = useCallback(() => setPhase('idle'), []);

  // Screen readers cannot press and hold: their "activate" plays the flood
  // once and commits.
  const commitNow = useCallback(() => {
    if (done.value || phase !== 'idle') return;
    setWords(holdWords(ALMOST_AT_MS));
    setPhase('holding');
    flood.value = R;
    flood.value = withTiming(fullR.value, { duration: growMs.value, easing: Easing.linear });
    timers.current.push(setTimeout(() => confettiRef.current?.restart(), Math.max(growMs.value - CONFETTI_LEAD_MS, 0)));
    timers.current.push(setTimeout(complete, growMs.value));
  }, [complete, done, flood, fullR, growMs, phase]);

  // RNGH pan (not Pressable): onBegin fires at touch-down and onFinalize at
  // release, which holds up under synthetic input too. No movement needed.
  const hold = Gesture.Pan()
    .maxPointers(1)
    .onBegin(() => {
      'worklet';
      if (done.value) return;
      downAt.value = Date.now();
      // Steady speed, no ease, like the reference.
      flood.value = R;
      flood.value = withTiming(fullR.value, { duration: growMs.value, easing: Easing.linear });
      runOnJS(start)();
    })
    .onFinalize(() => {
      'worklet';
      // A full hold is a commit even if the lift lands a frame before the
      // JS timer sets `done`.
      if (done.value || (downAt.value > 0 && Date.now() - downAt.value >= HOLD_MS)) return;
      downAt.value = 0;
      runOnJS(release)();
      flood.value = withTiming(R, { duration: 280, easing: Easing.in(Easing.quad) }, (ok) => {
        'worklet';
        if (!ok) return;
        flood.value = 0;
        runOnJS(backToIdle)();
      });
    });

  const floodR = useDerivedValue(() => flood.value);
  // 0 at the button's edge, 1 when the screen is covered.
  const grown = useDerivedValue(() =>
    flood.value <= 0 ? 0 : (flood.value - R) / Math.max(fullR.value - R, 1),
  );
  const artStyle = useAnimatedStyle(() => ({
    opacity: flood.value > 0 ? 1 : 0,
    // Shrinks while the flood grows; grows back as the flood fades at the
    // end, so it lands on the button's own print instead of doubling it.
    transform: [
      {
        scale:
          interpolate(grown.value, [0, 0.6], [1, HELD_SCALE], 'clamp') +
          (1 - HELD_SCALE) * (1 - fade.value),
      },
    ],
  }));
  const wordsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(grown.value, [0.3, 0.5], [0, 1], 'clamp'),
  }));
  const fadeStyle = useAnimatedStyle(() => ({ opacity: fade.value }));

  const screenH = Dimensions.get('screen').height;

  return (
    <View style={c.wrap}>
      <View style={[c.pledge, { backgroundColor: C.card, borderColor: C.borderSubtle }]}>
        <Text style={[c.pledgeLine, { color: C.textSecondary }]}>
          I am committed to my goal of{' '}
          <Text style={[c.pledgeGoal, { color: C.foreground }]}>{goal}</Text>.
        </Text>
        <Text style={[c.pledgeLine, { color: C.textSecondary }]}>{promise}</Text>
      </View>

      <GestureDetector gesture={hold}>
        <View
          ref={buttonRef}
          onLayout={measure}
          collapsable={false}
          accessibilityRole="button"
          accessibilityLabel="Make your commitment"
          accessibilityHint="Double tap to commit to your goal"
          accessibilityActions={[{ name: 'activate' }]}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'activate') commitNow();
          }}
          style={c.button}
        >
          <HoldArt background />
        </View>
      </GestureDetector>

      <Text style={[c.caption, { color: C.foreground }]}>Tap and hold to make your commitment</Text>

      <Portal>
        <Animated.View
          ref={layerRef}
          onLayout={measure}
          collapsable={false}
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, fadeStyle]}
        >
            {phase !== 'idle' && <StatusBar style="dark" />}
            {/* Drawn by Skia: a screen-sized rounded view is slow to redraw. */}
            <Canvas style={StyleSheet.absoluteFill}>
              <Circle cx={center.x} cy={center.y} r={floodR} color={C.primary} />
            </Canvas>
            <Animated.View style={[c.wordsWrap, { top: screenH * 0.34 }, wordsStyle]}>
              {phase === 'committed' ? (
                <Animated.View entering={FadeIn.duration(250)} style={c.committed}>
                  <Text style={[c.committedTitle, { color: C.primaryFg }]}>Committed 🤝</Text>
                  <Text style={[c.committedSub, { color: C.primaryFg }]}>This is the first step toward my goal.</Text>
                </Animated.View>
              ) : (
                <Text key={words} style={[c.holdWords, { color: C.primaryFg }]}>{words}</Text>
              )}
            </Animated.View>
            <Animated.View
              style={[c.heldArt, { left: center.x - SIZE / 2, top: center.y - SIZE / 2 }, artStyle]}
            >
              <HoldArt />
            </Animated.View>
            {/* Mounted with the step and fired just before "Committed", so
                the first flakes land with the words. */}
            <Confetti
              ref={confettiRef}
              autoplay={false}
              count={220}
              colors={CONFETTI_COLORS}
              fadeOutOnEnd
              verticalSpacing={40}
            >
              <Confetti.Flake width={9} height={12} />
              <Confetti.Flake size={7} radius={1} />
            </Confetti>
        </Animated.View>
      </Portal>
    </View>
  );
}

// ─── The button's art: ink rings around Drona AI's orb, on lime ─────────────

const R = SIZE / 2;

function build(strokes: PrintStroke[]) {
  const out = Skia.Path.Make();
  for (const [x, y, d] of strokes) {
    const p = Skia.Path.MakeFromSVGString(d)!;
    p.offset(x, y);
    out.addPath(p);
  }
  return out;
}
const RINGS_PATH = build(RINGS);
// The art's 400 box, scaled into the 124 pt button around its centre.
const RINGS_SCALE = 0.3;

/** Drona AI's orb as still ink dots: points on a ball, nearer ones bigger. */
const ORB_R = 22;
const ORB_DOTS = Array.from({ length: 260 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 260;
  const rad = Math.sqrt(1 - y * y);
  const t = i * Math.PI * (3 - Math.sqrt(5));
  const x = Math.cos(t) * rad;
  const z = Math.sin(t) * rad;
  const tilt = 0.45;
  const y2 = y * Math.cos(tilt) - z * Math.sin(tilt);
  const depth = (y * Math.sin(tilt) + z * Math.cos(tilt) + 1) / 2;
  return { x: R + x * ORB_R, y: R - 2 + y2 * ORB_R, r: 0.28 + 0.5 * depth, o: 0.25 + 0.75 * depth };
});

function HoldArt({ background = false }: { background?: boolean }) {
  const { C } = useTheme();
  const LIME = C.primary;
  const INK = C.primaryFg;
  return (
    <Canvas style={{ width: SIZE, height: SIZE }}>
      {background && <Circle cx={R} cy={R} r={R} color={LIME} />}
      <Group
        transform={[
          { translateX: R - 200 * RINGS_SCALE },
          { translateY: R - 2 - 200 * RINGS_SCALE },
          { scale: RINGS_SCALE },
        ]}
      >
        <Path path={RINGS_PATH} style="stroke" strokeWidth={5.4} strokeCap="round" color={INK} />
      </Group>
      {ORB_DOTS.map((d, i) => (
        <Circle key={i} cx={d.x} cy={d.y} r={d.r} color={INK} opacity={d.o} />
      ))}
    </Canvas>
  );
}

const c = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.xxl },
  pledge: {
    borderRadius: 18,
    borderWidth: 1,
    padding: Spacing.xl,
    gap: Spacing.sm,
    alignSelf: 'stretch',
  },
  pledgeLine: { fontSize: FontSize.md, lineHeight: 22 },
  pledgeGoal: { fontWeight: '700' },
  button: { width: SIZE, height: SIZE, borderRadius: R, overflow: 'hidden' },
  caption: { fontSize: FontSize.sm, fontWeight: '600' },
  heldArt: { position: 'absolute', width: SIZE, height: SIZE },
  wordsWrap: { position: 'absolute', left: Spacing.xl, right: Spacing.xl, alignItems: 'center' },
  holdWords: { color: INK, fontSize: FontSize.md, fontWeight: '700' },
  committed: { alignItems: 'center', gap: 6 },
  committedTitle: { color: INK, fontFamily: FontFamily.display, fontSize: 24 },
  committedSub: { color: INK, fontSize: FontSize.sm, fontWeight: '600', textAlign: 'center' },
});
