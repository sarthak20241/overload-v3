// deno-lint-ignore-file no-explicit-any
import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { photoFiles, PHOTO_TOOLS } from "./photoTools.ts";
import { handleMessage } from "./protocol.ts";

const PHOTOS = [
  { id: "photo-0001", taken_on: "2026-09-28", pose: "front", weight_kg: "84.60" },
  { id: "photo-0002", taken_on: "2026-11-24", pose: "front", weight_kg: null },
];
function call(name: string, yes: unknown, args: Record<string, unknown> = {}) {
  const read: string[] = [];
  const ctx: any = {
    userId: "user_1", email: null, profile: {}, tz: "UTC", now: new Date(),
    data: { photoYes: () => Promise.resolve(yes), progressPhotos: () => Promise.resolve(PHOTOS) },
    photoFile: (u: string, id: string) => { read.push(`${u}/${id}`); return Promise.resolve("AAAA"); },
  };
  const msg = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } };
  return handleMessage(msg, PHOTO_TOOLS, ctx).then((r: any) => ({ r: r.result, read }));
}

Deno.test("photos: without the AI yes nothing is told and no file is read", async () => {
  for (const yes of [null, { state: "on", ai: false }, { state: "closing", ai: true }]) {
    for (const [name, args] of [["list_progress_photos", {}], ["get_progress_photo", { photo_id: "photo-0001" }]] as const) {
      const { r, read } = await call(name, yes, args);
      assertEquals([r.isError, r.content.length, r.structuredContent, read], [true, 1, undefined, []]);
      assert(!r.content[0].text.includes("2026"));
    }
  }
});

Deno.test("photos: with the yes, the list has days and weights, and one photo comes as a picture", async () => {
  const yes = { state: "on", ai: true };
  const list = (await call("list_progress_photos", yes)).r;
  assertEquals(list.structuredContent.photos, [
    { id: "photo-0001", date: "2026-09-28", pose: "front", weight_kg: 84.6 },
    { id: "photo-0002", date: "2026-11-24", pose: "front", weight_kg: null },
  ]);
  const { r, read } = await call("get_progress_photo", yes, { photo_id: "photo-0001" });
  assertEquals(r.content[1], { type: "image", data: "AAAA", mimeType: "image/jpeg" });
  assertEquals(read, ["user_1/photo-0001"]);
  assert(!JSON.stringify(r.structuredContent).includes("AAAA"));
});

Deno.test("photos: an id that is not one of the user's photos reads no file", async () => {
  for (const photo_id of ["photo-9999", "../user_2/photo-0001", 5]) {
    const { r, read } = await call("get_progress_photo", { state: "on", ai: true }, { photo_id });
    assertEquals([r.isError, read], [true, []]);
  }
  await assertRejects(() => photoFiles({} as any)("user_1", "../user_2/x"), Error, "bad photo path");
});
