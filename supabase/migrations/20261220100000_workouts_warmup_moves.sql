-- Which warm-up moves or poses were done, when it was only some of them
-- ({"Cat-Cow","Cobra Pose"}). NULL with workouts.warmup set = the whole warm-up.
--
-- Beside 20261219150000, for the same reason: not rows in workout_sets, so
-- nothing that counts sets can see them. The app works before this is applied
-- (lib/syncQueue saves the workout without it).

alter table public.workouts add column if not exists warmup_moves text[];
comment on column public.workouts.warmup_moves is
  'Names of the warm-up moves done, when only some were. NULL = all of them, or no warm-up (see warmup).';

notify pgrst, 'reload schema';
