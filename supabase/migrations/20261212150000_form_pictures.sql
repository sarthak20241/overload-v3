-- 20261212150000_form_pictures.sql
--
-- Pictures Drona draws in chat to explain exercise form (ai-coach
-- formPicture.ts, tool draw_form_picture). Three parts:
--
-- 1. Storage bucket form-pictures. Public, so the app shows a picture from its
--    address alone. The file name is a random id and nothing links it to a
--    user. NO policy on storage.objects, on purpose: a public bucket serves a
--    known address without one, and without one nobody can list the bucket.
--    Only the service role (the edge function) writes.
--
-- 2. form_picture_usage + try_reserve_form_picture: its own rate limit, the
--    same mechanics as speak_rate_limit (20261129120000). A picture is about
--    $0.07, the dearest single thing in a chat, so it gets a small day cap.
--    The caps are arguments from the edge function (_shared/aiLimits.ts
--    FORM_PICTURE_LIMITS). A row is a user id and a time, nothing else.
--
-- 3. Its price. Picture, text and thinking tokens have three prices on one
--    model, and model_pricing holds one output price, so the function works
--    out the dollars and logs them as metadata.picture_usd (as Exa does).
--
-- Deploy order: apply this before deploying ai-coach. Until it exists, the
-- tool says no picture was drawn and Drona explains in words.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('form-pictures', 'form-pictures', true, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

create table if not exists public.form_picture_usage (
  user_id    text not null,
  request_at timestamptz not null default now()
);

create index if not exists idx_form_picture_recent
  on public.form_picture_usage (user_id, request_at desc);

alter table public.form_picture_usage enable row level security;
revoke all on public.form_picture_usage from anon, authenticated;

create or replace function public.try_reserve_form_picture(
  p_burst         int,
  p_burst_seconds int,
  p_day_cap       int
)
returns table (inserted boolean, reason text)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid text := current_clerk_user_id();
  v_now timestamptz := now();
begin
  if v_uid is null then
    return query select false, 'unauthenticated'::text;
    return;
  end if;

  perform pg_advisory_xact_lock(hashtext('form_picture:' || v_uid));

  delete from form_picture_usage
   where user_id = v_uid and request_at < v_now - interval '24 hours';

  if (select count(*) from form_picture_usage where user_id = v_uid) >= p_day_cap then
    return query select false, 'day_cap'::text;
    return;
  end if;

  if (select count(*) from form_picture_usage
       where user_id = v_uid and request_at > v_now - make_interval(secs => p_burst_seconds)) >= p_burst then
    return query select false, 'burst'::text;
    return;
  end if;

  insert into form_picture_usage(user_id) values (v_uid);
  return query select true, null::text;
end;
$$;

revoke all on function public.try_reserve_form_picture(int, int, int) from public;
revoke all on function public.try_reserve_form_picture(int, int, int) from anon;
grant execute on function public.try_reserve_form_picture(int, int, int) to authenticated;

create or replace function public.delete_form_picture_usage_on_profile_delete()
returns trigger
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
begin
  delete from public.form_picture_usage where user_id = old.clerk_user_id;
  return old;
end;
$$;

revoke all on function public.delete_form_picture_usage_on_profile_delete() from public, anon, authenticated;

drop trigger if exists trg_delete_form_picture_usage_on_profile_delete on public.user_profiles;
create trigger trg_delete_form_picture_usage_on_profile_delete
  after delete on public.user_profiles
  for each row execute function public.delete_form_picture_usage_on_profile_delete();

insert into public.server_tool_pricing (provider, tool, metadata_key, unit_usd, unit) values
  ('google', 'form_picture', 'picture_usd', 1.000000, 'usd')
on conflict (provider, tool) do update set
  metadata_key = excluded.metadata_key,
  unit_usd     = excluded.unit_usd,
  unit         = excluded.unit,
  updated_at   = now();
