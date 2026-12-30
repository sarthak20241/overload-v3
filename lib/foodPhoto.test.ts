// Run: deno test --allow-all lib/foodPhoto.test.ts
//
// Photo food logging in the app: when the camera button shows, how a photo is
// sized before upload, and the hand-off from the camera screen to the food box.

import { assert, assertEquals } from "jsr:@std/assert@1";
import { FakeTime } from "jsr:@std/testing@1/time";
import {
  FOOD_PHOTO_CAPABILITY,
  FOOD_PHOTO_FLAG,
  FOOD_PHOTO_FROM_VERSION,
  PHOTO_PICK_QUALITY,
  PHOTO_NOTE_CHIPS,
  PHOTO_NOTE_MAX,
  keptPhotoFiles,
  photoFrameAspect,
  photoKeeper,
  noteHasChip,
  toggleNoteChip,
  pickedPhoto,
  answersPhotoMeal,
  CARD_PHOTOS_MAX,
  cardPhotos,
  centerDistanceM,
  fitLongEdge,
  photoScaleFrom,
  PENDING_PHOTO_MAX_AGE_MS,
  PHOTO_LONG_EDGE,
  PHOTO_MAX_IMAGES,
  photoButtonShows,
  photoJoinsCard,
  photoCameraAllowed,
  photoLoggingAllowed,
  photoShownText,
  photoTurnText,
  setPendingPhoto,
  staysPhotoMeal,
  takePendingPhoto,
  withoutPhotoTurn,
  withPhotoText,
} from "./foodPhoto.ts";
import { CLIENT_CAP_FOOD_PHOTO, FOOD_PHOTO_MAX_IMAGES } from "../supabase/functions/ai-coach/foodPhoto.ts";

// ── sizing ──────────────────────────────────────────────────────────────────

Deno.test("size: the long edge goes to 1568 px, the shape is kept", () => {
  assertEquals(PHOTO_LONG_EDGE, 1568);
  assertEquals(fitLongEdge(4032, 3024), { width: 1568, height: 1176 });
  assertEquals(fitLongEdge(3024, 4032), { width: 1176, height: 1568 });
});

Deno.test("size: a photo already small enough is not enlarged", () => {
  assertEquals(fitLongEdge(1200, 900), { width: 1200, height: 900 });
});

Deno.test("size: never zero, never fractional", () => {
  const out = fitLongEdge(10000, 3)!;
  assertEquals(out.width, 1568);
  assertEquals(out.height, 1);
  assertEquals(fitLongEdge(0, 0), null);
});

// ── when the camera button shows ────────────────────────────────────────────

// A dev build.
const on = { flag: "on", os: "ios", version: "1.0.0", dev: true, signedIn: true, busy: false };

Deno.test("button: needs the flag on", () => {
  assertEquals(FOOD_PHOTO_FLAG, "food-photo");
  assert(photoButtonShows(on));
  assert(!photoButtonShows({ ...on, flag: "off" }));
  assert(!photoButtonShows({ ...on, flag: null }));
});

Deno.test("button: from app version 1.0.6, the first binary whose camera prompt covers meal photos", () => {
  // 1.0.5 and older still say "video is analysed on your phone and never
  // uploaded"; a meal photo would break that, so they never show the button.
  assertEquals(FOOD_PHOTO_FROM_VERSION, [1, 0, 6]);
  for (const os of ["ios", "android"] as const) {
    assert(!photoCameraAllowed({ os, version: "1.0.5", dev: false }), `${os}: 1.0.5`);
    assert(!photoCameraAllowed({ os, version: "0.9.9", dev: false }), `${os}: 0.9.9`);
    assert(photoCameraAllowed({ os, version: "1.0.6", dev: false }), `${os}: 1.0.6`);
    assert(photoCameraAllowed({ os, version: "1.0.10", dev: false }), `${os}: 1.0.10 is newer, not older`);
    assert(photoCameraAllowed({ os, version: "1.1", dev: false }), `${os}: 1.1`);
    assert(photoCameraAllowed({ os, version: "2.0.0", dev: false }), `${os}: 2.0.0`);
  }
  assert(!photoCameraAllowed({ os: "web", version: "9.9.9", dev: false }));
  assert(!photoCameraAllowed({ os: "ios", version: null, dev: false }));
  assert(!photoCameraAllowed({ os: "ios", version: "abc", dev: false }));
});

