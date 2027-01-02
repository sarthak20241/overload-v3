/**
 * The moving pictures of the widget guide. `clock` runs from 0 to 1 and starts
 * again; the list of steps beside the picture lights up from the same clock.
 * Only opacity and transforms move: anything else lays out the screens behind.
 */
import { useState } from 'react';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Defs, LinearGradient as SvgGradient, Path, Rect, Stop } from 'react-native-svg';
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useTheme } from '@/hooks/useTheme';
import type { ThemeName } from '@/lib/themeNames';
import type { GuideWay, WidgetKind } from '@/lib/widgetGuide';
import { pictureHeight, pictureRadius, WidgetPicture, type PictureData } from './WidgetPicture';
import { tr } from '@/lib/i18n';

/** A wallpaper for each theme, so the widget stands out on it. */
const WALL: Record<ThemeName, readonly [string, string, string]> = {
  dark: ['#6478a8', '#3a4874', '#1a2138'],
  light: ['#ffffff', '#b9cdf0', '#7f9fd8'],
  volt: ['#bfe3df', '#7fc9d2', '#2f6fd6'],
};

/** When each step of a way is the one to do, on the clock. */
export const STEP_AT: Record<GuideWay, number[]> = { icon: [0, 0.4], add: Platform.OS === 'android' ? [0, 0.28, 0.5] : [0, 0.3, 0.66] };
/** A still moment that says enough, for people who turned motion off. */
export const STILL_AT: Record<GuideWay, number> = { icon: 0.56, add: Platform.OS === 'android' ? 0.64 : 0.56 };

const at = (t: number, from: number, to: number) => {
  'worklet';
  return interpolate(t, [from, to], [0, 1], 'clamp');
};

// ── Screen 1 and 3: the top of a phone, with the widget on it. ───────────────

const PHONE = { width: 320, height: 400 };

export function PhoneTop({ width }: { width: number }) {
  const { theme } = useTheme();
  const wall = WALL[theme];
  // A black frame cannot be seen on the dark sky.
  const frame = theme === 'dark' ? '#454e66' : '#0b0d14';
  return (
    <Svg width={width} height={(width * PHONE.height) / PHONE.width} viewBox={`0 0 ${PHONE.width} ${PHONE.height}`}>
      <Defs>
        <SvgGradient id="wall" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={wall[0]} /><Stop offset="0.5" stopColor={wall[1]} />
          <Stop offset="0.72" stopColor={wall[2]} stopOpacity={0.8} /><Stop offset="1" stopColor={wall[2]} stopOpacity={0} />
        </SvgGradient>
        <SvgGradient id="edge" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0.5" stopColor={frame} /><Stop offset="0.95" stopColor={frame} stopOpacity={0} />
        </SvgGradient>
        <SvgGradient id="app" x1="0" y1="210" x2="0" y2="380" gradientUnits="userSpaceOnUse">
          <Stop offset="0" stopColor="#ffffff" stopOpacity={0.42} /><Stop offset="1" stopColor="#ffffff" stopOpacity={0.04} />
        </SvgGradient>
      </Defs>
      <Path d="M4 400 V50 A46 46 0 0 1 50 4 H270 A46 46 0 0 1 316 50 V400 Z" fill="url(#wall)" />
      <Path d="M4 400 V50 A46 46 0 0 1 50 4 H270 A46 46 0 0 1 316 50 V400" fill="none" stroke="url(#edge)" strokeWidth={7} />
      {/* The camera: an island on an iPhone, a round hole on Android. */}
      {Platform.OS === 'android'
        ? <Rect x={152} y={19} width={16} height={16} rx={8} fill="#0b0d14" />
        : <Rect x={122} y={18} width={76} height={22} rx={11} fill="#0b0d14" />}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <Rect key={i} x={30 + (i % 4) * 70} y={242 + Math.floor(i / 4) * 74} width={50} height={50} rx={14} fill="url(#app)" />
      ))}
    </Svg>
  );
}

// ── Screen 2: what to do, again and again. ───────────────────────────────────

// Fits a 375 px phone as it is: iOS blurs the text of a scaled picture.
const STAGE = { width: 322, height: 284 };

