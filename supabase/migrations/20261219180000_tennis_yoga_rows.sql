-- Two catalog rows people name at sign-up and the catalog did not have: a game
-- of tennis and a yoga flow. Same shape as Swimming (0092) plus its swap tags
-- (20261117120000). Both are kept by time.
--
-- Tennis is Cardio, so it can be logged from the cardio sheet and counts toward
-- the week's cardio goal. Yoga Flow is not: it is mobility work, and a yoga
-- session must not fill a cardio goal. Its group is "Other", so it adds no
-- volume to a muscle.
--
-- Re-runnable: a global row with the same name is left as it is.

insert into public.exercises (name, muscle_group, category, metric_type, target_muscle, swap_pattern)
select v.name, v.muscle_group, v.category, v.metric_type, v.target_muscle, v.swap_pattern
from (values
  ('Tennis', 'Cardio', 'Other', 'duration', 'Cardio', 'cardio'),
  ('Yoga Flow', 'Other', 'Other', 'duration', 'Other', 'mobility')
) as v(name, muscle_group, category, metric_type, target_muscle, swap_pattern)
where not exists (
  select 1 from public.exercises e
  where e.created_by is null and lower(e.name) = lower(v.name)
);
