/**
 * The running numbers of a workout, each in a part of its own, so a tick
 * redraws one number and not the screen (lib/clock).
 */
import { useEffect, useRef } from 'react';
import { AppState, StyleSheet, Text, TouchableOpacity, View, type TextProps } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { Icon } from '@/components/ui/Icon';
import { FontSize, FontWeight, Spacing } from '@/constants/theme';
import { useClock } from '@/hooks/useClock';
import { useTheme } from '@/hooks/useTheme';
import { clockText, restView, type Clock } from '@/lib/clock';
import { haptics } from '@/lib/haptics';
import { endRestEndCue, startRestEndCue } from '@/lib/restCue';
import { tr } from '@/lib/i18n';

/** One running number. `format` runs on each tick; the text redraws when it changes. */
export function ClockText({ clock, format = clockText, ...text }: TextProps & { clock: Clock; format?: (seconds: number) => string }) {
  return <Text {...text}>{useClock(clock, format)}</Text>;
}

/**
 * The sounds of a rest: a success buzz when it reaches its target, and (with
 * the setting on) a soft chime in the last 3 seconds. The chime makes the
 * person's music quieter for that time, so each way out of it ends it.
 */
export function RestSignals({ clock, resting, target, cue }: { clock: Clock; resting: boolean; target: number; cue: boolean }) {
  const done = useClock(clock, (s) => resting && restView(s, target).done);
  useEffect(() => { if (done) haptics.success(); }, [done]);

  const lastSeconds = useClock(clock, (s) => (resting ? restView(s, target).lastSeconds : 0));
  const cued = useRef(false);
  useEffect(() => {
    if (lastSeconds > 0) {
      if (!cued.current && cue) {
        cued.current = true;
        startRestEndCue();
      }
    } else {
      cued.current = false;
      endRestEndCue();
    }
  }, [lastSeconds, cue]);
  // Never leave the music quiet if the screen closes in that window, or if the
  // app goes to the background in it (the music button opens Spotify from the
  // same screen): JavaScript timers stop there, so the effect above cannot end it.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        cued.current = false;
        endRestEndCue();
      }
    });
    return () => { sub.remove(); endRestEndCue(); };
  }, []);
  return null;
}

/** The rest in the bottom bar: the time left, a line that fills, and Skip. */
export function RestStrip({ clock, target, onSkip }: { clock: Clock; target: number; onSkip: () => void }) {
  const { C } = useTheme();
  const { done, lastSeconds, percent, shown } = restView(useClock(clock, (s) => s), target);

  // A soft pulse in the last 3 seconds, before the colour changes.
  const near = lastSeconds > 0;
  const pulse = useSharedValue(1);
  useEffect(() => {
    pulse.value = near
      ? withRepeat(withTiming(1.08, { duration: 450, easing: Easing.inOut(Easing.quad) }), -1, true)
      : withTiming(1, { duration: 200 });
  }, [near]);
  const pulseStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  return (
    <View style={styles.strip}>
      <Icon name="clock" size={14} color={done ? C.primary : C.accentText} />
      <Animated.Text style={[styles.time, { color: done ? C.primary : C.foreground }, pulseStyle]}>
        {done ? '+' : ''}{clockText(shown)}
      </Animated.Text>
      <View style={[styles.track, { backgroundColor: C.muted }]}>
        <View style={{ flex: percent, backgroundColor: done ? C.primary : C.accentText }} />
        <View style={{ flex: 100 - percent }} />
      </View>
      <TouchableOpacity onPress={onSkip} hitSlop={8}>
        <Text style={[styles.skip, { color: done ? C.primary : C.textMuted }]}>{done ? tr('Done') : tr('Skip')}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: Spacing.md },
  time: { fontSize: FontSize.xl, fontWeight: FontWeight.black, fontVariant: ['tabular-nums'], minWidth: 56 },
  track: { flex: 1, height: 4, borderRadius: 2, overflow: 'hidden', flexDirection: 'row' },
  skip: { fontSize: FontSize.sm, fontWeight: FontWeight.bold },
});
