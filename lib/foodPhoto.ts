/**
 * Photo food logging in the app (server side: ai-coach/foodPhoto.ts).
 *
 * The food box's camera button opens app/food-photo.tsx. The user takes one
 * photo (and may add a second angle), adds a note, and taps Send. The screen
 * leaves the photos here and goes back; /nutrition takes them once on focus and
 * runs its own parse, the same hand-off lib/pendingParse uses for food search.
 *
 * Three locks keep the button away from builds and users it is not for:
 *   1. the PostHog flag `food-photo` (variant "on"), so it can be turned off
 *      with no release;
 *   2. the binary: app versions before FOOD_PHOTO_FROM_VERSION (1.0.6) still
 *      carry the old camera prompt ("your video is never uploaded"), which a
 *      meal photo would break, so they never show it;
 *   3. the server's own FOOD_PHOTO flag, which answers a photo with "type it"
 *      while off.
 *
 * No imports, so Deno can test it directly: deno test lib/foodPhoto.test.ts
 */

/** What a build sends in `supports` to say it can send photos. Mirrors
 *  CLIENT_CAP_FOOD_PHOTO in the ai-coach function. */
import { tr } from './i18n.ts';
export const FOOD_PHOTO_CAPABILITY = 'food_photo' as const;
/** This build tells the person, on the photo screen, that we keep the photo
 *  (PHOTO_KEPT_NOTICE). The server keeps photos only from builds that say this.
 *  Mirrors CLIENT_CAP_PHOTO_KEPT in _shared/foodPhotoKeep.ts. */
export const PHOTO_KEPT_CAPABILITY = 'food_photo_kept' as const;
export const PHOTO_KEPT_NOTICE = tr('I keep this photo to check and improve my reading.');

export const FOOD_PHOTO_FLAG = 'food-photo';

/** The first app version whose camera prompt (app.json
 *  NSCameraUsageDescription) covers meal photos. Versions, not build numbers,
 *  like lib/voiceInput VOICE_FROM_VERSION: every 1.0.6 build carries the new
 *  prompt, whatever number the store gave it. */
export const FOOD_PHOTO_FROM_VERSION = [1, 0, 6];

/** Long edge in pixels. About 2,350 image tokens per photo at 4:3 (Claude's
 *  vision guide: larger images are scaled down server side anyway, so a
 *  bigger upload only costs time). */
export const PHOTO_LONG_EDGE = 1568;
/** One JPEG pass at this quality (0 to 100). */
export const PHOTO_JPEG_QUALITY = 80;

/** The quality the gallery picker is asked for (0 to 1). Just under 1 on
 *  purpose: below 1 the Android picker decodes and re-encodes the photo with
 *  its rotation drawn into the pixels. At 1 it hands the file over as it is,
 *  rotated only by an EXIF flag that our own decoder ignores, and a sideways
 *  photo is read worse. Our one real JPEG pass (PHOTO_JPEG_QUALITY) follows. */
export const PHOTO_PICK_QUALITY = 0.95;

/** The one image out of a gallery picker's answer, or null: a cancel, an
 *  empty pick, a video, or anything that is not a file to read. Takes the
 *  answer as unknown, so a picker that changes shape is a "nothing", not a
 *  crash. */
export function pickedPhoto(result: unknown): { uri: string } | null {
  if (!result || typeof result !== 'object') return null;
  const r = result as { canceled?: unknown; assets?: unknown };
  if (r.canceled === true || !Array.isArray(r.assets) || r.assets.length === 0) return null;
  const a = r.assets[0] as { uri?: unknown; type?: unknown } | null;
  if (!a || typeof a.uri !== 'string' || a.uri.length === 0) return null;
  if (a.type !== undefined && a.type !== null && a.type !== 'image') return null;
  return { uri: a.uri };
}
export const PHOTO_MAX_IMAGES = 2;

/** The shape of the big photo on the review step (width / height): the photo's
 *  own shape, kept between a tall 4:5 and a wide 4:3 so the note stays on screen. */
