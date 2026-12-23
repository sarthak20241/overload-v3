// Run: deno test --allow-all lib/progressPhotos.test.ts
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import {
  askForCloud, clampFrame, type CloudRow, type CloudState, dayNumber, firstPair, FULL_FRAME, gapText, keepPair, lastOfPose, nextTimer, openPose,
  photoBook, type PhotoCloud, photoFromRow, type Pose, type ProgressPhoto, rowFromPhoto, takenDay, weightNear,
} from "./progressPhotos.ts";

const ph = (id: string, day: string, pose: Pose = "front", addedAt = 1): ProgressPhoto =>
  ({ id, day, pose, weightKg: null, width: 1200, height: 1600, frame: FULL_FRAME, addedAt, editedAt: addedAt });

// A cloud shared by phones, and a phone with its own store and files.
function makeCloud() {
  const c = { state: null as CloudState, rows: new Map<string, CloudRow>(), files: new Set<string>(), fail: new Set<string>() };
  const trip = (op: string) => { if (c.fail.has(op)) throw new Error(op); };
  const forPhone = (files: Set<string>): PhotoCloud => ({
    state: () => Promise.resolve(c.state),
    setState: (s) => { c.state = s; return Promise.resolve(); },
    rows: () => Promise.resolve([...c.rows.values()]),
    uploadFile: async (id) => { trip("upload"); trip("upload:" + id); assert(files.has(id), "uploads a file it has"); await c.files.add(id); },
    saveRow: async (p) => { trip("row"); await c.rows.set(p.id, { id: p.id, deleted: false, editedAt: p.editedAt, photo: { ...p } }); },
    deletePhoto: async (id, at) => { trip("delete"); c.rows.set(id, { id, deleted: true, editedAt: at, photo: null }); await c.files.delete(id); },
    download: async (id) => { trip("download"); assert(c.files.has(id)); await files.add(id); },
    purge: async () => { trip("purge"); c.files.clear(); await c.rows.clear(); },
  });
  return { c, forPhone };
}
let ids = 0, clock = 1000;
function phone(cloud: ReturnType<typeof makeCloud>, store = new Map<string, string>(), userId = "u1") {
  const files = new Set<string>();
  const book = photoBook({
    userId, now: () => ++clock, newId: () => `p${++ids}`,
    store: {
      getItem: (k) => Promise.resolve(store.get(k) ?? null),
      setItem: async (k, v) => { await store.set(k, v); },
      removeItem: async (k) => { await store.delete(k); },
    },
    files: {
      save: async (id) => { await files.add(id); }, has: (id) => files.has(id),
      remove: async (id) => { await files.delete(id); }, removeAll: async () => { await files.clear(); },
    },
  });
  return { book, files, store, cloud: cloud.forPhone(files) };
}
const shot = { day: "2026-03-01", pose: "front" as Pose, weightKg: 80, width: 1200, height: 1600 };
const idsOf = async (p: ReturnType<typeof phone>) => (await p.book.list()).map((x) => x.id).sort();

Deno.test("the day comes from the photo, never a day that is not real or not here yet", () => {
  const today = "2026-12-23";
  assertEquals(takenDay({ DateTimeOriginal: "2025:03:04 10:11:12" }, today), "2025-03-04");
  assertEquals(takenDay({ DateTimeOriginal: "0000:00:00 00:00:00", DateTimeDigitized: "2025:03:05 00:00:00" }, today), "2025-03-05");
  assertEquals(takenDay({ DateTimeOriginal: "2027:01:01 00:00:00" }, today), null);
  assertEquals(takenDay({ DateTimeOriginal: "2025:02:31 00:00:00" }, today), null);
  assertEquals(takenDay({ DateTime: "2025:03:04 10:11:12" }, today), null); // the last edit, not the shot
  assertEquals(takenDay(null, today), null);
  assert(Number.isNaN(dayNumber("2026-13-01")));
});

Deno.test("weight: that day, else the nearest within two weeks, else none", () => {
  const log = [{ day: "2026-03-01", kg: 80 }, { day: "2026-03-10", kg: 79 }];
  assertEquals(weightNear(log, "2026-03-10"), { day: "2026-03-10", kg: 79 });
  assertEquals(weightNear(log, "2026-03-04"), { day: "2026-03-01", kg: 80 });
  assertEquals(weightNear(log, "2026-03-24")?.kg, 79);
  assertEquals(weightNear(log, "2026-03-25"), null);
});

