// Keeps food photos in a private bucket (until the account is deleted, the person
// asks, or we empty it; nothing expires by itself), so a wrong read can be
// looked at next to its picture and turned into an eval case.
//
// Secret FOOD_PHOTO_KEEP: unset or "off" = nobody, "on" = everyone, or account
// ids with commas. A minus leaves one person out ("on,-user_x"): the privacy
// page says people can ask us not to keep their photos.
//
// Only photos from an app build that tells the person we keep them are kept
// (CLIENT_CAP_PHOTO_KEPT). Older builds are read as before and never kept.
//
// A photo is at <user id>/<request id>-<n>.<ext>. The request id is the one in
// food_bar_traces, which already holds what the model read, so no table is
// needed. The bucket is private and has no policy: only the server reads it.

export const FOOD_PHOTO_BUCKET = "food-photos";

/** Mirrors PHOTO_KEPT_CAPABILITY in the app's lib/foodPhoto.ts. */
export const CLIENT_CAP_PHOTO_KEPT = "food_photo_kept";

export function keepsPhotosFor(raw: string | undefined, userId: string, supports: unknown): boolean {
  if (!Array.isArray(supports) || !supports.includes(CLIENT_CAP_PHOTO_KEPT)) return false;
  const words = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const has = (w: string) => words.some((x) => x.toLowerCase() === w);
  if (has("off") || words.includes(`-${userId}`)) return false;
  return has("on") || words.includes(userId);
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export function photoPath(userId: string, requestId: string, n: number, mediaType: string): string {
  return `${userId}/${requestId}-${n}.${EXT[mediaType] ?? "jpg"}`;
}

interface Failure { message: string }

/** The part of a storage bucket this file uses (supabase-js storage.from()). */
export interface PhotoBucket {
  upload(path: string, bytes: Uint8Array, opts: { contentType: string }): PromiseLike<{ error: Failure | null }>;
  list(folder: string, opts: { limit: number }): PromiseLike<{ data: { name: string }[] | null; error: Failure | null }>;
  remove(paths: string[]): PromiseLike<{ error: Failure | null }>;
}

/** Saves the photos of one request. For the background: the caller does not
 *  wait for it, and it never throws. A failure is a log line with no image. */
export async function keepFoodPhotos(
  bucket: PhotoBucket,
  userId: string,
  requestId: string,
  images: { media_type: string; data: string }[],
): Promise<number> {
  // The caller's own work goes first: decoding starts after it has let go.
  await new Promise((r) => setTimeout(r, 0));
  const saved = await Promise.all(images.map(async (img, i) => {
    try {
      const bytes = Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0));
      const { error } = await bucket.upload(photoPath(userId, requestId, i, img.media_type), bytes, { contentType: img.media_type });
      if (error) console.warn(`food photo not kept (${requestId}): ${error.message.slice(0, 120)}`);
      return !error;
    } catch (e) {
      console.warn(`food photo not kept (${requestId}): ${e instanceof Error ? e.name : "error"}`);
      return false;
    }
  }));
  return saved.filter(Boolean).length;
}

const PAGE = 100;

/** Deletes every kept photo of one account. Null when all are gone, else why
 *  not. A bucket that does not exist yet holds nothing. */
export async function deleteFoodPhotos(bucket: PhotoBucket, userId: string): Promise<string | null> {
  try {
    for (let i = 0; i < 1000; i++) {
      const { data, error } = await bucket.list(userId, { limit: PAGE });
      if (error) return /bucket not found/i.test(error.message) ? null : error.message;
      if (!data?.length) return null;
      const gone = await bucket.remove(data.map((f) => `${userId}/${f.name}`));
      if (gone.error) return gone.error.message;
    }
    return "too many photos";
  } catch (e) {
    return e instanceof Error ? e.message : "storage error";
  }
}
