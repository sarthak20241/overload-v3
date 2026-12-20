-- The 17 yoga poses the app has a clip and steps for (YOGA_POSES in
-- supabase/functions/_shared/yogaPoses.ts) as catalog rows. Drona could find
-- only "Yoga Flow", so a yoga day was one line with a timer and no poses.
--
-- Same shape as Yoga Flow (20261219180000): kept by time, muscle group "Other",
-- so a pose adds no volume to a muscle, and swap pattern "mobility", so a pose
-- swaps for a pose. They need no equipment ('{}').
--
-- Re-runnable: a global row with the same name is left as it is.

insert into public.exercises (name, muscle_group, category, metric_type, target_muscle, swap_pattern, equipment)
select v.name, 'Other', 'Bodyweight', 'duration', 'Other', 'mobility', '{}'::text[]
from (values
  ('Mountain Pose'),
  ('Cat-Cow'),
  ('Thread the Needle'),
  ('Downward-Facing Dog'),
  ('Low Lunge'),
  ('Cobra Pose'),
  ('Standing Forward Fold'),
  ('Child''s Pose'),
  ('Warrior II'),
  ('Triangle Pose'),
  ('Chair Pose'),
  ('Seated Twist'),
  ('Puppy Pose'),
  ('Camel Pose'),
  ('Boat Pose'),
  ('Seated Forward Fold'),
  ('Supine Twist')
) as v(name)
where not exists (
  select 1 from public.exercises e
  where e.created_by is null and lower(e.name) = lower(v.name)
);
