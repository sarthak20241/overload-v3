/**
 * Progress photos: the rules.
 *
 * A person keeps photos of their body by pose (front, side, back) and puts two
 * next to each other. The photos live on the phone. A copy goes to our private
 * cloud only after the person says yes; closing the question is not a yes.
 *
 * The phone's list is the one the screens read, with or without a cloud copy.
 * Each account has its own list and folder, so a second person who signs in on
 * the same phone never sees the first one's photos.
 *
 * Pure: storage, files and the cloud are passed in (lib/progressPhotoStore.ts
 * does that). Tested in progressPhotos.test.ts.
 */

import { tr } from './i18n.ts';
export type Pose = 'front' | 'side' | 'back';
export const POSES: readonly Pose[] = ['front', 'side', 'back'];
export const POSE_LABEL: Record<Pose, string> = { front: tr('Front'), side: tr('Side'), back: tr('Back||side') };

/** How the photo sits in its frame. x and y are parts of the frame's width and
 *  height, so the same numbers work at every size (screen, share picture). */
export interface Frame { scale: number; x: number; y: number }
export const FULL_FRAME: Frame = { scale: 1, x: 0, y: 0 };
export const MAX_ZOOM = 4;
/** Every frame is this shape (width / height). */
export const PANE_ASPECT = 3 / 4;

export interface ProgressPhoto {
  id: string;
  /** The local day it was taken, YYYY-MM-DD. */
  day: string;
  pose: Pose;
  weightKg: number | null;
  width: number;
  height: number;
  frame: Frame;
  addedAt: number;
  /** The last change to anything but the picture. The newer one wins between phones. */
  editedAt: number;
}

/** A row of the phone's list. `deleted`: gone from the screens, waiting for the cloud copy to go too. */
type Stored = ProgressPhoto & { deleted?: true };

// ─── Frame ───────────────────────────────────────────────────────────────────

/** The photo's size in parts of the frame, so that it covers the frame. */
export function coverSize(width: number, height: number, paneAspect = PANE_ASPECT): { w: number; h: number } {
  const aspect = width > 0 && height > 0 ? width / height : paneAspect;
  return { w: Math.max(1, aspect / paneAspect), h: Math.max(1, paneAspect / aspect) };
}

/** Keeps the photo over the whole frame: no empty edge at any zoom. */
export function clampFrame(f: Frame, width: number, height: number): Frame {
  'worklet';
  const aspect = width > 0 && height > 0 ? width / height : 0.75;
  const w = Math.max(1, aspect / 0.75);
  const h = Math.max(1, 0.75 / aspect);
  const scale = Math.min(4, Math.max(1, f.scale || 1));
  const mx = (w * scale - 1) / 2;
  const my = (h * scale - 1) / 2;
  return { scale, x: Math.min(mx, Math.max(-mx, f.x || 0)), y: Math.min(my, Math.max(-my, f.y || 0)) };
}

// ─── Day and weight ──────────────────────────────────────────────────────────

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Days since 1970, or NaN when it is not a real date (2026-02-31). */
export function dayNumber(day: string): number {
  const m = DAY.exec(day);
  if (!m) return NaN;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === day ? t / 86_400_000 : NaN;
}

/**
 * The day a photo was taken, from the data in the file, or null. A photo sent
 * through a chat app has none, and a camera with a wrong clock can say a day
 * that has not come yet.
 */
export function takenDay(exif: unknown, today: string): string | null {
  if (!exif || typeof exif !== 'object') return null;
  const e = exif as Record<string, unknown>;
  for (const key of ['DateTimeOriginal', 'DateTimeDigitized']) {
    const v = e[key];
    if (typeof v !== 'string') continue;
    const day = v.slice(0, 10).replace(/:/g, '-');
    const n = dayNumber(day);
    if (Number.isFinite(n) && n > 0 && n <= dayNumber(today)) return day;
  }
  return null;
}

export const WEIGHT_NEAR_DAYS = 14;

/** The weigh-in for a photo: that day's, else the nearest within two weeks. */
export function weightNear(log: { day: string; kg: number }[], day: string): { day: string; kg: number } | null {
  const at = dayNumber(day);
  let best: { day: string; kg: number } | null = null;
  let bestGap = Infinity;
  for (const w of log) {
    const gap = Math.abs(dayNumber(w.day) - at);
    if (!(gap <= WEIGHT_NEAR_DAYS) || !(w.kg > 0)) continue;
    if (gap < bestGap || (gap === bestGap && best && w.day < best.day)) { best = w; bestGap = gap; }
  }
  return best ? { day: best.day, kg: best.kg } : null;
}

