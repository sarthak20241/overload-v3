/**
 * A picture of the wide food widget (targets/widget FuelMedium), drawn in the app
 * for the widget guide: the person's own numbers, in the theme they picked. It is a
 * picture: nothing in it can be tapped, and its text does not grow.
 */
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';
import { Icon } from '@/components/ui/Icon';
import { FontFamily } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { ThemeName } from '@/lib/themeNames';
import type { WidgetMacros } from '@/lib/widgetData';

// Where targets/widget/Theme.swift differs from the app's own palette.
const OWN: Record<ThemeName, { foot: string; track: string; edge: string; kcal?: string }> = {
  dark: { foot: '#232838', track: 'rgba(255,255,255,0.11)', edge: 'rgba(255,255,255,0.16)' },
  light: { foot: '#f6e4d8', track: 'rgba(0,0,0,0.08)', edge: 'rgba(0,0,0,0.06)' },
  volt: { foot: '#1a1270', track: 'rgba(255,255,255,0.16)', edge: 'rgba(255,255,255,0.14)', kcal: '#b4a9ff' },
};

/** The size of the real widget. Every part is drawn at its own size for `width`: a scaled view gives blurry text. */
const REAL = { width: 349, height: 164 };
export const pictureRadius = (width: number) => (width * 26) / REAL.width;

export interface PictureData {
  eaten: WidgetMacros | null;
  goal: WidgetMacros | null;
  mic: boolean;
  camera: boolean;
}

export function WidgetPicture({ width, data }: { width: number; data: PictureData }) {
  const { C, theme } = useTheme();
  const own = OWN[theme];
  const kcal = own.kcal ?? C.macro.calories;
  const { eaten, goal } = data;
  const left = eaten && goal ? Math.round(goal.kcal - eaten.kcal) : null;
  const part = eaten && goal && goal.kcal > 0 ? Math.min(1, eaten.kcal / goal.kcal) : 0;
  const k = width / REAL.width;
  const styles = useMemo(() => sized(k), [k]);
  const ring = { cx: 29 * k, cy: 29 * k, r: 24.5 * k, strokeWidth: 7 * k, fill: 'none' };
  const round = 2 * Math.PI * ring.r;

  return (
    <View style={styles.card}>
      <LinearGradient colors={[C.heroWash[0], C.heroWash[1], own.foot]} style={[StyleSheet.absoluteFill, styles.sky, { borderColor: own.edge }]} />
      <View style={styles.head}>
        <View>
          <Svg width={58 * k} height={58 * k}>
            <Circle {...ring} stroke={own.track} />
            {part > 0 ? (
              <Circle
                {...ring} stroke={kcal} strokeLinecap="round"
                strokeDasharray={`${round * part} ${round}`} transform={`rotate(-90 ${ring.cx} ${ring.cy})`}
              />
            ) : null}
          </Svg>
          <View style={[StyleSheet.absoluteFill, styles.middle]}><Icon name="utensils" size={18} color={C.foreground} /></View>
        </View>
        <View style={styles.grow}>
          <Text allowFontScaling={false} numberOfLines={1} style={[styles.number, { color: C.foreground }]}>
            {left == null ? 'Fuel' : Math.abs(left).toLocaleString('en-US')}
          </Text>
          <Text allowFontScaling={false} numberOfLines={1} style={[styles.caption, { color: C.textSecondary }]}>
            {left == null ? 'Log your first meal' : left >= 0 ? 'kcal left' : 'kcal over'}
          </Text>
        </View>
        {eaten && goal ? (
          <View style={styles.macros}>
            {([['Protein', 'protein', C.macro.protein], ['Carbs', 'carb', C.macro.carbs], ['Fat', 'fat', C.macro.fat]] as const).map(([name, key, color]) => (
              <View key={key} style={styles.grow}>
                <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.macroName, { color: C.textSecondary }]}>{name}</Text>
                <Text allowFontScaling={false} numberOfLines={1} style={[styles.macroNumber, { color: C.foreground }]}>
                  {Math.round(eaten[key])}<Text style={[styles.gram, { color: C.textSecondary }]}>g</Text>
                </Text>
                <View style={[styles.bar, { backgroundColor: own.track }]}>
                  <View style={[styles.bar, { backgroundColor: color, width: `${goal[key] > 0 ? Math.min(100, (eaten[key] / goal[key]) * 100) : 0}%` }]} />
                </View>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      <View style={styles.row}>
        <View style={[styles.say, { backgroundColor: C.accent }]}>
          <Icon name={data.mic ? 'mic' : 'plus'} size={16} color={C.accentFg} />
          <Text allowFontScaling={false} style={[styles.sayText, { color: C.accentFg }]}>{data.mic ? 'Say what you ate' : 'Log food'}</Text>
        </View>
        {data.camera ? (
          <View style={[styles.camera, { backgroundColor: own.track }]}><Icon name="camera" size={16} color={C.foreground} /></View>
        ) : null}
      </View>
    </View>
  );
}

const sized = (k: number) => StyleSheet.create({
  card: { width: REAL.width * k, height: REAL.height * k, padding: 16 * k, justifyContent: 'space-between' },
  sky: { borderRadius: 26 * k, borderCurve: 'continuous', borderWidth: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 * k, height: 58 * k },
  middle: { alignItems: 'center', justifyContent: 'center' },
  grow: { flex: 1 },
  number: { fontFamily: FontFamily.display, fontSize: 30 * k, lineHeight: 36 * k },
  caption: { fontSize: 13 * k, fontWeight: '500' },
  macros: { flexDirection: 'row', gap: 10 * k, width: 148 * k },
  macroName: { fontSize: 12 * k, fontWeight: '500' },
  macroNumber: { fontFamily: FontFamily.display, fontSize: 17 * k, lineHeight: 22 * k, marginTop: 3 * k },
  gram: { fontFamily: undefined, fontSize: 11 * k, fontWeight: '500' },
  bar: { height: 5 * k, borderRadius: 3 * k, overflow: 'hidden' },
  row: { flexDirection: 'row', gap: 8 * k },
  say: { flex: 1, height: 44 * k, borderRadius: 22 * k, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 * k },
  sayText: { fontSize: 15 * k, fontWeight: '600' },
  camera: { width: 44 * k, height: 44 * k, borderRadius: 22 * k, alignItems: 'center', justifyContent: 'center' },
});