Deno.test("button: a dev build may use it to test", () => {
  assert(photoCameraAllowed({ os: "ios", version: "1.0.0", dev: true }));
  assert(!photoCameraAllowed({ os: "web", version: null, dev: true }));
});

Deno.test("allowed: the camera screen and the hand-off need the flag and the version, as the button does", () => {
  assert(photoLoggingAllowed({ flag: "on", os: "ios", version: "1.0.6", dev: false }));
  assert(!photoLoggingAllowed({ flag: "off", os: "ios", version: "1.0.6", dev: false }));
  assert(!photoLoggingAllowed({ flag: null, os: "ios", version: "1.0.6", dev: false }));
  assert(!photoLoggingAllowed({ flag: "on", os: "ios", version: "1.0.5", dev: false }));
});

Deno.test("button: signed in, and not while a parse runs or a failed Add waits", () => {
  const dev = { ...on, dev: true };
  assert(photoButtonShows(dev));
  assert(!photoButtonShows({ ...dev, signedIn: false }));
  assert(!photoButtonShows({ ...dev, busy: true }));
});

Deno.test("join: a photo joins the card only for the same diary day", () => {
  assert(photoJoinsCard("2026-12-19", "2026-12-19"));
  assert(!photoJoinsCard("2026-12-18", "2026-12-19"));
  assert(!photoJoinsCard(null, "2026-12-19"));
});

Deno.test("capability: the name the server reads", () => {
  assertEquals(FOOD_PHOTO_CAPABILITY, "food_photo");
});

Deno.test("app and server agree: capability name and photo count", () => {
  assertEquals(FOOD_PHOTO_CAPABILITY, CLIENT_CAP_FOOD_PHOTO);
  assertEquals(PHOTO_MAX_IMAGES, FOOD_PHOTO_MAX_IMAGES);
});

// ── hand-off from the camera screen ─────────────────────────────────────────

const img = { media_type: "image/jpeg" as const, data: "/9j/AAAA", uri: "file:///tmp/a.jpg", width: 1568, height: 1176 };

Deno.test("hand-off: taken once, with its note and meal", () => {
  setPendingPhoto({ images: [img], note: "  cooked in ghee ", meal: "lunch", day: new Date(2026, 10, 28) }, 1000);
  const p = takePendingPhoto(1500)!;
  assertEquals(p.note, "cooked in ghee");
  assertEquals(p.meal, "lunch");
  assertEquals(p.images.length, 1);
  assertEquals(takePendingPhoto(1600), null);
});

Deno.test("hand-off: at most two images, none is nothing", () => {
  setPendingPhoto({ images: [img, img, img], note: "", meal: "dinner", day: new Date() }, 0);
  assertEquals(takePendingPhoto(1)!.images.length, 2);
  setPendingPhoto({ images: [], note: "x", meal: "dinner", day: new Date() }, 0);
  assertEquals(takePendingPhoto(1), null);
});

Deno.test("hand-off: an old one is dropped, not sent out of nowhere", () => {
  setPendingPhoto({ images: [img], note: "", meal: "snack", day: new Date() }, 0);
  assertEquals(takePendingPhoto(PENDING_PHOTO_MAX_AGE_MS + 1), null);
});