export function photoFrameAspect(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0.8;
  return Math.min(4 / 3, Math.max(0.8, width / height));
}

/** The longest note the photo screen takes. */
export const PHOTO_NOTE_MAX = 500;

/** One-tap notes under the photo: the things a picture hides and that move the
 *  numbers most (the cooking fat, how much was eaten). A tap writes the words
 *  into the note, so the server gets plain text and needs no new field. */
export const PHOTO_NOTE_CHIPS = [tr('Cooked in oil'), tr('Cooked in ghee'), tr('Cooked in butter'), tr('No oil'), tr('Ate half')] as const;

/** Two chips that cannot both be true. A tap on one takes the other out.
 *  Ghee or butter with "No oil" is a real meal, so only this pair is here. */
const PHOTO_NOTE_OPPOSITES: Record<string, string> = { [tr('Cooked in oil')]: tr('No oil'), [tr('No oil')]: tr('Cooked in oil') };

/** Where the chip's words stand alone in the note (between the start, the end
 *  or punctuation), in any letter case. Not inside a longer phrase: "ate half
 *  of it" is the user's own sentence, and a tap must never cut it. The match
 *  runs on the note itself, so the cut is right for every letter. */
function chipSpan(note: string, chip: string): { start: number; end: number } | null {
  if (!chip) return null;
  const words = chip.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(`(^|[,.;!?\\n])(\\s*)${words}(?=\\s*($|[,.;!?\\n]))`, 'i').exec(note);
  if (!m) return null;
  const start = m.index + m[1].length + m[2].length;
  return { start, end: start + chip.length };
}

/** True when the note already says this chip as its own piece. */
export function noteHasChip(note: string, chip: string): boolean {
  return chipSpan(note, chip) !== null;
}

/** The note with the chip's words taken out and the rest left clean. */
function withoutChip(note: string, chip: string): string {
  const span = chipSpan(note, chip);
  if (!span) return note;
  const before = note.slice(0, span.start).replace(/[\s,;]+$/, '');
  const after = note.slice(span.end).replace(/^[\s,;.!?]+/, '');
  // The piece that now leads the note takes the capital the old first piece had.
  if (!before) return /^[A-Z]/.test(note.trimStart()) ? `${after.charAt(0).toUpperCase()}${after.slice(1)}` : after;
  if (!after) return before;
  return /[.!?]$/.test(before) ? `${before} ${after}` : `${before}, ${after}`;
}

/** One tap on a chip: its words go after what is typed, a second tap takes
 *  them out again. A chip's opposite leaves when the chip goes in. Never
 *  writes past the note's limit. */
export function toggleNoteChip(note: string, chip: string): string {
  if (noteHasChip(note, chip)) return withoutChip(note, chip);
  const opposite = PHOTO_NOTE_OPPOSITES[chip];
  const typed = (opposite ? withoutChip(note, opposite) : note).trim();
  let next: string;
  if (!typed) next = chip;
  else if (/[.!?]$/.test(typed)) next = `${typed} ${chip}`;
  else next = `${typed.replace(/[,;]+$/, '')}, ${chip.charAt(0).toLowerCase()}${chip.slice(1)}`;
  return next.length > PHOTO_NOTE_MAX ? note : next;
}

/** The size to resize a photo to, or null for an empty one. Never enlarges. */
export function fitLongEdge(width: number, height: number): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  const long = Math.max(width, height);
  const k = long > PHOTO_LONG_EDGE ? PHOTO_LONG_EDGE / long : 1;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

// ── Real-world scale from a depth sensor ────────────────────────────────────
//
// A phone with a depth sensor that measures in metres (LiDAR on iPhone Pro)
// can say how far the camera was from the food. With the lens data that gives
// how many centimetres the whole photo spans, which is a better size cue for
// the photo read than a fork or a hand. Sent with the image as a hint; a phone
// without the sensor sends none and nothing else changes.

/** Whole centimetres. Mirrors PhotoScale in the ai-coach function. */
export interface PhotoScale {
  distance_cm: number;
  long_cm?: number;
  short_cm?: number;
}

