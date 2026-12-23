import { assertEquals } from "jsr:@std/assert@1";
import { PHOTO_KEPT_CAPABILITY } from "../../../lib/foodPhoto.ts";
import { CLIENT_CAP_PHOTO_KEPT, deleteFoodPhotos, keepFoodPhotos, keepsPhotosFor, type PhotoBucket } from "./foodPhotoKeep.ts";

function fake(over: Partial<PhotoBucket> = {}) {
  const files = new Map<string, { bytes: Uint8Array; type: string }>();
  const bucket: PhotoBucket = {
    upload: (p, bytes, o) => { files.set(p, { bytes, type: o.contentType }); return Promise.resolve({ error: null }); },
    list: (folder, o) => Promise.resolve({
      data: [...files.keys()].filter((k) => k.startsWith(`${folder}/`)).slice(0, o.limit).map((k) => ({ name: k.slice(folder.length + 1) })),
      error: null,
    }),
    remove: (paths) => { for (const p of paths) files.delete(p); return Promise.resolve({ error: null }); },
    ...over,
  };
  return { files, bucket };
}
const img = { media_type: "image/jpeg", data: btoa("abc") };

Deno.test("the switch: nobody by default, everyone, the listed accounts, or all but one", () => {
  const can = [CLIENT_CAP_PHOTO_KEPT];
  for (const off of [undefined, "", " ", "off", "OFF", "off,user_1"]) assertEquals(keepsPhotosFor(off, "user_1", can), false);
  assertEquals(keepsPhotosFor(" On ", "user_1", can), true);
  assertEquals(keepsPhotosFor("user_2, user_1", "user_1", can), true);
  assertEquals(keepsPhotosFor("user_11", "user_1", can), false);
  assertEquals(keepsPhotosFor("on, -user_1", "user_1", can), false);
  assertEquals(keepsPhotosFor("on, -user_1", "user_11", can), true);
});

Deno.test("a build that does not tell the person is never kept", () => {
  for (const s of [undefined, null, "food_photo_kept", [], ["food_photo"]]) assertEquals(keepsPhotosFor("on", "user_1", s), false);
  assertEquals(CLIENT_CAP_PHOTO_KEPT, PHOTO_KEPT_CAPABILITY);
});

Deno.test("both photos are kept under the account and the request, byte for byte", async () => {
  const { files, bucket } = fake();
  assertEquals(await keepFoodPhotos(bucket, "user_1", "req", [img, { ...img, media_type: "image/png" }]), 2);
  assertEquals([...files.keys()], ["user_1/req-0.jpg", "user_1/req-1.png"]);
  assertEquals(new TextDecoder().decode(files.get("user_1/req-0.jpg")!.bytes), "abc");
});

Deno.test("nothing is decoded or sent before the caller goes on", async () => {
  let sent = false;
  const { bucket } = fake({ upload: () => { sent = true; return Promise.resolve({ error: null }); } });
  const p = keepFoodPhotos(bucket, "user_1", "req", [img]);
  await Promise.resolve();
  assertEquals(sent, false);
  await p;
  assertEquals(sent, true);
});

Deno.test("a failed save never throws, and one bad photo does not stop the other", async () => {
  const full = fake({ upload: () => Promise.resolve({ error: { message: "full" } }) });
  assertEquals(await keepFoodPhotos(full.bucket, "user_1", "req", [img]), 0);
  const down = fake({ upload: () => Promise.reject(new Error("down")) });
  assertEquals(await keepFoodPhotos(down.bucket, "user_1", "req", [img]), 0);
  const ok = fake();
  assertEquals(await keepFoodPhotos(ok.bucket, "user_1", "req", [{ ...img, data: "%%%" }, img]), 1);
});

Deno.test("account delete takes every photo of that account and no other", async () => {
  const { files, bucket } = fake();
  for (let i = 0; i < 230; i++) files.set(`user_1/r${i}-0.jpg`, { bytes: new Uint8Array(), type: "" });
  files.set("user_11/r-0.jpg", { bytes: new Uint8Array(), type: "" });
  assertEquals(await deleteFoodPhotos(bucket, "user_1"), null);
  assertEquals([...files.keys()], ["user_11/r-0.jpg"]);
});

Deno.test("account delete: a missing bucket is fine, any other failure is reported", async () => {
  const say = (message: string) => fake({ list: () => Promise.resolve({ data: null, error: { message } }) }).bucket;
  assertEquals(await deleteFoodPhotos(say("Bucket not found"), "user_1"), null);
  assertEquals(await deleteFoodPhotos(say("timeout"), "user_1"), "timeout");
});
