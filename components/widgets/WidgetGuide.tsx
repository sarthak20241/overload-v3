/**
 * The full-screen guide that puts Overload on the Home Screen (lib/widgetGuide has
 * the when and the words). Three screens: the widget with the person's own numbers,
 * the two small steps in a moving picture, and a cheer when they come back with the
 * widget in place. All of it in the theme they picked. Mounted once in
 * app/(app)/_layout.tsx; draws nothing until it is opened.
 */
import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing, FadeIn, FadeOut, interpolate, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withRepeat, withSpring, withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { HeroWash } from '@/components/ui/HeroWash';
import { Icon } from '@/components/ui/Icon';
import { Portal } from '@/components/ui/Portal';
import { PressableScale } from '@/components/ui/PressableScale';
import { FontFamily, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import { track } from '@/lib/analytics';
import { glanceAvailable, homeWidgets, widgetFuel, widgetQuick } from '@/lib/glance';
import { haptics } from '@/lib/haptics';
import { localIso } from '@/lib/widgetData';
import { added, firstWay, foodWidgetCame, guideFits, howTo, iosMajor, pitch, type GuideWay } from '@/lib/widgetGuide';
import { setWidgetGuideOpener, type GuideSource } from '@/lib/widgetGuideHost';
import { HowToScene, PhoneTop, STEP_AT, STILL_AT } from './GuideScene';
import { pictureRadius, WidgetPicture, type PictureData } from './WidgetPicture';

/** Over a screen's guide (90), under the sign-up film (100). */
const GUIDE_LAYER = 95;
/** iOS can take a moment to list a widget that was just added. */
const LOOK_AGAIN_MS = [0, 900, 2500];
const LOOP_MS: Record<GuideWay, number> = { icon: 6200, add: 8600 };
const ios = iosMajor(Platform.Version);

function pictureData(): PictureData {
  const fuel = widgetFuel();
  const today = localIso(new Date());
  const quick = widgetQuick();
  const goal = fuel?.goals[today] ?? null;
  return {
    goal,
    eaten: !goal ? null : fuel?.day === today ? fuel.eaten : { kcal: 0, protein: 0, carb: 0, fat: 0 },
    mic: !!quick?.mic,
    camera: !!quick?.camera,
  };
}

interface Open { source: GuideSource; data: PictureData }

export function WidgetGuideHost() {
  return glanceAvailable() ? <Host /> : null;
}

function Host() {
  const pathname = usePathname();
  const path = useRef(pathname);
  path.current = pathname;
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => setWidgetGuideOpener((source) => {
    if (source === 'food_log' && (!guideFits(path.current) || AppState.currentState !== 'active' || Keyboard.isVisible())) return false;
    setOpen({ source, data: pictureData() });
    return true;
  }), []);
  return <Portal layer={GUIDE_LAYER}>{open ? <Guide {...open} onClose={() => setOpen(null)} /> : null}</Portal>;
}

type Page = 'pitch' | 'how' | 'added';

