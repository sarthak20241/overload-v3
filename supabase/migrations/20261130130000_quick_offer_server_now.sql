-- 20261130130000_quick_offer_server_now.sql
--
-- start_quick_offer (20261130120000) now also returns the database's time.
-- The app counts the offer's 30 minutes from that time plus a monotonic
-- clock, never the phone's wall clock, so setting the phone's date back does
-- not keep the offer alive. Same rules as before: the clock starts once per
-- account, a client can never change it, no sign-in returns null.
--
-- The return type changes (timestamptz -> jsonb), so the old function is
-- dropped first. Its only caller is the app change that ships with this.

drop function if exists public.start_quick_offer();

create function public.start_quick_offer()
returns jsonb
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
  return jsonb_build_object('started_at', v_started, 'server_now', now());
end;
$$;

revoke all on function public.start_quick_offer() from public, anon;
grant execute on function public.start_quick_offer() to authenticated;
