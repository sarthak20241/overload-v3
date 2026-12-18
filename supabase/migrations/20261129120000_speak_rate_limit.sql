-- 20261129120000_speak_rate_limit.sql
--
-- Talk mode (the speak edge function): its own rate limit. Each spoken
-- sentence of a Drona reply is one Google text-to-speech call, so it gets a
-- bucket of its own, apart from voice input and chat.
--
-- Same rules and mechanics as voice_rate_limit (20261128120000), with no
-- refunds: a failed voice falls back to the phone's own, so a lost slot
-- costs the user nothing they can hear.
--   burst  at most p_burst sentences in any p_burst_seconds
--   day    at most p_day_cap sentences in a rolling 24 hours
-- The caps are arguments from the edge function (_shared/aiLimits.ts
-- SPEAK_LIMITS); a direct call only adds rows for the caller. RLS on with
-- no policies, a per-user advisory lock, rows pruned after 24 hours. No text
-- is stored: a row is a user id and a time.
--
-- Account delete: a trigger on user_profiles, as voice_rate_limit has.
--
-- Deploy order: apply this before deploying the speak function. Until it
-- exists, the function answers 500 and the app reads the reply with the
-- phone's voice.

create table if not exists public.speak_rate_limit (
  user_id    text not null,
  request_at timestamptz not null default now()
);

create index if not exists idx_speak_rl_recent
  on public.speak_rate_limit (user_id, request_at desc);

alter table public.speak_rate_limit enable row level security;
revoke all on public.speak_rate_limit from anon, authenticated;

create or replace function public.try_reserve_speak_slot(
  p_burst         int,
  p_burst_seconds int,
  p_day_cap       int
)
returns table (inserted boolean, current_count int, retry_after_seconds int, reason text)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid        text := current_clerk_user_id();
  v_now        timestamptz := now();
  v_day_n      int;
  v_burst_n    int;
  v_frees_at   timestamptz;
  v_wait_burst int := 0;
  v_wait_day   int := 0;
begin
  if v_uid is null then
    return query select false, 0, 0, 'unauthenticated'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('speak_slot:' || v_uid));

  delete from speak_rate_limit
   where user_id = v_uid and request_at < v_now - interval '24 hours';

  select count(*)::int into v_day_n
    from speak_rate_limit
   where user_id = v_uid and request_at >= v_now - interval '24 hours';

  select count(*)::int into v_burst_n
    from speak_rate_limit
   where user_id = v_uid and request_at > v_now - make_interval(secs => p_burst_seconds);

  if v_burst_n >= p_burst then
    select request_at into v_frees_at
      from speak_rate_limit
     where user_id = v_uid and request_at > v_now - make_interval(secs => p_burst_seconds)
     order by request_at asc
     offset v_burst_n - p_burst limit 1;
    v_wait_burst := ceil(extract(epoch from
      (v_frees_at + make_interval(secs => p_burst_seconds) - v_now)))::int;
  end if;

  if v_day_n >= p_day_cap then
    select request_at into v_frees_at
      from speak_rate_limit
     where user_id = v_uid and request_at >= v_now - interval '24 hours'
     order by request_at asc
     offset v_day_n - p_day_cap limit 1;
    v_wait_day := ceil(extract(epoch from (v_frees_at + interval '24 hours' - v_now)))::int;
  end if;

  if v_wait_burst > 0 or v_wait_day > 0 then
    inserted := false;
    current_count := v_day_n;
    retry_after_seconds := greatest(v_wait_burst, v_wait_day, 1);
    reason := case when v_wait_day >= v_wait_burst then 'day_cap' else 'burst' end;
    return next;
    return;
  end if;

  insert into speak_rate_limit(user_id) values (v_uid);
  inserted := true;
  current_count := v_day_n + 1;
  retry_after_seconds := 0;
  reason := null;
  return next;
end;
$$;

revoke all on function public.try_reserve_speak_slot(int, int, int) from public;
revoke all on function public.try_reserve_speak_slot(int, int, int) from anon;
grant execute on function public.try_reserve_speak_slot(int, int, int) to authenticated;

create or replace function public.delete_speak_rate_limit_on_profile_delete()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  delete from public.speak_rate_limit where user_id = old.clerk_user_id;
  return old;
end;
$$;

revoke all on function public.delete_speak_rate_limit_on_profile_delete() from public, anon, authenticated;

drop trigger if exists trg_delete_speak_rate_limit_on_profile_delete on public.user_profiles;
create trigger trg_delete_speak_rate_limit_on_profile_delete
  after delete on public.user_profiles
  for each row execute function public.delete_speak_rate_limit_on_profile_delete();
