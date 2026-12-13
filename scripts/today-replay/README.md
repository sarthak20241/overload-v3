# TODAY replay

For each past morning of real people: what would the TODAY card have offered
from the sessions before it, and did they do it? It compares the pick in this
checkout with an older one. How it grades and how to run it: top of `run.ts`.

The data is people's training. Keep it outside the repo. Never paste names,
ids or sessions into an issue, a PR or a test.

## Getting the data (read-only)

Run these on the production database. Each gives one JSON value. Save one file:
`{ "workouts": <1>, "exercises": <2>, "routines": <3.routines>, "programs": <3.programs> }`.
People are numbers (their rank), routine and program ids are cut to 8 letters,
times are on the person's own clock, and admins are left out.

```sql
-- 1. workouts
with w as (
  select w.*, dense_rank() over (order by user_id) p, coalesce(u.timezone, 'Asia/Kolkata') tz
  from workouts w left join user_profiles u on u.clerk_user_id = w.user_id
  where finished_at is not null
    and not exists (select 1 from admin_users a where a.clerk_user_id = w.user_id)),
ex as (select id, dense_rank() over (order by id) x from exercises),
se as (
  select s.workout_id, ex.x, min(s."order") o,
    jsonb_agg(jsonb_build_array(s.reps, s.weight_kg, s.duration_seconds, s.distance_m) order by s."order")
      filter (where coalesce(s.set_type, '') <> 'warmup' and s.completed is not false) sets
  from workout_sets s left join ex on ex.id = s.exercise_id
  where s.workout_id in (select id from w) group by 1, 2)
select jsonb_agg(jsonb_build_array(w.p,
  to_char(w.started_at at time zone w.tz, 'YYYY-MM-DD"T"HH24:MI:SS'),
  to_char(w.finished_at at time zone w.tz, 'YYYY-MM-DD"T"HH24:MI:SS'),
  w.name, left(w.routine_id::text, 8), w.source,
  to_char(w.created_at at time zone w.tz, 'YYYY-MM-DD"T"HH24:MI:SS'),
  (select jsonb_agg(jsonb_build_array(se.x, se.sets) order by se.o)
   from se where se.workout_id = w.id and se.sets is not null)) order by w.p, w.started_at)
from w;

-- 2. exercises
with ex as (select *, dense_rank() over (order by id) x from exercises)
select jsonb_agg(jsonb_build_array(x, name, muscle_group, target_muscle, category, metric_type)) from ex
where id in (select exercise_id from workout_sets union select exercise_id from routine_exercises);

-- 3. routines and programs
with w as (
  select distinct user_id from workouts w where finished_at is not null
    and not exists (select 1 from admin_users a where a.clerk_user_id = w.user_id)),
p as (select user_id, dense_rank() over (order by user_id) p from w),
ex as (select id, dense_rank() over (order by id) x from exercises)
select jsonb_build_object(
  'routines', (select jsonb_agg(jsonb_build_array(p.p, left(r.id::text, 8), r.name,
      to_char(r.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS'), left(r.program_phase_id::text, 8),
      (select jsonb_agg(jsonb_build_array(ex.x, re.sets) order by re."order")
       from routine_exercises re join ex on ex.id = re.exercise_id where re.routine_id = r.id)))
    from p join routines r on r.user_id = p.user_id),
  'programs', (select jsonb_agg(jsonb_build_array(p.p, left(c.id::text, 8), c.start_date, c.status, c.created_at, c.updated_at,
      (select jsonb_agg(jsonb_build_array(left(ph.id::text, 8), ph.duration_weeks, ph.start_offset_weeks) order by ph.seq)
       from coach_program_phases ph where ph.program_id = c.id)))
    from p join coach_programs c on c.user_id = p.user_id));
```

## What it cannot see

- Routines are read as they are today. A routine deleted or edited since then
  is not replayed as it was.
- A routine saved minutes before the session is not in that morning's data.
- The same people were used to choose the numbers in `ownPattern.ts`, so a new
  month of data is the fair test.

## Result, 12 December 2026

762 mornings, 21 people. Mornings run by a goal plan are left out.

| | old pick | new pick |
| --- | --- | --- |
| did the offered workout | 187 (25%) | 394 (52%) |
| average per person (16 people with 5+ sessions) | 28% | 48% |
| last 30 days (40 mornings) | 10 (25%) | 21 (53%) |
| nothing offered | 56 | 22 |
| same wrong offer 3+ sessions running | 168 | 6 |
