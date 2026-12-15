// deno test --allow-all --node-modules-dir=none supabase/migrations/checks/grant_pro_app_activation.check.ts
import { assertEquals, assertRejects } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const previousAccess = await Deno.readTextFile(new URL("../20261213210000_connect_food_log.sql", import.meta.url));
const foregroundAccess = await Deno.readTextFile(new URL("../20261215133532_activate_granted_pro_on_access_refresh.sql", import.meta.url));
const sql = await Deno.readTextFile(new URL("../20261215133035_grant_pro_app_activation.sql", import.meta.url));

Deno.test("proactive eligibility follows the current direct grant and the caller's own foreground visit", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema private;
      create function auth.jwt() returns jsonb language sql stable
        as $$ select coalesce(current_setting('request.jwt.claims', true), '{}')::jsonb $$;
      grant usage on schema auth to authenticated;
      create table user_profiles (
        clerk_user_id text primary key, tier text not null, tier_started_at timestamptz,
        tier_expires_at timestamptz, purchase_provider text, purchase_id text,
        connect_plan text, connect_expires_at timestamptz, created_at timestamptz
      );
      alter table user_profiles enable row level security;
      grant select, update on user_profiles to authenticated;
      create policy own_profile on user_profiles for all to authenticated
        using (clerk_user_id = (select auth.jwt()->>'sub'));
      create table push_tokens (user_id text, updated_at timestamptz);
      create table daily_suggestions (user_id text, source text, created_at timestamptz);
      create table routines (user_id text, program_phase_id uuid, created_at timestamptz, source text);
      create table coach_traces (user_id text, request_at timestamptz, status text, tool_calls text[]);
      grant insert on coach_traces to service_role;
      grant select, update on user_profiles to service_role;
      create function current_clerk_user_id() returns text language sql stable as $$ select auth.jwt()->>'sub' $$;
      create table coach_trials (clerk_user_id text, ended_at timestamptz, expires_at timestamptz);
      create table ai_coach_rate_limit (user_id text, request_at timestamptz);
      create table parse_meal_rate_limit (user_id text, request_at timestamptz);
      insert into user_profiles (clerk_user_id, tier, tier_started_at, tier_expires_at, purchase_provider, purchase_id) values
        ('asleep', 'monthly', '2026-12-02', '2027-01-02', null, null),
        ('comp', 'annual', '2026-12-02', null, null, 'comp:gift'),
        ('expired', 'monthly', '2026-12-01', '2026-12-02', null, null),
        ('apple', 'annual', '2026-12-02', null, 'apple', null),
        ('purchase', 'monthly', '2026-12-02', null, null, 'transaction'),
        ('redeemed', 'monthly', '2026-12-02', null, null, 'code:offer'),
        ('free', 'free', null, null, null, null),
        ('opened', 'monthly', '2026-12-02', null, null, null),
        ('opened-home', 'monthly', '2026-12-02', null, null, null),
        ('saved-phase', 'monthly', '2026-12-02', null, null, null),
        ('built-phase', 'monthly', '2026-12-02', null, null, null),
        ('old-app', 'monthly', '2026-12-02', null, null, null),
        ('foreground', 'monthly', '2026-12-02', null, null, null);
      insert into push_tokens values ('asleep', '2026-12-01'), ('opened', '2026-12-03');
      insert into daily_suggestions values
        ('opened-home', 'app', '2026-12-03'), ('asleep', 'cron', '2026-12-03');
      insert into routines values
        ('saved-phase', gen_random_uuid(), '2026-12-03', null),
        ('asleep', gen_random_uuid(), '2026-12-03', 'mcp');
      insert into coach_traces values
        ('built-phase', '2026-12-03', 'success', array['generate_plan']),
        ('asleep', '2026-12-01', 'success', array['generate_plan']);
    `);
    await pg.exec(sql);
    const pending = async () => (await pg.query(
      "select clerk_user_id from user_profiles where grant_pro_pending_app_open order by 1",
    )).rows;
    assertEquals(await pending(), ["asleep", "comp", "expired", "foreground", "old-app"].map((clerk_user_id) => ({ clerk_user_id })));
    await pg.exec(`
      set role service_role;
      insert into coach_traces values
        ('asleep', '2026-12-03', 'error', array['generate_plan']),
        ('old-app', '2026-12-03', 'success', array['generate_plan']);
      reset role;
    `);
    const access = async (userId: string) => {
      await pg.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: userId })]);
      await pg.exec("set role authenticated");
      try {
        return (await pg.query("select get_coach_access_status() access")).rows;
      } finally {
        await pg.exec("reset role");
      }
    };
    await pg.exec(previousAccess);
    const beforePaid = await access("apple");
    const beforeGranted = await access("foreground");
    assertEquals((await pending()).length, 4);
    await pg.exec(foregroundAccess);
    assertEquals(await access("apple"), beforePaid);
    assertEquals((await pending()).length, 4);
    assertEquals(await access("foreground"), beforeGranted);
    assertEquals((await pg.query("select grant_pro_opened_at from user_profiles where clerk_user_id = 'apple'")).rows,
      [{ grant_pro_opened_at: null }]);
    assertEquals(await pending(), ["asleep", "comp", "expired"].map((clerk_user_id) => ({ clerk_user_id })));

    await pg.exec("set role anon");
    await assertRejects(() => pg.exec("select record_granted_pro_app_open()"), Error, "permission denied");
    await pg.exec(`
      reset role;
      set role authenticated;
      set request.jwt.claims = '{"sub":"asleep"}';
      select record_granted_pro_app_open();
      reset role;
    `);
    assertEquals(await pending(), ["comp", "expired"].map((clerk_user_id) => ({ clerk_user_id })));

    const before = await pg.query("select grant_pro_opened_at from user_profiles where clerk_user_id = 'asleep'");
    await pg.exec("set role authenticated; select record_granted_pro_app_open(); reset role;");
    assertEquals((await pg.query("select grant_pro_opened_at from user_profiles where clerk_user_id = 'asleep'")).rows, before.rows);

    await pg.exec("update user_profiles set tier_started_at = grant_pro_opened_at + interval '1 second' where clerk_user_id = 'asleep'");
    assertEquals((await pending()).length, 3);
    await pg.exec("update user_profiles set purchase_provider = 'google' where clerk_user_id = 'asleep'");
    assertEquals((await pending()).length, 2);
  } finally {
    await pg.close();
  }
});
