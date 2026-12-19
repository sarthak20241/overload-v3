/**
 * The spinning body in the dashboard's Today hero: a projected human that
 * turns once every four seconds, with every area today's session trains lit.
 *
 * One clip per body (an animated WebP picture), made in Blender (scripts/body-hologram/render-all.sh). A
 * clip is a 3 x 3 grid: cell 0 is the plain body, cells 1 to 8 are grey maps
 * of the areas (lib/bodyHologram: HOLOGRAM_AREAS order). A small Skia shader
 * draws cell 0 and adds the glow where the maps of the trained areas are
 * white. So any mix of areas lights up from the same clip, and a change of
 * session only changes numbers: the clip does not load again.
 *
 * No box behind it: the clip is light on pure black, and the shader turns
 * black into clear (a pixel is as solid as it is bright). So the body sits
 * straight on the hero surface, in either theme.
 *
 * Decorative, so never load-bearing: until the clip is ready, and under Reduce
 * Motion, the first frame shows as a still through the same shader.
 */
import { bodyPaused } from '@/hooks/useBodyPause';
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { AccessibilityInfo, AppState, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useDerivedValue, useReducedMotion, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { Canvas, Fill, ImageShader, Shader, Skia, useAnimatedImageValue, useImage } from '@shopify/react-native-skia';
import { useIsFocused } from '@react-navigation/native';
import { useTheme } from '@/hooks/useTheme';
import { useTabLive } from '@/components/ui/TabScene';
import { NO_GLOW, type HologramBody, type HologramGlow } from '@/lib/bodyHologram';

// Black -> clear, plus the glow. The output is premultiplied: rgb never
// exceeds alpha. `cell` is the size of one grid cell on screen; glowA and
// glowB are the strength of the 8 areas. With recolor = 1 the body takes the
// theme's `body`; otherwise it keeps the clip's own light blue. With tint = 1 a
// lit area takes the theme's `lit`, shaded by the clip's own light so the
// muscle keeps its 3D form (a flat fill read as a solid black cut-out);
// otherwise it glows white.
const HOLOGRAM = Skia.RuntimeEffect.Make(`
uniform shader image;
uniform float recolor;
uniform vec3 body;
uniform float tint;
uniform vec3 lit;
uniform vec2 cell;
uniform vec4 glowA;
uniform vec4 glowB;
float area(float2 xy, float col, float row) {
  return smoothstep(0.06, 0.85, image.eval(xy + float2(col * cell.x, row * cell.y)).r);
}
half4 main(float2 xy) {
  half4 c = image.eval(xy);
  float hi = max(c.r, max(c.g, c.b));
  float g = 0.0;
  if (glowA.x > 0.0) { g = max(g, glowA.x * area(xy, 1.0, 0.0)); }
  if (glowA.y > 0.0) { g = max(g, glowA.y * area(xy, 2.0, 0.0)); }
  if (glowA.z > 0.0) { g = max(g, glowA.z * area(xy, 0.0, 1.0)); }
  if (glowA.w > 0.0) { g = max(g, glowA.w * area(xy, 1.0, 1.0)); }
  if (glowB.x > 0.0) { g = max(g, glowB.x * area(xy, 2.0, 1.0)); }
  if (glowB.y > 0.0) { g = max(g, glowB.y * area(xy, 0.0, 2.0)); }
  if (glowB.z > 0.0) { g = max(g, glowB.z * area(xy, 1.0, 2.0)); }
  if (glowB.w > 0.0) { g = max(g, glowB.w * area(xy, 2.0, 2.0)); }
  // A lit area is brighter, whiter, and glows in the middle too.
  float bright = hi * (1.0 + 0.7 * g) + 0.06 * g;
  vec3 litc = vec3(0.875, 0.95, 1.0);
  if (tint > 0.5) {
    // Dim where the clip is dark (edges, the far side), full colour where it is
    // lit, and a touch of white on the brightest faces.
    float shade = min(1.0, hi * 1.25);
    float shine = smoothstep(0.72, 1.0, hi);
    litc = clamp(mix(lit * (0.3 + 0.95 * shade), vec3(1.0), 0.35 * shine), 0.0, 1.0);
  }
  if (recolor < 0.5) {
    float a = min(1.0, bright);
    vec3 hue = hi > 0.0 ? c.rgb / hi : vec3(1.0);
    return half4(mix(hue, litc, g) * a, a);
  }
  float a = min(1.0, bright * 1.15);
  return half4(mix(body, litc, g) * a, a);
}`);

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

// The still needs its own name, not only its own extension: Android drops the
// extension, and two assets with one name stop the release build.
const CLIPS: Record<HologramBody, { clip: number; still: number }> = {
  m: { clip: require('@/assets/body-hologram/m-map.webp'), still: require('@/assets/body-hologram/m-still.jpg') },
  f: { clip: require('@/assets/body-hologram/f-map.webp'), still: require('@/assets/body-hologram/f-still.jpg') },
};

/**
 * A screen can hold the body still: it gives a shared true/false here, and the
 * clip stops while it is true. The dashboard does this during a scroll. Each
 * new frame of the clip is unpacked on the UI thread, the same thread that
 * moves the scroll, so a turning body cost the scroll about one frame in four.
 */
export const HologramHold = createContext<SharedValue<boolean> | null>(null);

/**
 * Fills its parent (give the parent the 17:22 portrait shape of a clip cell).
 * `glow`: how strong each area is lit (hologramGlow); leave it out for a plain body.
 */
export function BodyHologram({ glow = NO_GLOW, body }: { glow?: HologramGlow; body: HologramBody }) {
  // A new player for each body: a change never keeps the old clip's frame.
  return <HologramPlayer key={body} glow={glow} body={body} />;
}

function HologramPlayer({ glow, body }: { glow: HologramGlow; body: HologramBody }) {
  const { C } = useTheme();
  // Each colour is optional: an empty one keeps the clip's own.
  const paint = useMemo(() => ({
    recolor: C.hologramBody ? 1 : 0,
    body: C.hologramBody ? rgb(C.hologramBody) : [1, 1, 1],
    tint: C.hologramLit ? 1 : 0,
    lit: C.hologramLit ? rgb(C.hologramLit) : [1, 1, 1],
  }), [C.hologramBody, C.hologramLit]);
  const atStart = useReducedMotion();
  const [reduced, setReduced] = useState(atStart);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => { if (alive) setReduced(v); })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => { alive = false; sub.remove(); };
  }, []);
  // After a long time in the background the canvas can lose its drawing
  // surface and paint a black box. A new canvas on each return to the app
  // brings the body back. The cost: each return re-reads the clip file and
  // starts it from its first frame, a few milliseconds.
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setEpoch((n) => n + 1);
    });
    return () => sub.remove();
  }, []);
  const { clip, still } = CLIPS[body];
  // The clip is an animated picture, not a video. Skia reads each frame in
  // plain memory and frees the old one itself. Video frames live on the
  // graphics card, and JavaScript's cleaner freed them on the wrong thread:
  // that broke Skia's store and closed the app at random.
  const off = useSharedValue(false);
  const hold = useContext(HologramHold);
  // Also while a drawer is up over the dashboard (hooks/useBodyPause).
  const paused = useDerivedValue(() => off.value || bodyPaused.value || (hold ? hold.value : false), [hold]);
  // The tabs stay alive when hidden. Stop the picture when the screen is not
  // in front, so a hidden body does not use the processor. It also stops from
  // the tap that leaves the dashboard, and starts again only once the slide
  // back is over (useTabLive): decoding its frames during the slide cost
  // frames of the slide itself.
  const focused = useIsFocused();
  const live = useTabLive();
  useEffect(() => { off.value = reduced || !focused || !live; }, [reduced, focused, live, off]);
  const moving = useAnimatedImageValue(clip, paused as SharedValue<boolean>);
  const poster = useImage(still);
  const frame = useDerivedValue(() => (reduced ? poster : moving.value ?? poster), [poster, reduced]);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setBox((b) => (b.width === width && b.height === height ? b : { width, height }));
  };
  // The whole 3 x 3 grid is laid out three boxes wide and high; the canvas
  // shows only the first cell, and the shader reads the others as maps.
  const rect = useMemo(() => ({ x: 0, y: 0, width: box.width * 3, height: box.height * 3 }), [box]);
  const glowKey = glow.join(',');
  const uniforms = useMemo(() => {
    const g = glowKey.split(',').map(Number);
    return { ...paint, cell: [box.width, box.height], glowA: g.slice(0, 4), glowB: g.slice(4, 8) };
  }, [paint, box, glowKey]);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" onLayout={onLayout}>
      {HOLOGRAM && box.width > 0 ? (
        <Canvas key={epoch} style={StyleSheet.absoluteFill}>
          <Fill>
            <Shader source={HOLOGRAM} uniforms={uniforms}>
              <ImageShader image={frame} fit="fill" rect={rect} />
            </Shader>
          </Fill>
        </Canvas>
      ) : null}
    </View>
  );
}