Deno.test("hand-off: a dropped one's files are handed back to be deleted", () => {
  const dropped: string[][] = [];
  const drop = (shots: { uri: string }[]) => dropped.push(shots.map((s) => s.uri));
  const a = { ...img, uri: "file:///tmp/a.jpg" };
  const b = { ...img, uri: "file:///tmp/b.jpg" };
  // Replaced by a newer one.
  setPendingPhoto({ images: [a], note: "", meal: "snack", day: new Date() }, 0, drop);
  setPendingPhoto({ images: [b], note: "", meal: "snack", day: new Date() }, 1, drop);
  assertEquals(dropped, [["file:///tmp/a.jpg"]]);
  // Too old when taken.
  assertEquals(takePendingPhoto(PENDING_PHOTO_MAX_AGE_MS + 10, drop), null);
  assertEquals(dropped, [["file:///tmp/a.jpg"], ["file:///tmp/b.jpg"]]);
  // A taken one is the caller's to delete, not dropped here.
  setPendingPhoto({ images: [a], note: "", meal: "snack", day: new Date() }, 0, drop);
  assert(takePendingPhoto(1, drop));
  assertEquals(dropped.length, 2);
});

// ── the card after a photo ──────────────────────────────────────────────────

Deno.test("turns: the photo's turn becomes the words its read made", () => {
  const turns = [
    { role: "drona" as const, text: "Logged your breakfast." },
    { role: "user" as const, text: "A photo of my meal." },
  ];
  assertEquals(withPhotoText(turns, "dal tadka (~200 g)"), [
    { role: "drona", text: "Logged your breakfast." },
    { role: "user", text: "dal tadka (~200 g)" },
  ]);
  // Nothing to swap: the list is left as it is.
  assertEquals(withPhotoText([], "dal"), []);
  assertEquals(withPhotoText([{ role: "drona" as const, text: "hi" }], "dal"), [{ role: "drona", text: "hi" }]);
});

Deno.test("turns: a failed photo send takes its turn back, so a Retry does not add it twice", () => {
  const before = [{ role: "drona" as const, text: "Logged your breakfast." }];
  const sent = [...before, { role: "user" as const, text: photoTurnText("cooked in ghee") }];
  assertEquals(withoutPhotoTurn(sent), before);
  assertEquals(withoutPhotoTurn([...before, { role: "user" as const, text: photoTurnText("") }]), before);
  // Anything else is left alone.
  const typed = [...before, { role: "user" as const, text: "2 eggs" }];
  assertEquals(withoutPhotoTurn(typed), typed);
  assertEquals(withoutPhotoTurn([]), []);
});

Deno.test("shown text: a photo with no note still says what was sent", () => {
  assertEquals(photoShownText(""), "Your meal photo");
  assertEquals(photoShownText("cooked in ghee"), "cooked in ghee");
});

// ── real-world scale from a depth sensor ────────────────────────────────────

/** A depth map (metres), row by row, with `stride` values per row. */
function depthMap(w: number, h: number, stride: number, at: (x: number, y: number) => number): Float32Array {
  const out = new Float32Array(stride * h).fill(NaN);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * stride + x] = at(x, y);
  return out;
}

Deno.test("depth: the distance is the middle of the frame, not the far background", () => {
  // Food at 0.35 m in the middle, table edge and floor at 1.2 m around it.
  const map = depthMap(100, 80, 100, (x, y) => (x > 25 && x < 75 && y > 20 && y < 60 ? 0.35 : 1.2));
  const d = centerDistanceM(map, 100, 80, 100)!;
  assert(Math.abs(d - 0.35) < 0.001, String(d));
});

Deno.test("depth: row padding is skipped, holes are ignored", () => {
  // 100 values per row, 128 stored: the padding must not be read as depth.
  const map = depthMap(100, 80, 128, (x, y) => ((x + y) % 7 === 0 ? 0 : 0.4));
  const d = centerDistanceM(map, 100, 80, 128)!;
  assert(Math.abs(d - 0.4) < 0.001, String(d));
});

