-- 20261205120000_anon_edit_usage.sql
--
-- Changes to the program before sign-up. The plan reveal has a Drona text box:
-- the visitor types a change ("no running", "shorter phases") and ai-coach's
-- mode 'onboarding_edit' sends the whole program back with it. Like the
-- program (0087) and phase 1 (20261128140000), this runs with no account, so
-- it needs its own guard, and its own counter on purpose: edits must never
-- spend the program's limits (5 per device for life).
--
-- Limits (tune here, single source of truth):
--   device: 12 / rolling day, 30 / lifetime (successful edits). The app
--           allows 10 per onboarding run (lib/planEdit.ts), so one full run
--           fits in a day and three in a lifetime.
--           6 failed edits / rolling day
--   ip:     30 / rolling hour, 80 / rolling day
--   global: 600 / rolling day (wallet circuit breaker)
-- One edit costs about what one program build does (one Sonnet call that
-- writes the whole program).
--
-- Same reserve / finish / release steps as anon_phase_usage, see that file.
-- device_id and the IP can be faked: the global cap and ANON_PLAN_EDIT=off
-- bound the worst case.
--
-- Additive and reset-safe. Apply to live via Supabase MCP apply_migration.

create table if not exists public.anon_edit_usage (
  id bigint generated always as identity primary key,
  device_id text not null,
  ip text,
  created_at timestamptz not null default now(),
  outcome text not null default 'pending' check (outcome in ('pending', 'ok', 'failed'))
);

create index if not exists anon_edit_usage_device_idx
  on public.anon_edit_usage (device_id, created_at desc);
create index if not exists anon_edit_usage_ip_idx
  on public.anon_edit_usage (ip, created_at desc);
create index if not exists anon_edit_usage_created_idx
  on public.anon_edit_usage (created_at desc);

-- Service role only, like anon_plan_usage.
alter table public.anon_edit_usage enable row level security;
revoke all on public.anon_edit_usage from anon, authenticated;

-- Check and take a slot in one step. The lock makes concurrent reservations
-- wait for each other, so the counts below are always current.
create or replace function public.reserve_anon_edit_slot(p_device_id text, p_ip text)
returns table (allowed boolean, reason text, slot_id bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  dev_day  int;
  dev_life int;
  dev_fail int;
  ip_hr    int;
  ip_day   int;
  glob_day int;
  v_id     bigint;
begin
  perform pg_advisory_xact_lock(hashtext('anon_edit_usage'));

  select count(*) into glob_day from anon_edit_usage
    where created_at > now() - interval '1 day';
  if glob_day >= 600 then
    return query select false, 'global_day', null::bigint; return;
  end if;

  select count(*) into dev_day from anon_edit_usage
    where device_id = p_device_id and created_at > now() - interval '1 day'
      and (outcome = 'ok' or (outcome = 'pending' and created_at > now() - interval '5 minutes'));
  if dev_day >= 12 then
    return query select false, 'device_day', null::bigint; return;
  end if;

  select count(*) into dev_fail from anon_edit_usage
    where device_id = p_device_id and outcome = 'failed' and created_at > now() - interval '1 day';
  if dev_fail >= 6 then
    return query select false, 'device_failed_day', null::bigint; return;
  end if;

  select count(*) into dev_life from anon_edit_usage
    where device_id = p_device_id
      and (outcome = 'ok' or (outcome = 'pending' and created_at > now() - interval '5 minutes'));
  if dev_life >= 30 then
    return query select false, 'device_life', null::bigint; return;
  end if;

  select count(*) into ip_hr from anon_edit_usage
    where ip = p_ip and created_at > now() - interval '1 hour'
      and (outcome = 'ok' or (outcome = 'pending' and created_at > now() - interval '5 minutes'));
  if ip_hr >= 30 then
    return query select false, 'ip_hour', null::bigint; return;
  end if;

  select count(*) into ip_day from anon_edit_usage
    where ip = p_ip and created_at > now() - interval '1 day'
      and (outcome = 'ok' or (outcome = 'pending' and created_at > now() - interval '5 minutes'));
  if ip_day >= 80 then
    return query select false, 'ip_day', null::bigint; return;
  end if;

  insert into anon_edit_usage (device_id, ip) values (p_device_id, p_ip)
    returning id into v_id;
  return query select true, null::text, v_id;
end;
$$;

-- The model ran: record how it went. 'failed' still counts toward the
-- global cap (it was paid for) but no longer against the device or IP.
create or replace function public.finish_anon_edit_slot(p_slot_id bigint, p_ok boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update anon_edit_usage set outcome = case when p_ok then 'ok' else 'failed' end
   where id = p_slot_id;
$$;

-- A build that failed before the model ran gives its slot back.
create or replace function public.release_anon_edit_slot(p_slot_id bigint)
returns void
language sql
security definer
set search_path = public
as $$
  delete from anon_edit_usage where id = p_slot_id;
$$;

-- Only the service role (edge function) may reserve or release.
revoke all on function public.reserve_anon_edit_slot(text, text) from public, anon, authenticated;
grant execute on function public.reserve_anon_edit_slot(text, text) to service_role;
revoke all on function public.release_anon_edit_slot(bigint) from public, anon, authenticated;
grant execute on function public.release_anon_edit_slot(bigint) to service_role;
revoke all on function public.finish_anon_edit_slot(bigint, boolean) from public, anon, authenticated;
grant execute on function public.finish_anon_edit_slot(bigint, boolean) to service_role;
