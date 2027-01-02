/**
 * Pictures of our Home Screen widgets, drawn in the app for the widget guide: the
 * person's own numbers and session, in the theme they picked. Copies of targets/widget
 * FuelMedium, TrainingMedium and TodayLarge. Nothing in a picture can be tapped, and
 * its text does not grow.
 */
import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Svg, { Circle } from 'react-native-svg';
import { Icon } from '@/components/ui/Icon';
import { FontFamily } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import type { HologramBody } from '@/lib/bodyHologram';
import type { ThemeName } from '@/lib/themeNames';
import type { WidgetMacros, WidgetSession } from '@/lib/widgetData';
import type { WidgetKind } from '@/lib/widgetGuide';
import { BodyPicture } from './BodyPicture';
import { locale, tr } from '@/lib/i18n';

// Where targets/widget/Theme.swift differs from the app's own palette.
const OWN: Record<ThemeName, { foot: string; track: string; edge: string; kcal?: string; body: string; lit: string }> = {
  dark: { foot: '#232838', track: 'rgba(255,255,255,0.11)', edge: 'rgba(255,255,255,0.16)', body: '#9fb6e6', lit: '#8f7dff' },
  light: { foot: '#f6e4d8', track: 'rgba(0,0,0,0.08)', edge: 'rgba(0,0,0,0.06)', body: '#8a8a93', lit: '#3b5bdb' },
  volt: { foot: '#1a1270', track: 'rgba(255,255,255,0.16)', edge: 'rgba(255,255,255,0.14)', kcal: '#b4a9ff', body: '#b9b4ff', lit: '#e0f2ff' },
};

/** The size of the real widgets. Every part is drawn at its own size for `width`: a scaled view gives blurry text. */
const REAL = { width: 349, height: 164, tall: 365, sheet: 158 };
export const pictureRadius = (width: number) => (width * 26) / REAL.width;
export const pictureHeight = (kind: WidgetKind, width: number) => (width * (kind === 'today' ? REAL.tall : REAL.height)) / REAL.width;

export interface PictureData {
  eaten: WidgetMacros | null;
  goal: WidgetMacros | null;
  mic: boolean;
  camera: boolean;
  session: Pick<WidgetSession, 'title' | 'lead' | 'line' | 'glow'>;
  figure: HologramBody;
}

interface Part { data: PictureData; k: number }

export function WidgetPicture({ kind, width, data }: { kind: WidgetKind; width: number; data: PictureData }) {
  const { C, theme } = useTheme();
  const own = OWN[theme];
  const k = width / REAL.width;
  const styles = useMemo(() => sized(k), [k]);
  return (
    <View style={[styles.card, { width, height: pictureHeight(kind, width) }]}>
      <LinearGradient colors={[C.heroWash[0], C.heroWash[1], own.foot]} style={[StyleSheet.absoluteFill, styles.sky]} />
      {kind === 'fuel' ? <View style={styles.food}><Food data={data} k={k} /></View>
        : kind === 'training' ? <Training data={data} k={k} />
        : (
          <>
            <Training data={data} k={k} big />
            <View style={[styles.sheet, { backgroundColor: C.background }]}><Food data={data} k={k} /></View>
          </>
        )}
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.sky, { borderWidth: 1, borderColor: own.edge }]} />
    </View>
  );
}