Deno.test("depth: no reading when the middle is mostly holes or out of a meal's range", () => {
  assertEquals(centerDistanceM(depthMap(100, 80, 100, () => NaN), 100, 80, 100), null);
  assertEquals(centerDistanceM(depthMap(100, 80, 100, () => 0), 100, 80, 100), null);
  assertEquals(centerDistanceM(depthMap(100, 80, 100, () => 4.5), 100, 80, 100), null);
  assertEquals(centerDistanceM(new Float32Array(0), 0, 0, 0), null);
});

Deno.test("scale: distance and lens give how much the photo spans", () => {
  // fx = fy = 3000 px on a 4032 x 3024 sensor, 0.36 m away:
  // 0.36 * 4032 / 3000 = 0.484 m, 0.36 * 3024 / 3000 = 0.363 m.
  assertEquals(
    photoScaleFrom(0.36, { matrix: [3000, 0, 2016, 0, 3000, 1512, 0, 0, 1], width: 4032, height: 3024 }),
    { distance_cm: 36, long_cm: 48, short_cm: 36 },
  );
  // The long side is the long side, whichever way the sensor reports it.
  assertEquals(
    photoScaleFrom(0.36, { matrix: [3000, 0, 1512, 0, 3000, 2016, 0, 0, 1], width: 3024, height: 4032 }),
    { distance_cm: 36, long_cm: 48, short_cm: 36 },
  );
});

Deno.test("scale: without the lens data the distance alone is kept; no distance, no scale", () => {
  assertEquals(photoScaleFrom(0.36, null), { distance_cm: 36 });
  assertEquals(photoScaleFrom(0.36, { matrix: [0, 0, 0, 0, 0, 0, 0, 0, 0], width: 4032, height: 3024 }), { distance_cm: 36 });
  assertEquals(photoScaleFrom(null, { matrix: [3000, 0, 0, 0, 3000, 0, 0, 0, 1], width: 4032, height: 3024 }), null);
});

// ── a photo meal is never auto-logged, through questions and retries ────────

Deno.test("photo origin: an answer to a photo question, and a retry of that answer, both count", () => {
  // Answering the question on screen (the pending meal is carried).
  assert(answersPhotoMeal({ status: "declined", fromPhoto: true }, true));
  // The same declined card, but this send does not continue its meal.
  assert(!answersPhotoMeal({ status: "declined", fromPhoto: true }, false));
  // The answer failed to send; this is its Retry.
  assert(answersPhotoMeal({ status: "error", fromPhoto: true }, false));
  // Typed meals are untouched.
  assert(!answersPhotoMeal({ status: "declined" }, true));
  assert(!answersPhotoMeal({ status: "error" }, false));
  assert(!answersPhotoMeal({ status: "idle" }, false));
});

Deno.test("photo origin: a second question keeps it, whichever way the first was reached", () => {
  // The photo itself got a question.
  assert(staysPhotoMeal({ photo: true, answersPhoto: false, asksAgain: true }));
  // An answer (or a retried answer) got another question: still a photo meal.
  assert(staysPhotoMeal({ photo: false, answersPhoto: true, asksAgain: true }));
  // No question left open: nothing to carry.
  assert(!staysPhotoMeal({ photo: true, answersPhoto: false, asksAgain: false }));
  assert(!staysPhotoMeal({ photo: false, answersPhoto: false, asksAgain: true }));
});

Deno.test("photo origin: the whole chain, photo -> question -> failed answer -> retry -> second question -> answer", () => {
  // 1. photo sent, Drona asks.
  let flow: { status: string; fromPhoto?: boolean } = { status: "declined", fromPhoto: staysPhotoMeal({ photo: true, answersPhoto: false, asksAgain: true }) };
  // 2. the answer fails to send.
  let answers = answersPhotoMeal(flow, true);
  assert(answers);
  flow = { status: "error", fromPhoto: answers };
  // 3. Retry, and Drona asks a second question.
  answers = answersPhotoMeal(flow, false);
  assert(answers);
  flow = { status: "declined", fromPhoto: staysPhotoMeal({ photo: false, answersPhoto: answers, asksAgain: true }) };
  // 4. the next answer is still about the photo meal, so it is not auto-logged.
  assert(answersPhotoMeal(flow, true));
});

