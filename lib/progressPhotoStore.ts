/**
 * Progress photos on this phone, and the optional cloud copy: binds the rules
 * in lib/progressPhotos.ts to AsyncStorage, the app's own folder and Supabase.
 *
 * Files are in <documents>/progress-photos/<account>/<photo id>.jpg. Only the
 * name is ever saved: iOS moves the app's folder at each update, so a stored
 * full address would be dead after one.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SupabaseClient } from '@supabase/supabase-js';
import * as Application from 'expo-application';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import { loadImage, type Image as NitroImage } from 'react-native-nitro-image';
import type { Photo } from 'react-native-vision-camera';

import { getFlagVariant } from '@/lib/analytics';
import { dailyMetricDb, localDayISO } from '@/lib/bodyLogSync';
import { discardShots, loadPicker } from '@/lib/foodPhotoCapture';
import { fitLongEdge, photoCameraAllowed, pickedPhoto } from '@/lib/foodPhoto';
import type { Asks } from '@/lib/progressAsk';
import {
  photoBook, photoFromRow, rowFromPhoto, takenDay,
  type CloudState, type PhotoBook, type PhotoCloud,
} from '@/lib/progressPhotos';

const BUCKET = 'progress-photos';
/** PostHog flag, 'on' = the cloud copy is offered. Off until the migration, the
 *  delete-account deploy and the privacy text are live. */
const CLOUD_FLAG = 'progress-photos-cloud';
const JPEG_QUALITY = 85;

export async function cloudOffered(): Promise<boolean> {
  if (__DEV__ && process.env.EXPO_PUBLIC_PROGRESS_CLOUD_DEV === '1') return true;
  return (await getFlagVariant(CLOUD_FLAG, 'off')).variant === 'on';
}

const folder = (userId: string) => new Directory(Paths.document, 'progress-photos', userId.replace(/[^A-Za-z0-9_-]/g, '_'));
const fileOf = (userId: string, id: string) => new File(folder(userId), `${id}.jpg`);
export const photoUri = (userId: string, id: string): string => fileOf(userId, id).uri;

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`;

const listeners = new Set<() => void>();
export function onPhotosChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

const books = new Map<string, PhotoBook>();
/** One book per account for the whole app: it is what puts changes in a line. */
export function bookFor(userId: string): PhotoBook {
  let b = books.get(userId);
  if (!b) {
    b = photoBook({
      userId, newId, store: AsyncStorage,
      onChange: () => listeners.forEach((l) => l()),
      files: {
        async save(id, fromUri) {
          folder(userId).create({ intermediates: true, idempotent: true });
          new File(fromUri).copy(fileOf(userId, id));
        },
        has: (id) => fileOf(userId, id).exists,
        async remove(id) { const f = fileOf(userId, id); if (f.exists) f.delete(); },
        async removeAll() { const d = folder(userId); if (d.exists) d.delete(); },
      },
    });
    books.set(userId, b);
  }
  return b;
}

/** After the account was deleted. Never throws: the account is already gone. */
export async function wipeProgressPhotos(userId: string): Promise<void> {
  try { await AsyncStorage.removeItem(askKey(userId)); } catch { /* holds no photo */ }
  try { await bookFor(userId).wipe(); } catch (e) { console.warn('[progress photos] wipe failed', e); }
}

// ─── What was asked (lib/progressAsk) ────────────────────────────────────────

const askKey = (userId: string) => `overload_progress_ask:${userId}`;
/** null: not readable, so do not ask (it could be the tenth time). */
export async function readAsks(userId: string): Promise<Asks | null> {
  try {
    const raw = await AsyncStorage.getItem(askKey(userId));
    return raw ? JSON.parse(raw) as Asks : {};
  } catch { return null; }
}
export async function writeAsks(userId: string, asks: Asks): Promise<void> {
  try { await AsyncStorage.setItem(askKey(userId), JSON.stringify(asks)); } catch { /* asked again at worst */ }
}

// ─── A new photo: our camera, or the gallery ─────────────────────────────────

export interface PickedShot { uri: string; width: number; height: number; day: string | null; from: 'camera' | 'gallery' }

/** This binary has the phone's own picker (it needs no permission). */
export const canPickPhoto = (): boolean => loadPicker() !== null;
/** This binary's camera prompt covers photos (the same check as meal photos). */
export const canUseCamera = (): boolean =>
  photoCameraAllowed({ os: Platform.OS, version: Application.nativeApplicationVersion, dev: __DEV__ });
export const canAddPhoto = (): boolean => canUseCamera() || canPickPhoto();

/** Drawn again upright at our size, so no place or camera data stays in the file. */
async function shotFrom(image: NitroImage, day: string | null, from: PickedShot['from']): Promise<PickedShot> {
  const size = fitLongEdge(image.width, image.height);
  if (!size) throw new Error('empty photo');
  const small = await image.resizeAsync(size.width, size.height);
  try {
    const path = await small.saveToTemporaryFileAsync('jpg', JPEG_QUALITY);
    return {
      uri: path.startsWith('file://') ? path : `file://${path}`,
      width: Math.round(small.width), height: Math.round(small.height), day, from,
    };
  } finally { small.dispose(); }
}

