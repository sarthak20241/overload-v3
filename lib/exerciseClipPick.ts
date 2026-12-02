/**
 * Which form clip an exercise shows, and from where. Pure: no React, no
 * network, no assets, so the rules are tested on their own
 * (lib/exerciseClips.test.ts).
 *
 * Two homes for a clip:
 * - Bundled in the app at 400 px (assets/exercise-clips/<exercise id>.mp4).
 *   Plays at once and offline. Every clip that exists at build time is here.
 * - Cloudflare R2, behind CLIP_BASE_URL: `400/<id>.mp4` and `720/<id>.mp4`,
 *   plus `manifest.json` = { v: 1, clips: { <id>: <revision> },
 *   info: { <id>: [<catalog name>, 'w' | 'd'] } }. R2 holds the
 *   sharp 720 px copy of every clip and any clip added after the build. The
 *   revision goes in the URL (?r=), and the Worker stores each revision under
 *   its own key, so a re-cut clip never comes from an old cache.
 *
 * Order: the big view (hd) wants R2's 720 px first and keeps the bundled clip
 * behind it for offline; a list wants the bundled clip, and only falls back to
 * R2's 400 px for a clip the build does not have.
 */

export type ClipManifest = {
  /** exercise id -> revision (whole number, starts at 1, bumped on a re-cut) */
  clips: Record<string, number>;
  /**
   * id -> [catalog name, 'w' white stage | 'd' dark stage], for clips the build
   * does not have: rows find them by name and draw the right background.
   */
  info: Record<string, [string, 'w' | 'd']>;
  /** ms epoch when this copy was fetched */
  fetchedAt: number;
};

export type ClipSource =
  | { kind: 'bundled'; asset: number }
  | { kind: 'remote'; uri: string };

export const MANIFEST_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function clipUrl(base: string, id: string, size: 400 | 720, rev: number): string {
  return `${base.replace(/\/+$/, '')}/${size}/${encodeURIComponent(id)}.mp4?r=${rev}`;
}

export function clipSources(
  id: string,
  opts: {
    bundled: (id: string) => number | null;
    manifest: ClipManifest | null;
    base: string;
    hd: boolean;
  },
): ClipSource[] {
  const out: ClipSource[] = [];
  const local = opts.bundled(id);
  const rev = opts.base && opts.manifest ? opts.manifest.clips[id] : undefined;
  if (rev && opts.hd) out.push({ kind: 'remote', uri: clipUrl(opts.base, id, 720, rev) });
  if (local != null) out.push({ kind: 'bundled', asset: local });
  else if (rev && !opts.hd) out.push({ kind: 'remote', uri: clipUrl(opts.base, id, 400, rev) });
  return out;
}

/** Accepts the fetched JSON (object or string); null when it is not a manifest. */
export function parseClipManifest(raw: unknown, now: number): ClipManifest | null {
  let v: unknown = raw;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  const clips = (v as { clips?: unknown } | null)?.clips;
  if (!clips || typeof clips !== 'object' || Array.isArray(clips)) return null;
  const keep: Record<string, number> = {};
  for (const [id, rev] of Object.entries(clips as Record<string, unknown>)) {
    if (typeof rev === 'number' && Number.isInteger(rev) && rev > 0) keep[id] = rev;
  }
  const info: Record<string, [string, 'w' | 'd']> = {};
  const rawInfo = (v as { info?: unknown }).info;
  if (rawInfo && typeof rawInfo === 'object' && !Array.isArray(rawInfo)) {
    for (const [id, entry] of Object.entries(rawInfo as Record<string, unknown>)) {
      if (!(id in keep) || !Array.isArray(entry)) continue;
      const [name, stage] = entry as unknown[];
      if (typeof name === 'string' && name.trim() && (stage === 'w' || stage === 'd')) info[id] = [name, stage];
    }
  }
  return { clips: keep, info, fetchedAt: now };
}

export function manifestIsStale(m: ClipManifest | null, now: number): boolean {
  return !m || now - m.fetchedAt >= MANIFEST_MAX_AGE_MS;
}

/**
 * A name as it is compared: lower case, punctuation to spaces, and a plural
 * "s" dropped per word ("Pull-Ups" = "pull up"). A word ending in "ss" keeps
 * its letters ("press"). Both sides of a comparison go through this.
 */
export function normClipName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w) => (w.length > 2 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .join(' ');
}

/** id -> catalog name, turned into normalized name -> id. The first id wins a tie. */
export function clipNameIndex(names: Record<string, string>): Map<string, string> {
  const index = new Map<string, string>();
  for (const id of Object.keys(names).sort()) {
    const key = normClipName(names[id]);
    if (key && !index.has(key)) index.set(key, id);
  }
  return index;
}

/**
 * The clip for an exercise: by catalog id when the caller has one, else by its
 * whole name. Never a partial match, so no exercise shows another one's form.
 */
export function findClipId(
  ex: { id?: string | null; name?: string | null },
  has: (id: string) => boolean,
  index: Map<string, string>,
): string | null {
  if (ex.id && has(ex.id)) return ex.id;
  const key = ex.name ? normClipName(ex.name) : '';
  return (key && index.get(key)) || null;
}
