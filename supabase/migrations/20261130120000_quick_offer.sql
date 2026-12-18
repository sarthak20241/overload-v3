-- 20261130120000_quick_offer.sql
--
-- The paywall's 30-minute offer (lower Pro prices, kept for as long as the
-- buyer stays subscribed). The clock starts the first time an account sees
-- the paywall and is kept here, on the server, so it never starts again: not
-- on a second visit, a reinstall or a new phone. That is what keeps the
-- offer honest ("after 30 minutes the price goes back to the regular one").
-- The 30 minutes themselves live in the app (lib/quickOffer.ts), which only
-- reads the start time.
--
-- RLS on with no policies: only start_quick_offer (security definer) touches
-- the table, and it can only insert a row for the caller, never change one.
--
-- Account delete: a trigger on user_profiles, as speak_rate_limit has. So a
-- deleted and re-made account starts a new clock: deleting a person's data
-- comes first, and the store's own trial rules still apply to that buyer.

create table if not exists public.quick_offer_starts (
  user_id    text primary key,
  started_at timestamptz not null default now()
);

alter table public.quick_offer_starts enable row level security;
revoke all on public.quick_offer_starts from anon, authenticated;

-- The caller's start time, set to now on the first call. Null with no sign-in.
create or replace function public.start_quick_offer()
returns timestamptz
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare
  v_user_id text := current_clerk_user_id();
  v_started timestamptz;
begin
  if v_user_id is null then
    return null;
  end if;
  insert into public.quick_offer_starts (user_id) values (v_user_id)
    on conflict (user_id) do nothing;
  select started_at into v_started from public.quick_offer_starts where user_id = v_user_id;
  return v_started;
end;
$$;

revoke all on function public.start_quick_offer() from public, anon;
grant execute on function public.start_quick_offer() to authenticated;

create or replace function public.delete_quick_offer_on_profile_delete()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  delete from public.quick_offer_starts where user_id = old.clerk_user_id;
  return old;
end;
$$;

revoke all on function public.delete_quick_offer_on_profile_delete() from public, anon, authenticated;

drop trigger if exists trg_delete_quick_offer_on_profile_delete on public.user_profiles;
create trigger trg_delete_quick_offer_on_profile_delete
  after delete on public.user_profiles
  for each row execute function public.delete_quick_offer_on_profile_delete();
