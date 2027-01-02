/**
 * Form clips on screen: a silent loop of one rep, and the small still that
 * opens it.
 *
 * - <ExerciseClipLoop> plays the clip: no controls, no sound, never stops. It
 *   reads as a moving picture, not a video player.
 *   The still is always there under it: the clip only covers it once it has a
 *   picture of its own, so there is never an empty or black moment.
 * - <ExerciseClipThumb> is the small tile in rows (library, Today preview,
 *   live workout). It plays the loop while `live`, and shows the still
 *   otherwise: a long list passes live only for the rows on screen, so it
 *   never runs dozens of players. A tap opens the big view
 *   (ExerciseClipViewer). It draws nothing for an exercise with no clip, so
 *   callers place it without a check.
 *
 * expo-video is a native module. A binary without it (an OTA update on an
 * older build) throws at import time, so it is resolved defensively, the same
 * way as components/onboarding/DemoLoop.tsx; the still shows instead.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { AccessibilityInfo, Image, Keyboard, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Icon } from '@/components/ui/Icon';
import { useReducedMotion } from 'react-native-reanimated';
import {
  exerciseClipId,
  exerciseClipIsDark,
  exerciseClipPoster,
  exerciseClipSources,
  useClipManifestVersion,
  type ClipPoster,
  type ExerciseRef,
  SHEET_SIDE,
} from '@/lib/exerciseClips';
import type { ClipSource } from '@/lib/exerciseClipPick';
import { CLIP_SETTLE_MS } from '@/lib/clipWindow';
import { openExerciseClip, type ClipSubject } from '@/lib/exerciseClipViewer';
import { startSilentLoop } from '@/lib/silentVideo';
import { tr } from '@/lib/i18n';

type VideoModule = typeof import('expo-video');

const Video: VideoModule | null = (() => {
  try {
    const m = require('expo-video') as VideoModule | undefined;
    return typeof m?.useVideoPlayer === 'function' && m?.VideoView != null ? m : null;
  } catch {
    return null;
  }
})();

/** The stage colour behind a clip, so the tile never flashes the wrong shade. */
export const CLIP_STAGE = { white: '#ffffff', dark: '#20242a' } as const;

export function clipStageColor(clipId: string): string {
  return exerciseClipIsDark(clipId) ? CLIP_STAGE.dark : CLIP_STAGE.white;
}

function useReduceMotionLive(): boolean {
  const atStart = useReducedMotion();
  const [on, setOn] = useState(atStart);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => { if (alive) setOn(v); })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setOn);
    return () => { alive = false; sub.remove(); };
  }, []);
  return on;
}

function toVideoSource(s: ClipSource) {
  return s.kind === 'bundled' ? s.asset : { uri: s.uri, useCaching: true };
}

// How long an R2 copy may take to become playable before the next source plays.
const REMOTE_LOAD_TIMEOUT_MS = 6000;

/** Only mounted when expo-video resolved, so its hooks are never conditional. */
function Player({ source, slow, paused, onError }: { source: ClipSource; slow: boolean; paused: boolean; onError: () => void }) {
  const player = Video!.useVideoPlayer(toVideoSource(source), startSilentLoop);
  useEffect(() => {
    try { player.playbackRate = slow ? 0.5 : 1; } catch { /* player released */ }
  }, [player, slow]);
  useEffect(() => {
    try { if (paused) player.pause(); else player.play(); } catch { /* player released */ }
  }, [player, paused]);
  useEffect(() => {
    // A remote copy that stalls never reports an error, so it gets a deadline:
    // not ready in time means the next source (the bundled clip) takes over.
    // The deadline and an 'error' status can both fire for one source: report
    // it once, so the fallback moves one step and never skips a source.
    let ready = false;
    let failed = false;
    const fail = () => { if (!failed) { failed = true; onError(); } };
    const timer = source.kind === 'remote'
      ? setTimeout(() => { if (!ready) fail(); }, REMOTE_LOAD_TIMEOUT_MS)
      : null;
    const sub = player.addListener('statusChange', (e: { status: string }) => {
      if (e.status === 'readyToPlay') ready = true;
      if (e.status === 'error') fail();
    });
    return () => { sub.remove(); if (timer) clearTimeout(timer); };
  }, [player, onError, source.kind]);
  const View_ = Video!.VideoView;
  return (
    <View_
      player={player}
      style={StyleSheet.absoluteFill}
      contentFit="contain"
      nativeControls={false}
      allowsVideoFrameAnalysis={false}
      // Android's default, a SurfaceView, sits behind the app and cuts a hole
      // in it to be seen. Until its first frame is there the hole is black, and
      // it goes through our still too: tiles flashed black in a drawer (video
      // from a user, 2026-12-19). A TextureView is drawn inside the app.
      surfaceType="textureView"
      pointerEvents="none"
    />
  );
}

