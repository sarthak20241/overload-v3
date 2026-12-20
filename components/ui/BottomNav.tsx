import { useRenderCost } from '@/hooks/useRenderCost';
import { resetRenderCosts } from '@/lib/renderCost';
import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter, usePathname } from 'expo-router';
import { Icon, type IconName } from '@/components/ui/Icon';
import Animated, {
  useSharedValue, useAnimatedStyle, withRepeat, withTiming, withSequence,
  Easing, SlideInUp, SlideOutDown, FadeIn, FadeOut, useReducedMotion,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors, Radius, FontSize, FontWeight, Spacing, Shadow, colorWithAlpha } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { useWorkout } from '@/hooks/useWorkout';
import { haptics } from '@/lib/haptics';
import { showTab } from '@/lib/tabShown';
import { TAB_NAV_WAIT_MS, TAB_SLIDE_MS } from '@/components/ui/TabScene';
import { useSpotlightTarget } from '@/components/spotlight/SpotlightProvider';
import { useEffect, useRef, useState } from 'react';

// Paused-state colour now lives in Colors.paused (constants/theme.ts).

// How long the marker below takes to slide to the tapped tab: the same time
// the screen takes to slide in (components/ui/TabScene.tsx).
const TAB_SWITCH_MS = TAB_SLIDE_MS;
const MARKER_WIDTH = 20;
// The bar is five equal slots: Dashboard, Routines, play button, History,
// Analytics. The marker's slot math needs every slot at `flex: 1` and no
// horizontal padding on navBar; change either and the marker drifts.
const SLOT_COUNT = 5;
const TAB_ROUTES = ['/(app)', '/(app)/routines', '/(app)/history', '/(app)/analytics'];
// The tab library's name for a route: '/(app)' is 'index'.
const tabName = (route: string) => route.replace('/(app)', '').replace('/', '') || 'index';