const MONTHS = [tr('Jan'), tr('Feb'), tr('Mar'), tr('Apr'), tr('May'), tr('Jun'), tr('Jul'), tr('Aug'), tr('Sep'), tr('Oct'), tr('Nov'), tr('Dec')];
export function dayText(day: string): string {
  const m = DAY.exec(day);
  return m ? `${+m[3]} ${MONTHS[+m[2] - 1]} ${m[1]}` : day;
}

/** The time between two photos, in the biggest unit that still says something. */
export function gapText(a: string, b: string): string {
  const days = Math.abs(dayNumber(b) - dayNumber(a));
  if (!Number.isFinite(days)) return '';
  if (days === 0) return tr('Same day');
  if (days < 14) return days === 1 ? tr('1 day') : tr('{days} days', { days });
  const weeks = Math.round(days / 7);
  if (days < 182) return weeks === 1 ? tr('1 week') : tr('{weeks} weeks', { weeks });
  const months = Math.round(days / 30.44);
  if (months < 24) return months === 1 ? tr('1 month') : tr('{months} months', { months });
  const years = Math.round(months / 12);
  return years === 1 ? tr('1 year') : tr('{years} years', { years });
}

// ─── Which two ───────────────────────────────────────────────────────────────

export const byDay = (a: ProgressPhoto, b: ProgressPhoto): number =>
  a.day === b.day ? a.addedAt - b.addedAt : a.day < b.day ? -1 : 1;

export const ofPose = (photos: ProgressPhoto[], pose: Pose): ProgressPhoto[] =>
  photos.filter((p) => p.pose === pose).sort(byDay);

/** The photo a new one should match: the newest of that pose. */
export const lastOfPose = (photos: ProgressPhoto[], pose: Pose): ProgressPhoto | null => ofPose(photos, pose).pop() ?? null;

/** The camera's timer, in seconds. A phone that stands on a shelf needs one. */
export const TIMERS = [0, 3, 10] as const;
export const nextTimer = (now: number): number => TIMERS[(TIMERS.findIndex((t) => t === now) + 1) % TIMERS.length];

/** The oldest and the newest of a pose. */
export function firstPair(photos: ProgressPhoto[], pose: Pose): [string | null, string | null] {
  const l = ofPose(photos, pose);
  return [l[0]?.id ?? null, l.length > 1 ? l[l.length - 1].id : null];
}

/** The pose to open on: one that can be compared, the latest first. */
export function openPose(photos: ProgressPhoto[]): Pose {
  const latest = [...photos].sort(byDay).reverse();
  return latest.find((p) => photos.some((q) => q.id !== p.id && q.pose === p.pose))?.pose ?? latest[0]?.pose ?? 'front';
}

/**
 * The two on screen after the list changed: a choice still in the list stays,
 * and an empty or lost place is filled. The older one is always on the left.
 */
export function keepPair(photos: ProgressPhoto[], pose: Pose, pair: [string | null, string | null]): [string | null, string | null] {
  const l = ofPose(photos, pose);
  const has = (id: string | null) => id !== null && l.some((p) => p.id === id);
  const kept = pair.filter(has) as string[];
  if (kept.length === 0 || (kept.length === 2 && kept[0] === kept[1])) return firstPair(photos, pose);
  if (kept.length === 1) {
    const rest = l.filter((p) => p.id !== kept[0]);
    if (rest.length === 0) return [kept[0], null];
    kept.push((has(pair[0]) ? rest[rest.length - 1] : rest[0]).id);
  }
  const at = (id: string) => l.findIndex((p) => p.id === id);
  return at(kept[0]) <= at(kept[1]) ? [kept[0], kept[1]] : [kept[1], kept[0]];
}

// ─── The question about the cloud ────────────────────────────────────────────

/** What this person said on this phone. `asked`: how many times we showed it. */
export interface CloudAnswer { said: 'phone' | null; asked: number }

/** After the first photo, and once more after the third if they only closed it. */
export function askForCloud(s: { available: boolean; on: boolean; answer: CloudAnswer; count: number }): boolean {
  if (!s.available || s.on || s.answer.said !== null) return false;
  return s.answer.asked === 0 ? s.count >= 1 : s.answer.asked === 1 && s.count >= 3;
}

// ─── The phone's list ────────────────────────────────────────────────────────

export interface TextStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
export interface PhotoFiles {
  /** Copies a prepared picture into this account's folder. */
  save(id: string, fromUri: string): Promise<void>;
  has(id: string): boolean;
  /** Never throws for a file that is not there. */
  remove(id: string): Promise<void>;
  removeAll(): Promise<void>;
}