// ── gallery pick ────────────────────────────────────────────────────────────

Deno.test("gallery: the picker re-encodes (quality under 1), so a sideways photo arrives upright", () => {
  // At quality 1 the Android picker hands the file over as it is, with its
  // rotation only in an EXIF flag that our decoder (BitmapFactory) ignores.
  assert(PHOTO_PICK_QUALITY < 1);
  assert(PHOTO_PICK_QUALITY >= 0.9, "a first pass this light loses nothing we keep");
});

Deno.test("gallery: one picked image becomes a file to prepare", () => {
  const r = { canceled: false, assets: [{ uri: "file:///cache/a.jpg", type: "image", width: 3000, height: 4000 }] };
  assertEquals(pickedPhoto(r), { uri: "file:///cache/a.jpg" });
  // An image with no type given (older Android) is still an image.
  assertEquals(pickedPhoto({ canceled: false, assets: [{ uri: "file:///cache/b.jpg" }] }), { uri: "file:///cache/b.jpg" });
});

Deno.test("gallery: a cancel, an empty pick, a video or junk is nothing", () => {
  assertEquals(pickedPhoto({ canceled: true, assets: null }), null);
  assertEquals(pickedPhoto({ canceled: false, assets: [] }), null);
  assertEquals(pickedPhoto({ canceled: false, assets: [{ uri: "file:///cache/v.mp4", type: "video" }] }), null);
  assertEquals(pickedPhoto({ canceled: false, assets: [{ uri: "" }] }), null);
  assertEquals(pickedPhoto({ canceled: false, assets: [{ uri: 42 }] }), null);
  assertEquals(pickedPhoto(null), null);
  assertEquals(pickedPhoto("nope"), null);
});

// ── the quick notes under the photo ──────────────────────────────────────────

Deno.test("quick notes: a short list, each one short enough for a chip", () => {
  assert(PHOTO_NOTE_CHIPS.length >= 3 && PHOTO_NOTE_CHIPS.length <= 6);
  for (const c of PHOTO_NOTE_CHIPS) {
    assert(c.length <= 18, c);
    assert(!c.includes("\u2014"), "no em dash in UI copy");
  }
  assertEquals(new Set(PHOTO_NOTE_CHIPS.map((c) => c.toLowerCase())).size, PHOTO_NOTE_CHIPS.length);
});

Deno.test("quick notes: a tap on an empty note writes the chip", () => {
  assertEquals(toggleNoteChip("", "Cooked in ghee"), "Cooked in ghee");
  assertEquals(toggleNoteChip("   ", "Ate half"), "Ate half");
});

Deno.test("quick notes: a tap goes after what is typed, never over it", () => {
  assertEquals(toggleNoteChip("paneer inside", "Cooked in ghee"), "paneer inside, cooked in ghee");
  assertEquals(toggleNoteChip("Cooked in ghee", "Ate half"), "Cooked in ghee, ate half");
  // Text that ends a sentence starts a new one.
  assertEquals(toggleNoteChip("Two rotis.", "Ate half"), "Two rotis. Ate half");
});

Deno.test("quick notes: a chip is lit when the note says it, in any letter case", () => {
  assert(noteHasChip("paneer inside, cooked in ghee", "Cooked in ghee"));
  assert(noteHasChip("COOKED IN GHEE", "Cooked in ghee"));
  assert(!noteHasChip("cooked in oil", "Cooked in ghee"));
  assert(!noteHasChip("", "Ate half"));
  // "No oil" is not "Cooked in oil".
  assert(!noteHasChip("No oil", "Cooked in oil"));
});

