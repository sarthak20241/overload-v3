// The guides_seen migration (20261220120000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/guides_seen.check.ts
//
// What it pins: a guide stays seen for the life of the account, on any phone,
// and an account reads and writes its own list only.

import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261220120000_guides_seen.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (uid: string | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
  const seen = async () => (await q(`select my_guides_seen() v`))[0].v;
  const mark = async (ids: string[]) => (await q(`select mark_guides_seen($1::text[]) v`, [ids]))[0].v;
  return { pg, as, seen, mark };
}

Deno.test("a guide marked once stays seen, and a second mark adds to the list", async () => {
  const { as, seen, mark } = await db();
  await as("u1");
  assertEquals(await seen(), []);
  assertEquals(await mark(["intro"]), true);
  assertEquals(await mark(["food_log", "intro"]), true);
  assertEquals(await seen(), ["food_log", "intro"]);
});

Deno.test("each account has its own list; no sign-in reads nothing and writes nothing", async () => {
  const { as, seen, mark } = await db();
  await as("u1");
  await mark(["intro"]);
  await as("u2");
  assertEquals(await seen(), []);
  await as(null);
  assertEquals(await seen(), []);
  assertEquals(await mark(["intro"]), false);
});

Deno.test("no profile row yet: seen nothing, and the mark says it was not saved", async () => {
  const { as, seen, mark } = await db();
  await as("new");
  assertEquals(await seen(), []);
  assertEquals(await mark(["intro"]), false);
});

Deno.test("only guide ids go in", async () => {
  const { as, seen, mark } = await db();
  await as("u1");
  await mark(["intro", "Not An Id", "", "x".repeat(41)]);
  assertEquals(await seen(), ["intro"]);
});

Deno.test("a signed-out caller cannot run either function", async () => {
  const { pg } = await db();
  await pg.exec(`set role anon`);
  await assertRejects(() => pg.query(`select my_guides_seen()`));
  await assertRejects(() => pg.query(`select mark_guides_seen('{intro}')`));
});