/** The account's cloud setting. 'closing': turned off, copies still being deleted. */
export type CloudState = 'on' | 'closing' | null;
export interface CloudRow {
  id: string;
  deleted: boolean;
  editedAt: number;
  /** Null on a deleted row: nothing about the photo is kept. */
  photo: ProgressPhoto | null;
}
export interface PhotoCloud {
  state(): Promise<CloudState>;
  setState(s: CloudState): Promise<void>;
  rows(): Promise<CloudRow[]>;
  uploadFile(id: string): Promise<void>;
  saveRow(p: ProgressPhoto): Promise<void>;
  /** Marks the row deleted, then deletes the file. Safe to run again. */
  deletePhoto(id: string, at: number): Promise<void>;
  /** Puts the cloud file into this phone's folder. */
  download(id: string): Promise<void>;
  /** Deletes every file and row of this account. */
  purge(): Promise<void>;
}

const readList = (raw: string | null): Stored[] => {
  if (raw === null) return [];
  // A list that cannot be read must stop here. Read as empty, the next save
  // would write over it and every photo would be lost.
  const v = JSON.parse(raw);
  if (!Array.isArray(v)) throw new Error('progress photo list is not a list');
  return v as Stored[];
};

export type NewPhoto = Pick<ProgressPhoto, 'day' | 'pose' | 'weightKg' | 'width' | 'height'>;
export type PhotoChange = Partial<Pick<ProgressPhoto, 'day' | 'pose' | 'weightKg' | 'frame'>>;

export function photoBook(d: {
  userId: string;
  store: TextStore;
  files: PhotoFiles;
  newId: () => string;
  now?: () => number;
  onChange?: () => void;
}) {
  const key = `overload_progress_photos:${d.userId}`;
  const answerKey = `overload_progress_photos_cloud:${d.userId}`;
  const now = d.now ?? Date.now;

  // One change at a time: each reads the list, changes it and writes it.
  let tail: Promise<unknown> = Promise.resolve();
  const change = <T>(fn: (list: Stored[]) => { list: Stored[]; out: T }): Promise<T> => {
    const run = tail.then(async () => {
      const { list, out } = fn(readList(await d.store.getItem(key)));
      await d.store.setItem(key, JSON.stringify(list));
      d.onChange?.();
      return out;
    });
    tail = run.catch(() => {});
    return run;
  };
  const all = async () => { await tail; return readList(await d.store.getItem(key)); };
  const live = (l: Stored[]): ProgressPhoto[] => l.filter((p) => !p.deleted);

  const book = {
    async list(): Promise<ProgressPhoto[]> { return live(await all()); },

    /** The picture first, then the list: a listed photo always has its file. */
    async add(p: NewPhoto, fromUri: string): Promise<ProgressPhoto> {
      const at = now();
      const photo: ProgressPhoto = { ...p, id: d.newId(), frame: FULL_FRAME, addedAt: at, editedAt: at };
      await d.files.save(photo.id, fromUri);
      try {
        await change((l) => ({ list: [...l, photo], out: null }));
      } catch (e) {
        await d.files.remove(photo.id);
        throw e;
      }
      return photo;
    },

    async update(id: string, c: PhotoChange): Promise<void> {
      await change((l) => ({
        list: l.map((p) => (p.id === id ? { ...p, ...c, editedAt: Math.max(now(), p.editedAt + 1) } : p)),
        out: null,
      }));
    },

    /** Off the screens and off the phone now. The row stays until the cloud copy is gone. */
    async remove(id: string): Promise<void> {
      await change((l) => ({ list: l.map((p) => (p.id === id ? { ...p, deleted: true as const, editedAt: now() } : p)), out: null }));
      await d.files.remove(id);
    },

    async answer(): Promise<CloudAnswer> {
      try {
        const v = JSON.parse((await d.store.getItem(answerKey)) ?? 'null');
        return { said: v?.said === 'phone' ? 'phone' : null, asked: Number(v?.asked) || 0 };
      } catch { return { said: null, asked: 0 }; }
    },
    async setAnswer(a: CloudAnswer): Promise<void> { await d.store.setItem(answerKey, JSON.stringify(a)); },

    /**
     * Makes the phone and the cloud hold the same photos. Does nothing for a
     * person who did not turn the cloud on. One photo that fails does not stop
     * the others; `failed` counts them and the next run tries again. `onlyThere`
     * counts the failed ones that this phone does not have (or has an older
     * version of): deleting the cloud copies now would lose something.
     */
    async sync(cloud: PhotoCloud): Promise<{ state: CloudState; failed: number; onlyThere: number }> {
      const state = await cloud.state();
      if (state === null) {
        // No cloud copies, so nothing to wait for.
        if ((await all()).some((p) => p.deleted)) await change((l) => ({ list: l.filter((p) => !p.deleted), out: null }));
        return { state, failed: 0, onlyThere: 0 };
      }
      if (state === 'closing') {
        await cloud.purge();
        await cloud.setState(null);
        return { state: null, failed: 0, onlyThere: 0 };
      }
      const rows = new Map((await cloud.rows()).map((r) => [r.id, r]));
      const mine = new Map((await all()).map((p) => [p.id, p]));
      let failed = 0, onlyThere = 0;
      const step = async (fn: () => Promise<void>, there: () => boolean) => {
        try { await fn(); } catch { failed++; if (there()) onlyThere++; }
      };
      const forget = (id: string) => change((l) => ({ list: l.filter((p) => p.id !== id), out: null }));

      for (const p of mine.values()) {
        const r = rows.get(p.id);
        await step(async () => {
          if (p.deleted) {
            // Also with no row: the file can be up when saving its row failed.
            await cloud.deletePhoto(p.id, p.editedAt);
            await forget(p.id);
          } else if (r?.deleted) {
            await forget(p.id);
            await d.files.remove(p.id);
          } else if (!r) {
            await cloud.uploadFile(p.id);
            await cloud.saveRow(p);
          } else {
            if (!d.files.has(p.id)) await cloud.download(p.id);
            if (p.editedAt > r.editedAt) await cloud.saveRow(p);
            else if (r.photo && r.editedAt > p.editedAt) {
              const theirs = r.photo;
              await change((l) => ({ list: l.map((q) => (q.id === p.id && q.editedAt < theirs.editedAt && !q.deleted ? theirs : q)), out: null }));
            }
          }
        }, () => !p.deleted && !!r && !r.deleted && (!d.files.has(p.id) || r.editedAt > p.editedAt));
      }
      for (const r of rows.values()) {
        if (mine.has(r.id) || r.deleted || !r.photo) continue;
        const photo = r.photo;
        await step(async () => {
          await cloud.download(r.id);
          await change((l) => ({ list: l.some((p) => p.id === r.id) ? l : [...l, photo], out: null }));
        }, () => true);
      }
      return { state, failed, onlyThere };
    },

    async turnOn(cloud: PhotoCloud): Promise<{ failed: number }> {
      // A turn-off that did not finish must end first, or it would delete the new copies.
      if ((await cloud.state()) === 'closing') await cloud.purge();
      await cloud.setState('on');
      return book.sync(cloud);
    },

    /**
     * Every photo comes to this phone first. If one cannot, nothing is deleted
     * and this throws. A photo that could not go UP is here already, so it never
     * keeps the cloud on. A delete that stops halfway goes on at the next sync.
     */
    async turnOff(cloud: PhotoCloud): Promise<void> {
      const { onlyThere } = await book.sync(cloud);
      if (onlyThere > 0) throw new Error('not every photo is on this phone');
      await cloud.setState('closing');
      await book.setAnswer({ said: 'phone', asked: 2 });
      await cloud.purge();
      await cloud.setState(null);
    },

    /** The account is gone: so are its photos on this phone. */
    async wipe(): Promise<void> {
      await tail;
      await d.store.removeItem(key);
      await d.store.removeItem(answerKey);
      await d.files.removeAll();
      d.onChange?.();
    },
  };
  return book;
}
export type PhotoBook = ReturnType<typeof photoBook>;

