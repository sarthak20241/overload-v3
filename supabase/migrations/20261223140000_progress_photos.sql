-- 20261223140000_progress_photos.sql
--
-- The optional cloud copy of a person's progress photos (lib/progressPhotos.ts).
-- The photos live on the phone. Nothing is stored here until the person says
-- yes in the app, and the database holds that rule too: without a row in
-- progress_photo_cloud with state 'on', no file and no photo row can be written.
--
--   progress_photo_cloud  the yes. 'closing' = turned off, copies being deleted.
--   progress_photos       one row per photo. A deleted photo keeps only its id,
--                         so the person's other phones delete it too.
--   bucket progress-photos  PRIVATE. File name: <user id>/<photo id>.jpg. Read
--                         by the owner only, through a short-lived signed link.
--
-- AI: the person's own ChatGPT or Claude (the mcp function) may open the photos
-- only with a SECOND yes, progress_photo_cloud.ai. It is false until they say so,
-- and it ends with the cloud copy. No AI of ours reads them.
--
-- Rows go with the account (cascade). FILES DO NOT: the delete-account function
-- deletes them first. So deploy delete-account before the app flag
-- progress-photos-cloud goes on.

create table if not exists public.progress_photo_cloud (
  user_id    text primary key references public.user_profiles (clerk_user_id) on delete cascade,
  state      text not null check (state in ('on', 'closing')),
  ai         boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint progress_photo_cloud_ai check (not ai or state = 'on')
);

create table if not exists public.progress_photos (
  user_id      text not null references public.user_profiles (clerk_user_id) on delete cascade,
  id           text not null check (id ~ '^[a-z0-9-]{8,64}$'),
  taken_on     date,
  pose         text check (pose in ('front', 'side', 'back')),
  weight_kg    numeric(6,2) check (weight_kg >= 20 and weight_kg <= 400),
  width        integer check (width between 1 and 10000),
  height       integer check (height between 1 and 10000),
  frame        jsonb check (jsonb_typeof(frame) = 'object' and length(frame::text) < 300),
  added_at_ms  bigint,
  edited_at_ms bigint not null,
  deleted      boolean not null default false,
  primary key (user_id, id),
  -- A live row is whole; a deleted one says nothing about the photo.
  constraint progress_photos_whole check (
    case when deleted
      then taken_on is null and pose is null and weight_kg is null and width is null and height is null and frame is null and added_at_ms is null
      else taken_on is not null and pose is not null and width is not null and height is not null and frame is not null and added_at_ms is not null
    end)
);

-- May the signed-in person write this file now? Security definer, because a
-- policy on storage.objects cannot count that same table.
create or replace function public.progress_photo_may_write(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    p_name ~ '^[^/]+/[a-z0-9-]{8,64}\.jpg$'
    and split_part(p_name, '/', 1) = (auth.jwt()->>'sub')
    and exists (select 1 from public.progress_photo_cloud c where c.user_id = (auth.jwt()->>'sub') and c.state = 'on')
    -- 1000 files at most. A second try of a file that is there adds none.
    and (exists (select 1 from storage.objects o where o.bucket_id = 'progress-photos' and o.name = p_name)
      or (select count(*) from storage.objects o
           where o.bucket_id = 'progress-photos' and split_part(o.name, '/', 1) = (auth.jwt()->>'sub')) < 1000)
  , false)
$$;
revoke all on function public.progress_photo_may_write(text) from public, anon;
grant execute on function public.progress_photo_may_write(text) to authenticated;

alter table public.progress_photo_cloud enable row level security;
alter table public.progress_photos enable row level security;
revoke all on public.progress_photo_cloud, public.progress_photos from anon, authenticated;
grant select, insert, update, delete on public.progress_photo_cloud, public.progress_photos to authenticated;
-- delete-account drops a person's rows when it could not finish.
grant select, insert, update, delete on public.progress_photo_cloud, public.progress_photos to service_role;

drop policy if exists "own progress_photo_cloud" on public.progress_photo_cloud;
create policy "own progress_photo_cloud" on public.progress_photo_cloud
  for all to authenticated
  using (user_id = auth.jwt()->>'sub') with check (user_id = auth.jwt()->>'sub');

drop policy if exists "own progress_photos select" on public.progress_photos;
create policy "own progress_photos select" on public.progress_photos
  for select to authenticated using (user_id = auth.jwt()->>'sub');
drop policy if exists "own progress_photos delete" on public.progress_photos;
create policy "own progress_photos delete" on public.progress_photos
  for delete to authenticated using (user_id = auth.jwt()->>'sub');
drop policy if exists "own progress_photos insert" on public.progress_photos;
create policy "own progress_photos insert" on public.progress_photos
  for insert to authenticated with check (
    user_id = auth.jwt()->>'sub'
    and exists (select 1 from public.progress_photo_cloud c where c.user_id = auth.jwt()->>'sub' and c.state = 'on'));
drop policy if exists "own progress_photos update" on public.progress_photos;
create policy "own progress_photos update" on public.progress_photos
  for update to authenticated using (user_id = auth.jwt()->>'sub') with check (
    user_id = auth.jwt()->>'sub'
    and exists (select 1 from public.progress_photo_cloud c where c.user_id = auth.jwt()->>'sub' and c.state = 'on'));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 5242880, array['image/jpeg'])
on conflict (id) do update set public = false;

drop policy if exists "own progress photo files read" on storage.objects;
create policy "own progress photo files read" on storage.objects
  for select to authenticated
  using (bucket_id = 'progress-photos' and split_part(name, '/', 1) = (auth.jwt()->>'sub'));
drop policy if exists "own progress photo files delete" on storage.objects;
create policy "own progress photo files delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'progress-photos' and split_part(name, '/', 1) = (auth.jwt()->>'sub'));
drop policy if exists "own progress photo files add" on storage.objects;
create policy "own progress photo files add" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'progress-photos' and public.progress_photo_may_write(name));
-- A second try of the same photo writes over the first.
drop policy if exists "own progress photo files replace" on storage.objects;
create policy "own progress photo files replace" on storage.objects
  for update to authenticated
  using (bucket_id = 'progress-photos' and split_part(name, '/', 1) = (auth.jwt()->>'sub'))
  with check (bucket_id = 'progress-photos' and public.progress_photo_may_write(name));
