-- Notifications step 0 and 1 (.planning/notifications-plan.md): what each person
-- wants to get, the limits every server push keeps to, taps, and the workout
-- reminder.
--
--   push_prefs    one row per person, written through set_push_prefs only.
--                 workout: on unless false (null = they never chose).
--                 workout_at: the time of the reminder on their own clock;
--                 null = push_workout_at works one out.
--                 food / news: on until switched off (the permission ask
--                 already names the food check-in).
--   push_blocks   why a push may NOT go to someone now. Every send asks it:
--                 switched_off, no_access (behind the hard paywall), daily_limit
--                 (one a day), weekly_limit (four in 7 days). The two limits are
--                 not for a workout reminder the person switched on or timed
--                 themselves; one that is on by default keeps to them.
--   push_sends    gets kind 'workout' (lapse_key = the local day), opened_at (a
--                 tap), and status 'held' (they began to train: no reminder today).
--
-- Who can have the workout reminder: private.runtime_config, key
-- push_workout_people = 'all', or account ids with commas. No row = nobody, and
-- the app then shows neither the question nor the switch. Account ids are data:
-- set the row by hand, never in a migration (this repo is public).
--
-- Account delete: the foreign key cascades from user_profiles.

create table if not exists public.push_prefs (
  user_id        text primary key references public.user_profiles (clerk_user_id) on delete cascade,
  workout        boolean,
  workout_at     time check (workout_at between time '05:00' and time '21:30'),
  -- Sends before this moment no longer count for the "they do not use it" pause.
  workout_set_at timestamptz,
  food           boolean not null default true,
  news           boolean not null default true,
  updated_at     timestamptz not null default now(),
  check (workout is not true or workout_at is not null)
);
alter table public.push_prefs enable row level security;
revoke all on table public.push_prefs from public, anon, authenticated;
grant all on table public.push_prefs to service_role;

alter table public.push_sends add column if not exists opened_at timestamptz;
alter table public.push_sends drop constraint if exists push_sends_kind_check;
alter table public.push_sends add constraint push_sends_kind_check check (kind in ('food_lapse', 'manual', 'workout'));
alter table public.push_sends drop constraint if exists push_sends_status_check;
alter table public.push_sends add constraint push_sends_status_check check (status in ('claimed', 'sent', 'failed', 'held'));

-- ── Who ─────────────────────────────────────────────────────────────────────

-- Can this account use the app? Mirrors lib/hardPaywall.ts (HARD_PAYWALL_FROM)
-- and get_coach_access_status, for any account and not only the caller.
create or replace function public.push_has_access(p_user text, p_now timestamptz default now())
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from user_profiles up
     where up.clerk_user_id = p_user
       and ( up.created_at < '2026-11-09T00:00:00Z'
          or (coalesce(up.tier, 'free') <> 'free' and (up.tier_expires_at is null or up.tier_expires_at > p_now))
          or (up.connect_plan is not null and (up.connect_expires_at is null or up.connect_expires_at > p_now))
          or exists (select 1 from coach_trials ct
                      where ct.clerk_user_id = p_user and ct.ended_at is null and ct.expires_at > p_now))
  );
$$;

create or replace function public.push_workout_open(p_user text)
returns boolean
language sql stable security definer set search_path = public, private, pg_temp
as $$
  select exists (
    select 1 from private.runtime_config
     where key = 'push_workout_people'
       and (trim(value) = 'all' or p_user = any (string_to_array(replace(value, ' ', ''), ',')))
  );
$$;

-- The zone when Postgres knows it, else null. Not a read of pg_timezone_names:
-- that view opens every zone file, about a second each time on the live server.
create or replace function public.push_zone(p_tz text)
returns text
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if p_tz is null or p_tz !~ '^(UTC|GMT|[A-Za-z_]+/[A-Za-z0-9_+/-]+)$' then return null; end if;
  perform now() at time zone p_tz;
  return p_tz;
exception when others then return null;
end;
$$;

