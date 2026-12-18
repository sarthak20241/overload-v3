// The drona_memory_life migration (20261211120000) against a real Postgres (PGlite).
// Not in CI: it downloads PGlite. Run before applying the migration:
//
//   deno test --allow-all --node-modules-dir=none supabase/migrations/checks/drona_memory_life.check.ts
//
// What it pins: a note gets a last day from its kind; a save can end the note
// it makes wrong ("I have a gym now" ends "home equipment"); an ended note can
// come back but a forgotten one cannot; time ends notes and deletes them 90
// days later; the old 4- and 5-argument calls still work; and only people who
// chatted since their last think are due.

import { assertEquals } from "jsr:@std/assert@1";
import { PGlite } from "npm:@electric-sql/pglite@0.2.17";

const SQL = await Deno.readTextFile(new URL("../20261211120000_drona_memory_life.sql", import.meta.url));

async function db() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.jwt() returns jsonb language sql stable as
      $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
    create function public.current_clerk_user_id() returns text language sql stable as
      $$ select auth.jwt() ->> 'sub' $$;
    create table public.user_profiles (clerk_user_id text primary key);
    insert into user_profiles values ('u1'), ('u2');
    -- coach_memory as it is live before this migration.
    create table public.coach_memory (
      id uuid primary key default gen_random_uuid(),
      user_id text not null default current_clerk_user_id(),
      category text not null, key text not null, value text not null,
      source text not null default 'chat',
      status text not null default 'active' constraint coach_memory_status_check check (status in ('active', 'dismissed')),
      created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
      unique (user_id, category, key)
    );
    create table public.coach_traces (
      id uuid primary key default gen_random_uuid(), user_id text, request_at timestamptz,
      status text, mode text, user_message text
    );
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;
    grant execute on function auth.jwt() to anon, authenticated, service_role;
    grant execute on function public.current_clerk_user_id() to anon, authenticated, service_role;
    revoke all on public.coach_memory from anon, authenticated;
    grant select on public.coach_memory to authenticated;
  `);
  await pg.exec(SQL);
  await pg.exec(SQL); // re-runnable
  const q = async <T = Record<string, any>>(s: string, p: unknown[] = []) => (await pg.query<T>(s, p)).rows;
  const as = async (role: "authenticated" | "service_role" | "postgres", uid: string | null = null) => {
    await pg.exec(`reset role; select set_config('request.jwt.claims', '${uid ? JSON.stringify({ sub: uid }) : ""}', false)`);
    if (role !== "postgres") await pg.exec(`set role ${role}`);
  };
  const notes = async (uid = "u1") => {
    await as("postgres");
    return await q<{ key: string; status: string; kind: string; days: number | null }>(
      `select key, status, kind, (expires_on - current_date) as days from coach_memory where user_id = $1 order by key`, [uid]);
  };
  return { q, as, notes };
}

Deno.test("a note's last day comes from its kind; a given day wins, up to a year", async () => {
  const { q, as, notes } = await db();
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'equipment', p_key => 'home equipment', p_value => 'Has 2x5kg dumbbells.')`);
  await q(`select coach_remember_fact(p_category => 'schedule', p_key => 'push done', p_value => 'Did Push on Dec 7 in Bevel.', p_kind => 'event')`);
  await q(`select coach_remember_fact(p_category => 'preference', p_key => 'hip thrust trial', p_value => 'Trying hip thrust.', p_kind => 'for_now')`);
  await q(`select coach_remember_fact(p_category => 'schedule', p_key => 'travel', p_value => 'Travelling.', p_kind => 'for_now', p_expires_on => current_date + 900)`);
  await q(`select coach_remember_fact(p_category => 'schedule', p_key => 'old trip', p_value => 'Trip.', p_kind => 'event', p_expires_on => current_date - 3)`);
  assertEquals(await notes(), [
    { key: "hip thrust trial", status: "active", kind: "for_now", days: 60 },
    { key: "home equipment", status: "active", kind: "lasting", days: null },
    { key: "old trip", status: "active", kind: "event", days: 0 }, // a past day: over, ends today
    { key: "push done", status: "active", kind: "event", days: 14 },
    { key: "travel", status: "active", kind: "for_now", days: 365 },
  ]);
  // A limit or pain note "for now" never drops out by itself; only a given day ends it.
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'constraint', p_key => 'no overhead press', p_value => 'No overhead press for now.', p_kind => 'for_now')`);
  await q(`select coach_remember_fact(p_category => 'injury', p_key => 'wrist', p_value => 'Wrist sore, no push-ups until the 20th.', p_kind => 'for_now', p_expires_on => current_date + 9)`);
  const safety = await notes();
  assertEquals(safety.find((n) => n.key === "no overhead press")?.days, null);
  assertEquals(safety.find((n) => n.key === "wrist")?.days, 9);
  // A bad kind is refused, not raised.
  await as("authenticated", "u1");
  const [r] = await q(`select coach_remember_fact(p_category => 'other', p_key => 'x', p_value => 'y', p_kind => 'forever') as r`);
  assertEquals(r.r.saved, false);
});

Deno.test("I have a gym now: the new note ends the 5 kg note in the same call", async () => {
  const { q, as, notes } = await db();
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'equipment', p_key => 'home equipment', p_value => 'Has 2x5kg dumbbells.')`);
  const [r] = await q(`select coach_remember_fact(p_category => 'equipment', p_key => 'gym access',
    p_value => 'Trains in a full gym now; no longer limited to 5kg dumbbells.', p_replaces_key => 'Home  Equipment') as r`);
  assertEquals([r.r.saved, r.r.replaced], [true, 1]);
  assertEquals((await notes()).map((n) => `${n.key} ${n.status}`), ["gym access active", "home equipment expired"]);
  // The person never reads an ended note as current (the readers ask for active).
  await as("authenticated", "u1");
  assertEquals((await q(`select key from coach_memory where status = 'active'`)).map((x) => x.key), ["gym access"]);
  // The other person's note with the same key is untouched.
  await as("service_role");
  await q(`select coach_remember_fact_for('u2', 'equipment', 'home equipment', 'Has a barbell.')`);
  await q(`select coach_remember_fact_for('u1', 'equipment', 'gym access', 'Full gym.', 'chat', null, null, 'home equipment', null)`);
  assertEquals((await notes("u2")).map((n) => n.status), ["active"]);
});

