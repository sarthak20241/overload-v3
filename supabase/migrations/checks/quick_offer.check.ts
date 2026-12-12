// The quick_offer migration (20261130120000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying it:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/quick_offer.check.ts
//
// What it pins, for the day 2 offer (20261213100000): the first visit is only
// written down, a visit 18 hours later opens the offer once, and an account
// that had the old 30-minute offer gets no second one.
//
// And for older apps, still calling start_quick_offer: the 30-minute clock starts once per account
// and never again (a second call, a reinstall, a new phone all get the first
// time back), no sign-in starts nothing, a client cannot read, write or reset
// the table, and an account delete takes the row with it.

import { assert, assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

// Both files, in order: the table, then the function that also returns the
// server's time (20261130130000).
const SQL1 = await Deno.readTextFile(new URL("../20261130120000_quick_offer.sql", import.meta.url));
const SQL3 = await Deno.readTextFile(new URL("../20261213100000_day2_offer.sql", import.meta.url));
const SQL2 = await Deno.readTextFile(new URL("../20261130130000_quick_offer_server_now.sql", import.meta.url));

async function db(beforeDay2?: string) {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function current_clerk_user_id() returns text language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', ''), auth.jwt() ->> 'sub') $$;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
  `);
  await pg.exec(SQL1);
  await pg.exec(SQL2);
  await pg.exec(SQL2); // re-runnable (file 1 ran once, as on the live database)
  if (beforeDay2) await pg.exec(beforeDay2);
  await pg.exec(SQL3);
  await pg.exec(SQL3); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (uid: string | null) =>
    await pg.exec(`select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : "{}"}', false)`);
  const reply = async () => (await q<{ r: { started_at: string; server_now: string } | null }>(`select start_quick_offer() as r`))[0].r;
  const start = async () => (await reply())?.started_at ?? null;
  type Day2 = { first_seen_at: string; started_at: string | null; ends_at: string | null; server_now: string };
  const day2 = async () => (await q<{ r: Day2 | null }>(`select day2_offer() as r`))[0].r;
  const ago = (uid: string, t: string) =>
    q(`update quick_offer_starts set first_seen_at = first_seen_at - $2::interval, started_at = started_at - $2::interval where user_id = $1`, [uid, t]);
  return { pg, q, as, start, reply, day2, ago };
}

Deno.test("no sign-in: no clock", async () => {
  const { q, as, start } = await db();
  await as(null);
  assertEquals(await start(), null);
  assertEquals((await q(`select count(*)::int n from quick_offer_starts`))[0].n, 0);
});

Deno.test("the clock starts once per account; later calls get the first time back", async () => {
  const { q, as, start } = await db();
  await as("u1");
  const first = await start();
  assert(first, "started");
  await q(`update quick_offer_starts set started_at = started_at - interval '2 hours'`);
  const later = await start();
  assertEquals(new Date(later!).getTime(), new Date(first!).getTime() - 2 * 3600 * 1000, "never restarts");
  await as("u2");
  const other = await start();
  assert(new Date(other!).getTime() > new Date(later!).getTime(), "each account has its own clock");
});

Deno.test("clients cannot touch the table or reset the clock; anon cannot start one", async () => {
  const { pg, as, start } = await db();
  await as("u1");
  await start();
  await pg.exec(`set role authenticated`);
  await assertRejects(() => pg.query(`select * from quick_offer_starts`));
  await assertRejects(() => pg.query(`delete from quick_offer_starts`));
  await assertRejects(() => pg.query(`update quick_offer_starts set started_at = now()`));
  await pg.exec(`reset role`);
  await pg.exec(`set role anon`);
  await assertRejects(() => pg.query(`select start_quick_offer()`));
  await pg.exec(`reset role`);
});

Deno.test("account delete takes the row", async () => {
  const { q, as, start } = await db();
  await as("u1");
  await start();
  await q(`delete from user_profiles where clerk_user_id = 'u1'`);
  assertEquals((await q(`select count(*)::int n from quick_offer_starts`))[0].n, 0);
});

Deno.test("the reply carries the server's time, so the app never counts on the phone clock", async () => {
  const { as, reply } = await db();
  await as("u1");
  const r = await reply();
  assert(r && r.server_now, "server_now returned");
  assert(Math.abs(new Date(r.server_now).getTime() - Date.now()) < 60_000, "it is the database's now()");
  assert(new Date(r.server_now).getTime() >= new Date(r.started_at).getTime());
});

Deno.test("day 2: the first visit opens nothing, a visit 18 hours later opens it once", async () => {
  const { as, day2, ago } = await db();
  await as("u1");
  const first = await day2();
  assert(first?.first_seen_at && first.server_now);
  assertEquals(first.started_at, null);
  assertEquals(first.ends_at, null);
  await ago("u1", "17 hours 59 minutes");
  assertEquals((await day2())!.started_at, null, "the same day: not yet");
  await ago("u1", "1 minute");
  const open = await day2();
  assertEquals(open!.started_at, open!.server_now, "opens on this visit");
  assertEquals(Date.parse(open!.ends_at!) - Date.parse(open!.started_at!), 24 * 3_600_000, "for 24 hours");
  await ago("u1", "5 days");
  const later = await day2();
  assertEquals(Date.parse(open!.started_at!) - Date.parse(later!.started_at!), 5 * 86_400_000, "never opens again");
});

Deno.test("day 2: an account that had the 30-minute offer gets no second one", async () => {
  const { as, day2, start } = await db(`insert into quick_offer_starts values ('u1', now() - interval '3 days')`);
  await as("u1");
  const r = await day2();
  assert(Date.parse(r!.server_now) - Date.parse(r!.started_at!) >= 3 * 86_400_000 - 1000, "its old start time");
  assertEquals(r!.first_seen_at, r!.started_at);
  // An older app still starts its 30 minutes at once, and that counts as the offer.
  await as("u2");
  const old = await start();
  assert(old);
  assertEquals((await day2())!.started_at, old);
});

Deno.test("day 2: a 30-minute offer from an hour ago is over, not stretched to 24 hours", async () => {
  // u1 had it before this migration, u2 on an older app after it.
  const { as, day2, start, ago } = await db(`insert into quick_offer_starts values ('u1', now() - interval '1 hour')`);
  await as("u2");
  await start();
  await ago("u2", "1 hour");
  for (const u of ["u1", "u2"]) {
    await as(u);
    const r = (await day2())!;
    assertEquals(Date.parse(r.ends_at!) - Date.parse(r.started_at!), 30 * 60_000, `${u}: its own 30 minutes`);
    assert(Date.parse(r.ends_at!) < Date.parse(r.server_now), `${u}: over`);
  }
});

Deno.test("day 2: an older app on a second phone opens nothing early", async () => {
  const { as, day2, start } = await db();
  await as("u1");
  await day2();
  assertEquals(await start(), null);
});

Deno.test("day 2: no sign-in gets nothing; anon cannot call; clients cannot write", async () => {
  const { pg, q, as, day2 } = await db();
  await as(null);
  assertEquals(await day2(), null);
  assertEquals((await q(`select count(*)::int n from quick_offer_starts`))[0].n, 0);
  await as("u1");
  await pg.exec(`set role authenticated`);
  assert(await day2());
  await assertRejects(() => pg.query(`update quick_offer_starts set first_seen_at = now() - interval '2 days'`));
  await pg.exec(`reset role`);
  await pg.exec(`set role anon`);
  await assertRejects(() => pg.query(`select day2_offer()`));
  await pg.exec(`reset role`);
});