create or replace function public.push_blocks(p_user text, p_kind text, p_now timestamptz default now())
returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  with zone as (
    select coalesce((select push_zone(up.timezone) from user_profiles up where up.clerk_user_id = p_user), 'UTC') as tz
  ), prefs as (
    select (select pp.workout from push_prefs pp where pp.user_id = p_user) as workout,
           coalesce((select pp.food from push_prefs pp where pp.user_id = p_user), true) as food,
           coalesce((select pp.news from push_prefs pp where pp.user_id = p_user), true) as news
  )
  select array_remove(array[
    case when case p_kind when 'workout' then prefs.workout is false
                          when 'food_lapse' then not prefs.food
                          else not prefs.news end then 'switched_off' end,
    case when not push_has_access(p_user, p_now) then 'no_access' end,
    case when not (p_kind = 'workout' and prefs.workout is true) and exists (
           select 1 from push_sends s
            where s.user_id = p_user and s.status in ('claimed', 'sent')
              and (s.sent_at at time zone zone.tz)::date = (p_now at time zone zone.tz)::date
         ) then 'daily_limit' end,
    case when not (p_kind = 'workout' and prefs.workout is true) and (
           select count(*) from push_sends s
            where s.user_id = p_user and not (s.kind = 'workout' and prefs.workout is true) and s.status in ('claimed', 'sent')
              and s.sent_at > p_now - interval '7 days'
         ) >= 4 then 'weekly_limit' end
  ], null)
  from zone, prefs;
$$;

-- When their last sessions began (minutes of their own day), logged live only.
create or replace function public.push_session_starts(p_user text, p_tz text)
returns int[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(x.m order by x.m), '{}') from (
    select (extract(hour from (w.started_at at time zone p_tz)) * 60
          + extract(minute from (w.started_at at time zone p_tz)))::int as m
      from workouts w
     where p_tz is not null and w.user_id = p_user and w.source is null
       and abs(extract(epoch from (w.created_at - w.finished_at))) < 1800
     order by w.started_at desc limit 10
  ) x;
$$;

-- The reminder's time: the one they picked; else an hour before they usually
-- start (the rule of usualReminder in lib/pushPrefs.ts, held between 07:00 and
-- 20:30 because they did not pick it); else 17:00.
create or replace function public.push_workout_at(p_user text, p_tz text)
returns time
language sql stable security definer set search_path = public, pg_temp
as $$
  with s as (select push_session_starts(p_user, p_tz) as a),
  m as (select a, cardinality(a) as n, a[cardinality(a) / 2 + 1] as middle from s)
  select coalesce(
    (select workout_at from push_prefs where user_id = p_user),
    (select time '00:00' + make_interval(mins => least(1230, greatest(420, (middle - 60) / 30 * 30)))
       from m
      where n >= 6 and (select count(*) from unnest(a) v where abs(v - middle) <= 120) >= n * 0.6),
    time '17:00');
$$;

-- ── What the app calls ──────────────────────────────────────────────────────

-- The person's switches. `workout` null = on, they never chose. `workout_at` is
-- always the time in use. `starts` is for the time the app suggests.
create or replace function public.get_push_prefs()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'workout_available', push_workout_open(up.clerk_user_id),
    'workout', pp.workout,
    'workout_at', to_char(push_workout_at(up.clerk_user_id, z.name), 'HH24:MI'),
    'food', coalesce(pp.food, true),
    'news', coalesce(pp.news, true),
    'has_routine', exists (select 1 from routines r where r.user_id = up.clerk_user_id),
    'starts', to_jsonb(push_session_starts(up.clerk_user_id, z.name))
  )
  from user_profiles up
  left join push_prefs pp on pp.user_id = up.clerk_user_id
  cross join lateral (select push_zone(up.timezone) as name) z
  where up.clerk_user_id = auth.jwt() ->> 'sub';
$$;

-- Change some of the switches; a null keeps that one as it is. Returns false
-- when nothing was saved (no account, a bad time, or a reminder that is not
-- open to them).
create or replace function public.set_push_prefs(
  p_workout boolean default null, p_workout_at text default null,
  p_food boolean default null, p_news boolean default null, p_tz text default null)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid text := auth.jwt() ->> 'sub';
  v_at time;
