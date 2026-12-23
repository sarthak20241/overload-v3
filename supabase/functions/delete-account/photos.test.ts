// Run: deno test --allow-all supabase/functions/delete-account/
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { deletePhotoFiles, type Files } from "./photos.ts";

function bucket(names: string[], over: Partial<Files> = {}) {
  const left = new Set(names);
  const files: Files = {
    list: (folder, { limit }) => Promise.resolve({
      data: [...left].filter((n) => n.startsWith(folder + "/")).slice(0, limit).map((n) => ({ name: n.slice(folder.length + 1) })), error: null,
    }),
    remove: (paths) => { const gone = paths.filter((p) => left.delete(p)); return Promise.resolve({ data: gone, error: null }); },
    ...over,
  };
  return { left, storage: { from: (b: string) => { assertEquals(b, "progress-photos"); return files; } } };
}

Deno.test("every file of the account goes, more than one page, and nobody else's", async () => {
  const b = bucket([...Array.from({ length: 250 }, (_, i) => `user_1/p${i}.jpg`), "user_12/p.jpg"]);
  assertEquals(await deletePhotoFiles(b.storage, "user_1"), 250);
  assertEquals([...b.left], ["user_12/p.jpg"]);
});

Deno.test("no photos, or no bucket yet: nothing to do", async () => {
  assertEquals(await deletePhotoFiles(bucket([]).storage, "user_1"), 0);
  const none = bucket([], { list: () => Promise.resolve({ data: null, error: { message: "Bucket not found" } }) });
  assertEquals(await deletePhotoFiles(none.storage, "user_1"), 0);
});

Deno.test("a file that stays stops the account delete", async () => {
  const names = ["user_1/p.jpg"];
  await assertRejects(() => deletePhotoFiles(bucket(names, { remove: () => Promise.resolve({ data: null, error: { message: "down" } }) }).storage, "user_1"), Error, "down");
  await assertRejects(() => deletePhotoFiles(bucket(names, { remove: () => Promise.resolve({ data: [], error: null }) }).storage, "user_1"), Error, "not deleted");
  await assertRejects(() => deletePhotoFiles(bucket(names, { list: () => Promise.resolve({ data: null, error: { message: "timeout" } }) }).storage, "user_1"), Error, "timeout");
});