function Guide({ source, data, onClose }: Open & { onClose: () => void }) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState<Page>('pitch');
  const [way, setWay] = useState<GuideWay>(() => firstWay(ios));
  const note = (step: string) => track('widget_guide', { step, source, way, ios });
  useEffect(() => { note('shown'); }, []);

  // What was there before. Null until iOS answers: then nothing counts as new.
  const before = useRef<string[] | null>(null);
  useEffect(() => { void homeWidgets().then((w) => { before.current = w; }); }, []);

  // They went to the Home Screen and came back: is the widget there?
  const over = useRef(false);
  useEffect(() => () => { over.current = true; }, []);
  const look = async () => {
    const now = await homeWidgets();
    if (over.current || !foodWidgetCame(before.current, now)) return false;
    over.current = true;
    note('added');
    haptics.success();
    setPage('added');
    return true;
  };
  const looker = useRef(look);
  looker.current = look;
  useEffect(() => {
    if (page !== 'how') return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') for (const ms of LOOK_AGAIN_MS) timers.push(setTimeout(() => void looker.current(), ms));
    });
    return () => { sub.remove(); timers.forEach(clearTimeout); };
  }, [page]);

  const close = (step: string) => { note(step); onClose(); };
  const pad = { paddingTop: insets.top + Spacing.lg, paddingBottom: Math.max(insets.bottom, Spacing.lg) };

  return (
    <Animated.View
      entering={FadeIn.duration(240)} exiting={FadeOut.duration(180)}
      style={[StyleSheet.absoluteFill, { backgroundColor: C.heroWash[0] }]}
      accessibilityViewIsModal
    >
      <HeroWash />
      <Animated.View key={page} entering={FadeIn.duration(260)} style={[styles.page, pad]}>
        {page === 'pitch' ? (
          <>
            <Hero data={data} />
            <Words {...pitch({ mic: data.mic, ios })} />
            <Main label="Show me how" onPress={() => { note('how'); setPage('how'); }} />
            <Quiet label="Not now" onPress={() => close('not_now')} />
          </>
        ) : page === 'how' ? (
          <How
            way={way} data={data}
            onDone={() => void look().then((there) => { if (!there) close('done'); })}
            other={ios >= 18 ? (way === 'icon' ? 'I want to keep the icon too' : 'Show me the short way') : null}
            onOther={() => { note('other_way'); setWay(way === 'icon' ? 'add' : 'icon'); }}
          />
        ) : (
          <>
            <Hero data={data} done />
            <Words {...added(data.mic)} />
            <Main label="Got it" onPress={onClose} />
          </>
        )}
      </Animated.View>
    </Animated.View>
  );
}

