/**
 * Pace slider: how fast to move toward the goal weight (sign-up and the
 * new-goal intake). Top to bottom: the weekly rate as one big number with a
 * kg / lbs switch, three speed pictures (walk, run, sprint) where the band of
 * the picked rate lights up and moves, then the slider. Continuous drag
 * snapped to a 0.05 kg/week grid between honest safety bounds. A tap on a
 * picture moves the slider into that band. Each band owns the third of the
 * track under its own picture, so the thumb sits under the picture that is
 * lit. The recommended detent is marked on the track: anchoring, not
 * enforcement.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Colors, FontFamily, FontSize, FontWeight, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { haptics } from '@/lib/haptics';
import { PACE_GRID, bandRate, paceBand, paceTrackStops, paceValueText, type PaceBand } from '@/lib/paceBand';
import { tr } from '@/lib/i18n';

const THUMB = 30;
const GRID = PACE_GRID;

const TILE = 52;

// One picture per band. A faster band steps faster and trails more lines.
const FIGURES: {
  band: PaceBand;
  label: string;
  icon: keyof typeof MaterialCommunityIcons.glyphMap;
  stepMs: number;
  trails: number;
}[] = [
  { band: 'slow', label: tr('Slow'), icon: 'walk', stepMs: 1100, trails: 0 },
  { band: 'rec', label: tr('Recommended'), icon: 'run', stepMs: 640, trails: 2 },
  { band: 'fast', label: tr('Fast'), icon: 'run-fast', stepMs: 380, trails: 3 },
];
const UNITS = ['kg', 'lbs'] as const;

export function PaceSlider({
  min,
  max,
  recommended,
  value,
  unitLabel,
  caption,
  tone,
  onChange,
  onUnitChange,
}: {
  min: number;
  max: number;
  recommended: number;
  value: number;
  /** The user's weight unit: sits beside the big number, which is shown in it. */
  unitLabel: 'kg' | 'lbs';
  /** The small line over the big number, e.g. "Weight loss a week". */
  caption?: string;
  /** The pace warning level: the active picture takes its colour. */
  tone?: 'caution' | 'danger' | null;
  onChange: (rate: number) => void;
  /** Given: the unit beside the number is a kg / lbs switch. */
  onUnitChange?: (unit: 'kg' | 'lbs') => void;
}) {
  const { C } = useTheme();
  const [trackW, setTrackW] = useState(0);
  const usable = Math.max(1, trackW - THUMB);
  const steps = Math.round((max - min) / GRID);

  // Where each step sits on the track (0 to 1): every band lies under its own picture.
  const stops = useMemo(() => paceTrackStops({ min, max, recommended }), [min, max, recommended]);
  const idxOf = (rate: number) => Math.min(steps, Math.max(0, Math.round((rate - min) / GRID)));

  const pos = useSharedValue(stops[idxOf(value)] * usable);
  const startX = useSharedValue(0);
  const curIdx = useSharedValue(idxOf(value));

  // The step whose place on the track is nearest to x.
  const nearest = (x: number) => {
    'worklet';
    const f = x / usable;
    let best = 0;
    for (let i = 1; i < stops.length; i++) {
      if (Math.abs(stops[i] - f) < Math.abs(stops[best] - f)) best = i;
    }
    return best;
  };

  useEffect(() => {
    pos.value = stops[idxOf(value)] * usable;
    curIdx.value = idxOf(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usable, stops]);

  const notify = (rate: number) => {
    haptics.tick();
    onChange(Math.round(rate * 100) / 100);
  };

  // A tap on a picture: the slider glides into that band.
  const jumpTo = (target: PaceBand) => {
    const idx = idxOf(bandRate(target, { min, max, recommended }));
    pos.value = withTiming(stops[idx] * usable, { duration: 260, easing: Easing.out(Easing.cubic) });
    if (idx === curIdx.value) return;
    curIdx.value = idx;
    notify(min + idx * GRID);
  };

  const pan = Gesture.Pan()
    .onBegin(() => {
      startX.value = pos.value;
    })
    .onUpdate((e) => {
      'worklet';
      const next = Math.min(usable, Math.max(0, startX.value + e.translationX));
      pos.value = next;
      const idx = nearest(next);
      if (idx !== curIdx.value) {
        curIdx.value = idx;
        runOnJS(notify)(min + idx * GRID);
      }
    })
    .onEnd(() => {
      'worklet';
      pos.value = withTiming(stops[curIdx.value] * usable, { duration: 120 });
    });

  const tap = Gesture.Tap().onEnd((e) => {
    'worklet';
    const x = Math.min(usable, Math.max(0, e.x - THUMB / 2));
    const idx = nearest(x);
    pos.value = withTiming(stops[idx] * usable, { duration: 140 });
    if (idx !== curIdx.value) {
      curIdx.value = idx;
      runOnJS(notify)(min + idx * GRID);
    }
  });

  const gesture = Gesture.Exclusive(pan, tap);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: pos.value }],
  }));
  const fillStyle = useAnimatedStyle(() => ({
    width: pos.value + THUMB / 2,
  }));

  const band = paceBand(value, recommended);
  const recLeft = THUMB / 2 + stops[idxOf(recommended)] * usable - 1.5;

  return (
    <View>
      <Text style={[p.caption, { color: C.textMuted }]}>{caption ?? tr('Each week')}</Text>
      <View style={p.valueRow}>
        <Text style={[p.valueBig, { color: C.foreground }]}>{paceValueText(value, unitLabel)}</Text>
        {onUnitChange ? (
          <View style={[p.unitSwitch, { borderColor: C.border }]} accessibilityRole="radiogroup">
            {UNITS.map((u) => {
              const on = u === unitLabel;
              return (
                <Pressable
                  key={u}
                  onPress={() => {
                    if (on) return;
                    haptics.tick();
                    onUnitChange(u);
                  }}
                  hitSlop={{ top: 10, bottom: 10 }}
                  style={[p.unitSeg, on && { backgroundColor: C.muted }]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={u === 'kg' ? tr('Kilograms') : tr('Pounds')}
                >
                  <Text style={[p.unitSegText, { color: on ? C.foreground : C.textDim }]}>{u}</Text>
                </Pressable>
              );
            })}
          </View>
        ) : (
          <Text style={[p.valueUnit, { color: C.textMuted }]}>{unitLabel}</Text>
        )}
      </View>

      <View style={p.figures}>
        {FIGURES.map((f) => (
          <SpeedFigure key={f.band} {...f} active={band === f.band} tone={tone} onPress={() => jumpTo(f.band)} />
        ))}
      </View>

      <GestureDetector gesture={gesture}>
        <View
          style={p.sliderHit}
          onLayout={(e) => setTrackW(e.nativeEvent.layout.width)}
          accessibilityRole="adjustable"
          accessibilityLabel={tr('Weekly pace')}
          accessibilityValue={{ min, max, now: value }}
        >
          <View style={[p.sliderTrack, { backgroundColor: C.muted }]} />
          <Animated.View style={[p.sliderFill, { backgroundColor: C.accentText }, fillStyle]} />
          {trackW > 0 && (
            <View style={[p.recMark, { left: recLeft, backgroundColor: C.border }]} />
          )}
          <Animated.View style={[p.thumb, { backgroundColor: C.primary }, thumbStyle]} />
        </View>
      </GestureDetector>

    </View>
  );
}