/** A photo our camera just took. Nothing goes to the person's gallery. */
export async function cameraShot(photo: Photo): Promise<PickedShot> {
  try {
    const image = await photo.toImageAsync();
    try { return await shotFrom(image, localDayISO(), 'camera'); } finally { image.dispose(); }
  } finally { photo.dispose(); }
}

/**
 * One photo from the gallery, upright and at our size, with the day it was
 * taken. null when the person closed the picker.
 */
export async function pickProgressPhoto(): Promise<PickedShot | null> {
  const picker = loadPicker();
  if (!picker) return null;
  const result = await picker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: false, quality: 1, exif: true });
  const picked = pickedPhoto(result);
  if (!picked) return null;
  const exif = result.assets?.[0]?.exif ?? null;
  try {
    const image = await loadImage({ filePath: picked.uri });
    try { return await shotFrom(image, takenDay(exif, localDayISO()), 'gallery'); } finally { image.dispose(); }
  } finally {
    discardShots([picked]);
  }
}

/** Every weigh-in, in kg. */
export async function weighIns(supabase: SupabaseClient, userId: string): Promise<{ day: string; kg: number }[]> {
  const rows = await dailyMetricDb(supabase, userId, 'bodyweight_kg').loadRows();
  return rows.map((r) => ({ day: r.metric_date, kg: Number(r.value) }));
}

// ─── The cloud ───────────────────────────────────────────────────────────────

const must = <T>(r: { data: T; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data;
};

export function photoCloud(supabase: SupabaseClient, userId: string): PhotoCloud {
  const files = supabase.storage.from(BUCKET);
  const path = (id: string) => `${userId}/${id}.jpg`;
  return {
    async state() {
      const row = must(await supabase.from('progress_photo_cloud').select('state').eq('user_id', userId).maybeSingle());
      return ((row as { state?: CloudState } | null)?.state ?? null);
    },
    async setState(state) {
      if (state === null) must(await supabase.from('progress_photo_cloud').delete().eq('user_id', userId));
      else must(await supabase.from('progress_photo_cloud').upsert({
        user_id: userId, state, updated_at: new Date().toISOString(),
        // The yes for AI ends with the cloud copy. Keep both in this one write: the
        // database refuses ai = true in any state but "on".
        ...(state === 'closing' ? { ai: false } : {}),
      }));
    },
    async rows() {
      const out: Record<string, unknown>[] = [];
      for (let at = 0; ; at += 1000) {
        const page = must(await supabase.from('progress_photos').select('*').eq('user_id', userId).order('id').range(at, at + 999)) ?? [];
        out.push(...page);
        if (page.length < 1000) return out.map(photoFromRow);
      }
    },
    async uploadFile(id) {
      const bytes = await fileOf(userId, id).bytes();
      // A copy, so the buffer holds this photo and nothing else.
      must(await files.upload(path(id), bytes.slice().buffer as ArrayBuffer, { contentType: 'image/jpeg', upsert: true }));
    },
    async saveRow(p) {
      must(await supabase.from('progress_photos').upsert(rowFromPhoto(p, userId)));
    },
    async deletePhoto(id, at) {
      must(await supabase.from('progress_photos').upsert({
        id, user_id: userId, deleted: true, edited_at_ms: at,
        taken_on: null, pose: null, weight_kg: null, width: null, height: null, frame: null, added_at_ms: null,
      }));
      must(await files.remove([path(id)]));
    },
    async download(id) {
      const link = must(await files.createSignedUrl(path(id), 120));
      if (!link) throw new Error('no link');
      folder(userId).create({ intermediates: true, idempotent: true });
      // Into the cache first: a download that stops halfway must not look like a photo.
      const part = new File(Paths.cache, `progress-${id}.jpg`);
      if (part.exists) part.delete();
      await File.downloadFileAsync(link.signedUrl, part);
      const to = fileOf(userId, id);
      if (to.exists) to.delete();
      part.move(to);
    },
    async purge() {
      // Files first, rows last: rows still there mean the job is not done.
      for (;;) {
        const page = must(await files.list(userId, { limit: 100 })) ?? [];
        if (page.length === 0) break;
        const gone = must(await files.remove(page.map((f) => `${userId}/${f.name}`))) ?? [];
        if (gone.length === 0) throw new Error('cloud photos were not deleted');
      }
      must(await supabase.from('progress_photos').delete().eq('user_id', userId));
    },
  };
}

/** The second yes: the person's own connected ChatGPT or Claude may open the
 *  cloud copies (supabase/functions/mcp/photoTools.ts). Off until they say so. */
export async function readPhotoAi(supabase: SupabaseClient, userId: string): Promise<boolean> {
  const row = must(await supabase.from('progress_photo_cloud').select('ai').eq('user_id', userId).maybeSingle());
  return (row as { ai?: boolean } | null)?.ai === true;
}
export async function setPhotoAi(supabase: SupabaseClient, userId: string, ai: boolean): Promise<void> {
  const rows = must(await supabase.from('progress_photo_cloud').update({ ai }).eq('user_id', userId).eq('state', 'on').select('ai'));
  if (ai && !(rows as unknown[] | null)?.length) throw new Error('the cloud is not on');
}