/** A meal is photographed from about this far. Outside it the reading is a
 *  hole, the background, or not a meal photo. */
const DEPTH_MIN_M = 0.1;
const DEPTH_MAX_M = 2;

/** The camera's distance to what is in the MIDDLE of the frame, in metres:
 *  the median of the central 40% of a depth map (`stride` values per row, the
 *  first `width` of them real). The middle, because that is where the plate
 *  is; the median, because a depth map has holes and edges. null when under
 *  a third of the middle has a usable reading. */
export function centerDistanceM(values: ArrayLike<number>, width: number, height: number, stride: number): number | null {
  if (!(width > 0) || !(height > 0) || stride < width) return null;
  const x0 = Math.floor(width * 0.3), x1 = Math.ceil(width * 0.7);
  const y0 = Math.floor(height * 0.3), y1 = Math.ceil(height * 0.7);
  // At most about 2,500 samples however large the map is.
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 2500)));
  const ok: number[] = [];
  let seen = 0;
  for (let y = y0; y < y1; y += step) {
    for (let x = x0; x < x1; x += step) {
      seen++;
      const v = values[y * stride + x];
      if (typeof v === 'number' && v >= DEPTH_MIN_M && v <= DEPTH_MAX_M) ok.push(v);
    }
  }
  if (seen === 0 || ok.length < seen / 3) return null;
  ok.sort((a, b) => a - b);
  return ok[Math.floor(ok.length / 2)];
}

/** The scale to send: the distance, and with the lens data (a 3x3 intrinsic
 *  matrix for a `width` x `height` sensor: focal lengths in pixels on its
 *  diagonal) how much the whole photo spans at that distance. */
export function photoScaleFrom(
  distanceM: number | null,
  lens: { matrix: ArrayLike<number>; width: number; height: number } | null,
): PhotoScale | null {
  if (distanceM === null || !(distanceM >= DEPTH_MIN_M) || !(distanceM <= DEPTH_MAX_M)) return null;
  const distance_cm = Math.round(distanceM * 100);
  const fx = lens ? Number(lens.matrix[0]) : 0;
  const fy = lens ? Number(lens.matrix[4]) : 0;
  if (!lens || !(fx > 0) || !(fy > 0) || !(lens.width > 0) || !(lens.height > 0)) return { distance_cm };
  const a = (distanceM * lens.width / fx) * 100;
  const b = (distanceM * lens.height / fy) * 100;
  return { distance_cm, long_cm: Math.round(Math.max(a, b)), short_cm: Math.round(Math.min(a, b)) };
}

/** This binary may use the camera for meal photos. `version` is the app's
 *  own version (expo-application nativeApplicationVersion), "1.0.6". */
export function photoCameraAllowed(s: { os: string; version: string | null; dev: boolean }): boolean {
  if (s.os !== 'ios' && s.os !== 'android') return false;
  if (s.dev) return true;
  if (!s.version || !/^\d+(\.\d+)*$/.test(s.version.trim())) return false;
  const parts = s.version.trim().split('.').map((n) => parseInt(n, 10));
  for (let i = 0; i < FOOD_PHOTO_FROM_VERSION.length; i++) {
    const a = parts[i] ?? 0;
    const b = FOOD_PHOTO_FROM_VERSION[i];
    if (a !== b) return a > b;
  }
  return true;
}

/** Photo logging may run here: the flag is on and this binary's camera
 *  prompt covers meal photos. The camera screen checks it before it asks for
 *  the camera, and the food box before it sends a hand-off, so a deep link
 *  cannot reach either on a build the button would not show on. */
export function photoLoggingAllowed(s: { flag: string | null; os: string; version: string | null; dev: boolean }): boolean {
  return s.flag === 'on' && photoCameraAllowed(s);
}

/** The camera button shows in the food box and on the meal card. With a card
 *  under review the photo's foods JOIN that card (nutrition.tsx runParse).
 *  `busy`: a parse is running, or a failed Add still holds its meal for Retry,
 *  which a new send would throw away. */
