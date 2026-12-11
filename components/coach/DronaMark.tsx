/**
 * DronaMark: Drona AI's identity mark. A thin ring of soft light (ice blue to
 * violet to white). It replaced the lime arrowhead. One Skia ring drives every
 * state, so all coach surfaces share a single component at different sizes.
 *
 * States:
 *  - idle:     the ring's light turns slowly, the halo breathes
 *  - thinking: the light turns fast, a bright arc chases round the ring
 *  - answer:   one-shot release: pop + halo flash + a thin ring expands out
 *  - rest:     muted gray ring, no halo (rest day / signed-out surfaces)
 *  - static:   fixed ring with a faint halo, NO animation loops. Use this for
 *              small avatars that appear many times in scrolling lists
 *              (chat bubbles, meal cards) so we don't run dozens of
 *              infinite Reanimated loops at once.
 *
 * Purely visual: haptics stay caller-side. The canvas keeps the size the old
 * arrowhead had (80 x 74 box plus padding), so no caller's layout moves.
 */
import React, { useEffect } from 'react';
import {
  BlurMask,
  Canvas,
  Circle,
  Group,
  Path,
  Skia,
  SweepGradient,
  vec,
} from '@shopify/react-native-skia';
import {
  Easing,
  cancelAnimation,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useTabLive } from '@/components/ui/TabScene';

export type DronaMarkState = 'idle' | 'thinking' | 'answer' | 'rest' | 'static';

interface Props {
  /** Rendered width of the mark itself (canvas adds halo padding around it). */
  size?: number;
  state?: DronaMarkState;
  /** One flat colour for the ring. Leave it out for Drona's own light. */
  color?: string;
  /** Color used for the rest state. */
  restColor?: string;
}

// The old mark's box. Kept so the canvas is the same size as before.
const VB_W = 80;
const VB_H = 74;

/** Drona's light: ice blue, violet, near-white, and back to the start. */
export const DRONA_LIGHT = ['#7fb2ff', '#a99bff', '#f2f5ff', '#86d3ff', '#7fb2ff'];

