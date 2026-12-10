/**
 * Sign-up's "All done!" beat, right after the commit hold and before the
 * plan build. A soft lime-to-teal ring opens, two fists draw themselves in
 * and bump, a lime spark and a ring of dots pop around them, then the words.
 *
 * The fists are line art made in Figma (file "Overload onboarding commit
 * art", node 1:2), kept here as SVG path strings in a 400x400 box so each
 * stroke can draw in with Skia's path `end`.
 */
import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import {
  Canvas,
  Circle,
  Group,
  LinearGradient,
  Path,
  Skia,
  type SkPath,
  vec,
} from '@shopify/react-native-skia';
import Animated, {
  Easing,
  FadeInDown,
  type SharedValue,
  SlideInRight,
  useDerivedValue,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { Colors, FontFamily, FontSize, Spacing, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const FIST_PATHS = [
  'M44 181L96 175C99.3333 175 101.333 176.667 102 180L112 232C112.667 235.333 111.333 237.333 108 238L54 246',
  'M88 177L99 239',
  'M103 185L122 181C131 179 136 167 145 162C153 157 164 154 173 156C184 158 191 166 190 177C197 180 201 188 198 195C203 202 198 211 191 214C194 222 188 229 180 230C174 238 163 237 154 234L132 228C125 226 118 228 111 230',
  'M136 185C145 179 155 180 163 185L179 194C185 198 184 205 179 208C175 211 170 209 165 207L151 201',
  'M191 214L179 210',
  'M180 230L170 225',
  'M356 179L305 175C301.667 175 299.667 176.667 299 180L289 232C288.333 235.333 289.667 237.333 293 238L346 245',
  'M313 177L302 239',
  'M298 185L280 181C270 179 265 167 256 162C248 157 237 155 228 157C217 159 210 167 211 178C204 181 201 189 204 196C198 202 203 211 210 214C207 222 213 229 221 230C227 238 238 237 247 234L268 228C275 226 282 228 290 230',
  'M265 185C256 179 246 181 238 186L222 195C216 199 217 206 222 209C226 212 231 210 236 208L250 202',
  'M210 214L222 211',
  'M221 230L231 225',
].map((d) => Skia.Path.MakeFromSVGString(d)!);

// Three short rays over the knuckles, where the fists meet (x 200, y ~150).
const SPARK = Skia.Path.MakeFromSVGString('M200 140L200 118 M184 145L172 128 M216 145L228 128')!;

const RING = 216;
const PAD = 6; // room so the ring's edge is never clipped
const BOX = RING + PAD * 2;
const MID = BOX / 2;
const HOLE = 88; // radius of the open middle
const ART_W = 156; // the art's 312-wide strokes fit inside the hole
const ART_SCALE = ART_W / 312;
// Dots around the art, as in a little burst.
// Above and below the fists only, never over the wrists.
const DOTS = [-150, -128, -105, -80, -55, -32, 32, 58, 82, 104, 126, 150].map((deg, i) => {
  const a = (deg * Math.PI) / 180;
  const r = HOLE - 12 - (i % 3) * 5;
  return { x: MID + Math.cos(a) * r, y: MID + Math.sin(a) * r, s: i % 2 ? 1.6 : 2.2 };
});

export function CommitReady({ title }: { title: string }) {
  const { C } = useTheme();
  const grow = useSharedValue(0);
  const open = useSharedValue(0);
  const draw = useSharedValue(0);
  const pop = useSharedValue(0);

  useEffect(() => {
    grow.value = withTiming(1, { duration: 380, easing: Easing.out(Easing.cubic) });
    open.value = withDelay(220, withTiming(1, { duration: 420, easing: Easing.out(Easing.cubic) }));
    draw.value = withDelay(520, withTiming(1, { duration: 1100, easing: Easing.inOut(Easing.quad) }));
    pop.value = withDelay(1550, withTiming(1, { duration: 380, easing: Easing.out(Easing.back(2)) }));
  }, [grow, open, draw, pop]);

  const discR = useDerivedValue(() => (RING / 2) * grow.value);
  const holeR = useDerivedValue(() => HOLE * open.value);
  const sparkEnd = useDerivedValue(() => pop.value);
  const dotOpacity = useDerivedValue(() => Math.min(pop.value, 1));

  const offX = MID - ART_W / 2 - 44 * ART_SCALE;
  const offY = MID - 200 * ART_SCALE;

  return (
    <Animated.View entering={SlideInRight.duration(360).easing(Easing.out(Easing.cubic))} style={r.wrap}>
      <Canvas style={{ width: BOX, height: BOX }}>
        <Circle cx={MID} cy={MID} r={discR}>
          <LinearGradient
            start={vec(PAD, PAD)}
            end={vec(BOX - PAD, BOX - PAD)}
            colors={[colorWithAlpha(C.foreground, 0.42), colorWithAlpha(C.foreground, 0.2), colorWithAlpha(C.foreground, 0.1)]}
          />
        </Circle>
        {/* The hole takes the sky's colour at this height, so it reads as a ring. */}
        <Circle cx={MID} cy={MID} r={holeR} color={C.heroWash[1]} />
        {DOTS.map((d, i) => (
          <Circle key={i} cx={d.x} cy={d.y} r={d.s} color={C.textDim} opacity={dotOpacity} />
        ))}
        <Group transform={[{ translateX: offX }, { translateY: offY }, { scale: ART_SCALE }]}>
          {FIST_PATHS.map((p, i) => (
            <Stroke key={i} path={p} index={i} draw={draw} color={C.foreground} />
          ))}
          <Path path={SPARK} style="stroke" strokeWidth={5} strokeCap="round" color={C.primary} end={sparkEnd} />
        </Group>
      </Canvas>

      <Animated.View entering={FadeInDown.delay(250).duration(350)} style={r.doneRow}>
        <View style={[r.check, { backgroundColor: C.primary }]}>
          <Icon name="check" size={11} color={C.primaryFg} />
        </View>
        <Text style={[r.doneText, { color: C.foreground }]}>All done!</Text>
      </Animated.View>
      <Animated.Text entering={FadeInDown.delay(330).duration(350)} style={[r.title, { color: C.foreground }]}>
        {title}
      </Animated.Text>
    </Animated.View>
  );
}

/** One fist stroke. Both fists draw together; within a fist, each stroke starts a little after the one before. */
function Stroke({ path, index, draw, color }: { path: SkPath; index: number; draw: SharedValue<number>; color: string }) {
  const end = useDerivedValue(() => {
    const startAt = ((index % 6) / 6) * 0.45;
    return Math.min(Math.max((draw.value - startAt) / 0.55, 0), 1);
  });
  return <Path path={path} style="stroke" strokeWidth={3.6} strokeCap="round" strokeJoin="round" color={color} end={end} />;
}

const r = StyleSheet.create({
  wrap: { flex: 1, alignItems: 'center', paddingTop: Spacing.xxl, paddingHorizontal: Spacing.xl },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: Spacing.xl },
  check: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: Colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doneText: { fontSize: FontSize.sm, fontWeight: '600' },
  title: {
    fontFamily: FontFamily.display,
    fontSize: 28,
    lineHeight: 34,
    textAlign: 'center',
    marginTop: Spacing.md,
  },
});
