/**
 * The picture a person shares after a workout, 1080 x 1920 (a story).
 * With a photo: the photo fills the top and goes dark at its foot, and the two
 * bodies stand in front of it beside the name. With no photo the bodies are the
 * picture. The colours are fixed: a shared picture looks the same in each theme.
 */
import { forwardRef, useMemo } from 'react';
import { Image, StyleSheet, Text, View, type ImageSourcePropType } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { PhotoPane } from '@/components/progress/PhotoPane';
import { FULL_FRAME } from '@/lib/progressPhotos';
import { BODY_PARTS } from '@/components/widgets/BodyPicture';
import { hologramBody, hologramGlow, type HologramBody, type HologramGlow } from '@/lib/bodyHologram';
import { BODY_TOP, bodyHeight, CARD_H, CARD_W, nameSize, photoHeight, topMuscles, WORDS_END } from '@/lib/share/recapLayout';
import { formatDate } from '@/lib/share/shareCopy';
import { splitTodayTitle, TITLE_LETTER_SPACING } from '@/lib/todayTitle';
import { useUnits } from '@/hooks/useBasicInfo';
import { abbreviateNumber } from '@/lib/format';
import { weightIn } from '@/lib/unitPrefs';
import { dec, lc, tr, trMuscle } from '@/lib/i18n';

const BG = '#0b0e16';
const FG = '#ffffff';
const MUTED = '#aab0c0';
const BODY = '#a9bdea';
const LIT = '#8f7dff';
const FONT_BOLD = 'SpaceGrotesk_700Bold';
const FONT_MEDIUM = 'SpaceGrotesk_500Medium';
const SIDE = 80;
const BODY_SHAPE = 850 / 1100;

/** The whole body, sharp at this size. The lit areas are soft shapes, so they come from the small sheet. */
const FULL: Record<HologramBody, Record<'front' | 'back', ImageSourcePropType>> = {
  m: { front: require('@/assets/share/body-m-front-full.webp'), back: require('@/assets/share/body-m-back-full.webp') },
  f: { front: require('@/assets/share/body-f-front-full.webp'), back: require('@/assets/share/body-f-back-full.webp') },
};

interface Props {
  name: string;
  startedAt: Date | string;
  durationSeconds: number;
  totalVolumeKg: number;
  setCount: number;
  exerciseCount: number;
  counts: Record<string, number>;
  gender?: string | null;
  prCount?: number;
  /** The person's own photo, behind the bodies. */
  photo?: { uri: string; width: number; height: number } | null;
}

interface Stat { label: string; value: string; unit?: string }

