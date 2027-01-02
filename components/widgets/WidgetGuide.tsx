/**
 * The full-screen guide that puts Overload on the Home Screen (lib/widgetGuide has
 * the when and the words). Three screens: our three widgets with the person's own
 * numbers, the small steps in a moving picture, and a cheer when they come back with
 * the widget in place. On Android the first screen's button asks the Home Screen to add
 * it, and the steps are there for a Home Screen that cannot. All of it in the theme they picked. Mounted once in
 * app/(app)/_layout.tsx; draws nothing until it is opened.
 */
import { useSpotlightShowing } from '@/components/spotlight/SpotlightProvider';
import { useBodyPause } from '@/hooks/useBodyPause';
import { useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, Platform, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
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
import { canPinWidget, glanceAvailable, homeWidgets, pinWidget, widgetFuel, widgetQuick, widgetTraining } from '@/lib/glance';
import { haptics } from '@/lib/haptics';
import { hologramGlow } from '@/lib/bodyHologram';
import { localIso } from '@/lib/widgetData';
import {
  added, firstKind, firstWay, guideFits, homeKinds, howTo, phoneOf, pitch, TAB, WIDGET_KINDS, widgetCame, type GuideWay, type WidgetKind,
} from '@/lib/widgetGuide';
import { checkReminder, dropReminder, remindLater, setWidgetGuideOpener, type GuideSource } from '@/lib/widgetGuideHost';
import { HowToScene, PhoneTop, STEP_AT, STILL_AT } from './GuideScene';
import { pictureHeight, pictureRadius, WidgetPicture, type PictureData } from './WidgetPicture';
import { tr } from '@/lib/i18n';

/** Over a screen's guide (90), under the sign-up film (100). */
const GUIDE_LAYER = 95;
/** The phone can take a moment to list a widget that was just added. */
const LOOK_AGAIN_MS = [0, 900, 2500];
const LOOP_MS: Record<GuideWay, number> = { icon: 6200, add: 8600 };
const phone = phoneOf(Platform.OS, Platform.Version);
/** A Home Screen that asks does so at once. One that cannot shows nothing. */
const PIN_SILENT_MS = 2000;

/** For someone with no session planned yet. */
const EXAMPLE = {
  title: tr('Push'), lead: tr('Day 1'), line: '6 exercises · 18 sets',
  glow: hologramGlow(['Chest', 'Chest', 'Chest', 'Shoulders', 'Shoulders', 'Triceps']),
};

function pictureData(): PictureData {
  const training = widgetTraining();
  const fuel = widgetFuel();
  const today = localIso(new Date());
  const quick = widgetQuick();
  const goal = fuel?.goals[today] ?? null;
  return {
    goal,
    eaten: !goal ? null : fuel?.day === today ? fuel.eaten : { kcal: 0, protein: 0, carb: 0, fat: 0 },
    mic: !!quick?.mic,
    camera: !!quick?.camera,
    session: training?.sessions.find((s) => s.kind === 'planned') ?? EXAMPLE,
    figure: training?.figure ?? 'm',
  };
}

interface Open { source: GuideSource; data: PictureData; has: WidgetKind[] }

export function WidgetGuideHost() {
  return glanceAvailable() ? <Host /> : null;
}

function Host() {
  const pathname = usePathname();
  const path = useRef(pathname);
  path.current = pathname;
  const [open, setOpen] = useState<Open | null>(null);
  // The widgets on the Home Screen change only while the app is away.
  const has = useRef<WidgetKind[]>([]);
  useEffect(() => {
    const read = () => {
      void homeWidgets().then((w) => { has.current = homeKinds(w); });
      void checkReminder();
    };
    read();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') read(); });
    return () => sub.remove();
  }, []);
  // Never over a spotlight guide: each of those shows once only.
  const tourShowing = useSpotlightShowing();
  useEffect(() => setWidgetGuideOpener((source) => {
    if (source !== 'profile' && (!guideFits(path.current) || AppState.currentState !== 'active' || Keyboard.isVisible() || tourShowing())) return false;
    setOpen({ source, data: pictureData(), has: has.current });
    if (source === 'reminder') void dropReminder();
    return true;
  }), [tourShowing]);
  useBodyPause(!!open);
  return <Portal layer={GUIDE_LAYER}>{open ? <Guide {...open} onClose={() => setOpen(null)} /> : null}</Portal>;
}

type Page = 'pitch' | 'how' | 'added';

function Guide({ source, data, has, onClose }: Open & { onClose: () => void }) {
  const { C } = useTheme();
  const insets = useSafeAreaInsets();
  const [page, setPage] = useState<Page>('pitch');
  const [kind, setKind] = useState<WidgetKind>(() => firstKind(has));
  const [way, setWay] = useState<GuideWay>(() => firstWay(phone, kind));
  const note = (step: string, widget = kind) => track('widget_guide', { step, source, way, os: phone.os, os_version: phone.version, ...(phone.os === 'ios' && { ios: phone.version }), widget });
  const pick = (next: WidgetKind) => { haptics.selection(); setKind(next); setWay(firstWay(phone, next)); };
  useEffect(() => { note('shown'); }, []);

  // What was there before. Null until the phone answers: then nothing counts as new.
  const before = useRef<string[] | null>(null);
  useEffect(() => { void homeWidgets().then((w) => { before.current = w; }); }, []);

  // They went to the Home Screen and came back: is the widget there?
  const over = useRef(false);
  useEffect(() => () => { over.current = true; }, []);
  const look = async () => {
    const now = await homeWidgets();
    const came = widgetCame(before.current, now);
    if (over.current || !came) return false;
    over.current = true;
    note('added', came);
    setKind(came);
    haptics.success();
    setPage('added');
    return true;
  };
  const looker = useRef(look);
  looker.current = look;
  useEffect(() => {
    if (page === 'added') return;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') for (const ms of LOOK_AGAIN_MS) timers.push(setTimeout(() => void looker.current(), ms));
    });
    return () => { sub.remove(); timers.forEach(clearTimeout); };
  }, [page]);

  // Android: ask the Home Screen to add it. 'tried': it did not come, so the steps are there too.
  const [pin, setPin] = useState<'no' | 'yes' | 'tried'>('no');
  useEffect(() => { void canPinWidget().then((can) => { if (can) setPin('yes'); }); }, []);
  const add = async () => {
    note('pin');
    const asked = await pinWidget(kind);
    setTimeout(() => { if (!over.current) setPin('tried'); }, asked ? PIN_SILENT_MS : 0);
  };

  const close = (step: string) => { note(step); onClose(); };
  const back = useRef(() => {});
  back.current = () => (page === 'how' ? setPage('pitch') : page === 'added' ? onClose() : close('not_now'));
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { back.current(); return true; });
    return () => sub.remove();
  }, []);
  const how = () => { note('how'); setPage('how'); };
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
            <Tabs kind={kind} has={has} onPick={pick} />
            <Hero kind={kind} data={data} />
            <Words {...pitch(kind, { mic: data.mic, phone })} />
            {pin !== 'no' ? <Main label={tr('Add to my Home Screen')} onPress={() => void add()} /> : null}
            {pin === 'no' ? <Main label={tr('Show me how')} onPress={how} /> : pin === 'tried' ? <Quiet label={tr('Show me the steps')} onPress={how} /> : null}
            {source === 'food_log'
              ? <Quiet label={tr('Remind me later')} onPress={() => { void remindLater(); close('later'); }} />
              : <Quiet label={tr('Not now')} onPress={() => close('not_now')} />}
          </>
        ) : page === 'how' ? (
          <How
            way={way} kind={kind} data={data}
            onDone={() => void look().then((there) => { if (!there) close('done'); })}
            other={firstWay(phone, kind) === 'icon' ? (way === 'icon' ? tr('I want to keep the icon too') : tr('Show me the short way')) : null}
            onOther={() => { note('other_way'); setWay(way === 'icon' ? 'add' : 'icon'); }}
          />
        ) : (
          <>
            <Hero kind={kind} data={data} done />
            <Words {...added(kind, data.mic)} />
            <Main label={tr('Got it')} onPress={onClose} />
          </>
        )}
      </Animated.View>
    </Animated.View>
  );
}