Deno.test("an ended note can come back; a forgotten one cannot, from the background", async () => {
  const { q, as, notes } = await db();
  await as("service_role");
  await q(`select coach_remember_fact_for('u1', 'equipment', 'home equipment', 'Has 2x5kg dumbbells.')`);
  await q(`select coach_end_fact_for('u1', 'equipment', 'home equipment')`);
  assertEquals((await notes())[0].status, "expired");
  // Just ended: the nightly think rereading older chat does not bring it back.
  await as("service_role");
  const [early] = await q(`select coach_remember_fact_for('u1', 'equipment', 'home equipment', 'Has 2x5kg dumbbells.', 'reflect') as r`);
  assertEquals(early.r.saved, false);
  await as("postgres");
  await q(`update coach_memory set updated_at = now() - interval '4 days' where key = 'home equipment'`);
  await as("service_role");
  const [back] = await q(`select coach_remember_fact_for('u1', 'equipment', 'home equipment', 'Back home: 2x5kg dumbbells.', 'reflect') as r`);
  assertEquals(back.r.saved, true);
  assertEquals((await notes())[0].status, "active");

  // Forgotten by the person: no background pass writes it again, in any wording.
  // (coach_forget_fact, unchanged here, sets status 'dismissed'.)
  await as("postgres");
  await q(`update coach_memory set status = 'dismissed' where key = 'home equipment'`);
  await as("service_role");
  const [refused] = await q(`select coach_remember_fact_for('u1', 'equipment', 'home equipment', 'Something new.') as r`);
  // The nightly think does not rewrite an injury note in place; the chat writer may.
  await q(`select coach_remember_fact_for('u1', 'injury', 'left knee', 'Left knee hurts on squats.', 'chat')`);
  const [rw] = await q(`select coach_remember_fact_for('u1', 'injury', 'left knee', 'Knee is fine, squat deep.', 'reflect') as r`);
  assertEquals(rw.r.saved, false);
  const [cw] = await q(`select coach_remember_fact_for('u1', 'injury', 'left knee', 'Left knee hurts on deep squats only.', 'chat') as r`);
  assertEquals(cw.r.saved, true);
  assertEquals(refused.r.saved, false);
  // The person themself can say a new value in chat.
  await as("authenticated", "u1");
  const [again] = await q(`select coach_remember_fact('equipment', 'home equipment', 'Bought 10kg dumbbells.') as r`);
  assertEquals(again.r.saved, true);
});

