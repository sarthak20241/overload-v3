-- How hard the whole workout was, 1 (very easy) to 10 (all out). The app fills
-- in a guess on the finish sheet (lib/workoutEffort) and the person can change
-- it. NULL = a workout saved before this, or one that did not come from the
-- finish sheet.
--
-- The app works before this is applied: it saves the workout without the score
-- (lib/syncQueue).

alter table public.workouts add column if not exists effort smallint;
alter table public.workouts drop constraint if exists workouts_effort_check;
alter table public.workouts add constraint workouts_effort_check check (effort between 1 and 10);
comment on column public.workouts.effort is
  'Effort of the whole workout, 1 to 10. Guessed by the app from the sets, the person can change it. NULL = not known.';

notify pgrst, 'reload schema';