/** True once `live` has held for CLIP_SETTLE_MS; false again at once. */
function useSettled(live: boolean): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!live) return;
    const timer = setTimeout(() => setSettled(true), CLIP_SETTLE_MS);
    return () => { clearTimeout(timer); setSettled(false); };
  }, [live]);
  return live && settled;
}

/**
 * A clip's still. Fills its parent (give the parent a square that hides what is
 * outside it). The still of an AI-made clip is one cell of a sheet of
 * SHEET_SIDE x SHEET_SIDE, so the sheet is drawn that many times as large and moved until that cell shows.
 */
export function ClipStill({ poster }: { poster: ClipPoster }) {
  if (poster.cell == null) return <Image source={poster.source} style={t.fill} resizeMode="contain" fadeDuration={0} />;
  const left = `${-100 * (poster.cell % SHEET_SIDE)}%` as const;
  const top = `${-100 * Math.floor(poster.cell / SHEET_SIDE)}%` as const;
  return (
    <View style={[t.fill, t.hide]}>
      <Image source={poster.source} style={[t.sheet, { left, top }]} resizeMode="stretch" fadeDuration={0} />
    </View>
  );
}

/**
 * The still, and the clip on top of it. Fills its parent (give the parent a
 * square). `live` false keeps the still only. The clip starts a moment after
 * `live` (CLIP_SETTLE_MS). `hd` asks for the sharp copy where one exists;
 * `slow` plays at half speed; `paused` holds the picture; `markSize` is the film mark's, for a clip that
 * has no still.
 */
export function ExerciseClipLoop({ clipId, live = true, hd = false, slow = false, paused = false, markSize = 20 }: {
  clipId: string; live?: boolean; hd?: boolean; slow?: boolean; paused?: boolean; markSize?: number;
}) {
  const settled = useSettled(live);
  const poster = exerciseClipPoster(clipId);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: clipStageColor(clipId) }]}>
      {/* No fade: Android fades a picture in over 300 ms, and the tile is bare until then. */}
      {poster != null ? (
        <ClipStill poster={poster} />
      ) : (
        // No bundled poster (an R2-only clip): the film mark, so the stage is
        // never blank. The clip covers it once it has a picture.
        <View style={t.noPoster}>
          <Icon name="film" size={markSize} color={exerciseClipIsDark(clipId) ? '#ffffff88' : '#00000055'} />
        </View>
      )}
      {Video && settled ? <MovingClip clipId={clipId} hd={hd} slow={slow} paused={paused} /> : null}
    </View>
  );
}

/**
 * Picks the clip's source and plays it. Its own component, so a row that only
 * shows its still (most of a long list) has none of these hooks.
 */
function MovingClip({ clipId, hd, slow, paused }: { clipId: string; hd: boolean; slow: boolean; paused: boolean }) {
  const reduced = useReduceMotionLive();
  useClipManifestVersion();
  const sources = exerciseClipSources(clipId, hd);
  // A source that fails (offline, a clip gone from the server) gives way to the next one.
  // The fallback position belongs to one ordered list of sources: when the
  // list itself changes (another clip, hd, a new R2 manifest revision) it
  // starts again at the first; an unchanged list keeps its failures.
  const sourcesKey = sources.map((s) => (s.kind === 'bundled' ? `b${s.asset}` : s.uri)).join('|');
  const [at, setAt] = useState(0);
  useEffect(() => { setAt(0); }, [sourcesKey]);
  const source = sources[at];
  // Stable, so the player's statusChange listener is not re-added every render.
  const nextSource = useCallback(() => setAt((i) => i + 1), []);
  if (!source || reduced) return null;
  return (
    <Player
      key={source.kind === 'bundled' ? `b${source.asset}` : source.uri}
      source={source}
      slow={slow}
      paused={paused}
      onError={nextSource}
    />
  );
}

