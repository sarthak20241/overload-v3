/**
 * Form clips for catalog exercises: short, silent, seamless loops (one rep).
 * The rules for which copy to show live in lib/exerciseClipPick.ts; this file
 * wires them to the bundled assets and the R2 manifest.
 *
 * Making and adding clips: scripts/exercise-clips/render.py (header explains
 * recipes, sizes and the source folder outside the repo).
 */
import { useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { BUNDLED_CLIPS, BUNDLED_POSTERS, CLIP_INFO } from './exerciseClips.bundled';
export { SHEET_SIDE } from './exerciseClips.bundled';
import {
  clipNameIndex,
  clipSources,
  findClipId,
  manifestIsStale,
  parseClipManifest,
  type ClipManifest,
  type ClipSource,
} from './exerciseClipPick';

/**
 * Cloudflare Worker in front of the R2 bucket (no trailing slash). Empty until
 * the bucket is live; then only bundled clips play.
 */
export const CLIP_BASE_URL = '';

const STORE_KEY = 'exercise_clip_manifest_v1';
const MANIFEST_TIMEOUT_MS = 8000;

let manifest: ClipManifest | null = null;
let loading: Promise<ClipManifest | null> | null = null;
let lastFailAt = -Infinity;
const MANIFEST_RETRY_MS = 5 * 60 * 1000;

// Screens read the manifest through the functions below, so a new copy must
// redraw them: every change bumps the version, and useClipManifestVersion()
// subscribes a component to it.
let version = 0;
const listeners = new Set<() => void>();
function setManifest(next: ClipManifest | null): void {
  manifest = next;
  nameIndex = null;
  version++;
  listeners.forEach((l) => l());
}

/** Redraws the calling component when the R2 manifest changes. */
export function useClipManifestVersion(): number {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
    () => version,
    () => version,
  );
}

function bundled(id: string): number | null {
  return BUNDLED_CLIPS[id] ?? null;
}

/** Bundled now, R2 if the manifest says so. `hd` = the big view. */
export function exerciseClipSources(exerciseId: string, hd = false): ClipSource[] {
  return clipSources(exerciseId, { bundled, manifest, base: CLIP_BASE_URL, hd });
}

// Bundled names plus the names of R2-only clips, rebuilt when the manifest changes.
let nameIndex: Map<string, string> | null = null;
function names(): Map<string, string> {
  if (!nameIndex) {
    const all: Record<string, string> = {};
    for (const [id, [name]] of Object.entries(manifest?.info ?? {})) all[id] = name;
    // Bundled names win: they match the clip the build ships.
    for (const [id, [name]] of Object.entries(CLIP_INFO)) all[id] = name;
    nameIndex = clipNameIndex(all);
  }
  return nameIndex;
}

function info(clipId: string): [string, 'w' | 'd'] | null {
  return CLIP_INFO[clipId] ?? manifest?.info[clipId] ?? null;
}

export type ExerciseRef = { id?: string | null; name?: string | null };

/**
 * The clip id for an exercise, or null when it has none. Most screens only
 * know the name (the picker, the built-in library, Drona's replies), so the
 * catalog id is tried first and the whole name second.
 */
export function exerciseClipId(ex: ExerciseRef | null | undefined): string | null {
  if (!ex) return null;
  return findClipId(ex, (id) => id in BUNDLED_CLIPS || !!manifest?.clips[id], names());
}

/** The still shown in lists and before the clip's first frame. Null for an R2-only clip. */
export function exerciseClipPoster(clipId: string): ClipPoster | null {
  const still = BUNDLED_POSTERS[clipId];
  if (still == null) return null;
  return typeof still === 'number' ? { source: still, cell: null } : { source: still[0], cell: still[1] };
}

/** One picture, or one cell of a sheet with 4 x 4 of them. Draw it with <ClipStill>. */
export type ClipPoster = { source: number; cell: number | null };

/** The clip's catalog name, for labels when the caller has none. */
export function exerciseClipName(clipId: string): string | null {
  return info(clipId)?.[0] ?? null;
}

/** True for a clip drawn on a dark stage (the tile behind it matches). */
export function exerciseClipIsDark(clipId: string): boolean {
  return info(clipId)?.[1] === 'd';
}

/**
 * Loads the R2 manifest: the stored copy at once, a fresh one when the stored
 * copy is over 12 h old. Never throws; offline keeps the last copy.
 */
export function loadClipManifest(now = Date.now()): Promise<ClipManifest | null> {
  if (!CLIP_BASE_URL) return Promise.resolve(null);
  if (!manifestIsStale(manifest, now)) return Promise.resolve(manifest);
  if (loading) return loading;
  // After a failed fetch, wait a while before the next try: every clip view
  // calls this, and offline it would otherwise ask again on each one.
  if (now - lastFailAt < MANIFEST_RETRY_MS) return Promise.resolve(manifest);
  loading = (async () => {
    try {
      if (!manifest) {
        const stored = await AsyncStorage.getItem(STORE_KEY).catch(() => null);
        const parsed = stored ? JSON.parse(stored) as ClipManifest : null;
        if (parsed && typeof parsed.fetchedAt === 'number') {
          setManifest(parseClipManifest(parsed, parsed.fetchedAt));
        }
      }
      if (manifestIsStale(manifest, now)) {
        // A hung request, or a body that stalls after the headers came, would
        // hold `loading` and block every later try: one deadline covers the
        // request and reading the body, and it aborts both.
        const ctl = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const deadline = new Promise<never>((_, reject) => {
          timer = setTimeout(() => { ctl.abort(); reject(new Error('manifest timeout')); }, MANIFEST_TIMEOUT_MS);
        });
        const body = await Promise.race([
          (async () => {
            const res = await fetch(`${CLIP_BASE_URL}/manifest.json`, { signal: ctl.signal });
            return res.ok ? await res.json() : null;
          })(),
          deadline,
        ]).finally(() => clearTimeout(timer));
        const fresh = body != null ? parseClipManifest(body, now) : null;
        if (fresh) {
          setManifest(fresh);
          AsyncStorage.setItem(STORE_KEY, JSON.stringify(fresh)).catch(() => {});
        } else {
          lastFailAt = now;
        }
      }
    } catch {
      // Offline or a bad response: keep whatever copy we have.
      lastFailAt = now;
    } finally {
      loading = null;
    }
    return manifest;
  })();
  return loading;
}