export const RecapShareCard = forwardRef<View, Props>(function RecapShareCard(
  { name, startedAt, durationSeconds, totalVolumeKg, setCount, exerciseCount, counts, gender, prCount = 0, photo },
  ref,
) {
  const { lift } = useUnits();
  const glow = useMemo(
    () => hologramGlow(Object.entries(counts).flatMap(([g, n]) => Array.from({ length: n }, () => g))),
    [counts],
  );
  const trained = glow.some((g) => g > 0);
  const figure = hologramBody(gender);

  const stats = useMemo(() => {
    const list: Stat[] = [];
    if (totalVolumeKg > 0) {
      list.push(lift === 'lbs'
        ? { label: tr('Volume'), value: abbreviateNumber(weightIn(totalVolumeKg, 'lbs')), unit: 'lbs' }
        : totalVolumeKg >= 1000
        ? { label: tr('Volume'), value: dec((totalVolumeKg / 1000).toFixed(1)), unit: 't' }
        : { label: tr('Volume'), value: String(Math.round(totalVolumeKg)), unit: 'kg' });
    }
    if (setCount > 0) list.push({ label: tr('Sets'), value: String(setCount) });
    if (durationSeconds >= 60) list.push({ label: tr('Time'), value: String(Math.floor(durationSeconds / 60)), unit: tr('min') });
    if (prCount > 0) list.push({ label: tr('PRs'), value: String(prCount) });
    if (list.length < 2 && exerciseCount > 0) list.push({ label: tr('Exercises'), value: String(exerciseCount) });
    return list;
  }, [totalVolumeKg, setCount, durationSeconds, prCount, exerciseCount, lift]);

  // "Legs - Heavy" and "Push Day (Heavy)" keep every part: the label above the name, the note under it.
  const { lead, main: title, note } = splitTodayTitle(name || tr('Workout done.'));
  const muscles = topMuscles(counts).map((g, i) => (i === 0 ? trMuscle(g) : lc(trMuscle(g)))).join(', ');
  // The bodies stand on the right of a photo, so the name then has the left side only.
  const beside = !!photo && trained;
  const room = beside ? 424 : CARD_W - SIDE * 2;
  const size = nameSize(title, room, beside ? 3 : 2);
  const tall = bodyHeight(title, size, room, { lead: !!lead, note: !!note, muscles: !!muscles });
  const photoH = photo ? photoHeight(photo.width, photo.height) : 0;

  return (
    <View ref={ref} style={s.card} collapsable={false}>
      {photo ? (
        <>
          <PhotoPane
            photo={{ width: photo.width, height: photo.height, frame: FULL_FRAME, pose: 'front', day: '' }}
            uri={photo.uri} width={CARD_W} aspect={CARD_W / photoH}
          />
          <LinearGradient
            colors={[`${BG}00`, `${BG}99`, `${BG}ee`, BG]} locations={[0, 0.45, 0.78, 1]}
            style={[s.wide, { top: photoH * 0.45, height: photoH * 0.55 + 2 }]}
          />
          {trained ? (
            <>
              <Figure figure={figure} side="front" glow={glow} x={668} y={photoH < 1300 ? 870 : 920} height={660} />
              <Figure figure={figure} side="back" glow={glow} x={906} y={photoH < 1300 ? 870 : 920} height={660} />
            </>
          ) : null}
        </>
      ) : (
        <>
          <LinearGradient colors={['#24386e', '#151d35', BG]} locations={[0, 0.42, 0.7]} style={StyleSheet.absoluteFill} />
          <Figure figure={figure} side="front" glow={glow} x={302} y={BODY_TOP} height={tall} />
          <Figure figure={figure} side="back" glow={glow} x={778} y={BODY_TOP} height={tall} />
          {/* The ground under the feet goes dark, in the colour the page has there. */}
          <LinearGradient colors={[`${BG}00`, `${BG}cc`, BG]} locations={[0, 0.6, 1]} style={[s.wide, { top: 1000, height: CARD_H * 0.7 - 1000 }]} />
        </>
      )}

      <View style={[s.words, { width: room }]}>
        {lead ? <Text allowFontScaling={false} numberOfLines={1} style={s.part}>{lead}</Text> : null}
        <Text allowFontScaling={false} numberOfLines={beside ? 3 : 2} style={[s.name, { fontSize: size, lineHeight: Math.round(size * 1.02) }]}>{title}</Text>
        {note ? <Text allowFontScaling={false} numberOfLines={beside ? 2 : 1} style={s.part}>{note}</Text> : null}
        {muscles ? <Text allowFontScaling={false} numberOfLines={2} style={s.muscles}>{muscles}</Text> : null}
      </View>

      <View style={s.stats}>
        {stats.map((x) => (
          <View key={x.label} style={s.stat}>
            <Text allowFontScaling={false} numberOfLines={1} style={s.value}>
              {x.value}{x.unit ? <Text style={s.unit}>{` ${x.unit}`}</Text> : null}
            </Text>
            <Text allowFontScaling={false} numberOfLines={1} style={s.label}>{x.label}</Text>
          </View>
        ))}
      </View>

      <View style={s.foot}>
        <Text allowFontScaling={false} style={s.brand}>overload</Text>
        <Text allowFontScaling={false} style={s.date}>{formatDate(startedAt)}</Text>
      </View>
    </View>
  );
});

/** One side of the body with the trained areas lit. `x` is its middle, `y` its top. */
function Figure({ figure, side, glow, x, y, height }: {
  figure: HologramBody; side: 'front' | 'back'; glow: HologramGlow; x: number; y: number; height: number;
}) {
  const width = height * BODY_SHAPE;
  return (
    <View style={{ position: 'absolute', left: x - width / 2, top: y, width, height }}>
      <Image source={FULL[figure][side]} tintColor={BODY} fadeDuration={0} style={{ width, height }} />
      {glow.map((on, i) => (on > 0 ? (
        <View key={i} style={[StyleSheet.absoluteFill, s.clip, { opacity: 0.35 + 0.65 * on }]}>
          <Image
            source={BODY_PARTS[figure][side]} tintColor={LIT} fadeDuration={0}
            style={{ position: 'absolute', width: width * 3, height: height * 3, left: -((i + 1) % 3) * width, top: -Math.floor((i + 1) / 3) * height }}
          />
        </View>
      ) : null))}
    </View>
  );
}

const s = StyleSheet.create({
  card: { width: CARD_W, height: CARD_H, backgroundColor: BG, overflow: 'hidden' },
  clip: { overflow: 'hidden' },
  wide: { position: 'absolute', left: 0, right: 0 },
  words: { position: 'absolute', left: SIDE, bottom: CARD_H - WORDS_END, gap: 18 },
  name: { fontFamily: FONT_BOLD, color: FG, letterSpacing: TITLE_LETTER_SPACING },
  part: { fontFamily: FONT_MEDIUM, fontSize: 40, lineHeight: 48, color: FG },
  muscles: { fontFamily: FONT_MEDIUM, fontSize: 34, lineHeight: 44, color: MUTED },
  stats: { position: 'absolute', left: SIDE, right: SIDE, top: 1590, flexDirection: 'row', gap: 16 },
  stat: { flexGrow: 1 },
  value: { fontFamily: FONT_BOLD, fontSize: 68, lineHeight: 78, color: FG, letterSpacing: TITLE_LETTER_SPACING },
  unit: { fontFamily: FONT_MEDIUM, fontSize: 34, color: MUTED, letterSpacing: 0 },
  label: { fontFamily: FONT_MEDIUM, fontSize: 30, color: MUTED },
  foot: { position: 'absolute', left: SIDE, right: SIDE, top: 1772, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brand: { fontFamily: FONT_BOLD, fontSize: 38, color: FG },
  date: { fontFamily: FONT_MEDIUM, fontSize: 32, color: MUTED },
});