export function photoButtonShows(s: {
  flag: string | null;
  os: string;
  version: string | null;
  dev: boolean;
  signedIn: boolean;
  busy: boolean;
}): boolean {
  return s.signedIn && !s.busy && photoLoggingAllowed(s);
}

/** A photo's foods join the card under review only when both are for the same
 *  diary day ("2026-12-19"). Food search can send a photo for another day while
 *  a card waits here, and a card is added to ONE day: joined, the photo's foods
 *  would land on the wrong one. Such a photo gets a card of its own. */
export function photoJoinsCard(cardDay: string | null, photoDay: string): boolean {
  return cardDay !== null && cardDay === photoDay;
}

/** Said on a card when its photo raised a question. The answer could not be
 *  tied to the photo beside a card, so the question is not asked there. */
export const PHOTO_UNSURE_ON_CARD = tr('I was not sure about that photo, so I added nothing from it. Send it again with a note, or type the food.');

/** Said on a photo's own card when another day's card was waiting. */
export const PHOTO_OTHER_DAY = tr('This photo is for another day, so it has its own card. Tap the arrow by your words to go back to the meal you had not added yet.');

// ── Hand-off from the camera screen ─────────────────────────────────────────

/** Same union as lib/foods MealType, kept local so this file stays import-free. */
export type PendingPhotoMeal = 'breakfast' | 'lunch' | 'dinner' | 'snack';

export interface PhotoShot {
  media_type: 'image/jpeg';
  /** Base64, no data: prefix. */
  data: string;
  /** The resized file, for the review screen. */
  uri: string;
  width: number;
  height: number;
  /** Measured by a depth sensor, when the phone has one. */
  scale?: PhotoScale;
  /** Chosen from the gallery, not taken now (for analytics only). */
  picked?: true;
}

export interface PendingPhoto {
  images: PhotoShot[];
  note: string;
  meal: PendingPhotoMeal;
  day: Date;
  at: number;
}

/** Long enough to outlast a parse still running on Nutrition, which the
 *  hand-off waits for; short enough that a lost one never surprises. */
export const PENDING_PHOTO_MAX_AGE_MS = 2 * 60_000;

let _pending: PendingPhoto | null = null;

/** Deletes a dropped hand-off's resized files (lib/foodPhotoCapture
 *  discardShots). Passed in so this file stays import-free. */
export type DropShots = (shots: PhotoShot[]) => void;

/** Leave photos for Nutrition. A newer hand-off replaces an older one, and
 *  the older one's files go to `drop`. */
export function setPendingPhoto(
  p: { images: PhotoShot[]; note: string; meal: PendingPhotoMeal; day: Date },
  now: number = Date.now(),
  drop?: DropShots,
): void {
  if (_pending) drop?.(_pending.images);
  const images = p.images.slice(0, PHOTO_MAX_IMAGES);
  _pending = images.length
    ? { images, note: p.note.replace(/\s+/g, ' ').trim(), meal: p.meal, day: new Date(p.day.getTime()), at: now }
    : null;
}

/** Take the waiting photos, if any. Reading them clears them. One too old
 *  to send has its files go to `drop`; a taken one is the caller's to delete. */
export function takePendingPhoto(now: number = Date.now(), drop?: DropShots): PendingPhoto | null {
  const p = _pending;
  _pending = null;
  if (!p) return null;
  if (now - p.at > PENDING_PHOTO_MAX_AGE_MS) {
    drop?.(p.images);
    return null;
  }
  return p;
}

// ── The card after a photo ──────────────────────────────────────────────────

/** The most photos one card keeps on top. The oldest goes first. */
export const CARD_PHOTOS_MAX = 6;

/** The photos on a card after one more send: a second photo joins the first,
 *  as its foods do. A card with any photo is drawn as the photo card. */
export function cardPhotos(before: readonly string[] | undefined, added: readonly string[]): string[] {
  return [...new Set([...(before ?? []), ...added.filter(Boolean)])].slice(-CARD_PHOTOS_MAX);
}

