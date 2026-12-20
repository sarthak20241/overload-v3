-- The warm-up done at the start of a workout: 'moves' (easy no-kit moves) or
-- 'yoga' (the 5 minute flow). NULL = none, or skipped: both look the same.
--
-- One word on the workout, not rows in workout_sets: nothing that counts sets
-- (volume, PRs, XP, the set count, the weekly cardio goal) has to leave it out.
--
-- The app works before this is applied: it saves the workout without the word
-- (lib/syncQueue).

alter table public.workouts add column if not exists warmup text;
alter table public.workouts drop constraint if exists workouts_warmup_check;
alter table public.workouts add constraint workouts_warmup_check check (warmup in ('moves', 'yoga'));
comment on column public.workouts.warmup is
  'Warm-up done at the start: moves or yoga. NULL = none. Never counted in sets, volume, XP or cardio.';

notify pgrst, 'reload schema';
