/**
 * An on/off switch we draw ourselves. The phone's own one has a white knob that
 * iOS 26 does not let us colour, and in the dark theme our "on" track is white
 * too: the switch was then one white pill, with no way to see that it is on.
 */
import { useEffect } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '@/hooks/useTheme';

const WIDTH = 50;
const KNOB = 24;
const GAP = 3;

export function Toggle({ value, onChange, label }: {
  value: boolean;
  onChange: (on: boolean) => void;
  /** What it switches, for a screen reader. */
  label: string;
}) {
  const { C } = useTheme();
  const at = useSharedValue(value ? 1 : 0);
  useEffect(() => { at.value = withTiming(value ? 1 : 0, { duration: 180 }); }, [at, value]);
  const { handle: off, primary: on, primaryFg: knobOn } = C;
  const track = useAnimatedStyle(() => ({ backgroundColor: interpolateColor(at.value, [0, 1], [off, on]) }), [off, on]);
  const knob = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(at.value, [0, 1], ['#ffffff', knobOn]),
    transform: [{ translateX: at.value * (WIDTH - KNOB - GAP * 2) }],
  }), [knobOn]);
  return (
    <Pressable onPress={() => onChange(!value)} hitSlop={10} accessibilityRole="switch" accessibilityState={{ checked: value }} accessibilityLabel={label}>
      <Animated.View style={[s.track, track]}>
        <Animated.View style={[s.knob, knob]} />
      </Animated.View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  track: { width: WIDTH, height: KNOB + GAP * 2, borderRadius: KNOB, padding: GAP },
  knob: { width: KNOB, height: KNOB, borderRadius: KNOB / 2 },
});