/**
 * One speed picture with its label. The active one sits on a soft tile, grows
 * a little, and bobs at its band's step rate with speed lines behind it.
 */
function SpeedFigure({
  label,
  icon,
  stepMs,
  trails,
  active,
  tone,
  onPress,
}: (typeof FIGURES)[number] & { active: boolean; tone?: 'caution' | 'danger' | null; onPress: () => void }) {
  const { C } = useTheme();
  const lift = useSharedValue(active ? 1 : 0);
  const stride = useSharedValue(0);

  useEffect(() => {
    lift.value = withSpring(active ? 1 : 0, { damping: 14, stiffness: 180 });
    cancelAnimation(stride);
    stride.value = 0;
    if (active) {
      stride.value = withRepeat(withTiming(1, { duration: stepMs, easing: Easing.linear }), -1);
    }
    return () => cancelAnimation(stride);
  }, [active, stepMs, lift, stride]);

  const tileStyle = useAnimatedStyle(() => ({
    opacity: lift.value,
    transform: [{ scale: 0.7 + lift.value * 0.3 }],
  }));
  const figureStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -Math.abs(Math.sin(stride.value * Math.PI)) * 3 * lift.value },
      { scale: 1 + lift.value * 0.12 },
    ],
  }));

  const on = tone === 'danger' ? C.dangerText : tone === 'caution' ? C.warningText : C.foreground;
  const color = active ? on : C.textDim;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      style={p.figure}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tr('{label} pace', { label })}
    >
      <View style={p.tileBox}>
        <Animated.View style={[p.tile, { backgroundColor: C.muted }, tileStyle]} />
        {active && Array.from({ length: trails }, (_, i) => (
          <Trail key={i} index={i} count={trails} stride={stride} color={on} />
        ))}
        <Animated.View style={figureStyle}>
          <MaterialCommunityIcons name={icon} size={26} color={color} />
        </Animated.View>
      </View>
      <Text
        style={[p.figureLabel, { color: active ? C.foreground : C.textDim, fontWeight: active ? FontWeight.semibold : FontWeight.medium }]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

/** One speed line behind the active picture: slides back and fades, on loop. */
function Trail({
  index,
  count,
  stride,
  color,
}: {
  index: number;
  count: number;
  stride: SharedValue<number>;
  color: string;
}) {
  const style = useAnimatedStyle(() => {
    const t = (stride.value + index / count) % 1;
    return {
      opacity: (1 - t) * 0.7,
      transform: [{ translateX: -t * 9 }],
    };
  });
  return (
    <Animated.View
      style={[p.trail, { backgroundColor: color, top: TILE / 2 - 9 + index * 7, width: 7 - index }, style]}
    />
  );
}

const p = StyleSheet.create({
  caption: {
    fontSize: FontSize.sm,
    fontWeight: FontWeight.medium,
    textAlign: 'center',
    marginBottom: 2,
  },
  valueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    marginBottom: Spacing.lg,
  },
  valueBig: {
    fontFamily: FontFamily.display,
    fontSize: 52,
    letterSpacing: -1.5,
    fontVariant: ['tabular-nums'],
  },
  valueUnit: { fontSize: FontSize.lg, fontFamily: FontFamily.displayMedium },

  unitSwitch: { flexDirection: 'row', borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, padding: 2, alignSelf: 'center' },
  unitSeg: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  unitSegText: { fontSize: FontSize.xs, fontWeight: FontWeight.medium },

  figures: { flexDirection: 'row', justifyContent: 'space-between' },
  figure: { flex: 1, alignItems: 'center', gap: 4 },
  tileBox: { width: TILE, height: TILE, alignItems: 'center', justifyContent: 'center' },
  tile: { ...StyleSheet.absoluteFillObject, borderRadius: TILE / 2 },
  trail: { position: 'absolute', left: 5, height: 2, borderRadius: 1 },
  figureLabel: { fontSize: FontSize.sm },

  sliderHit: { height: 44, justifyContent: 'center', marginTop: Spacing.sm },
  sliderTrack: { height: 6, borderRadius: 3 },
  sliderFill: {
    position: 'absolute',
    left: 0,
    height: 6,
    borderRadius: 3,
  },
  recMark: {
    position: 'absolute',
    width: 3,
    height: 14,
    borderRadius: 1.5,
    top: 15,
  },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    top: 7,
  },
});