/** One tab for each widget. A check: it is on their Home Screen. */
function Tabs({ kind, has, onPick }: { kind: WidgetKind; has: WidgetKind[]; onPick: (kind: WidgetKind) => void }) {
  const { C } = useTheme();
  return (
    <View style={styles.tabs} accessibilityRole="tablist">
      {WIDGET_KINDS.map((k) => {
        const on = k === kind;
        const color = on ? C.foreground : C.textSecondary;
        return (
          <PressableScale
            key={k} onPress={() => { if (!on) onPick(k); }} hitSlop={4}
            accessibilityRole="tab" accessibilityState={{ selected: on }}
            accessibilityLabel={has.includes(k) ? tr('{x}, on your Home Screen', { x: TAB[k] }) : TAB[k]}
            style={[styles.tab, on && { backgroundColor: C.washFill }]}
          >
            {has.includes(k) ? <Icon name="check" size={14} color={color} /> : null}
            <Text maxFontSizeMultiplier={1.15} numberOfLines={1} style={[styles.tabText, { color }]}>{TAB[k]}</Text>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** The widget on a phone. */
function Hero({ kind, data, done = false }: { kind: WidgetKind; data: PictureData; done?: boolean }) {
  const { width } = useWindowDimensions();
  const [height, setHeight] = useState(0);
  // A short phone with big text: the picture gets smaller, the words do not.
  const wide = Math.min(width - 48, 380, height / 1.1);
  return (
    <View style={styles.hero} onLayout={(e) => setHeight(e.nativeEvent.layout.height)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {wide > 0 ? (
        <View style={{ width: wide, height: wide * 1.1, alignItems: 'center' }}>
          <PhoneTop width={wide * 0.88} />
          <Dropped key={kind} kind={kind} data={data} wide={wide} done={done} />
        </View>
      ) : null}
    </View>
  );
}

/** It drops in and comes to rest. */
function Dropped({ kind, data, wide, done }: { kind: WidgetKind; data: PictureData; wide: number; done: boolean }) {
  const { C } = useTheme();
  const still = useReducedMotion();
  // The big one must leave the edge of the phone in sight.
  const size = kind === 'today' ? wide * 0.8 : wide;
  const top = wide * (kind === 'today' ? 0.17 : 0.16);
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
    <>
      <Animated.View style={[styles.widget, { top, borderRadius: pictureRadius(size) }, widget]}>
        <WidgetPicture kind={kind} width={size} data={data} />
      </Animated.View>
      {done ? (
        <Animated.View
          style={[styles.check, { top: Math.min(top + pictureHeight(kind, size) - 10, wide * 1.1 - 50), backgroundColor: C.accent, borderColor: C.heroWash[0] }, check]}
        >
          <Icon name="check" size={28} color={C.accentFg} />
        </Animated.View>
      ) : null}
    </>
  );
}

function How({ way, kind, data, onDone, other, onOther }: {
  way: GuideWay; kind: WidgetKind; data: PictureData; onDone: () => void; other: string | null; onOther: () => void;
}) {
  const { C } = useTheme();
  const still = useReducedMotion();
  const clock = useSharedValue(0);
  useEffect(() => {
    clock.value = 0;
    clock.value = still ? STILL_AT[way] : withRepeat(withTiming(1, { duration: LOOP_MS[way], easing: Easing.linear }), -1);
  }, [clock, still, way]);
  const { title, steps } = howTo(way, phone, kind);
  return (
    <>
      <View style={styles.sceneBox}><HowToScene key={way} way={way} kind={kind} clock={clock} data={data} /></View>
      <Text maxFontSizeMultiplier={1.3} accessibilityRole="header" style={[styles.title, styles.howTitle, { color: C.foreground }]}>{title}</Text>
      {steps.map((text, i) => (
        <Step key={text} n={i + 1} text={text} clock={clock} from={STEP_AT[way][i]} to={STEP_AT[way][i + 1] ?? 1.1} />
      ))}
      <Text maxFontSizeMultiplier={1.3} style={[styles.wait, { color: C.textSecondary }]}>{tr('Try it on your Home Screen. I’ll wait here.')}</Text>
      <Main label={tr('Done')} quiet onPress={onDone} />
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
    <Animated.View style={[styles.step, row]} accessible accessibilityLabel={tr('Step {n}. {text}', { n, text })}>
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
  tabs: { flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: Spacing.lg },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 40, borderRadius: 20, paddingHorizontal: Spacing.lg },
  tabText: { fontSize: 15, fontWeight: '600' },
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
