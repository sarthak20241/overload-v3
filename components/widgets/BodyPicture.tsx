/**
 * The still body of the workout widgets (targets/widget/Parts.swift Figure and
 * FigureWindow), for the pictures in the widget guide. One file holds the body and
 * its eight areas, three to a row: a window on it shows one tile, in one colour.
 */
import { Image, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { HOLOGRAM_AREAS, type HologramBody, type HologramGlow } from '@/lib/bodyHologram';

/** The body (tile 0) and its eight areas (HOLOGRAM_AREAS), three to a row. */
export const BODY_PARTS: Record<HologramBody, Record<'front' | 'back', ImageSourcePropType>> = {
  m: { front: require('@/assets/widget-guide/body-m-front-parts.webp'), back: require('@/assets/widget-guide/body-m-back-parts.webp') },
  f: { front: require('@/assets/widget-guide/body-f-front-parts.webp'), back: require('@/assets/widget-guide/body-f-back-parts.webp') },
};
const SHAPE = 850 / 1100;
/** Where each area is on the body, head 0 to feet 1 (Figure.focus). */
const AT = [0.29, 0.34, 0.25, 0.38, 0.42, 0.5, 0.66, 0.8];

const strength = (glow: HologramGlow, names: readonly string[]) =>
  HOLOGRAM_AREAS.reduce((t, a, i) => t + (names.includes(a) ? glow[i] ?? 0 : 0), 0);

type Veil = [string, string, ...string[]];
/** The sky itself, from full at `from` to clear at `to`. Two colours only would not follow it on the way. */
const veil = (sky: (at: number) => string, from: number, to: number) =>
  [255, 204, 153, 102, 51, 0].map((a, i) => `${sky(from + ((to - from) * i) / 5)}${a.toString(16).padStart(2, '0')}`) as Veil;

export function BodyPicture({ width, height, figure, glow, zoom, body, lit, sky }: {
  width: number; height: number; figure: HologramBody; glow: HologramGlow;
  /** Body height against the window's height. */
  zoom: number;
  body: string; lit: string;
  /** The sky behind the window, 0 at its top to 1 at its foot: the body goes soft into it, with no edge to see. */
  sky: (at: number) => string;
}) {
  const back = strength(glow, ['back', 'glutes', 'calves'])
    > strength(glow, ['chest', 'core', 'shoulders']) + 0.4 * strength(glow, ['legs']);
  const all = glow.reduce((t, g) => t + g, 0);
  const focus = all > 0 ? AT.reduce((t, y, i) => t + y * (glow[i] ?? 0), 0) / all : 0.36;
  const tall = height * zoom;
  const top = Math.min(0, Math.max(height - tall, height * 0.5 - tall * focus));
  const tile = { width: tall * SHAPE, height: tall };
  const sheet = BODY_PARTS[figure][back ? 'back' : 'front'];
  const part = (i: number, color: string, opacity: number) => (
    <View key={i} style={[StyleSheet.absoluteFill, styles.clip, { opacity }]}>
      <Image
        source={sheet} tintColor={color} fadeDuration={0}
        style={{ position: 'absolute', width: tile.width * 3, height: tile.height * 3, left: -(i % 3) * tile.width, top: -Math.floor(i / 3) * tile.height }}
      />
    </View>
  );
  return (
    <View style={[styles.clip, { width, height }]}>
      <View style={[tile, { position: 'absolute', left: (width - tile.width) / 2, top }]}>
        {part(0, body, 1)}
        {glow.map((on, i) => (on > 0 ? part(i + 1, lit, 0.35 + 0.65 * on) : null))}
      </View>
      {top < -tall * 0.04 ? <LinearGradient colors={veil(sky, 0, 0.26)} style={[styles.fade, { top: 0, height: height * 0.26 }]} /> : null}
      <LinearGradient colors={veil(sky, 1, 0.72).reverse() as Veil} style={[styles.fade, { bottom: 0, height: height * 0.28 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  fade: { position: 'absolute', left: 0, right: 0 },
});