export function HowToScene({ way, kind, clock, data }: { way: GuideWay; kind: WidgetKind; clock: SharedValue<number>; data: PictureData }) {
  const { theme, C, mode } = useTheme();
  const [box, setBox] = useState({ width: 0, height: 0 });
  // A small phone with big text leaves less room: the whole picture gets smaller.
  const scale = Math.min(1, box.width / STAGE.width, box.height / STAGE.height);
  return (
    <View
      style={[styles.scene, { borderColor: C.borderSubtle }]}
      onLayout={(e) => setBox(e.nativeEvent.layout)}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <LinearGradient colors={WALL[theme]} start={{ x: 0.1, y: 0 }} end={{ x: 0.9, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[StyleSheet.absoluteFill, { backgroundColor: mode === 'light' ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.18)' }]} />
      {scale > 0 ? (
        <View style={[STAGE, { transform: [{ scale }] }]}>
          {way === 'icon' ? <IconWay clock={clock} data={data} /> : Platform.OS === 'android' ? <AndroidWay kind={kind} clock={clock} data={data} /> : <AddWay kind={kind} clock={clock} data={data} />}
        </View>
      ) : null}
    </View>
  );
}

function IconWay({ clock, data }: { clock: SharedValue<number>; data: PictureData }) {
  const { C, mode } = useTheme();
  const ink = mode === 'light' ? '#1c1c20' : '#ffffff';
  const gone = (t: number) => { 'worklet'; return 1 - at(t, 0.64, 0.7); };
  const icon = useAnimatedStyle(() => ({
    opacity: gone(clock.value) * at(clock.value, 0, 0.03),
    transform: [{ scale: interpolate(clock.value, [0.12, 0.17, 0.27, 0.32, 0.64, 0.7], [1, 0.9, 0.9, 1.06, 1.06, 1.3], 'clamp') }],
  }));
  const menu = useAnimatedStyle(() => ({
    opacity: at(clock.value, 0.28, 0.32) * gone(clock.value),
    transform: [{ scale: interpolate(clock.value, [0.28, 0.34, 0.36], [0.4, 1.03, 1], 'clamp') }],
  }));
  const pick = useAnimatedStyle(() => ({ opacity: at(clock.value, 0.53, 0.56) }));
  const finger = useAnimatedStyle(() => {
    const t = clock.value;
    const press = interpolate(t, [0.1, 0.14, 0.3, 0.34, 0.5, 0.53, 0.58, 0.61], [1, 0.8, 0.8, 1, 1, 0.8, 0.8, 1], 'clamp');
    return {
      opacity: at(t, 0.04, 0.09) * (1 - at(t, 0.61, 0.65)),
      transform: [
        { translateX: interpolate(t, [0.04, 0.1, 0.38, 0.49], [96, 62, 62, 170], 'clamp') },
        { translateY: interpolate(t, [0.04, 0.1, 0.38, 0.49], [116, 66, 66, 158], 'clamp') },
        { scale: press },
      ],
    };
  });
  return (
    <>
      <Animated.View style={[styles.icon, icon]}>
        <Image source={require('@/assets/icon.png')} style={styles.iconImage} />
      </Animated.View>
      <Animated.View style={[styles.menu, { backgroundColor: mode === 'light' ? 'rgba(255,255,255,0.96)' : 'rgba(36,37,44,0.96)' }, menu]}>
        <View style={styles.shapes}>
          <Shape kind="app" color={ink} />
          <Shape kind="small" color={ink} />
          <View>
            <Shape kind="wide" color={ink} />
            <Animated.View style={[StyleSheet.absoluteFill, styles.picked, { backgroundColor: C.accent }, pick]}>
              <Shape kind="wide" color={C.accentFg} />
            </Animated.View>
          </View>
          <View style={styles.off}><Shape kind="large" color={ink} /></View>
        </View>
        <View style={[styles.line, { backgroundColor: ink }]} />
        <Text allowFontScaling={false} style={[styles.menuText, { color: ink }]}>{tr('Edit Home Screen')}</Text>
      </Animated.View>
      <Landed kind="fuel" clock={clock} data={data} from={0.68} top={74} width={290} />
      <Animated.View style={[styles.finger, mode === 'light' && styles.fingerOnLight, finger]} />
    </>
  );
}

function AddWay({ kind, clock, data }: { kind: WidgetKind; clock: SharedValue<number>; data: PictureData }) {
  const { C, mode } = useTheme();
  const ink = mode === 'light' ? '#1c1c20' : '#ffffff';
  const paper = mode === 'light' ? 'rgba(255,255,255,0.96)' : 'rgba(36,37,44,0.96)';
  // The widget takes the first row's place; the icon stays, one row under it.
  const width = kind === 'today' ? 190 : 290;
  const top = kind === 'today' ? 14 : 42;
  const down = Math.max(40, top + pictureHeight(kind, width) + 14 - 158);
  const first = useAnimatedStyle(() => ({ opacity: at(clock.value, 0, 0.03) * (1 - at(clock.value, 0.64, 0.7)) }));
  const second = useAnimatedStyle(() => ({
    opacity: at(clock.value, 0, 0.03) * (1 - at(clock.value, 0.97, 1)),
    transform: [{ translateY: interpolate(clock.value, [0.64, 0.74], [0, down], 'clamp') }],
  }));
  const edit = useAnimatedStyle(() => ({ opacity: at(clock.value, 0.24, 0.28) * (1 - at(clock.value, 0.64, 0.7)) }));
  const list = useAnimatedStyle(() => ({
    opacity: at(clock.value, 0.46, 0.49) * (1 - at(clock.value, 0.64, 0.7)),
    transform: [{ scale: interpolate(clock.value, [0.46, 0.5], [0.5, 1], 'clamp') }],
  }));
  const finger = useAnimatedStyle(() => {
    const t = clock.value;
    const x = [0.04, 0.09, 0.3, 0.4, 0.5, 0.56];
    return {
      opacity: at(t, 0.04, 0.09) * (1 - at(t, 0.62, 0.66)),
      transform: [
        { translateX: interpolate(t, x, [190, 164, 164, 36, 36, 70], 'clamp') },
        { translateY: interpolate(t, x, [262, 226, 226, 16, 16, 72], 'clamp') },
        { scale: interpolate(t, [0.09, 0.12, 0.26, 0.3, 0.41, 0.43, 0.46, 0.56, 0.58, 0.61], [1, 0.8, 0.8, 1, 1, 0.8, 1, 1, 0.8, 1], 'clamp') },
      ],
    };
  });
  return (
    <>
      <Animated.View style={[styles.apps, { top: 78 }, first]}>
        {[0, 1, 2, 3].map((i) => <View key={i} style={styles.app} />)}
      </Animated.View>
      <Animated.View style={[styles.apps, { top: 158 }, second]}>
        <View style={styles.app} />
        <View style={styles.app} />
        <Image source={require('@/assets/icon.png')} style={styles.app} />
      </Animated.View>
      <Animated.View style={[styles.edit, { backgroundColor: paper }, edit]}>
        <Text allowFontScaling={false} style={[styles.menuText, { color: ink }]}>{tr('Edit')}</Text>
      </Animated.View>
      <Animated.View style={[styles.addList, { backgroundColor: paper }, list]}>
        <Text allowFontScaling={false} style={[styles.menuText, { color: ink, fontWeight: '700' }]}>{tr('Add Widget')}</Text>
        <View style={[styles.line, { backgroundColor: ink, marginVertical: 12 }]} />
        <Text allowFontScaling={false} style={[styles.menuText, { color: ink }]}>{tr('Customize')}</Text>
      </Animated.View>
      <Landed kind={kind} clock={clock} data={data} from={0.7} top={top} width={width} />
      <Animated.View style={[styles.finger, mode === 'light' && styles.fingerOnLight, finger]} />
    </>
  );
}

/** Android: hold an empty spot, Widgets, and drag ours out of the list. */
function AndroidWay({ kind, clock, data }: { kind: WidgetKind; clock: SharedValue<number>; data: PictureData }) {
  const { C, mode } = useTheme();
  const ink = mode === 'light' ? '#1c1c20' : '#ffffff';
  const paper = mode === 'light' ? 'rgba(255,255,255,0.97)' : 'rgba(36,37,44,0.97)';
  const width = kind === 'today' ? 190 : 290;
  const top = kind === 'today' ? 14 : 24;
  const small = kind === 'today' ? 84 : 150;
  const apps = useAnimatedStyle(() => ({ opacity: at(clock.value, 0, 0.03) * (1 - at(clock.value, 0.97, 1)) }));
  const menu = useAnimatedStyle(() => ({
    opacity: at(clock.value, 0.2, 0.23) * (1 - at(clock.value, 0.46, 0.49)),
    transform: [{ scale: interpolate(clock.value, [0.2, 0.25], [0.5, 1], 'clamp') }],
  }));
  const pick = useAnimatedStyle(() => ({ opacity: at(clock.value, 0.4, 0.43) }));
  const list = useAnimatedStyle(() => ({
    opacity: at(clock.value, 0.48, 0.5) * (1 - at(clock.value, 0.74, 0.78)),
    transform: [{ translateY: interpolate(clock.value, [0.48, 0.56, 0.74, 0.8], [190, 0, 0, 190], 'clamp') }],
  }));
  const finger = useAnimatedStyle(() => {
    const t = clock.value;
    const x = [0.04, 0.09, 0.26, 0.37, 0.48, 0.62, 0.7, 0.8];
    return {
      opacity: at(t, 0.04, 0.09) * (1 - at(t, 0.82, 0.86)),
      transform: [
        { translateX: interpolate(t, x, [170, 134, 134, 150, 150, 134, 134, 134], 'clamp') },
        { translateY: interpolate(t, x, [130, 92, 92, 124, 124, 196, 196, 70], 'clamp') },
        { scale: interpolate(t, [0.09, 0.12, 0.22, 0.26, 0.39, 0.41, 0.45, 0.62, 0.65, 0.8, 0.82], [1, 0.8, 0.8, 1, 1, 0.8, 1, 1, 0.8, 0.8, 1], 'clamp') },
      ],
    };
  });
  return (
    <>
      <Animated.View style={[styles.apps, { top: 206 }, apps]}>
        <View style={styles.app} />
        <View style={styles.app} />
        <Image source={require('@/assets/icon.png')} style={styles.app} />
        <View style={styles.app} />
      </Animated.View>
      <Animated.View style={[styles.androidMenu, { backgroundColor: paper }, menu]}>
        <Text allowFontScaling={false} style={[styles.menuText, styles.androidRow, { color: ink }]}>{tr('Wallpaper')}</Text>
        <View>
          <Animated.View style={[StyleSheet.absoluteFill, styles.picked, { backgroundColor: C.accent }, pick]} />
          <Text allowFontScaling={false} style={[styles.menuText, styles.androidRow, { color: ink }]}>{tr('Widgets')}</Text>
          <Animated.Text allowFontScaling={false} style={[styles.menuText, styles.androidRow, StyleSheet.absoluteFill, { color: C.accentFg }, pick]}>{tr('Widgets')}</Animated.Text>
        </View>
        <Text allowFontScaling={false} style={[styles.menuText, styles.androidRow, { color: ink }]}>{tr('Settings')}</Text>
      </Animated.View>
      <Animated.View style={[styles.sheet, { backgroundColor: paper }, list]}>
        <Text allowFontScaling={false} style={[styles.menuText, { color: ink, fontWeight: '700', marginBottom: 12 }]}>Overload</Text>
        <View style={{ alignSelf: 'center', borderRadius: pictureRadius(small) }}><WidgetPicture kind={kind} width={small} data={data} /></View>
      </Animated.View>
      <Landed kind={kind} clock={clock} data={data} from={0.76} top={top} width={width} />
      <Animated.View style={[styles.finger, mode === 'light' && styles.fingerOnLight, finger]} />
    </>
  );
}

/** The widget arrives. */
function Landed({ kind, clock, data, from, top, width }: {
  kind: WidgetKind; clock: SharedValue<number>; data: PictureData; from: number; top: number; width: number;
}) {
  const style = useAnimatedStyle(() => ({
    opacity: at(clock.value, from, from + 0.05) * (1 - at(clock.value, 0.97, 1)),
    transform: [{ scale: interpolate(clock.value, [from, from + 0.06, from + 0.09], [0.4, 1.03, 1], 'clamp') }],
  }));
  return (
    <Animated.View style={[styles.landed, { top, left: (STAGE.width - width) / 2, borderRadius: pictureRadius(width) }, style]}>
      <WidgetPicture kind={kind} width={width} data={data} />
    </Animated.View>
  );
}

/** The little shapes iOS shows over a held icon. */
function Shape({ kind, color }: { kind: 'app' | 'small' | 'wide' | 'large'; color: string }) {
  const wide = kind === 'wide';
  const stroke = { stroke: color, strokeWidth: 2.2, fill: 'none' } as const;
  return (
    <View style={[styles.shape, wide && styles.shapeWide]}>
      <Svg width={wide ? 38 : 27} height={27}>
        {kind === 'app' ? (
          <>
            <Rect x={2} y={2} width={9.5} height={9.5} rx={2.6} stroke={color} strokeWidth={2.2} fill={color} />
            <Rect x={15.5} y={2} width={9.5} height={9.5} rx={2.6} {...stroke} />
            <Rect x={2} y={15.5} width={9.5} height={9.5} rx={2.6} {...stroke} />
            <Rect x={15.5} y={15.5} width={9.5} height={9.5} rx={2.6} {...stroke} />
          </>
        ) : (
          <>
            <Rect x={2} y={2} width={wide ? 34 : 23} height={23} rx={5} {...stroke} />
            <Rect x={6.5} y={6.5} width={5} height={5} rx={1.5} fill={color} />
            <Path d={`M7 19.5 H${wide ? 31 : 20}${kind === 'large' ? ' M7 15 H20' : ''}`} {...stroke} strokeLinecap="round" />
          </>
        )}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  scene: { flex: 1, maxHeight: 324, borderRadius: 34, borderCurve: 'continuous', overflow: 'hidden', alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  icon: { position: 'absolute', left: 22, top: 26, width: 84, height: 84, borderRadius: 20, borderCurve: 'continuous', boxShadow: '0 10px 24px rgba(0,0,0,0.35)' },
  iconImage: { width: 84, height: 84, borderRadius: 20 },
  menu: { position: 'absolute', left: 22, top: 126, width: 278, borderRadius: 28, borderCurve: 'continuous', paddingHorizontal: 14, paddingVertical: 14, transformOrigin: 'top left', boxShadow: '0 16px 36px rgba(0,0,0,0.32)' },
  shapes: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  shape: { width: 52, height: 50, alignItems: 'center', justifyContent: 'center' },
  shapeWide: { width: 70 },
  picked: { borderRadius: 16, borderCurve: 'continuous' },
  off: { opacity: 0.35 },
  line: { height: StyleSheet.hairlineWidth, opacity: 0.25, marginTop: 10, marginBottom: 13 },
  menuText: { fontSize: 16, fontWeight: '500', marginLeft: 6 },
  apps: { position: 'absolute', left: 20, flexDirection: 'row', gap: 16 },
  app: { width: 58, height: 58, borderRadius: 15, borderCurve: 'continuous', backgroundColor: 'rgba(255,255,255,0.34)' },
  edit: { position: 'absolute', left: 22, top: 20, height: 38, borderRadius: 19, paddingHorizontal: 14, justifyContent: 'center' },
  addList: { position: 'absolute', left: 22, top: 66, width: 184, borderRadius: 24, borderCurve: 'continuous', padding: 16, transformOrigin: 'top left', boxShadow: '0 16px 36px rgba(0,0,0,0.32)' },
  androidMenu: { position: 'absolute', left: 92, top: 70, width: 176, borderRadius: 24, padding: 8, boxShadow: '0 16px 36px rgba(0,0,0,0.32)' },
  androidRow: { paddingVertical: 11, paddingHorizontal: 12 },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: -40, height: 226, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20 },
  landed: { position: 'absolute', borderCurve: 'continuous', boxShadow: '0 20px 40px rgba(0,0,0,0.35)' },
  fingerOnLight: { backgroundColor: 'rgba(22,32,64,0.26)' },
  finger: { position: 'absolute', left: 0, top: 0, width: 54, height: 54, borderRadius: 27, backgroundColor: 'rgba(255,255,255,0.55)', borderWidth: 2.5, borderColor: '#ffffff', boxShadow: '0 4px 16px rgba(0,0,0,0.35)' },
});
