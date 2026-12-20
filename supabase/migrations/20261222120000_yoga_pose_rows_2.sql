-- Seven more yoga poses with a clip and steps in the app (YOGA_POSES in
-- supabase/functions/_shared/yogaPoses.ts). Same shape and the same rules as
-- 20261221120000. Re-runnable: a global row with the same name is left as it is.

insert into public.exercises (name, muscle_group, category, metric_type, target_muscle, swap_pattern, equipment)
select v.name, 'Other', 'Bodyweight', 'duration', 'Other', 'mobility', '{}'::text[]
from (values
  ('Warrior I'),
  ('Tree Pose'),
  ('Pigeon Pose'),
  ('Butterfly Pose'),
  ('Wide-Leg Seated Fold'),
  ('Knee to Chest'),
  ('Upward-Facing Dog')
) as v(name)
where not exists (
  select 1 from public.exercises e
  where e.created_by is null and lower(e.name) = lower(v.name)
);