function fmt(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  // Roll into hours so long sessions don't overflow as "588:34".
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

type TabGlyphName = 'home' | 'routines' | 'history' | 'analytics';

// The tab icons, drawn here because each has two forms: an outline, and a solid
// one for the tab you are on. (Lucide icons are outlines only, and a filled
// clock or grid turns into a blob.) All are white in both forms.
function TabGlyph({ name, active, color, cut }: { name: TabGlyphName; active: boolean; color: string; cut: string }) {
  const line = { stroke: color, strokeWidth: 1.8, strokeLinejoin: 'round' as const, strokeLinecap: 'round' as const };
  const shape = active ? { fill: color, ...line } : { fill: 'none', ...line };
  return (
    <Svg width={TAB_ICON} height={TAB_ICON} viewBox="0 0 24 24">
      {name === 'home' && (
        // A house with the door cut out of it.
        <Path d="M3.5 10.4 12 3.5l8.5 6.9V20a.8.8 0 0 1-.8.8h-5.2v-6h-5v6H4.3a.8.8 0 0 1-.8-.8z" {...shape} />
      )}
      {name === 'routines' && (
        <>
          <Rect x={3.5} y={3.5} width={7} height={7} rx={1.6} {...shape} />
          <Rect x={13.5} y={3.5} width={7} height={7} rx={1.6} {...shape} />
          <Rect x={3.5} y={13.5} width={7} height={7} rx={1.6} {...shape} />
          <Rect x={13.5} y={13.5} width={7} height={7} rx={1.6} {...shape} />
        </>
      )}
      {name === 'history' && (
        <>
          <Circle cx={12} cy={12} r={8.6} {...shape} />
          <Path d="M12 7.4V12l3 1.8" fill="none" {...line} stroke={active ? cut : color} />
        </>
      )}
      {name === 'analytics' && (
        <>
          <Rect x={4} y={12.5} width={4} height={8} rx={1.2} {...shape} />
          <Rect x={10} y={3.5} width={4} height={17} rx={1.2} {...shape} />
          <Rect x={16} y={8.5} width={4} height={12} rx={1.2} {...shape} />
        </>
      )}
    </Svg>
  );
}

function NavButton({
  icon, label, active, onPress,
}: { icon: TabGlyphName; label: string; active: boolean; onPress: () => void }) {
  const { C } = useTheme();
  return (
    <TouchableOpacity
      style={styles.navItem}
      onPress={() => { if (!active) haptics.selection(); onPress(); }}
      activeOpacity={0.7}
      accessibilityRole="tab"
      accessibilityLabel={`${label} tab`}
      accessibilityState={{ selected: active }}
    >
      {/* Icons only: the word is the accessibility label. */}
      <TabGlyph name={icon} active={active} color={C.foreground} cut={C.background} />
    </TouchableOpacity>
  );
}

function PulsingDot({ color }: { color?: string }) {
  const { C } = useTheme();
  const scale = useSharedValue(1);
  const opacity = useSharedValue(0.4);

  useEffect(() => {
    scale.value = withRepeat(
      withSequence(
        withTiming(1.8, { duration: 800, easing: Easing.out(Easing.ease) }),
        withTiming(1, { duration: 400, easing: Easing.in(Easing.ease) }),
      ),
      -1,
    );
    opacity.value = withRepeat(
      withSequence(
        withTiming(0, { duration: 800, easing: Easing.out(Easing.ease) }),
        withTiming(0.4, { duration: 400, easing: Easing.in(Easing.ease) }),
      ),
      -1,
    );
  }, []);

  const pingStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  const dotColor = color || C.primary;

  return (
    <View style={styles.pulseDotWrap}>
      <View style={[styles.pulseDot, { backgroundColor: dotColor }]} />
      <Animated.View style={[styles.pulseDotPing, { backgroundColor: dotColor }, pingStyle]} />
    </View>
  );
}

interface BottomNavProps {
  onOpenModal?: () => void;
}

export function BottomNav({ onOpenModal }: BottomNavProps) {
  useRenderCost('nav');
  const router = useRouter();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const workout = useWorkout();
  const { C, mode } = useTheme();

  const isOnWorkout = pathname.includes('/workout/');
  const showMiniBar = workout.isActive && !isOnWorkout;

  // The tab under the finger lights up on the tap itself. The path only
  // changes once the new screen is up, which on a busy phone is a beat later,
  // and a bar that answers late reads as a missed tap. The switch starts on
  // the next frame, so the icon is drawn first.
  const onPath = (route: string) => {
    if (route === '/(app)') return pathname === '/' || pathname === '/(app)' || pathname === '/(app)/index';
    return pathname.includes(route.replace('/(app)/', ''));
  };
  const [tapped, setTapped] = useState<string | null>(null);
  // Let go once the path gets there, or moves on to a screen that is no tab.
  // Not on a tab passed on the way: after two quick taps the light would
  // jump back to the first one.
  useEffect(() => {
    setTapped((t) => (t && !onPath(t) && TAB_ROUTES.some(onPath) ? t : null));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onPath reads pathname
  }, [pathname]);
  // A tap that led nowhere (the tab already open) must not hold the light.
  useEffect(() => {
    if (!tapped) return;
    const t = setTimeout(() => setTapped(null), 2000);
    return () => clearTimeout(t);
  }, [tapped]);
  const navTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (navTimer.current) clearTimeout(navTimer.current); }, []);
  const goTab = (route: string) => {
    // Count this switch's renders from here (sent with `tab_switch`).
    resetRenderCosts();
    setTapped(route);
    // The screen too: a built tab slides in now, the library follows.
    const sliding = showTab(tabName(route));
    // The library's own switch is heavy (0.2 to 0.7 s of work on a phone) and
    // the slide stalls while it runs. So it starts when the slide is over. A
    // tab that is not built has no slide to wait for.
    // A second tap inside the wait replaces the first: the library never
    // does the switch to a tab that was only passed.
    if (navTimer.current) clearTimeout(navTimer.current);
    navTimer.current = null;
    if (sliding) {
      navTimer.current = setTimeout(() => {
        navTimer.current = null;
        router.navigate(route as any);
      }, TAB_NAV_WAIT_MS);
    } else {
      requestAnimationFrame(() => router.navigate(route as any));
    }
  };

  const isActive = (route: string) => (tapped ? tapped === route : onPath(route));

  // The marker on the bar's top edge slides to the tab you are on. Off a tab
  // (Profile, a pushed screen) it fades away; coming back after it is gone,
  // it fades in at the tab instead of sliding in from wherever it was. Coming
  // back while it is still fading out, it slides from where it is, so it
  // never jumps while visible.
  const activeSlot = isActive('/(app)') ? 0
    : isActive('/(app)/routines') ? 1
    : isActive('/(app)/history') ? 3
    : isActive('/(app)/analytics') ? 4
    : -1;
  const [barWidth, setBarWidth] = useState(0);
  const markerX = useSharedValue(0);
  const markerOpacity = useSharedValue(0);
  // With Reduce Motion on, the marker moves straight to its place.
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (!barWidth) return;
    const timing = { duration: TAB_SWITCH_MS, easing: Easing.out(Easing.cubic) };
    const to = (value: number) => (reduceMotion ? value : withTiming(value, timing));
    if (activeSlot < 0) {
      markerOpacity.value = to(0);
      return;
    }
    const slot = barWidth / SLOT_COUNT;
    const x = activeSlot * slot + (slot - MARKER_WIDTH) / 2;
    // Read on the JS thread, so mid-fade this can trail the UI thread by a
    // frame. At worst the marker snaps when it is nearly invisible.
    if (markerOpacity.value > 0) {
      markerX.value = to(x);
    } else {
      markerX.value = x;
    }
    markerOpacity.value = to(1);
  }, [activeSlot, barWidth, reduceMotion]);
  const markerStyle = useAnimatedStyle(() => ({
    opacity: markerOpacity.value,
    transform: [{ translateX: markerX.value }],
  }));

  // Three taps return to a minimized session (center button, mini-bar body,
  // Return chip). One handler so the event fires once with a source.
  const reopenWorkout = (source: 'center_button' | 'mini_bar' | 'return_button') => {
    track('workout_reopened', { source, elapsed_seconds: workout.elapsed, is_paused: workout.isPaused });
    router.push(`/workout/${workout.routineId}` as any);
  };

  // The dashboard guide's last stop lights this button (lib/spotlight). Not with
  // a workout open: the button goes back to it then, and the stop is skipped.
  const startTarget = useSpotlightTarget('start_button');
  const handleCenterPress = () => {
    if (!workout.isActive) {
      onOpenModal?.();
    } else if (isOnWorkout) {
      workout.togglePause();
    } else {
      reopenWorkout('center_button');
    }
  };

  const centerPaused = workout.isActive && workout.isPaused;

  const getCenterIcon = (): IconName => {
    if (!workout.isActive) return 'play';
    if (isOnWorkout) {
      return workout.isPaused ? 'play' : 'pause';
    }
    return 'play';
  };

  return (
    <>
      {/* Mini workout bar */}
      {showMiniBar && (
        <Animated.View
          entering={SlideInUp.duration(300).easing(Easing.out(Easing.cubic))}
          exiting={SlideOutDown.duration(200)}
          style={[
            styles.miniBar,
            {
              bottom: insets.bottom + NAV_HEIGHT + 8,
              backgroundColor: C.elevated,
              borderColor: workout.isPaused ? Colors.paused : C.primary,
              shadowColor: workout.isPaused ? Colors.paused : C.primary,
              shadowOffset: { width: 0, height: -2 },
              shadowOpacity: 0.25,
              shadowRadius: 10,
              elevation: 8,
            },
          ]}
        >
          <View style={styles.miniBarInner}>
            {/* Pause/Resume button */}
            <TouchableOpacity
              onPress={() => { haptics.selection(); workout.togglePause(); }}
              accessibilityRole="button"
              accessibilityLabel={workout.isPaused ? 'Resume workout' : 'Pause workout'}
              style={[
                styles.miniPauseBtn,
                {
                  backgroundColor: workout.isPaused
                    ? colorWithAlpha(Colors.paused, 0.15)
                    : C.primary,
                },
              ]}
            >
              <Icon
                name={workout.isPaused ? 'play' : 'pause'}
                size={12}
                color={workout.isPaused ? Colors.paused : C.primaryFg}
              />
            </TouchableOpacity>

            {/* Info — tap to navigate */}
            <TouchableOpacity
              onPress={() => reopenWorkout('mini_bar')}
              style={{ flex: 1, minWidth: 0 }}
              activeOpacity={0.8}
            >
              <Text style={[styles.miniBarName, { color: C.foreground }]} numberOfLines={1}>
                {workout.routineName}
              </Text>
              <View style={styles.miniBarMeta}>
                <Icon
                  name="clock"
                  size={9}
                  color={workout.isPaused ? Colors.paused : C.textMuted}
                />
                <Text style={[
                  styles.miniBarTime,
                  { color: workout.isPaused ? Colors.paused : C.textMuted },
                ]}>
                  {fmt(workout.elapsed)}
                </Text>
                {workout.isPaused && (
                  <Text style={[styles.pausedBadge, { color: Colors.paused }]}>PAUSED</Text>
                )}
                <Text style={[styles.miniBarDot, { color: C.textDim }]}>·</Text>
                <Text style={[styles.miniBarTime, { color: C.textMuted }]}>
                  {workout.exercises.flatMap(e => e.sets.filter(s => s.completed)).length} sets
                </Text>
              </View>
            </TouchableOpacity>

            {/* Return button */}
            <TouchableOpacity
              onPress={() => reopenWorkout('return_button')}
              style={[styles.returnBtn, { backgroundColor: C.accent }]}
            >
              <Text style={[styles.returnText, { color: C.primaryFg }]}>Return</Text>
              <Icon name="chevron-right" size={12} color={C.primaryFg} />
            </TouchableOpacity>
          </View>
        </Animated.View>
      )}

      {/* Bottom navigation */}
      {/* Frosted glass with a hard top edge: the page shows through, blurred
          and darkened, so the bar takes a little of its colour. Android has no
          cheap blur, so there the tint is close to solid. */}
      <BlurView
        pointerEvents="none"
        intensity={40}
        tint={mode === 'dark' ? 'dark' : 'light'}
        style={[styles.navFade, { height: NAV_HEIGHT + insets.bottom }]}
      >
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colorWithAlpha(C.background, Platform.OS === 'ios' ? 0.45 : 0.88) }]} />
      </BlurView>
      <View
        style={[
          styles.navBar,
          // The safe-area inset is added below the icon row, never taken from it.
          { height: NAV_HEIGHT + insets.bottom, paddingBottom: insets.bottom },
        ]}
        onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}
      >
        <NavButton icon="home" label="Dashboard" active={isActive('/(app)')} onPress={() => goTab('/(app)')} />
        <NavButton icon="routines" label="Routines" active={isActive('/(app)/routines')} onPress={() => goTab('/(app)/routines')} />

        {/* Center play button */}
        <View style={styles.centerBtnWrap}>
          {/* The disc itself is the target: it stands half out of its wrap. */}
          <TouchableOpacity
            ref={workout.isActive ? undefined : startTarget}
            onPress={handleCenterPress}
            style={[styles.playBtn, { borderColor: C.background, shadowColor: centerPaused ? Colors.paused : C.accent }]}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel={
              !workout.isActive ? 'Start workout'
              : workout.isPaused ? 'Resume workout'
              : isOnWorkout ? 'Pause workout' : 'Open active workout'
            }
          >
            {/* The app's main action: a disc in the accent colour that stands
                half out of the bar. Amber while a session is paused. */}
            <LinearGradient
              colors={centerPaused ? [Colors.paused, Colors.paused] : C.accentGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.playDisc}
            >
              <Icon name={getCenterIcon()} size={20} color={centerPaused ? '#1a1a1a' : C.accentFg} />
            </LinearGradient>
            {workout.isActive && !isOnWorkout && (
              <View style={[styles.activeDot, { borderColor: C.background, backgroundColor: '#ffffff' }]} />
            )}
          </TouchableOpacity>
        </View>

        <NavButton icon="history" label="History" active={isActive('/(app)/history')} onPress={() => goTab('/(app)/history')} />
        <NavButton icon="analytics" label="Analytics" active={isActive('/(app)/analytics')} onPress={() => goTab('/(app)/analytics')} />
      </View>
    </>
  );
}