/** `at` 0 to 1 down the sky of a widget. */
function skyAt(sky: readonly [string, string, string], at: number): string {
  const [a, b, t] = at < 0.5 ? [sky[0], sky[1], at * 2] : [sky[1], sky[2], at * 2 - 1];
  const part = (c: string, i: number) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(part(a, i) + (part(b, i) - part(a, i)) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Today's session and its muscles. `big`: the top of the large widget. */
function Training({ data, k, big = false }: Part & { big?: boolean }) {
  const { C, theme } = useTheme();
  const own = OWN[theme];
  const styles = useMemo(() => sized(k), [k]);
  const { title, lead, line, glow } = data.session;
  // TrainingName: long names step down a size, so a word never breaks.
  const longest = Math.max(...title.split(' ').map((w) => w.length));
  const fit = longest > 10 || title.length > 16 ? 0.74 : longest > 7 || title.length > 9 ? 0.85 : 1;
  const size = (big ? 34 : 28) * fit * k;
  const height = big ? REAL.tall - REAL.sheet : REAL.height;
  const sky = [C.heroWash[0], C.heroWash[1], own.foot] as const;
  return (
    <View style={[styles.training, { height: height * k, paddingLeft: (big ? 20 : 18) * k }]}>
      <View style={[styles.words, { paddingVertical: (big ? 19 : 16) * k }]}>
        <View style={{ gap: (big ? 5 : 3) * k }}>
          <Text allowFontScaling={false} numberOfLines={1} style={[styles.caption, { color: C.textSecondary }]}>{lead ? tr('Today · {lead}', { lead }) : tr('Today')}</Text>
          <Text allowFontScaling={false} numberOfLines={2} style={[styles.name, { color: C.foreground, fontSize: size, lineHeight: size * 1.12 }]}>{title}</Text>
          {line && (big || title.length <= 12) ? (
            <Text allowFontScaling={false} numberOfLines={1} adjustsFontSizeToFit style={[styles.caption, { color: C.textSecondary }]}>{line}</Text>
          ) : null}
        </View>
        <View style={[styles.start, { backgroundColor: C.accent }]}>
          <Icon name="play" size={14} color={C.accentFg} />
          <Text allowFontScaling={false} style={[styles.sayText, { color: C.accentFg }]}>{tr('Start')}</Text>
        </View>
      </View>
      <View style={{ marginRight: (big ? 4 : 6) * k }}>
        <BodyPicture
          // 1 point short of the foot: at the very edge the phone rounds, and two slivers of leg showed under the card.
          width={(big ? 154 : 142) * k} height={height * k - 1} figure={data.figure} glow={glow} zoom={1.5}
          body={own.body} lit={own.lit} sky={(at) => skyAt(sky, big ? (at * height) / REAL.tall : at)}
        />
      </View>
    </View>
  );
}

/** What is left to eat, and the row that logs it. */
function Food({ data, k }: Part) {
  const { C, theme } = useTheme();
  const own = OWN[theme];
  const kcal = own.kcal ?? C.macro.calories;
  const { eaten, goal } = data;
  const left = eaten && goal ? Math.round(goal.kcal - eaten.kcal) : null;
  const part = eaten && goal && goal.kcal > 0 ? Math.min(1, eaten.kcal / goal.kcal) : 0;
  const styles = useMemo(() => sized(k), [k]);
  const ring = { cx: 29 * k, cy: 29 * k, r: 24.5 * k, strokeWidth: 7 * k, fill: 'none' };
  const round = 2 * Math.PI * ring.r;

  return (
    <>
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
            {left == null ? tr('Fuel') : Math.abs(left).toLocaleString(locale('en-US'))}
          </Text>
          <Text allowFontScaling={false} numberOfLines={1} style={[styles.caption, { color: C.textSecondary }]}>
            {left == null ? tr('Log your first meal') : left >= 0 ? tr('kcal left') : tr('kcal over')}
          </Text>
        </View>
        {eaten && goal ? (
          <View style={styles.macros}>
            {([[tr('Protein'), 'protein', C.macro.protein], [tr('Carbs'), 'carb', C.macro.carbs], [tr('Fat'), 'fat', C.macro.fat]] as const).map(([name, key, color]) => (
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
          <Text allowFontScaling={false} style={[styles.sayText, { color: C.accentFg }]}>{data.mic ? tr('Say what you ate') : tr('Log food')}</Text>
        </View>
        {data.camera ? (
          <View style={[styles.camera, { backgroundColor: own.track }]}><Icon name="camera" size={16} color={C.foreground} /></View>
        ) : null}
      </View>
    </>
  );
}

const sized = (k: number) => StyleSheet.create({
  card: { borderRadius: 26 * k, borderCurve: 'continuous', overflow: 'hidden' },
  sky: { borderRadius: 26 * k, borderCurve: 'continuous' },
  food: { flex: 1, padding: 16 * k, justifyContent: 'space-between' },
  sheet: { height: REAL.sheet * k, padding: 18 * k, justifyContent: 'space-between', borderRadius: 26 * k, borderCurve: 'continuous' },
  training: { flexDirection: 'row' },
  words: { flex: 1, justifyContent: 'space-between' },
  name: { fontFamily: FontFamily.display },
  start: { alignSelf: 'flex-start', height: 38 * k, borderRadius: 19 * k, paddingHorizontal: 18 * k, flexDirection: 'row', alignItems: 'center', gap: 7 * k },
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