begin
  if v_uid is null or not exists (select 1 from user_profiles where clerk_user_id = v_uid) then
    return false;
  end if;
  if p_workout_at is not null then
    if p_workout_at !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
    v_at := p_workout_at::time;
    if v_at not between time '05:00' and time '21:30' then return false; end if;
  end if;
  -- Only for people who can have it. "Off" always saves.
  if p_workout is true and not push_workout_open(v_uid) then return false; end if;
  -- Switched on with no time: the one in use.
  if p_workout is true and v_at is null then
    select push_workout_at(v_uid, (select push_zone(timezone) from user_profiles where clerk_user_id = v_uid)) into v_at;
  end if;

  insert into push_prefs as pp (user_id, workout, workout_at, workout_set_at, food, news)
  values (v_uid, p_workout, v_at, case when p_workout is true then now() end, coalesce(p_food, true), coalesce(p_news, true))
  on conflict (user_id) do update set
    workout = coalesce(p_workout, pp.workout),
    workout_at = coalesce(v_at, pp.workout_at),
    workout_set_at = case when p_workout is true or v_at is not null then now() else pp.workout_set_at end,
    food = coalesce(p_food, pp.food),
    news = coalesce(p_news, pp.news),
    updated_at = now();

  -- A reminder at 18:00 needs the zone (as save_push_token: fills an empty one only).
  if push_zone(p_tz) is not null then
    update user_profiles set timezone = p_tz where clerk_user_id = v_uid and timezone is null;
  end if;
  return true;
end;
$$;

