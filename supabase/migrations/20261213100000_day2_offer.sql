-- 20261213100000_day2_offer.sql
--
-- The paywall's lower price moves from the first visit to a later day. The
-- first time an account reaches the prices it sees the regular ones, and
-- only first_seen_at is saved. On its first visit 18 hours or more after
-- that, the offer opens and started_at is set. It lasts 24 hours and never
-- opens again. The reply carries ends_at, so the length lives here alone.
--
-- 18 hours, not 24: someone who signed up at night and comes back the next
-- evening must find it, and the app's one notification about it (19 hours
-- after the first visit at the earliest, offerNoticeSeconds) must never arrive
-- before the offer can open.
--
-- A new function, because phones on an older app still call
-- start_quick_offer(): for them the row is made as before (started_at
-- defaults to now) and their 30 minutes do not change. An account whose
-- offer already started there has had its offer: day2_offer() gives back that
-- start time with the 30 minutes it was sold with, and opens nothing new. Such
-- a row is known by its start time, less than 18 hours after first_seen_at,
-- where a day 2 offer can never start. The other way round (a newer app came
-- first, then an older one on a second phone) start_quick_offer() finds the
-- row and gives back a null started_at: the older app reads that as "no
-- clock" and shows the regular prices. Once the day 2 offer is open, that
-- older app counts 30 minutes from its start: shorter there, never longer.
--
-- Same rules as before: RLS on with no policies, a client can only ask, and
-- an account delete takes the row (the trigger in 20261130120000).

alter table public.quick_offer_starts add column if not exists first_seen_at timestamptz;
update public.quick_offer_starts set first_seen_at = started_at where first_seen_at is null;
alter table public.quick_offer_starts alter column first_seen_at set default now();
alter table public.quick_offer_starts alter column first_seen_at set not null;
-- Null = this account saw the prices, and its offer has not opened yet.
alter table public.quick_offer_starts alter column started_at drop not null;

-- Null with no sign-in. started_at and ends_at are null until the offer opens.
create or replace function public.day2_offer()
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_user_id text := current_clerk_user_id();
  v_seen    timestamptz;
  v_started timestamptz;
begin
  if v_user_id is null then
    return null;
  end if;
  insert into public.quick_offer_starts (user_id, first_seen_at, started_at)
    values (v_user_id, now(), null)
    on conflict (user_id) do nothing;
  -- One statement, so two calls at once can never set two start times.
  update public.quick_offer_starts
    set started_at = now()
    where user_id = v_user_id
      and started_at is null
      and first_seen_at <= now() - interval '18 hours';
  select first_seen_at, started_at into v_seen, v_started
    from public.quick_offer_starts where user_id = v_user_id;
  return jsonb_build_object(
    'first_seen_at', v_seen,
    'started_at', v_started,
    'ends_at', v_started + case
      when v_started < v_seen + interval '18 hours' then interval '30 minutes'
      else interval '24 hours'
    end,
    'server_now', now()
  );
end;
$$;

revoke all on function public.day2_offer() from public, anon;
grant execute on function public.day2_offer() to authenticated;