/**
 * Open the exercise drawer (clip, coach's tip, how to do it) for an exercise.
 * The small tile and the exercise's name both call this, so they open the same
 * thing, with or without a clip.
 */
export function openExerciseDetails(
  exercise: ExerciseRef | null | undefined,
  subject?: Omit<ClipSubject, 'clipId' | 'name'>,
): void {
  const clipId = exerciseClipId(exercise);
  const name = exercise?.name?.trim() ?? '';
  if (!clipId && !name) return;
  // The drawer sits at the foot of the screen: an open keyboard would cover it.
  Keyboard.dismiss();
  openExerciseClip({ clipId: clipId ?? null, name, exerciseId: exercise?.id ?? null, ...subject });
}

/**
 * The tile for a row: the playing loop while `live`, the still otherwise.
 * With no clip it draws `fallback` (nothing if none is given); the fallback is
 * tappable too and opens the big view without a clip, where the YouTube and
 * Google form links are. A tap opens the big view, with whatever the row knows
 * about the exercise.
 */
export function ExerciseClipThumb({
  exercise,
  subject,
  size = 44,
  live = true,
  style,
  onOpen,
  fallback,
}: {
  exercise: ExerciseRef | null | undefined;
  /** Extra lines for the big view (muscle group, the coach's cue). */
  subject?: Omit<ClipSubject, 'clipId' | 'name'>;
  size?: number;
  /** Play the loop (true) or show the still (false, e.g. a row scrolled away). */
  live?: boolean;
  style?: StyleProp<ViewStyle>;
  onOpen?: () => void;
  /** Drawn when there is no clip; a tap on it opens the big view without one. */
  fallback?: React.ReactNode;
}) {
  useClipManifestVersion();
  const clipId = exerciseClipId(exercise);
  if (!clipId) {
    const name = exercise?.name?.trim() ?? '';
    if (!fallback || !name) return fallback ? <>{fallback}</> : null;
    return (
      <Pressable
        onPress={() => {
          onOpen?.();
          openExerciseDetails(exercise, subject);
        }}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={tr('See how to do {name}', { name })}
        style={({ pressed }) => [{ opacity: pressed ? 0.7 : 1 }, style]}
      >
        {fallback}
      </Pressable>
    );
  }
  const name = exercise?.name ?? '';
  return (
    <Pressable
      onPress={() => {
        onOpen?.();
        openExerciseDetails(exercise, subject);
      }}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={tr('See how to do {name}', { name: name || tr('this exercise') })}
      style={({ pressed }) => [
        t.tile,
        { width: size, height: size, borderRadius: Math.round(size * 0.27), backgroundColor: clipStageColor(clipId), opacity: pressed ? 0.8 : 1 },
        style,
      ]}
    >
      <ExerciseClipLoop clipId={clipId} live={live} markSize={Math.round(size * 0.32)} />
      {/* The tile already moves, so the mark says "tap for the big view". */}
      <View style={t.badge}>
        <Icon name="maximize-2" size={7} color="#ffffff" />
      </View>
    </Pressable>
  );
}

/**
 * The corner mark for a no-clip tile: a play dot saying "tap for videos".
 * The tile it sits in needs no extra style; the mark is absolute.
 */
export function FormLinkMark() {
  return (
    <View style={t.badge} pointerEvents="none">
      <Icon name="play" size={7} color="#ffffff" />
    </View>
  );
}

const t = StyleSheet.create({
  // The hairline keeps a dark clip's tile apart from a dark card, and a white one from a light card.
  tile: { overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: 'rgba(128,128,128,0.35)' },
  // A bundled image takes its own pixel size unless told otherwise, so
  // absoluteFill alone leaves it at 200 px inside a 44 px tile.
  fill: { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%' },
  hide: { overflow: 'hidden' },
  sheet: { position: 'absolute', width: `${100 * SHEET_SIDE}%`, height: `${100 * SHEET_SIDE}%` },
  noPoster: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  // A dark dot reads on both the white and the dark stage.
  badge: {
    position: 'absolute',
    right: 3,
    bottom: 3,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: 'rgba(0,0,0,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