-- A tapped push. Kind and key are in the push's data.
create or replace function public.note_push_opened(p_kind text, p_key text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_n int;
begin
  update push_sends set opened_at = now()
   where user_id = auth.jwt() ->> 'sub' and kind = p_kind and lapse_key = p_key and opened_at is null;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- They began to train: today's reminder must not come in the middle of it. It
-- takes the day's one row, so the server's claim for the day fails. Nothing was
-- sent, so push_blocks does not count it: a food check-in may still come later.
create or replace function public.hold_workout_push()
returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into push_sends (user_id, kind, lapse_key, title, body, status)
  select up.clerk_user_id, 'workout', to_char(now() at time zone z.name, 'YYYY-MM-DD'), '', '', 'held'
    from user_profiles up
    left join push_prefs pp on pp.user_id = up.clerk_user_id
    cross join lateral (select push_zone(up.timezone) as name) z
   where up.clerk_user_id = auth.jwt() ->> 'sub' and pp.workout is not false and z.name is not null
     and push_workout_open(up.clerk_user_id)
     and exists (select 1 from push_tokens t where t.user_id = up.clerk_user_id)
  on conflict (user_id, kind, lapse_key) do nothing;
$$;

-- ── What drona-push reads ───────────────────────────────────────────────────

-- People whose reminder time has come (and is at most 90 minutes old), with
-- today's session. The rules (trained already, is it a training day, the pause)
-- are in _shared/workoutPush.ts, with unit tests.
create or replace function public.get_workout_push_candidates(p_now timestamptz default now())
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  -- In steps, so the dearer reads run only for the few whose time has come.
  with phones as materialized (
    select up.clerk_user_id as uid, z.name as tz, (p_now at time zone z.name)::date as today,
           coalesce(pp.workout_set_at, '-infinity'::timestamptz) as set_at,
           coalesce(up.unit_prefs ->> 'lift', 'kg') as unit
      from user_profiles up
      left join push_prefs pp on pp.user_id = up.clerk_user_id
      cross join lateral (select push_zone(up.timezone) as name) z
     where pp.workout is not false
       and exists (select 1 from push_tokens t where t.user_id = up.clerk_user_id)
       and push_workout_open(up.clerk_user_id)
  ), timed as materialized (
    select p.*, p.today + push_workout_at(p.uid, p.tz) as due, p_now at time zone p.tz as clock from phones p
  ), ready as materialized (
    select * from timed where clock >= due and clock < due + interval '90 minutes'
  ), people as materialized (
    select * from ready where push_blocks(uid, 'workout', p_now) = '{}'
  ), day as (
    -- A planned day (by hand or by Drona) wins over the rotation's pick.
    select p.*, pd.kind as pkind, pd.workout as own,
           case when pd.kind = 'rest' then null
                when pd.routine_id is not null then pd.routine_id
                when pd.workout is not null then null
                when ds.kind = 'planned' then ds.routine_id end as rid,
           (pd.kind = 'session' or coalesce(ds.scheduled, false)) as scheduled
      from people p
      left join planned_days pd on pd.user_id = p.uid and pd.day = p.today
      left join daily_suggestions ds on ds.user_id = p.uid and ds.day = p.today
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', d.uid, 'today', d.today, 'unit', d.unit, 'scheduled', coalesce(d.scheduled, false),
           'session', coalesce(d.own ->> 'name', r.name),
           'exercises', case when d.own is not null then jsonb_array_length(coalesce(d.own -> 'exercises', '[]'::jsonb))
                             else (select count(*)::int from routine_exercises re where re.routine_id = d.rid) end,
           'lift', case when d.own is null then (
              select jsonb_build_object('name', e.name, 'weight_kg', s.weight_kg, 'reps', s.reps)
                from (select re.exercise_id from routine_exercises re where re.routine_id = d.rid
                       order by re."order" limit 1) f
                join exercises e on e.id = f.exercise_id and e.metric_type = 'weight_reps'
                join workout_sets s on s.exercise_id = f.exercise_id and s.completed
                     and coalesce(s.set_type, 'normal') <> 'warmup' and s.weight_kg > 0 and s.reps > 0
                join workouts w on w.id = s.workout_id and w.user_id = d.uid
               order by w.started_at desc, s.weight_kg desc, s.reps desc limit 1) end,
           -- Sessions only: a walk the watch sent is not today's workout.
           'first_trained', (select min((w.started_at at time zone d.tz)::date) from workouts w
                              where w.user_id = d.uid and (w.source is null or w.source = 'mcp')),
           'trained', (select coalesce(jsonb_agg(distinct (w.started_at at time zone d.tz)::date), '[]'::jsonb) from workouts w
                        where w.user_id = d.uid and (w.source is null or w.source = 'mcp')
                          and w.started_at > p_now - interval '36 days'),
           'recent', (select coalesce(jsonb_agg(jsonb_build_object('sent_at', x.sent_at, 'used', x.used) order by x.sent_at desc), '[]'::jsonb)
                        from (select s.sent_at, (s.opened_at is not null or exists (
                                       select 1 from workouts w where w.user_id = d.uid
                                          and w.started_at between s.sent_at and s.sent_at + interval '24 hours')) as used
                                from push_sends s
                               where s.user_id = d.uid and s.kind = 'workout' and s.status = 'sent' and s.sent_at >= d.set_at
                               order by s.sent_at desc limit 3) x),
           'tokens', (select jsonb_agg(t.token order by t.updated_at desc) from push_tokens t where t.user_id = d.uid)
         ) order by d.uid), '[]'::jsonb)
    from day d
    left join routines r on r.id = d.rid
   where d.pkind is distinct from 'rest'
     and (r.name is not null or d.own ->> 'name' is not null);
$$;

-- As 20261120120000, plus: never to someone push_blocks stops, and a 30 day
-- pause once the last three nudges went unused (no tap, no food logged within a day).
create or replace function public.get_food_lapse_candidates(
  p_now timestamptz default now(), p_from_hour int default 0, p_until_hour int default 24)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with people as (
    select up.clerk_user_id as uid, z.name as tz,
           (p_now at time zone z.name)::date as today,
           extract(hour from (p_now at time zone z.name))::int as hour
      from user_profiles up
      cross join lateral (select push_zone(up.timezone) as name) z
     where exists (select 1 from push_tokens t where t.user_id = up.clerk_user_id)
       and extract(hour from (p_now at time zone z.name))::int >= p_from_hour
       and extract(hour from (p_now at time zone z.name))::int < p_until_hour
       and push_blocks(up.clerk_user_id, 'food_lapse', p_now) = '{}'
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', p.uid, 'tz', p.tz, 'today', p.today, 'hour', p.hour,
           'days', d.days,
           'last_push_at', (select max(s.sent_at) from push_sends s where s.user_id = p.uid and s.kind = 'food_lapse' and s.status <> 'failed'),
           'tokens', (select jsonb_agg(t.token order by t.updated_at desc) from push_tokens t where t.user_id = p.uid)
         ) order by p.uid), '[]'::jsonb)
    from people p
    cross join lateral (
      select jsonb_agg(distinct (m.logged_at at time zone p.tz)::date) as days
        from meals m
       where m.user_id = p.uid
         and m.logged_at >= p_now - interval '31 days'
         and exists (select 1 from meal_entries e where e.meal_id = m.id)
    ) d
   where d.days is not null
     and not exists (
       select 1 from (
         select s.sent_at, (s.opened_at is not null or exists (
                  select 1 from meals m where m.user_id = p.uid
                     and m.logged_at between s.sent_at and s.sent_at + interval '24 hours')) as used
           from push_sends s
          where s.user_id = p.uid and s.kind = 'food_lapse' and s.status = 'sent'
          order by s.sent_at desc limit 3) x
       having count(*) = 3 and not bool_or(x.used) and max(x.sent_at) > p_now - interval '30 days');
