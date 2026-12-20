-- Which app guides this account has seen, so each one shows once in the life of
-- the account (owner, 2026-12-20). Before, only the phone knew: a reinstall or a
-- second phone showed them again.
--
-- The app (components/spotlight/ServerGuides.tsx) reads the list with
-- my_guides_seen() and starts no guide until it has the answer. It adds to the
-- list with mark_guides_seen(ids) the moment a guide shows. Ids are those of
-- lib/spotlight.ts TOURS. Nothing is ever taken out.
-- To show a guide to somebody again, use guide_requests, not this column.
--
-- Account delete: a column on user_profiles, gone with the row.

alter table public.user_profiles
  add column if not exists guides_seen text[] not null default '{}';

-- An account with no profile row yet (a sign-up still saving) has seen nothing.
create or replace function public.my_guides_seen()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select guides_seen from user_profiles
      where clerk_user_id = nullif(auth.jwt() ->> 'sub', '')),
    '{}');
$$;

-- False when nothing was saved (no account, or no profile row yet): the app keeps
-- its own copy and sends it again on the next open.
create or replace function public.mark_guides_seen(p_ids text[])
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := nullif(auth.jwt() ->> 'sub', '');
  v_new text[];
begin
  if v_uid is null then
    return false;
  end if;
  -- Guide ids only, and not many: this is a list the app can write to.
  select coalesce(array_agg(distinct x), '{}') into v_new
    from unnest(p_ids[1:50]) x
   where x ~ '^[a-z0-9_]{1,40}$';
  -- One statement, so two phones at once cannot lose each other's guides.
  update user_profiles
     set guides_seen = (select coalesce(array_agg(distinct x order by x), '{}')
                          from unnest(guides_seen || v_new) x)
   where clerk_user_id = v_uid
     and (guides_seen @> v_new or cardinality(guides_seen) < 200);
  return found;
end;
$$;

revoke all on function public.my_guides_seen() from public, anon;
revoke all on function public.mark_guides_seen(text[]) from public, anon;
grant execute on function public.my_guides_seen() to authenticated, service_role;
grant execute on function public.mark_guides_seen(text[]) to authenticated, service_role;
