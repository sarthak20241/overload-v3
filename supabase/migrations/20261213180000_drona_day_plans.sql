-- 20261213180000_drona_day_plans.sql
--
-- Drona's week plan and each morning's decision (.planning/today-daily-plan.md,
-- supabase/functions/drona-today, _shared/todayAgent.ts).
--
--   drona_today_people  who gets it. No row = nothing runs for that person.
--                       'hidden' = decided and saved, shown to nobody.
--                       'show'   = also written to planned_days, so the TODAY
--                                  card shows it.
--   drona_week_plans    plan = SavedWeek (todayNews.ts)
--   drona_day_plans     plan = SavedDay. One decision a day.
--
-- Drona's own conclusions live in plan -> 'readings', each with its reason and a
-- last day. They are never written to coach_memory: that table holds only what
-- the person said. `trace` is for us: what was new, how each message was read,
-- what the second AI found.
--
-- planned_days.source 'drona' = this run set the day. 'coach' = the person did,
-- through a card in chat. A person's own day is never written over.
--
-- Server only, goes with the account. Apply before deploying drona-today and
-- ai-coach.
--
-- Turn one person on:   insert into drona_today_people (user_id, mode) values ('user_...', 'show');
-- Turn everything off:  select cron.unschedule('drona-today');

create table if not exists public.drona_today_people (
  user_id  text primary key references public.user_profiles (clerk_user_id) on delete cascade,
  mode     text not null default 'hidden' check (mode in ('hidden', 'show')),
  -- Runs started on tried_on (their day): a fault must not call the AI all morning.
  tried_on date,
  tries    integer not null default 0,
  added_at timestamptz not null default now()
);

create table if not exists public.drona_week_plans (
  id       bigint generated always as identity primary key,
  user_id  text not null references public.user_profiles (clerk_user_id) on delete cascade,
  made_at  timestamptz not null default now(),
  made_on  date not null,
  ends_on  date not null,
  -- The program it was made for: a new one makes a new week.
  program  text not null,
  plan     jsonb not null check (jsonb_typeof(plan) = 'object'),
  trace    jsonb,
  check (ends_on >= made_on)
);
create index if not exists drona_week_plans_user_idx on public.drona_week_plans (user_id, id desc);

create table if not exists public.drona_day_plans (
  user_id  text not null references public.user_profiles (clerk_user_id) on delete cascade,
  day      date not null,
  week_id  bigint not null references public.drona_week_plans (id) on delete cascade,
  made_at  timestamptz not null default now(),
  -- When it went to the TODAY card. Null = not shown.
  shown_at timestamptz,
  plan     jsonb not null check (jsonb_typeof(plan) = 'object'),
  trace    jsonb,
  -- One decision a day: the workout does not change after they saw it.
  primary key (user_id, day)
);
create index if not exists drona_day_plans_week_idx on public.drona_day_plans (week_id);

alter table public.drona_today_people enable row level security;
alter table public.drona_week_plans enable row level security;
alter table public.drona_day_plans enable row level security;
revoke all on public.drona_today_people, public.drona_week_plans, public.drona_day_plans from anon, authenticated;
grant select, insert, update, delete on public.drona_today_people, public.drona_week_plans, public.drona_day_plans to service_role;

alter table public.planned_days drop constraint if exists planned_days_source_check;
alter table public.planned_days add constraint planned_days_source_check check (source in ('coach', 'drona'));

-- ── The run: every 15 minutes, as daily-suggestion ───────────────────────────
-- The secret lives only in private.runtime_config and is checked in here.
create or replace function public.drona_today_cron_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(length(p_secret) >= 32, false)
     and exists (select 1 from private.runtime_config where key = 'drona_today_cron_secret' and value = p_secret);
$$;
revoke all on function public.drona_today_cron_ok(text) from public, anon, authenticated;
grant execute on function public.drona_today_cron_ok(text) to service_role;

-- NOT scheduled until the two runtime_config rows exist. Add them after the
-- function is deployed, then run this block again:
--   insert into private.runtime_config (key, value) values
--     ('drona_today_url', 'https://<ref>.supabase.co/functions/v1/drona-today'),
--     ('drona_today_cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
do $$
declare
  fn_url text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  begin
    perform cron.unschedule('drona-today');
  exception when others then
    null; -- not scheduled yet
  end;
  select value into fn_url from private.runtime_config where key = 'drona_today_url';
  if coalesce(fn_url, '') = ''
     or not exists (select 1 from private.runtime_config where key = 'drona_today_cron_secret' and value <> '') then
    raise notice 'drona-today NOT scheduled: its runtime_config rows are missing.';
    return;
  end if;
  perform cron.schedule(
    'drona-today',
    '5,20,35,50 * * * *',
    format(
      $cmd$select net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select value from private.runtime_config where key = 'drona_today_cron_secret')
        ),
        body := '{"mode":"cron"}'::jsonb,
        timeout_milliseconds := 145000
      )$cmd$,
      fn_url
    )
  );
end $$;

notify pgrst, 'reload schema';