// ─── Cloud rows ──────────────────────────────────────────────────────────────

/** What the cloud takes (the check on progress_photos.weight_kg). A weigh-in
 *  outside it stays on the phone, and the photo goes up without a weight. */
const cloudKg = (kg: number | null): number | null => (kg !== null && kg >= 20 && kg <= 400 ? kg : null);

export function rowFromPhoto(p: ProgressPhoto, userId: string): Record<string, unknown> {
  return {
    id: p.id, user_id: userId, taken_on: p.day, pose: p.pose, weight_kg: cloudKg(p.weightKg),
    width: p.width, height: p.height, frame: p.frame, added_at_ms: p.addedAt, edited_at_ms: p.editedAt, deleted: false,
  };
}

/** A row as PostgREST gives it. Numbers can arrive as text. */
export function photoFromRow(r: Record<string, unknown>): CloudRow {
  const editedAt = Number(r.edited_at_ms) || 0;
  const id = String(r.id);
  if (r.deleted === true) return { id, deleted: true, editedAt, photo: null };
  const width = Number(r.width), height = Number(r.height);
  const kg = r.weight_kg === null || r.weight_kg === undefined ? null : Number(r.weight_kg);
  return {
    id, deleted: false, editedAt,
    photo: {
      id, day: String(r.taken_on), pose: POSES.includes(r.pose as Pose) ? (r.pose as Pose) : 'front',
      weightKg: kg !== null && kg > 0 ? kg : null, width, height,
      frame: clampFrame({ ...FULL_FRAME, ...(r.frame as Partial<Frame> | null) }, width, height),
      addedAt: Number(r.added_at_ms) || editedAt, editedAt,
    },
  };
}