Deno.test("quick notes: a second tap takes the chip out and leaves the rest clean", () => {
  assertEquals(toggleNoteChip("Cooked in ghee", "Cooked in ghee"), "");
  assertEquals(toggleNoteChip("paneer inside, cooked in ghee", "Cooked in ghee"), "paneer inside");
  // The piece that now leads the note takes the capital the old first piece had.
  assertEquals(toggleNoteChip("Cooked in ghee, ate half", "Cooked in ghee"), "Ate half");
  assertEquals(toggleNoteChip("cooked in ghee, ate half", "Cooked in ghee"), "ate half");
  assertEquals(toggleNoteChip("Cooked in oil, cooked in ghee", "No oil"), "Cooked in ghee, no oil");
  assertEquals(toggleNoteChip("paneer, cooked in ghee, ate half", "Cooked in ghee"), "paneer, ate half");
});

Deno.test("quick notes: a tap never makes the note longer than the box allows", () => {
  const full = "x".repeat(PHOTO_NOTE_MAX - 3);
  assertEquals(toggleNoteChip(full, "Cooked in ghee"), full);
  assert(toggleNoteChip("x".repeat(PHOTO_NOTE_MAX - 40), "Cooked in ghee").length <= PHOTO_NOTE_MAX);
});

Deno.test("review photo: the frame follows the photo, between a tall 4:5 and a wide 4:3", () => {
  assertEquals(photoFrameAspect(1176, 1568), 0.8); // a 3:4 camera shot: a little off the top and bottom
  assertEquals(photoFrameAspect(1568, 1568), 1); // square: shown whole
  assertEquals(photoFrameAspect(1568, 882), 4 / 3); // 16:9: never a thin strip
  assertEquals(photoFrameAspect(700, 1568), 0.8); // a long screenshot: never taller than the screen
  assertEquals(photoFrameAspect(0, 0), 0.8); // no size known
});

Deno.test("quick notes: a chip is lit only when its words stand alone, not inside a longer phrase", () => {
  // "ate half of it" is the user's own sentence: the chip stays unlit, so a tap
  // can never cut it down to "of it".
  assert(!noteHasChip("ate half of it", "Ate half"));
  assert(!noteHasChip("cooked in oily pan", "Cooked in oil"));
  assert(!noteHasChip("I ate halfway", "Ate half"));
  assertEquals(toggleNoteChip("ate half of it", "Ate half"), "ate half of it, ate half");
  // Its own piece, whatever is around it.
  assert(noteHasChip("paneer; ate half.", "Ate half"));
  assert(noteHasChip("Two rotis. Ate half", "Ate half"));
  assert(noteHasChip("paneer\nate half", "Ate half"));
});

Deno.test("quick notes: taking a chip out never touches the letters around it", () => {
  // A letter whose lower-case form is longer ("\u0130") must not shift the cut.
  assertEquals(toggleNoteChip("\u0130skender, cooked in ghee", "Cooked in ghee"), "\u0130skender");
  assertEquals(toggleNoteChip("\u0130\u0130\u0130, ate half, rice", "Ate half"), "\u0130\u0130\u0130, rice");
});

Deno.test("quick notes: \"No oil\" and \"Cooked in oil\" are never both in the note", () => {
  assertEquals(toggleNoteChip("Cooked in oil", "No oil"), "No oil");
  assertEquals(toggleNoteChip("No oil", "Cooked in oil"), "Cooked in oil");
  assertEquals(toggleNoteChip("paneer, cooked in oil, ate half", "No oil"), "paneer, ate half, no oil");
  // Ghee or butter with no oil is a real meal: both stay.
  assertEquals(toggleNoteChip("Cooked in ghee", "No oil"), "Cooked in ghee, no oil");
});

