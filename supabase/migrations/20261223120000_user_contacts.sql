-- Names and emails in our own database. user_profiles.name and .email were
-- always there, but nothing filled them: 386 of 389 names were blank. The
-- user-sync function copies them from Clerk every 15 minutes.
--
-- Only rows that exist are updated, so an account deleted a moment ago never
-- comes back. Account delete needs nothing new: it deletes the row.

-- p_people: [{"id":"user_...","name":"...","email":"..."}]. Returns the number
-- of rows changed. A blank from Clerk keeps what we have.
create or replace function public.sync_user_contacts(p_people jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update public.user_profiles p
     set name  = coalesce(nullif(btrim(x.name), ''), p.name),
         email = coalesce(nullif(btrim(x.email), ''), p.email)
    from jsonb_to_recordset(p_people) as x(id text, name text, email text)
   where p.clerk_user_id = x.id
     and (   coalesce(nullif(btrim(x.name), ''), p.name)   is distinct from p.name
          or coalesce(nullif(btrim(x.email), ''), p.email) is distinct from p.email);
  get diagnostics v_changed = row_count;
  return v_changed;
end;
$$;

revoke all on function public.sync_user_contacts(jsonb) from public, anon, authenticated;
grant execute on function public.sync_user_contacts(jsonb) to service_role;

-- The secret lives only in private.runtime_config and is checked in here.
create or replace function public.user_sync_cron_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(length(p_secret) >= 32, false)
     and exists (select 1 from private.runtime_config where key = 'user_sync_cron_secret' and value = p_secret);
$$;

revoke all on function public.user_sync_cron_ok(text) from public, anon, authenticated;
grant execute on function public.user_sync_cron_ok(text) to service_role;

-- NOT scheduled until the two runtime_config rows exist. Add them after the
-- function is deployed, then run this block again:
--   insert into private.runtime_config (key, value) values
--     ('user_sync_url', 'https://<ref>.supabase.co/functions/v1/user-sync'),
--     ('user_sync_cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
do $$
declare
  fn_url text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  begin
    perform cron.unschedule('user-sync');
  exception when others then
    null; -- not scheduled yet
  end;
  select value into fn_url from private.runtime_config where key = 'user_sync_url';
  if coalesce(fn_url, '') = ''
     or not exists (select 1 from private.runtime_config where key = 'user_sync_cron_secret' and value <> '') then
    raise notice 'user-sync NOT scheduled: its runtime_config rows are missing.';
    return;
  end if;
  perform cron.schedule(
    'user-sync',
    '9,24,39,54 * * * *',
    format(
      $cmd$select net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select value from private.runtime_config where key = 'user_sync_cron_secret')
        ),
        body := '{}'::jsonb,
        timeout_milliseconds := 55000
      )$cmd$,
      fn_url
    )
  );
end $$;

notify pgrst, 'reload schema';
