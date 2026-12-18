-- 20261208120000_anon_voice_usage.sql
--
-- Voice clips before sign-up. The plan reveal's Drona box has a mic: the
-- visitor says a change and the transcribe function writes it out. A visitor
-- has no account, so voice_rate_limit (per user) does not apply: this is its
-- own counter, like anon_edit_usage for the plan edit itself.
--
-- Limits (tune here, single source of truth):
--   device: 25 / rolling day, 60 / lifetime. The plan edit allows 10 changes
--           per onboarding run, so a run fits with room for retakes.
--   ip:     40 / rolling hour, 120 / rolling day
--   global: 1000 / rolling day (wallet circuit breaker)
-- One clip is at most 60 s of speech to text plus one short Haiku tidy-up.
--
-- A slot is taken before the speech engine runs; an engine that was busy or
-- refused the call gives it back (release). device_id and the IP can be faked:
-- the global cap and ANON_VOICE=off bound the worst case.
--
-- Additive and reset-safe. Apply to live via Supabase MCP apply_migration.

create table if not exists public.anon_voice_usage (
  id bigint generated always as identity primary key,
  device_id text not null,
  ip text,
  created_at timestamptz not null default now()
);

create index if not exists anon_voice_usage_device_idx
  on public.anon_voice_usage (device_id, created_at desc);
create index if not exists anon_voice_usage_ip_idx
  on public.anon_voice_usage (ip, created_at desc);
create index if not exists anon_voice_usage_created_idx
  on public.anon_voice_usage (created_at desc);

-- Service role only, like anon_edit_usage.
alter table public.anon_voice_usage enable row level security;
revoke all on public.anon_voice_usage from anon, authenticated;

-- Check and take a slot in one step. The lock makes concurrent reservations
-- wait for each other, so the counts below are always current.
create or replace function public.reserve_anon_voice_slot(p_device_id text, p_ip text)
returns table (allowed boolean, reason text, slot_id bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  n    int;
  v_id bigint;
begin
  perform pg_advisory_xact_lock(hashtext('anon_voice_usage'));

  select count(*) into n from anon_voice_usage where created_at > now() - interval '1 day';
  if n >= 1000 then
    return query select false, 'global_day', null::bigint; return;
  end if;

  select count(*) into n from anon_voice_usage
    where device_id = p_device_id and created_at > now() - interval '1 day';
  if n >= 25 then
    return query select false, 'device_day', null::bigint; return;
  end if;

  select count(*) into n from anon_voice_usage where device_id = p_device_id;
  if n >= 60 then
    return query select false, 'device_life', null::bigint; return;
  end if;

  select count(*) into n from anon_voice_usage
    where ip = p_ip and created_at > now() - interval '1 hour';
  if n >= 40 then
    return query select false, 'ip_hour', null::bigint; return;
  end if;

  select count(*) into n from anon_voice_usage
    where ip = p_ip and created_at > now() - interval '1 day';
  if n >= 120 then
    return query select false, 'ip_day', null::bigint; return;
  end if;

  insert into anon_voice_usage (device_id, ip) values (p_device_id, p_ip)
    returning id into v_id;
  return query select true, null::text, v_id;
end;
$$;

-- The engine was busy or refused the call (nothing billed): the slot comes back.
create or replace function public.release_anon_voice_slot(p_slot_id bigint)
returns void
language sql
security definer
set search_path = public
as $$
  delete from anon_voice_usage where id = p_slot_id;
$$;

-- Only the service role (edge function) may reserve or release.
revoke all on function public.reserve_anon_voice_slot(text, text) from public, anon, authenticated;
grant execute on function public.reserve_anon_voice_slot(text, text) to service_role;
revoke all on function public.release_anon_voice_slot(bigint) from public, anon, authenticated;
grant execute on function public.release_anon_voice_slot(bigint) to service_role;
