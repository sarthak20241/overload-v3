// The progress_photos migration (20261223140000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/progress_photos.check.ts
//
// What it pins: no yes = nothing can be written, nobody reads or writes another
// person's photos, a deleted row keeps nothing, the bucket is private, and the
// rows go with the account.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261223140000_progress_photos.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create function auth.jwt() returns jsonb language sql stable as $$
      select nullif(current_setting('request.jwt.claims', true), '')::jsonb $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text, primary key (bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage, public to anon, authenticated, service_role;
    grant all on storage.objects to anon, authenticated, service_role;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;`);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const as = async (uid: string | null) => {
    await pg.exec("reset role");
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
    await pg.exec(`set role ${uid ? "authenticated" : "anon"}`);
  };
  const root = () => pg.exec("reset role");
  const n = async (sql: string) => (await pg.query<{ n: number }>(`select count(*)::int n from ${sql}`)).rows[0].n;
  const row = (uid: string, id = "photo-0001") =>
    pg.query(`insert into progress_photos (user_id, id, taken_on, pose, weight_kg, width, height, frame, added_at_ms, edited_at_ms)
      values ($1, $2, '2026-03-01', 'front', 80, 1200, 1600, '{"scale":1,"x":0,"y":0}', 1, 1)`, [uid, id]);
  const file = (name: string) => pg.query(`insert into storage.objects values ('progress-photos', $1)`, [name]);
  const on = (uid: string) => pg.query(`insert into progress_photo_cloud (user_id, state) values ($1, 'on')`, [uid]);
  return { pg, as, root, n, row, file, on };
}
const RLS = "row-level security";

Deno.test("without a yes nothing can be written, and not after a turn-off", async () => {
  const { pg, as, row, file, on } = await db();
  await as("u1");
  await assertRejects(() => row("u1"), Error, RLS);
  await assertRejects(() => file("u1/photo-0001.jpg"), Error, RLS);
  await on("u1");
  await row("u1");
  await file("u1/photo-0001.jpg");
  await pg.exec(`update progress_photo_cloud set state = 'closing'`);
  await assertRejects(() => row("u1", "photo-0002"), Error, RLS);
  await assertRejects(() => file("u1/photo-0002.jpg"), Error, RLS);
  await pg.exec(`delete from storage.objects; delete from progress_photos; delete from progress_photo_cloud`);
});

Deno.test("another person sees nothing, changes nothing, and cannot write into a folder", async () => {
  const { pg, as, root, n, row, file, on } = await db();
  await as("u1"); await on("u1"); await row("u1"); await file("u1/photo-0001.jpg");
  await as("u2"); await on("u2");
  assertEquals([await n("progress_photos"), await n("storage.objects"), await n("progress_photo_cloud")], [0, 0, 1]);
  await assertRejects(() => row("u1", "photo-0009"), Error, RLS);
  for (const name of ["u1/photo-0009.jpg", "u2/../u1/photo-0009.jpg", "photo-0009.jpg", "u2/photo-0009.png"]) {
    await assertRejects(() => file(name), Error, RLS);
  }
  await pg.exec(`delete from storage.objects; delete from progress_photos`);
  await root();
  assertEquals([await n("progress_photos"), await n("storage.objects")], [1, 1]);
  await as(null);
  await assertRejects(() => n("progress_photos"), Error, "permission denied");
  assertEquals(await n("storage.objects"), 0);
});

Deno.test("a deleted row keeps nothing about the photo", async () => {
  const { pg, as, row, on } = await db();
  await as("u1"); await on("u1"); await row("u1");
  await assertRejects(() => pg.exec(`update progress_photos set deleted = true`), Error, "progress_photos_whole");
  await pg.exec(`update progress_photos set deleted = true, taken_on = null, pose = null, weight_kg = null, width = null, height = null, frame = null, added_at_ms = null`);
});

Deno.test("the bucket is private, and the rows go with the account", async () => {
  const { pg, as, root, n, row, on } = await db();
  assertEquals((await pg.query<{ public: boolean }>(`select public from storage.buckets where id = 'progress-photos'`)).rows[0].public, false);
  for (const u of ["u1", "u2"]) { await as(u); await on(u); await row(u); }
  await root();
  await pg.exec(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals([await n("progress_photos"), await n("progress_photo_cloud")], [1, 1]);
});

Deno.test("AI access is a second yes: off by default, only with the cloud on, and gone with a turn-off", async () => {
  const { pg, as, on } = await db();
  const ai = async () => (await pg.query<{ ai: boolean }>(`select ai from progress_photo_cloud`)).rows[0].ai;
  await as("u1"); await on("u1");
  assertEquals(await ai(), false);
  await pg.exec(`update progress_photo_cloud set ai = true`);
  await assertRejects(() => pg.exec(`update progress_photo_cloud set state = 'closing'`), Error, "progress_photo_cloud_ai");
  await pg.exec(`update progress_photo_cloud set state = 'closing', ai = false`);
  await as("u2"); await on("u2");
  await pg.exec(`update progress_photo_cloud set ai = true`); // own row only
  assertEquals(await ai(), true);
  await as("u1");
  assertEquals(await ai(), false);
});

Deno.test("1000 files at most, and a full folder still takes a second try of a file it has", async () => {
  const { pg, as, root, file, on } = await db();
  await pg.exec(`insert into storage.objects select 'progress-photos', 'u1/photo-' || lpad(i::text, 4, '0') || '.jpg' from generate_series(1, 1000) i`);
  await root(); await as("u1"); await on("u1");
  await assertRejects(() => file("u1/photo-1001.jpg"), Error, RLS);
  await pg.exec(`insert into storage.objects values ('progress-photos', 'u1/photo-0001.jpg')
    on conflict (bucket_id, name) do update set name = excluded.name`);
});