/** The widget on a phone; it drops in and comes to rest. */
function Hero({ data, done = false }: { data: PictureData; done?: boolean }) {
  const { C } = useTheme();
  const { width } = useWindowDimensions();
  const still = useReducedMotion();
  const [height, setHeight] = useState(0);
  // A short phone with big text: the picture gets smaller, the words do not.
  const wide = Math.min(width - 48, 380, height / 1.1);
  const drop = useSharedValue(still ? 1 : 0);
  const tick = useSharedValue(still ? 1 : 0);
  useEffect(() => {
    drop.value = withDelay(180, withSpring(1, { damping: 15, stiffness: 120 }));
    tick.value = withDelay(520, withSpring(1, { damping: 11, stiffness: 170 }));
  }, [drop, tick]);
  const widget = useAnimatedStyle(() => ({
    opacity: interpolate(drop.value, [0, 0.5], [0, 1], 'clamp'),
    transform: [{ translateY: interpolate(drop.value, [0, 1], [-34, 0]) }, { scale: interpolate(drop.value, [0, 1], [1.07, 1]) }],
  }));
  const check = useAnimatedStyle(() => ({ opacity: Math.min(1, tick.value), transform: [{ scale: tick.value }] }));
  return (
    <View style={styles.hero} onLayout={(e) => setHeight(e.nativeEvent.layout.height)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {wide > 0 ? (
        <View style={{ width: wide, height: wide * 1.1, alignItems: 'center' }}>
          <PhoneTop width={wide * 0.88} />
          <Animated.View style={[styles.widget, { top: wide * 0.16, borderRadius: pictureRadius(wide) }, widget]}>
            <WidgetPicture width={wide} data={data} />
          </Animated.View>
          {done ? (
            <Animated.View style={[styles.check, { top: wide * 0.63 - 10, backgroundColor: C.accent, borderColor: C.heroWash[0] }, check]}>
              <Icon name="check" size={28} color={C.accentFg} />
            </Animated.View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function How({ way, data, onDone, other, onOther }: {
  way: GuideWay; data: PictureData; onDone: () => void; other: string | null; onOther: () => void;
}) {
  const { C } = useTheme();
  const still = useReducedMotion();
  const clock = useSharedValue(0);
  useEffect(() => {
    clock.value = 0;
    clock.value = still ? STILL_AT[way] : withRepeat(withTiming(1, { duration: LOOP_MS[way], easing: Easing.linear }), -1);
  }, [clock, still, way]);
  const { title, steps } = howTo(way, ios);
  return (
    <>
      <View style={styles.sceneBox}><HowToScene key={way} way={way} clock={clock} data={data} /></View>
      <Text maxFontSizeMultiplier={1.3} accessibilityRole="header" style={[styles.title, styles.howTitle, { color: C.foreground }]}>{title}</Text>
      {steps.map((text, i) => (
        <Step key={text} n={i + 1} text={text} clock={clock} from={STEP_AT[way][i]} to={STEP_AT[way][i + 1] ?? 1.1} />
      ))}
      <Text maxFontSizeMultiplier={1.3} style={[styles.wait, { color: C.textSecondary }]}>Try it on your Home Screen. I’ll wait here.</Text>
      <Main label="Done" quiet onPress={onDone} />
      {other ? <Quiet label={other} onPress={onOther} /> : null}
    </>
  );
}

/** A step lights up while the picture shows it. */
function Step({ n, text, clock, from, to }: { n: number; text: string; clock: SharedValue<number>; from: number; to: number }) {
  const { C } = useTheme();
  const on = (t: number) => {
    'worklet';
    return interpolate(t, [from - 0.03, from + 0.01, to - 0.03, to + 0.01], [0, 1, 1, 0], 'clamp');
  };
  const lit = useAnimatedStyle(() => ({ opacity: on(clock.value) }));
  const row = useAnimatedStyle(() => ({ opacity: 0.62 + 0.38 * on(clock.value) }));
  return (
    <Animated.View style={[styles.step, row]} accessible accessibilityLabel={`Step ${n}. ${text}`}>
      <View style={[styles.dot, { backgroundColor: C.washFill }]}>
        <Text allowFontScaling={false} style={[styles.dotText, { color: C.foreground }]}>{n}</Text>
        <Animated.View style={[StyleSheet.absoluteFill, styles.dotLit, { backgroundColor: C.accent }, lit]}>
          <Text allowFontScaling={false} style={[styles.dotText, { color: C.accentFg }]}>{n}</Text>
        </Animated.View>
      </View>
      <Text maxFontSizeMultiplier={1.3} style={[styles.stepText, { color: C.foreground }]}>{text}</Text>
    </Animated.View>
  );
}

function Words({ title, body }: { title: string; body: string }) {
  const { C } = useTheme();
  return (
    <View style={styles.words}>
      <Text maxFontSizeMultiplier={1.3} accessibilityRole="header" style={[styles.title, { color: C.foreground }]}>{title}</Text>
      <Text maxFontSizeMultiplier={1.4} style={[styles.body, { color: C.textSecondary }]}>{body}</Text>
    </View>
  );
}

function Main({ label, onPress, quiet = false }: { label: string; onPress: () => void; quiet?: boolean }) {
  const { C } = useTheme();
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" style={[styles.main, { backgroundColor: quiet ? C.washFill : C.accent }]}>
      <Text maxFontSizeMultiplier={1.3} style={[styles.mainText, { color: quiet ? C.foreground : C.accentFg }]}>{label}</Text>
    </PressableScale>
  );
}

function Quiet({ label, onPress }: { label: string; onPress: () => void }) {
  const { C } = useTheme();
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" style={styles.quiet}>
      <Text maxFontSizeMultiplier={1.3} style={[styles.quietText, { color: C.textSecondary }]}>{label}</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: Spacing.xxl },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  widget: { position: 'absolute', borderCurve: 'continuous', boxShadow: '0 22px 44px rgba(0,0,0,0.38)' },
  check: { position: 'absolute', width: 64, height: 64, borderRadius: 32, borderWidth: 5, alignItems: 'center', justifyContent: 'center' },
  words: { gap: 10, marginBottom: Spacing.xxl },
  title: { fontFamily: FontFamily.display, fontSize: 30, lineHeight: 35, letterSpacing: -0.5 },
  body: { fontSize: 17, lineHeight: 24 },
  sceneBox: { flex: 1, justifyContent: 'center', marginBottom: Spacing.xl },
  howTitle: { fontSize: 25, lineHeight: 30, marginBottom: Spacing.lg },
  step: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: Spacing.md },
  dot: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  dotLit: { alignItems: 'center', justifyContent: 'center' },
  dotText: { fontFamily: FontFamily.display, fontSize: 16 },
  stepText: { flex: 1, fontSize: 17, lineHeight: 22, fontWeight: '500' },
  wait: { fontSize: 15, lineHeight: 20, textAlign: 'center', marginTop: Spacing.sm, marginBottom: Spacing.lg },
  main: { minHeight: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.xl, paddingVertical: Spacing.md },
  mainText: { fontSize: 17, fontWeight: '600' },
  quiet: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  quietText: { fontSize: 15, fontWeight: '500' },
});
