-- Open the ChatGPT/Claude setup screen once, on the next app open.
--
-- For a Connect buyer who never finished connecting: we set the flag by hand
--   update user_profiles set open_connect_pending = true where clerk_user_id = '...';
-- and the app (components/push/ConnectOnLaunch.tsx) calls take_connect_open()
-- on each open. It answers true one time and clears the flag in the same
-- step, so the screen opens once even if two calls race. An app from before
-- this never calls it, so the flag just waits.
--
-- Account delete: a column on user_profiles, gone with the row.

alter table public.user_profiles
  add column if not exists open_connect_pending boolean not null default false;

create or replace function public.take_connect_open()
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := nullif(auth.jwt() ->> 'sub', '');
  v_hit boolean;
begin
  if v_uid is null then
    return false;
  end if;
  update user_profiles set open_connect_pending = false
   where clerk_user_id = v_uid and open_connect_pending
  returning true into v_hit;
  return coalesce(v_hit, false);
end;
$$;

revoke all on function public.take_connect_open() from public, anon;
grant execute on function public.take_connect_open() to authenticated, service_role;