Deno.test("time between two photos", () => {
  assertEquals(gapText("2026-03-01", "2026-03-01"), "Same day");
  assertEquals(gapText("2026-03-01", "2026-03-02"), "1 day");
  assertEquals(gapText("2026-03-01", "2026-05-24"), "12 weeks");
  assertEquals(gapText("2026-01-01", "2026-09-01"), "8 months");
  assertEquals(gapText("2023-01-01", "2026-01-01"), "3 years");
});

Deno.test("a zoomed or moved photo never leaves an empty edge", () => {
  assertEquals(clampFrame({ scale: 1, x: 0.4, y: -0.4 }, 1200, 1600), { scale: 1, x: 0, y: 0 });
  assertEquals(clampFrame({ scale: 9, x: 0, y: 9 }, 1200, 1600), { scale: 4, x: 0, y: 1.5 });
  const wide = clampFrame({ scale: 1, x: 1, y: 1 }, 1600, 1200); // a sideways photo has room left and right
  assert(wide.x > 0.3 && wide.y === 0);
  assertEquals(clampFrame({ scale: NaN, x: NaN, y: NaN }, 0, 0), FULL_FRAME);
});

Deno.test("opens on a pose that can be compared, oldest against newest", () => {
  const l = [ph("b", "2026-05-01"), ph("a", "2026-01-01"), ph("m", "2026-03-01"), ph("s", "2026-06-01", "side")];
  assertEquals(openPose(l), "front");
  assertEquals(firstPair(l, "front"), ["a", "b"]);
  assertEquals(firstPair(l, "side"), ["s", null]);
  assertEquals(openPose([ph("s", "2026-06-01", "side")]), "side");
  assertEquals(openPose([]), "front");
});

Deno.test("a chosen pair stays, the older on the left, and a deleted one is filled", () => {
  const l = [ph("a", "2026-01-01"), ph("m", "2026-03-01"), ph("b", "2026-05-01")];
  assertEquals(keepPair(l, "front", ["m", "b"]), ["m", "b"]);
  assertEquals(keepPair(l, "front", ["b", "a"]), ["a", "b"]);
  assertEquals(keepPair(l, "front", ["m", "gone"]), ["m", "b"]);
  assertEquals(keepPair(l, "front", ["gone", "m"]), ["a", "m"]);
  assertEquals(keepPair(l, "side", ["m", "b"]), [null, null]);
  assertEquals(keepPair([l[0]], "front", ["a", "gone"]), ["a", null]);
});

Deno.test("the cloud question: after photo 1, once more after photo 3, never after an answer", () => {
  const ask = (asked: number, count: number, said: "phone" | null = null, on = false, available = true) =>
    askForCloud({ available, on, answer: { said, asked }, count });
  assertEquals([ask(0, 0), ask(0, 1), ask(1, 2), ask(1, 3), ask(2, 9)], [false, true, false, true, false]);
  assertEquals([ask(0, 1, "phone"), ask(0, 1, null, true), ask(0, 1, null, false, false)], [false, false, false]);
});

Deno.test("nothing goes up without a yes, and closing the question is not a yes", async () => {
  const cloud = makeCloud(), a = phone(cloud);
  await a.book.add(shot, "x");
  await a.book.setAnswer({ said: null, asked: 1 });
  await a.book.sync(a.cloud);
  assertEquals([cloud.c.rows.size, cloud.c.files.size], [0, 0]);
  assertEquals((await a.book.list()).length, 1);
});

Deno.test("two accounts on one phone have their own photos", async () => {
  const cloud = makeCloud(), store = new Map<string, string>();
  const a = phone(cloud, store, "u1"), b = phone(cloud, store, "u2");
  await a.book.add(shot, "x");
  assertEquals((await b.book.list()).length, 0);
  await b.book.wipe();
  assertEquals((await a.book.list()).length, 1);
});

Deno.test("photos added at the same moment are all kept", async () => {
  const a = phone(makeCloud());
  await Promise.all([1, 2, 3, 4].map(() => a.book.add(shot, "x")));
  assertEquals((await a.book.list()).length, 4);
});

Deno.test("a list that cannot be read is never written over", async () => {
  const a = phone(makeCloud(), new Map([["overload_progress_photos:u1", "{broken"]]));
  await assertRejects(() => a.book.list());
  await assertRejects(() => a.book.add(shot, "x"));
  assertEquals(a.store.get("overload_progress_photos:u1"), "{broken");
  assertEquals(a.files.size, 0);
});