$$;

-- As 20261121140000, plus `blocks`: why our own message may not go to them.
create or replace function public.get_push_targets(p_user_ids text[] default null, p_now timestamptz default now())
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', t.user_id,
           'hour', case when z.name is null then null
                        else extract(hour from (p_now at time zone z.name))::int end,
           'blocks', to_jsonb(push_blocks(t.user_id, 'manual', p_now)),
           'tokens', t.tokens
         ) order by t.user_id), '[]'::jsonb)
    from (
      select pt.user_id, jsonb_agg(pt.token order by pt.updated_at desc) as tokens
        from push_tokens pt
       where p_user_ids is null or pt.user_id = any (p_user_ids)
       group by pt.user_id
    ) t
    left join user_profiles up on up.clerk_user_id = t.user_id
    cross join lateral (select push_zone(up.timezone) as name) z;
$$;

revoke all on function public.push_has_access(text, timestamptz) from public, anon, authenticated;
revoke all on function public.push_workout_open(text) from public, anon, authenticated;
revoke all on function public.push_zone(text) from public, anon, authenticated;
revoke all on function public.push_session_starts(text, text) from public, anon, authenticated;
revoke all on function public.push_workout_at(text, text) from public, anon, authenticated;
revoke all on function public.push_blocks(text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.get_workout_push_candidates(timestamptz) from public, anon, authenticated;
revoke all on function public.get_food_lapse_candidates(timestamptz, int, int) from public, anon, authenticated;
revoke all on function public.get_push_targets(text[], timestamptz) from public, anon, authenticated;
revoke all on function public.get_push_prefs() from public, anon;
revoke all on function public.set_push_prefs(boolean, text, boolean, boolean, text) from public, anon;
revoke all on function public.note_push_opened(text, text) from public, anon;
revoke all on function public.hold_workout_push() from public, anon;
grant execute on function public.push_has_access(text, timestamptz) to service_role;
grant execute on function public.push_workout_open(text) to service_role;
grant execute on function public.push_zone(text) to service_role;
grant execute on function public.push_session_starts(text, text) to service_role;
grant execute on function public.push_workout_at(text, text) to service_role;
grant execute on function public.push_blocks(text, text, timestamptz) to service_role;
grant execute on function public.get_workout_push_candidates(timestamptz) to service_role;
grant execute on function public.get_food_lapse_candidates(timestamptz, int, int) to service_role;
grant execute on function public.get_push_targets(text[], timestamptz) to service_role;
grant execute on function public.get_push_prefs() to authenticated, service_role;
grant execute on function public.set_push_prefs(boolean, text, boolean, boolean, text) to authenticated, service_role;
grant execute on function public.note_push_opened(text, text) to authenticated, service_role;
grant execute on function public.hold_workout_push() to authenticated, service_role;

-- A reminder time can be on the half hour: run four times an hour, not once.
-- (The food nudge is claimed once per lapse, so more runs never send more.)
-- Nested ifs: without pg_cron, the cron tables are not there to be named at all.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'drona-push') then
      perform cron.alter_job((select jobid from cron.job where jobname = 'drona-push'), schedule := '2,17,32,47 * * * *');
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