// The tab bar: a full-width glass row of icons with no words. NAV_HEIGHT is the
// icon row; the safe-area inset is added below it.
const NAV_HEIGHT = 50;
const TAB_ICON = 24;

const styles = StyleSheet.create({
  navBar: {
    flexDirection: 'row',
    alignItems: 'center',
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
  },
  navFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 49,
  },
  // Sits on the bar's top border (-1 covers it) at the left edge; translateX
  // moves it to the active slot.
  tabMarker: {
    position: 'absolute',
    bottom: 6,
    left: 0,
    width: MARKER_WIDTH,
    height: 3,
    borderRadius: 1.5,
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    height: NAV_HEIGHT,
  },
  centerBtnWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 58 px, lifted so about half of it stands above the bar's top edge. The ring
  // in the screen colour cuts it out of the bar.
  playBtn: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 4,
    marginTop: -34,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playDisc: { width: 50, height: 50, borderRadius: 25, alignItems: 'center', justifyContent: 'center' },
  activeDot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  miniBar: {
    position: 'absolute',
    left: 12,
    right: 12,
    borderRadius: Radius.xxl,
    borderWidth: 1,
    overflow: 'hidden',
    zIndex: 55,
  },
  miniBarInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: Spacing.lg,
    paddingVertical: 12,
  },
  miniPauseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pulseDotWrap: {
    width: 10,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pulseDot: { width: 10, height: 10, borderRadius: 5, position: 'absolute' },
  pulseDotPing: { width: 10, height: 10, borderRadius: 5, position: 'absolute' },
  miniBarName: { fontSize: FontSize.xs, fontWeight: FontWeight.bold },
  miniBarMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  miniBarTime: { fontSize: 10, fontWeight: FontWeight.semibold, fontVariant: ['tabular-nums'] },
  miniBarDot: { fontSize: 10 },
  pausedBadge: { fontSize: 9, fontWeight: FontWeight.semibold, letterSpacing: 0.6 },
  returnBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radius.lg,
    flexShrink: 0,
  },
  returnText: { fontSize: 10, fontWeight: FontWeight.bold },
});