Deno.test("another phone gets the photos, and an edit and a delete reach it", async () => {
  const cloud = makeCloud(), a = phone(cloud), b = phone(cloud);
  const p = await a.book.add(shot, "x"), q = await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  await b.book.sync(b.cloud);
  assertEquals(await idsOf(b), [p.id, q.id].sort());
  assert(b.files.has(p.id));
  await b.book.update(p.id, { weightKg: 77 });
  await b.book.remove(q.id);
  await b.book.sync(b.cloud);
  await a.book.sync(a.cloud);
  assertEquals((await a.book.list()).map((x) => [x.id, x.weightKg]), [[p.id, 77]]);
  assertEquals([...a.files], [p.id]);
  assertEquals([...cloud.c.files], [p.id]);
  assertEquals(cloud.c.rows.get(q.id)?.photo, null);
});

Deno.test("a failed photo is tried again and does not stop the others", async () => {
  const cloud = makeCloud(), a = phone(cloud);
  const p = await a.book.add(shot, "x"), q = await a.book.add(shot, "x");
  cloud.c.fail.add("upload:" + p.id);
  assertEquals((await a.book.turnOn(a.cloud)).failed, 1);
  assertEquals([...cloud.c.rows.keys()], [q.id]);
  cloud.c.fail.clear();
  assertEquals((await a.book.sync(a.cloud)).failed, 0);
  assertEquals(cloud.c.rows.size, 2);
});

Deno.test("deleted with no internet: the cloud copy goes at the next sync, also when only its file went up", async () => {
  const cloud = makeCloud(), a = phone(cloud);
  await a.book.turnOn(a.cloud);
  const p = await a.book.add(shot, "x");
  cloud.c.fail.add("row");
  await a.book.sync(a.cloud);
  assertEquals([...cloud.c.files], [p.id]); // file up, no row
  cloud.c.fail.clear(); cloud.c.fail.add("delete");
  await a.book.remove(p.id);
  await a.book.sync(a.cloud);
  assertEquals(await idsOf(a), []);
  cloud.c.fail.clear();
  await a.book.sync(a.cloud);
  assertEquals(cloud.c.files.size, 0);
});

Deno.test("turning it off: every photo is on this phone first, then the cloud is empty", async () => {
  const cloud = makeCloud(), a = phone(cloud), b = phone(cloud);
  await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  cloud.c.fail.add("download");
  await assertRejects(() => b.book.turnOff(b.cloud));
  assertEquals([cloud.c.state, cloud.c.files.size], ["on", 1]); // nothing deleted
  cloud.c.fail.clear();
  await b.book.turnOff(b.cloud);
  assertEquals([cloud.c.state, cloud.c.files.size, cloud.c.rows.size], [null, 0, 0]);
  assertEquals((await b.book.list()).length, 1);
  // The other phone keeps its photos and does not send them up again.
  await a.book.sync(a.cloud);
  assertEquals([(await a.book.list()).length, cloud.c.files.size], [1, 0]);
});

Deno.test("a turn-off that stopped halfway finishes at the next sync", async () => {
  const cloud = makeCloud(), a = phone(cloud);
  await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  cloud.c.fail.add("purge");
  await assertRejects(() => a.book.turnOff(a.cloud));
  assertEquals(cloud.c.state, "closing");
  cloud.c.fail.clear();
  await a.book.sync(a.cloud);
  assertEquals([cloud.c.state, cloud.c.files.size], [null, 0]);
  assertEquals((await a.book.list()).length, 1);
});

Deno.test("a cloud row and a photo are the same thing", () => {
  const p = { ...ph("a", "2026-01-01", "side", 5), weightKg: 80.25, frame: { scale: 2, x: 0.1, y: -0.2 } };
  assertEquals(photoFromRow({ ...rowFromPhoto(p, "u1"), weight_kg: "80.25", added_at_ms: "5" }).photo, p);
  assertEquals(photoFromRow({ id: "a", deleted: true, edited_at_ms: 9 }), { id: "a", deleted: true, editedAt: 9, photo: null });
});

Deno.test("a photo that can never go up does not keep the cloud on: it is on this phone already", async () => {
  const cloud = makeCloud(), a = phone(cloud);
  const p = await a.book.add(shot, "x"), q = await a.book.add(shot, "x");
  cloud.c.fail.add("upload:" + p.id);
  assertEquals((await a.book.turnOn(a.cloud)).failed, 1);
  await a.book.turnOff(a.cloud);
  assertEquals([cloud.c.state, cloud.c.files.size, cloud.c.rows.size], [null, 0, 0]);
  assertEquals(await idsOf(a), [p.id, q.id].sort());
  assertEquals(a.files.size, 2);
});

