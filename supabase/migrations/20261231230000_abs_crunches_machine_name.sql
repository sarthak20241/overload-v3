-- "As Crunches" was a typing mistake. The row is the machine one (equipment = {machine}), and
-- "abs crunches" is taken (uq_exercises_global_name). Already done by hand on the live database on
-- 2026-12-31, so there this changes nothing. The swap tag and the equipment label are columns of the
-- row, so they stay.
update public.exercises
   set name = 'Abs Crunches (Machine)'
 where created_by is null
   and lower(name) = 'as crunches';