Deno.test("a second photo joins the card's photos; the newest stays when there are too many", () => {
  assertEquals(cardPhotos(undefined, []), []);
  assertEquals(cardPhotos(undefined, ["a"]), ["a"]);
  assertEquals(cardPhotos(["a"], ["b", "c"]), ["a", "b", "c"]);
  assertEquals(cardPhotos(["a"], []), ["a"]); // a typed correction keeps them
  assertEquals(cardPhotos(["a"], ["a", ""]), ["a"]);
  const many = Array.from({ length: CARD_PHOTOS_MAX }, (_, i) => `p${i}`);
  assertEquals(cardPhotos(many, ["new"]).at(-1), "new");
  assertEquals(cardPhotos(many, ["new"]).length, CARD_PHOTOS_MAX);
});

// ── Photo files behind a card ──────────────────────────────────────────────

const keeperAt = (ms: number) => {
  const gone: string[] = [];
  const saved: string[][] = [];
  return { gone, saved, keeper: photoKeeper((uris) => gone.push(...uris), ms, (uris) => saved.push(uris)) };
};

Deno.test("photo files stay while a card shows them, and go a moment after it closes", () => {
  using time = new FakeTime();
  const { gone, keeper } = keeperAt(6000);
  keeper.add(["a", "b"]);
  keeper.hold();
  time.tick(60_000);
  assertEquals(gone, []);
  keeper.release();
  time.tick(5999);
  assertEquals(gone, []);
  time.tick(1);
  assertEquals(gone, ["a", "b"]);
});

Deno.test("Undo in time keeps the files; a second release does not start the wait again", () => {
  using time = new FakeTime();
  const { gone, keeper } = keeperAt(6000);
  keeper.add(["a"]);
  keeper.release();
  time.tick(3000);
  keeper.hold();
  time.tick(60_000);
  assertEquals(gone, []);
  keeper.release();
  time.tick(4000);
  keeper.release();
  time.tick(2000);
  assertEquals(gone, ["a"]);
});

Deno.test("the app leaves the screen: files of a closed card go at once, files of an open card stay", () => {
  using time = new FakeTime();
  const { gone, keeper } = keeperAt(6000);
  keeper.add(["a"]);
  keeper.hold();
  keeper.flush();
  assertEquals(gone, []);
  keeper.release();
  keeper.flush();
  assertEquals(gone, ["a"]);
  time.tick(60_000);
  assertEquals(gone, ["a"]);
});

Deno.test("Undo and a quick second Add: the files get the whole wait again", () => {
  using time = new FakeTime();
  const { gone, keeper } = keeperAt(6000);
  keeper.add(["a"]);
  keeper.release();
  time.tick(3000);
  keeper.hold();
  keeper.release();
  time.tick(5999);
  assertEquals(gone, []);
  time.tick(1);
  assertEquals(gone, ["a"]);
});

Deno.test("the list of files is kept, so the next start can delete what a closed app left", () => {
  using time = new FakeTime();
  const first = keeperAt(6000);
  first.keeper.add(["a", "b"]);
  first.keeper.add(["a"]);
  assertEquals(first.saved, [["a", "b"]]);
  first.keeper.hold();
  // The app is closed here. The next start: the card came back with "b" only.
  const next = keeperAt(6000);
  next.keeper.hold();
  next.keeper.add(["b"]);
  next.keeper.add(keptPhotoFiles(JSON.stringify(first.saved.at(-1))));
  time.tick(5999);
  assertEquals(next.gone, []);
  next.keeper.release();
  time.tick(6000);
  assertEquals(next.gone, ["b", "a"]);
  assertEquals(next.saved.at(-1), []);
});

Deno.test("a kept list that cannot be read is no list", () => {
  assertEquals(keptPhotoFiles(null), []);
  assertEquals(keptPhotoFiles("{"), []);
  assertEquals(keptPhotoFiles('{"a":1}'), []);
  assertEquals(keptPhotoFiles('["file:///a.jpg",3,""]'), ["file:///a.jpg"]);
});
