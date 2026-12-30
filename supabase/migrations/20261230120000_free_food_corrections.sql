-- 20261230120000_free_food_corrections.sql
--
-- Free accounts: fixing a food card that is still open no longer uses one of
-- the daily AI food logs. Corrections get their own small bucket
-- (AI_LIMITS.freeFoodCorrections, passed in by the ai-coach edge function).
--
-- A table of its own, not a kind column on parse_meal_rate_limit: every count
-- of that table (try_reserve_parse_meal_slot, get_coach_access_status) then
-- stays right with no change, and so does the app's meter.
--
-- try_reserve_food_correction_slot(user, card, cap)
--   Reserves a correction only when the server's own copy shows an open meal
--   card of this user, active in the last 35 minutes (the food box's idle
--   rule plus its grace, foodThreads.ts). The card lines a phone sends are
--   not proof. p_card_id null (Double-check, which names no card): any such
--   card. Refused: the edge function reserves a normal food log instead.
-- settle_food_correction_as_log(user, slot, log cap)
--   The answer added new food, so it was a food log after all. Takes a normal
--   log and gives the correction back, in one transaction. No log left:
--   writes nothing, returns false, and the correction stays used, so asking
--   again and again is bounded.
--
-- Service role only, both of them: a client that could call settle with its
-- own cap would clear its corrections and have no limit.
--
-- Rows hold a user id and a time, and are pruned after 24 hours on the user's
-- next reserve. Account delete: a trigger on user_profiles, the pattern of
-- 20261128120000_voice_rate_limit.sql.
--
-- Deploy order: either. Until this is applied the edge function finds no such
-- function and uses a normal food log, as before.
-- Apply with Supabase MCP apply_migration, not supabase db push.

create table if not exists public.food_correction_slots (
  id         bigint generated always as identity primary key,
  user_id    text not null,
  request_at timestamptz not null default now()
);

create index if not exists idx_food_correction_slots_recent
  on public.food_correction_slots (user_id, request_at desc);

alter table public.food_correction_slots enable row level security;
revoke all on public.food_correction_slots from anon, authenticated;

create or replace function public.try_reserve_food_correction_slot(
  p_user_id text,
  p_card_id uuid,
  p_cap     int
)
returns table (inserted boolean, current_count int, slot_id bigint, reason text)
language plpgsql
volatile
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_count int;
  v_id    bigint;
begin
  if not exists (
    select 1
      from food_threads t
      join food_cards c on c.thread_id = t.id
     where t.user_id = p_user_id
       and t.status = 'open'
       and t.last_at > now() - interval '35 minutes'
       and c.kind = 'meal'
       and c.status = 'open'
       and (p_card_id is null or c.id = p_card_id)
  ) then
    return query select false, 0, null::bigint, 'no_open_card'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('food_correction_slot:' || p_user_id));

  delete from food_correction_slots s
   where s.user_id = p_user_id and s.request_at < now() - interval '24 hours';

  select count(*)::int into v_count
    from food_correction_slots s where s.user_id = p_user_id;

  if v_count >= p_cap then
    return query select false, v_count, null::bigint, 'cap'::text;
    return;
  end if;

  insert into food_correction_slots (user_id) values (p_user_id) returning id into v_id;
  return query select true, v_count + 1, v_id, null::text;
end;
$$;

create or replace function public.settle_food_correction_as_log(
  p_user_id text,
  p_slot_id bigint,
  p_log_cap int
)
returns table (inserted boolean, current_count int)
language plpgsql
volatile
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_count int;
begin
  -- The same lock as try_reserve_parse_meal_slot (0089): one count of logs.
  perform pg_advisory_xact_lock(hashtext('parse_meal_slot:' || p_user_id));

  select count(*)::int into v_count
    from parse_meal_rate_limit r
   where r.user_id = p_user_id and r.request_at >= now() - interval '24 hours';

  if v_count >= p_log_cap then
    return query select false, v_count;
    return;
  end if;

  insert into parse_meal_rate_limit (user_id) values (p_user_id);
  delete from food_correction_slots s where s.id = p_slot_id and s.user_id = p_user_id;
  return query select true, v_count + 1;
end;
$$;

revoke all on function public.try_reserve_food_correction_slot(text, uuid, int) from public, anon, authenticated;
revoke all on function public.settle_food_correction_as_log(text, bigint, int) from public, anon, authenticated;
grant execute on function public.try_reserve_food_correction_slot(text, uuid, int) to service_role;
grant execute on function public.settle_food_correction_as_log(text, bigint, int) to service_role;

create or replace function public.delete_food_correction_slots_on_profile_delete()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  delete from public.food_correction_slots where user_id = old.clerk_user_id;
  return old;
end;
$$;

revoke all on function public.delete_food_correction_slots_on_profile_delete() from public, anon, authenticated;

drop trigger if exists trg_delete_food_correction_slots_on_profile_delete on public.user_profiles;
create trigger trg_delete_food_correction_slots_on_profile_delete
  after delete on public.user_profiles
  for each row execute function public.delete_food_correction_slots_on_profile_delete();

notify pgrst, 'reload schema';
