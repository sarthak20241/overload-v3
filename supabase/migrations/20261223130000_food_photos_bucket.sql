-- 20261223130000_food_photos_bucket.sql
--
-- A private bucket for the photos people send to the food box, so a wrong read
-- can be checked against its picture (_shared/foodPhotoKeep.ts, ai-coach).
-- Nothing is written until the secret FOOD_PHOTO_KEEP is set.
--
-- Private, and NO policy on storage.objects, on purpose: only the service role
-- reads or writes it. delete-account removes a person's folder.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('food-photos', 'food-photos', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = false;