/** The photo files behind the food box. They stay on the phone while a card
 *  needs them, and `afterMs` longer, because Undo brings the card back. The
 *  wait is not tied to a screen, so a screen that closes cannot stop it.
 *  `remember` gets the list at every change: an app closed before the delete
 *  hands it to add() on the next start (keptPhotoFiles). */
export function photoKeeper(discard: (uris: string[]) => void, afterMs: number, remember: (uris: string[]) => void) {
  const files = new Set<string>();
  let held = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = () => { if (timer) clearTimeout(timer); timer = null; };
  const clear = () => {
    stop();
    if (held || !files.size) return;
    const uris = [...files];
    files.clear();
    discard(uris);
    remember([]);
  };
  const wait = () => { if (!held && !timer && files.size) timer = setTimeout(clear, afterMs); };
  return {
    /** With nothing on screen the wait starts here, so a photo that never
     *  gets a card goes too. A send holds them as soon as it starts. */
    add(uris: readonly string[]) {
      const before = files.size;
      for (const uri of uris) files.add(uri);
      if (files.size !== before) remember([...files]);
      wait();
    },
    /** Something on screen needs them. */
    hold() { held = true; stop(); },
    /** Nothing does any more. */
    release() { held = false; wait(); },
    /** The app or the screen goes away: delete now, unless a card holds them. */
    flush: clear,
  };
}

/** The list photoKeeper asked to remember, read back. */
export function keptPhotoFiles(raw: string | null): string[] {
  try {
    const list: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(list) ? list.filter((u): u is string => typeof u === 'string' && !!u) : [];
  } catch {
    return [];
  }
}

// ── A photo meal is never auto-logged ───────────────────────────────────────
//
// A photo's portions are a read the user checks first, so "Just log it" never
// applies to it. That has to hold through everything a photo meal can turn
// into: a question Drona asks about it, the user's answer, an answer that
// failed and is retried, and a second question. The food box marks the card
// `fromPhoto` at each step with these two rules.

/** The message being sent is about a photo meal: it answers the question on
 *  screen (`usesPending`: the pending meal is carried), or it is the Retry of
 *  an answer that failed to send. */
export function answersPhotoMeal(flow: { status: string; fromPhoto?: boolean }, usesPending: boolean): boolean {
  if (!flow.fromPhoto) return false;
  if (flow.status === 'declined') return usesPending;
  return flow.status === 'error';
}

/** The card after this send is still a photo meal's: the send was a photo or
 *  was about one, and Drona asked (again) instead of logging. */
export function staysPhotoMeal(s: { photo: boolean; answersPhoto: boolean; asksAgain: boolean }): boolean {
  return (s.photo || s.answersPhoto) && s.asksAgain;
}

/** What the food box shows for a photo send: the note, or a plain label when
 *  there is none, so a card never shows a blank request. */
export function photoShownText(note: string): string {
  return note.trim() || tr('Your meal photo');
}

/** The user's turn for a photo send, before the read's words replace it. */
const PHOTO_TURN = 'A photo of my meal.';
export function photoTurnText(note: string): string {
  const n = note.trim();
  return n ? `${PHOTO_TURN} ${n}` : PHOTO_TURN;
}

/** The conversation after a photo send that failed: its turn is taken back,
 *  so a Retry (which adds it again) does not leave it in twice. */
export function withoutPhotoTurn<T extends { role: 'user' | 'drona'; text: string }>(turns: T[]): T[] {
  const last = turns.length - 1;
  if (last < 0 || turns[last].role !== 'user' || !turns[last].text.startsWith(PHOTO_TURN)) return turns;
  return turns.slice(0, last);
}

/** The conversation after a photo meal: the user's last turn becomes the
 *  words the photo read made, so a follow-up ("the rice was one cup") is read
 *  against what the card was built from. */
export function withPhotoText<T extends { role: 'user' | 'drona'; text: string }>(turns: T[], photoText: string): T[] {
  const last = turns.length - 1;
  if (last < 0 || turns[last].role !== 'user') return turns;
  return [...turns.slice(0, last), { ...turns[last], text: photoText }];
}
