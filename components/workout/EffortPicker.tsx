/**
 * The workout's effort, 1 to 10, on the finish sheet (lib/workoutEffort). It
 * comes filled in. A sideways swipe anywhere on the card moves it, a tap on a
 * bar sets it, and so do a screen reader's up and down.
 *
 * The fill follows the finger on the UI thread, and the number is this card's
 * own state. The owner (the whole workout screen, slow to draw) hears of it
 * once, when the finger lifts.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming, type SharedValue,
} from 'react-native-reanimated';
import { FontFamily, FontSize, FontWeight, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { tr } from '@/lib/i18n';
import { effortFill, effortOfFill, effortWord, swipeAxis } from '@/lib/workoutEffort';

const SCORES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const PAD = 16;
const GAP = 4;
/** Fast and with no bounce: it smooths the steps of the touch screen, and glides when it has far to go. */
const FOLLOW = { stiffness: 700, damping: 53, mass: 1, overshootClamping: true } as const;
const SETTLE = { stiffness: 320, damping: 36, mass: 1, overshootClamping: true } as const;

export function EffortPicker({ value, guessed, onChange }: {
  value: number | null;
  /** The number is still ours: the person has not picked one. */
  guessed: boolean;
  /** Called once per change, when the finger lifts. */
  onChange: (score: number) => void;
}) {
  const { C } = useTheme();
  const still = useReducedMotion();
  const [shown, setShown] = useState(value);
  const fill = useSharedValue(value ?? 0);
  // 0 to 1, for the bars' rise. `swiping` is the plain yes or no.
  const held = useSharedValue(0);
  const swiping = useSharedValue(false);
  const score = useSharedValue(value ?? 0);
  const width = useSharedValue(0);
  const start = useSharedValue({ x: 0, y: 0 });

  // A new number from the owner (the sheet opened again with a new guess).
  useEffect(() => {
    setShown(value);
    score.value = value ?? 0;
    fill.value = still ? value ?? 0 : withSpring(value ?? 0, SETTLE);
  }, [value, still, fill, score]);

  const owner = useRef({ value, onChange });
  owner.current = { value, onChange };
  const show = useCallback((n: number) => { haptics.tick(); setShown(n); }, []);
  const commit = useCallback((n: number) => { if (n >= 1 && n !== owner.current.value) owner.current.onChange(n); }, []);

  const gesture = useMemo(() => {
    const moveTo = (x: number, settle: boolean) => {
      'worklet';
      const at = effortFill(x - PAD, width.value);
      const n = effortOfFill(at);
      const to = settle ? n : at;
      fill.value = still ? n : withSpring(to, settle ? SETTLE : FOLLOW);
      if (n !== score.value) {
        score.value = n;
        runOnJS(show)(n);
      }
    };
    const pan = Gesture.Pan()
      // We pick the side ourselves: an up or down swipe is left to the sheet's scroll.
      .manualActivation(true)
      .onTouchesDown((e) => {
        if (e.numberOfTouches > 1) return;
        const t = e.allTouches[0];
        start.value = { x: t.absoluteX, y: t.absoluteY };
      })
      .onTouchesMove((e, state) => {
        if (swiping.value) return;
        const t = e.allTouches[0];
        const axis = swipeAxis(t.absoluteX - start.value.x, t.absoluteY - start.value.y);
        if (axis === 'x') state.activate();
        else if (axis === 'y') state.fail();
      })
      .onStart((e) => {
        swiping.value = true;
        held.value = withTiming(1, { duration: 120 });
        moveTo(e.x, false);
      })
      .onUpdate((e) => { moveTo(e.x, false); })
      // The place of the lift counts too: a quick swipe can end past its last update.
      .onEnd((e, ok) => { if (ok) moveTo(e.x, true); })
      .onFinalize((_e, ok) => {
        if (!swiping.value) return;
        swiping.value = false;
        held.value = withTiming(0, { duration: 180 });
        // Taken away by the phone (a call, a system swipe): stay on the last bar.
        if (!ok) fill.value = still ? score.value : withSpring(score.value, SETTLE);
        runOnJS(commit)(score.value);
      });
    const tap = Gesture.Tap()
      .maxDuration(1000)
      .onEnd((e, ok) => {
        if (!ok) return;
        moveTo(e.x + PAD, true);
        runOnJS(commit)(score.value);
      });
    return { pan, tap };
  }, [commit, fill, held, score, show, start, still, swiping, width]);

  return (
    <GestureDetector gesture={gesture.pan}>
      <View
        collapsable={false}
        style={[s.card, { backgroundColor: C.muted }]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={tr('Workout effort')}
        accessibilityValue={shown == null ? { text: tr('Not set') } : { min: 1, max: 10, now: shown, text: tr('{value} out of 10, {value2}', { value: shown, value2: effortWord(shown) }) }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(e) => {
          const n = Math.min(10, Math.max(1, (shown ?? 5) + (e.nativeEvent.actionName === 'increment' ? 1 : -1)));
          if (n === shown) return;
          show(n);
          commit(n);
        }}
      >
        <View style={s.head}>
          <View>
            <Text style={[s.title, { color: C.textMuted }]}>{tr('Effort')}</Text>
            <Text style={[s.word, { color: C.foreground }]}>{shown == null ? tr('Not set') : effortWord(shown)}</Text>
          </View>
          {shown != null && (
            <Text style={[s.number, { color: C.foreground }]}>
              {shown}<Text style={[s.outOf, { color: C.textMuted }]}> / 10</Text>
            </Text>
          )}
        </View>
        <GestureDetector gesture={gesture.tap}>
          <View collapsable={false} style={s.bars} onLayout={(e) => { width.value = e.nativeEvent.layout.width; }}>
            {SCORES.map((n) => (
              <Bar key={n} n={n} fill={fill} held={held} width={width} still={still} on={C.primary} off={C.border} />
            ))}
          </View>
        </GestureDetector>
        <Text style={[s.hint, { color: C.textMuted }]}>
          {guessed && shown != null ? tr('My guess from your sets. Swipe to change it.') : tr('How hard was the whole workout?')}
        </Text>
      </View>
    </GestureDetector>
  );
}

/** One bar. It fills from the left, and rises a little under a moving finger. */
const Bar = memo(function Bar({ n, fill, held, width, still, on, off }: {
  n: number;
  fill: SharedValue<number>;
  held: SharedValue<number>;
  width: SharedValue<number>;
  still: boolean;
  on: string;
  off: string;
}) {
  const rise = useAnimatedStyle(() => {
    const near = Math.max(0, 1 - Math.abs(fill.value - (n - 0.5)) / 2);
    return { transform: [{ translateY: still ? 0 : -5 * near * held.value }] };
  }, [n, still]);
  const inside = useAnimatedStyle(() => {
    const part = Math.min(1, Math.max(0, fill.value - (n - 1)));
    return { opacity: part > 0 ? 1 : 0, transform: [{ translateX: (part - 1) * (width.value / 10 - GAP) }] };
  }, [n]);
  return (
    <View style={s.column}>
      <Animated.View style={[s.bar, { height: 12 + n * 2.4, backgroundColor: off }, rise]}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: on }, inside]} />
      </Animated.View>
    </View>
  );
});

const s = StyleSheet.create({
  card: { borderRadius: Radius.xl, padding: PAD, paddingBottom: 14 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' },
  title: { fontSize: FontSize.sm, fontWeight: FontWeight.medium },
  word: { fontSize: FontSize.xl, fontWeight: FontWeight.bold, marginTop: 2 },
  number: { fontFamily: FontFamily.display, fontSize: FontSize.xxxl, lineHeight: 32, fontVariant: ['tabular-nums'] },
  outOf: { fontFamily: FontFamily.displayMedium, fontSize: FontSize.base },
  // 52 high, so a tap need not land on the bar itself.
  bars: { flexDirection: 'row', height: 52 },
  column: { flex: 1, justifyContent: 'flex-end', paddingHorizontal: GAP / 2 },
  bar: { borderRadius: 7, overflow: 'hidden' },
  hint: { fontSize: FontSize.sm, marginTop: 10 },
});