Deno.test("the old calls still work: 4 named arguments and 5 for a given person", async () => {
  const { q, as, notes } = await db();
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'diet', p_key => 'milk', p_value => 'Lactose intolerant.', p_source => 'chat')`);
  await as("service_role");
  await q(`select coach_remember_fact_for(p_user_id => 'u1', p_category => 'injury', p_key => 'knee', p_value => 'Left knee hurts on squats.', p_source => 'sweep')`);
  assertEquals((await notes()).map((n) => `${n.key} ${n.kind}`), ["knee lasting", "milk lasting"]);
  // Saving again with no day keeps the kind and the note's own end.
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'schedule', p_key => 'trip', p_value => 'Away.', p_kind => 'event', p_expires_on => current_date + 2)`);
  await q(`select coach_remember_fact(p_category => 'schedule', p_key => 'trip', p_value => 'Away till Friday.')`);
  assertEquals((await notes()).find((n) => n.key === "trip"), { key: "trip", status: "active", kind: "event", days: 2 });
  // A new kind starts its own time; a past day on a lasting note ends it, never "no end".
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'schedule', p_key => 'trip', p_value => 'Away for weeks.', p_kind => 'for_now')`);
  await q(`select coach_remember_fact(p_category => 'equipment', p_key => 'hotel gym', p_value => 'Hotel gym only.', p_expires_on => current_date - 5)`);
  await as("service_role");
  await q(`select coach_remember_fact_for('u1', 'schedule', 'trip', 'Away, back on the 20th.', 'reflect')`);
  const now = await notes();
  assertEquals(now.find((n) => n.key === "trip"), { key: "trip", status: "active", kind: "for_now", days: 60 });
  assertEquals(now.find((n) => n.key === "hotel gym"), { key: "hotel gym", status: "active", kind: "lasting", days: 0 });
});

Deno.test("time ends notes, and ended notes go after 90 days; forgotten ones stay", async () => {
  const { q, as, notes } = await db();
  await as("postgres");
  await q(`insert into coach_memory (user_id, category, key, value, kind, expires_on, status, updated_at) values
    ('u1', 'schedule', 'past', 'x', 'event', current_date - 2, 'active', now()),
    -- Yesterday by UTC can still be today for the person: a day of grace.
    ('u1', 'schedule', 'today', 'x', 'event', current_date - 1, 'active', now()),
    ('u1', 'equipment', 'kit', 'x', 'lasting', null, 'active', now() - interval '400 days'),
    ('u1', 'schedule', 'old end', 'x', 'event', current_date - 200, 'expired', now() - interval '91 days'),
    ('u1', 'diet', 'forgot', 'x', 'lasting', null, 'dismissed', now() - interval '300 days')`);
  await as("service_role");
  const [r] = await q(`select drona_memory_expire_due() as r`);
  assertEquals(r.r, { ended: 1, deleted: 1 });
  assertEquals((await notes()).map((n) => `${n.key} ${n.status}`), [
    "forgot dismissed", "kit active", "past expired", "today active",
  ]);
  // The app cannot run it.
  await as("authenticated", "u1");
  let refused = false;
  try { await q(`select drona_memory_expire_due()`); } catch { refused = true; }
  assertEquals(refused, true);
});

Deno.test("due for a think: chatted since the last one, in the last 3 days; failed ones retried 3 times", async () => {
  const { q, as } = await db();
  await as("postgres");
  await q(`insert into user_profiles values ('u3'), ('u4'), ('u5')`);
  await q(`insert into coach_traces (user_id, request_at, status, mode, user_message) values
    ('u1', now() - interval '2 hours', 'success', 'chat', 'I did push in Bevel'),
    ('u2', now() - interval '5 days', 'success', 'chat', 'old'),
    ('u3', now() - interval '3 hours', 'success', 'chat', 'hello'),
    ('u4', now() - interval '3 hours', 'success', 'generate_plan', 'build'),
    ('u5', now() - interval '10 hours', 'success', 'chat', 'hey')`);
  // u3 was thought over after their last message. u5 failed twice: its mark
  // stayed before its message, so it is tried again. u4b failed 3 times in a
  // row after its last message: it waits for a new one.
  await q(`insert into user_profiles values ('u6')`);
  await q(`insert into coach_traces (user_id, request_at, status, mode, user_message) values
    ('u6', now() - interval '20 hours', 'success', 'chat', 'hey')`);
  await q(`insert into coach_memory_reflections (user_id, reflected_at, outcome, failures, updated_at) values
    ('u3', now() - interval '1 hour', 'nothing', 0, now()),
    ('u5', now() - interval '2 days', 'failed', 2, now() - interval '1 hour'),
    ('u6', now() - interval '2 days', 'failed', 3, now() - interval '1 hour')`);
  await as("service_role");
  const [r] = await q(`select get_drona_reflect_due(50) as r`);
  assertEquals((r.r as { user_id: string }[]).map((x) => x.user_id).sort(), ["u1", "u5"]);
  // u6 writes again: due again.
  await as("postgres");
  await q(`insert into coach_traces (user_id, request_at, status, mode, user_message) values ('u6', now(), 'success', 'chat', 'again')`);
  await as("service_role");
  const [r2] = await q(`select get_drona_reflect_due(50) as r`);
  assertEquals((r2.r as { user_id: string }[]).map((x) => x.user_id).sort(), ["u1", "u5", "u6"]);
  // An account delete takes the row.
  await as("postgres");
  await q(`delete from user_profiles where clerk_user_id = 'u5'`);
  assertEquals((await q(`select user_id from coach_memory_reflections order by user_id`)).map((x) => x.user_id), ["u3", "u6"]);
  // The app cannot read it.
  await as("authenticated", "u3");
  let refused = false;
  try { await q(`select * from coach_memory_reflections`); } catch { refused = true; }
  assertEquals(refused, true);
});

Deno.test("safety notes: a replaces_key from another category or an end_note never ends injury, diet or constraint", async () => {
  const { q, as, notes } = await db();
  await as("authenticated", "u1");
  await q(`select coach_remember_fact('injury', 'left knee', 'Left knee hurts on deep squats.')`);
  await q(`select coach_remember_fact('constraint', 'no jumping', 'No jumping, knee.')`);
  // An equipment note naming the injury key does not end it.
  const [r] = await q(`select coach_remember_fact(p_category => 'equipment', p_key => 'knee sleeve', p_value => 'Has a knee sleeve.', p_replaces_key => 'left knee') as r`);
  assertEquals(r.r.replaced, 0);
  await as("service_role");
  const [e1] = await q(`select coach_end_fact_for('u1', 'constraint', 'no jumping') as r`);
  const [e2] = await q(`select coach_end_fact_for('u1', null, 'left knee') as r`);
  assertEquals([e1.r.ended, e2.r.ended], [0, 0]);
  // From the background writer too.
  await q(`select coach_remember_fact_for('u1', 'preference', 'squats', 'Likes squats.', 'reflect', null, null, 'left knee', null)`);
  assertEquals((await notes()).filter((n) => n.status === "active").map((n) => n.key), ["knee sleeve", "left knee", "no jumping", "squats"]);
  // A new note of the same category does replace it: the person said it is over.
  await as("authenticated", "u1");
  await q(`select coach_remember_fact(p_category => 'injury', p_key => 'knee healed', p_value => 'Left knee fine since Dec 10.', p_replaces_key => 'left knee')`);
  assertEquals((await notes()).find((n) => n.key === "left knee")?.status, "expired");
});