export function DronaMark({
  size = 48,
  state = 'idle',
  color,
  restColor = '#565c66',
}: Props) {
  // Canvas is padded so the halo and the answer ring never clip.
  const pad = size * 0.38;
  const w = size + pad * 2;
  const h = size * (VB_H / VB_W) + pad * 2;
  const cx = w / 2;
  const cy = h / 2;
  const stroke = Math.max(1.5, size * 0.1);
  const r = (size * (VB_H / VB_W)) / 2 - stroke / 2;

  const glow = useSharedValue(0);
  const ringFade = useSharedValue(1);
  const pop = useSharedValue(1);
  const spin = useSharedValue(0);
  // Thinking arc: progress runs 0..2, first half draws (end), second erases (start).
  const traceProg = useSharedValue(0);
  const traceOpacity = useSharedValue(0);
  const ringProg = useSharedValue(0);
  const ringOpacity = useSharedValue(0);
  // On a main tab, the loops run only while that tab is on show and its slide
  // is over (useTabLive). The dashboard's rings used to turn while it was
  // hidden, and restart under the slide back in.
  const live = useTabLive();
  // Only the looping states wait; a one-shot (answer) never replays on a switch.
  const held = (state === 'idle' || state === 'thinking') && !live;

  useEffect(() => {
    cancelAnimation(glow);
    cancelAnimation(traceProg);
    cancelAnimation(spin);
    if (held) {
      // Held still where it is; the next live turn carries on from here.
      return;
    }
    const turn = (ms: number) => {
      spin.value = spin.value % (Math.PI * 2);
      spin.value = withRepeat(
        withTiming(spin.value + Math.PI * 2, { duration: ms, easing: Easing.linear }),
        -1,
      );
    };
    if (state === 'idle') {
      ringFade.value = withTiming(1, { duration: 220 });
      traceOpacity.value = withTiming(0, { duration: 150 });
      glow.value = withRepeat(
        withSequence(
          withTiming(0.5, { duration: 1700, easing: Easing.inOut(Easing.sin) }),
          withTiming(0.22, { duration: 1700, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
      );
      turn(9000);
    } else if (state === 'thinking') {
      ringFade.value = withTiming(0.35, { duration: 220 });
      traceOpacity.value = withTiming(1, { duration: 150 });
      glow.value = withTiming(0.3, { duration: 220 });
      traceProg.value = 0;
      traceProg.value = withRepeat(
        withTiming(2, { duration: 1700, easing: Easing.inOut(Easing.cubic) }),
        -1,
      );
      turn(2400);
    } else if (state === 'answer') {
      traceOpacity.value = withTiming(0, { duration: 100 });
      ringFade.value = withTiming(1, { duration: 120 });
      pop.value = withSequence(
        withTiming(0.9, { duration: 80, easing: Easing.out(Easing.quad) }),
        withTiming(1.05, { duration: 170, easing: Easing.out(Easing.cubic) }),
        withTiming(1, { duration: 140, easing: Easing.inOut(Easing.quad) }),
      );
      glow.value = withSequence(
        withTiming(0.8, { duration: 130 }),
        withTiming(0.3, { duration: 650, easing: Easing.out(Easing.quad) }),
      );
      ringProg.value = 0;
      ringProg.value = withTiming(1, { duration: 560, easing: Easing.out(Easing.cubic) });
      ringOpacity.value = withSequence(
        withTiming(0.5, { duration: 70 }),
        withTiming(0, { duration: 520, easing: Easing.out(Easing.quad) }),
      );
    } else if (state === 'static') {
      ringFade.value = 1;
      traceOpacity.value = 0;
      glow.value = 0.22;
    } else {
      // rest
      ringFade.value = withTiming(1, { duration: 220 });
      traceOpacity.value = withTiming(0, { duration: 150 });
      glow.value = withTiming(0, { duration: 220 });
    }
  }, [state, held, ringFade, glow, pop, ringOpacity, ringProg, spin, traceOpacity, traceProg]);

  const popTransform = useDerivedValue(() => [{ scale: pop.value }]);
  const spinTransform = useDerivedValue(() => [{ rotate: spin.value }]);
  const traceStart = useDerivedValue(() => Math.max(0, traceProg.value - 1));
  const traceEnd = useDerivedValue(() => Math.min(1, traceProg.value));
  const ringRadius = useDerivedValue(() => r + stroke + ringProg.value * size * 0.26);

  const resting = state === 'rest';
  const flat = resting ? restColor : color;
  const colors = flat ? [flat, flat] : DRONA_LIGHT;
  const arcPath = React.useMemo(() => {
    const p = Skia.Path.Make();
    p.addCircle(cx, cy, r);
    return p;
  }, [cx, cy, r]);

  return (
    <Canvas style={{ width: w, height: h }}>
      <Group origin={vec(cx, cy)} transform={popTransform}>
        <Group origin={vec(cx, cy)} transform={spinTransform}>
          <Circle cx={cx} cy={cy} r={r} style="stroke" strokeWidth={stroke * 1.6} opacity={glow}>
            <SweepGradient c={vec(cx, cy)} colors={colors} />
            <BlurMask blur={size * 0.16} style="normal" />
          </Circle>
          <Circle cx={cx} cy={cy} r={r} style="stroke" strokeWidth={stroke} opacity={ringFade}>
            <SweepGradient c={vec(cx, cy)} colors={colors} />
          </Circle>
        </Group>
        <Path
          path={arcPath}
          color={flat ?? '#f2f5ff'}
          opacity={traceOpacity}
          style="stroke"
          strokeWidth={stroke}
          strokeCap="round"
          start={traceStart}
          end={traceEnd}
        />
      </Group>
      <Circle
        cx={cx}
        cy={cy}
        r={ringRadius}
        color={flat ?? '#a9c4ff'}
        opacity={ringOpacity}
        style="stroke"
        strokeWidth={1.5}
      />
    </Canvas>
  );
}