Deno.test("an edit or a delete that cannot be sent does not keep the cloud on either", async () => {
  const cloud = makeCloud(), a = phone(cloud);
  const p = await a.book.add(shot, "x"), q = await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  await a.book.update(p.id, { weightKg: 77 });
  await a.book.remove(q.id);
  cloud.c.fail.add("row"); cloud.c.fail.add("delete");
  await a.book.turnOff(a.cloud);
  assertEquals([cloud.c.state, cloud.c.files.size], [null, 0]);
  assertEquals((await a.book.list()).map((x) => [x.id, x.weightKg]), [[p.id, 77]]);
});

Deno.test("a weight the cloud does not take goes up as no weight, so the photo is still saved", () => {
  const kg = (weightKg: number | null) => rowFromPhoto({ ...ph("a", "2026-01-01"), weightKg }, "u1").weight_kg;
  assertEquals([kg(80.25), kg(20), kg(400), kg(19.9), kg(401), kg(NaN), kg(null)], [80.25, 20, 400, null, null, null, null]);
});

Deno.test("an account delete that failed halfway: with the rows dropped too, the photos go up again", async () => {
  const cloud = makeCloud(), a = phone(cloud), b = phone(cloud);
  const p = await a.book.add(shot, "x"), q = await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  await a.book.remove(q.id);
  await a.book.sync(a.cloud);
  // What delete-account leaves behind: no files, no live rows, the deleted row still there.
  cloud.c.files.clear();
  cloud.c.rows.delete(p.id);
  assertEquals((await b.book.sync(b.cloud)).onlyThere, 0); // a phone with nothing is not stuck
  await a.book.sync(a.cloud);
  await b.book.sync(b.cloud);
  assertEquals([[...cloud.c.files], await idsOf(b)], [[p.id], [p.id]]);
});

Deno.test("the camera: the newest photo of that pose is the one to match, and the timer goes round", () => {
  const l = [ph("b", "2026-05-01"), ph("a", "2026-01-01"), ph("s", "2026-06-01", "side")];
  assertEquals([lastOfPose(l, "front")?.id, lastOfPose(l, "side")?.id, lastOfPose(l, "back")], ["b", "s", null]);
  assertEquals([nextTimer(0), nextTimer(3), nextTimer(10)], [3, 10, 0]);
});

Deno.test("turned off on one phone while the other one syncs: the cloud ends empty and no phone loses a photo", async () => {
  const cloud = makeCloud(), a = phone(cloud), b = phone(cloud);
  const p = await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  await b.book.sync(b.cloud);
  const q = await b.book.add(shot, "x");
  // Phone b has read "on" and the rows when a turns it off. The server refuses its upload then.
  const late = { ...b.cloud,
    rows: async () => { const r = await b.cloud.rows(); await a.book.turnOff(a.cloud); return r; },
    uploadFile: (id: string) => cloud.c.state === "on" ? b.cloud.uploadFile(id) : Promise.reject(new Error("no yes")) };
  assertEquals((await b.book.sync(late)).failed, 1);
  assertEquals([cloud.c.state, cloud.c.files.size, cloud.c.rows.size], [null, 0, 0]);
  assertEquals([await idsOf(a), await idsOf(b)], [[p.id], [p.id, q.id].sort()]);
});

Deno.test("turned on while another phone still finishes a turn-off: off again at worst, no phone loses a photo", async () => {
  const cloud = makeCloud(), a = phone(cloud), b = phone(cloud);
  const p = await a.book.add(shot, "x");
  await a.book.turnOn(a.cloud);
  await b.book.sync(b.cloud);
  cloud.c.state = "closing";
  const late = { ...b.cloud, purge: async () => { await a.book.turnOn(a.cloud); await b.cloud.purge(); } };
  await b.book.sync(late);
  assertEquals([cloud.c.state, cloud.c.files.size, cloud.c.rows.size], [null, 0, 0]);
  assertEquals([await idsOf(a), await idsOf(b), a.files.size], [[p.id], [p.id], 1]);
  await a.book.turnOn(a.cloud); // and a new yes works
  assertEquals([cloud.c.state, [...cloud.c.files]], ["on", [p.id]]);
});
