// The paywall nudge migration (20261222130000) against a real Postgres
// (PGlite). Not in CI: it downloads PGlite. Run before applying:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/paywall_nudge.check.ts
//
// What it pins: the trial grant needs a claimed trial row; it writes 7 days
// like a manual grant, making the profile row when there is none; a store
// buyer, an existing Pro, an open server trial or a second call gets nothing;
// the state read reports a nudge and the push platform; an account delete
// takes the row; the cron secret check. paywall_pro_grants comes from the
// migration itself (it is not created anywhere else in this folder).

import { assert, assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261222130000_paywall_nudge.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role;
    create schema private;
    create table private.runtime_config (key text primary key, value text);
    create table public.user_profiles (
      id uuid primary key default gen_random_uuid(), clerk_user_id text unique, tier text default 'free',
      tier_started_at timestamptz, tier_expires_at timestamptz, purchase_provider text, purchase_id text,
      timezone text, connect_plan text, connect_expires_at timestamptz, created_at timestamptz default now());
    create table public.coach_trials (clerk_user_id text, expires_at timestamptz, ended_at timestamptz);
    create table public.push_tokens (token text, user_id text, platform text, updated_at timestamptz);`);
  await pg.exec(SQL);
  return pg;
}

const claim = (pg: PGlite, id: string, variant = "trial") =>
  pg.query(`insert into public.paywall_nudges (user_id, arm, variant, platform, signed_up_at)
            values ($1, $2, $2, 'ios', now())`, [id, variant]);
const grant = async (pg: PGlite, id: string) =>
  ((await pg.query<{ g: Date | null }>(`select public.grant_paywall_nudge_trial($1) as g`, [id])).rows[0].g);

Deno.test("no claimed trial row, no grant", async () => {
  const pg = await db();
  assertEquals(await grant(pg, "user_a"), null);
  await claim(pg, "user_c", "coupon");
  assertEquals(await grant(pg, "user_c"), null);
});

Deno.test("a claimed free account gets 7 days, once, with a profile row made for it", async () => {
  const pg = await db();
  await claim(pg, "user_a");
  assert(await grant(pg, "user_a"));
  const p = (await pg.query<{ tier: string; days: number; provider: string | null }>(
    `select tier, extract(day from tier_expires_at - tier_started_at)::int as days, purchase_provider as provider
       from public.user_profiles where clerk_user_id = 'user_a'`,
  )).rows[0];
  assertEquals(p, { tier: "monthly", days: 7, provider: null });
  assertEquals(await grant(pg, "user_a"), null); // a second call grants nothing
  const n = (await pg.query<{ ok: boolean }>(`select pro_until is not null as ok from public.paywall_nudges`)).rows[0];
  assertEquals(n.ok, true);
});

Deno.test("a buyer, an existing Pro or an open server trial wins over the grant", async () => {
  const pg = await db();
  await pg.exec(`insert into public.user_profiles (clerk_user_id, tier, purchase_provider) values ('user_paid', 'monthly', 'apple');
    insert into public.user_profiles (clerk_user_id, tier) values ('user_pro', 'annual');
    insert into public.user_profiles (clerk_user_id) values ('user_trial');
    insert into public.coach_trials values ('user_trial', now() + interval '1 day', null);`);
  for (const id of ["user_paid", "user_pro", "user_trial"]) {
    await claim(pg, id);
    assertEquals(await grant(pg, id), null, id);
  }
});

Deno.test("state read, account delete and the cron secret", async () => {
  const pg = await db();
  await pg.exec(`insert into public.push_tokens values ('t', 'user_b', 'android', now());
    insert into public.user_profiles (clerk_user_id) values ('user_b');`);
  await claim(pg, "user_b");
  const s = (await pg.query<{ nudged: boolean; push_platform: string; has_profile: boolean }>(
    `select nudged, push_platform, has_profile from public.paywall_nudge_state(array['user_b'])`,
  )).rows[0];
  assertEquals(s, { nudged: true, push_platform: "android", has_profile: true });
  await pg.exec(`delete from public.user_profiles where clerk_user_id = 'user_b'`);
  assertEquals((await pg.query(`select 1 from public.paywall_nudges`)).rows.length, 0);
  await pg.exec(`insert into private.runtime_config values ('paywall_nudge_cron_secret', repeat('x', 40))`);
  const ok = (await pg.query<{ a: boolean; b: boolean }>(
    `select public.paywall_nudge_cron_ok(repeat('x', 40)) as a, public.paywall_nudge_cron_ok('short') as b`,
  )).rows[0];
  assertEquals(ok, { a: true, b: false });
});

Deno.test("the switch reads the runtime_config row, and a bad value reads as off", async () => {
  const pg = await db();
  const read = async () => (await pg.query<{ f: Date | null }>(`select public.paywall_nudge_from() as f`)).rows[0].f;
  assertEquals(await read(), null);
  await pg.exec(`insert into private.runtime_config values ('paywall_nudge_from', '2026-12-21T05:30:00Z')`);
  assertEquals((await read())?.toISOString(), "2026-12-21T05:30:00.000Z");
  await pg.exec(`update private.runtime_config set value = 'soon' where key = 'paywall_nudge_from'`);
  assertEquals(await read(), null);
});
