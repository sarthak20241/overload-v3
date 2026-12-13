-- "One session left this week": count training sessions only. 20261214120000
-- also counted the walks and runs a watch sends, so four walks read as
-- "4 of 5 done". And such a walk marked a reminder as used, so the pause after
-- three unused ones never came. Only week_done and used change in
-- get_workout_push_candidates.

create or replace function public.get_workout_push_candidates(p_now timestamptz default now())
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  -- In steps, so the dearer reads run only for the few whose time has come.
  with phones as materialized (
    select up.clerk_user_id as uid, z.name as tz, (p_now at time zone z.name)::date as today,
           coalesce(pp.workout_set_at, '-infinity'::timestamptz) as set_at,
           coalesce(up.unit_prefs ->> 'lift', 'kg') as unit
      from user_profiles up
      left join push_prefs pp on pp.user_id = up.clerk_user_id
      cross join lateral (select push_zone(up.timezone) as name) z
     where pp.workout is not false
       and exists (select 1 from push_tokens t where t.user_id = up.clerk_user_id)
       and push_workout_open(up.clerk_user_id)
  ), timed as materialized (
    select p.*, p.today + push_workout_at(p.uid, p.tz) as due, p_now at time zone p.tz as clock from phones p
  ), ready as materialized (
    select * from timed where clock >= due and clock < due + interval '90 minutes'
  ), people as materialized (
    select * from ready where push_blocks(uid, 'workout', p_now) = '{}'
  ), day as (
    -- A planned day (by hand or by Drona) wins over the rotation's pick.
    select p.*, pd.kind as pkind, pd.workout as own,
           case when pd.kind = 'rest' then null
                when pd.routine_id is not null then pd.routine_id
                when pd.workout is not null then null
                when ds.kind = 'planned' then ds.routine_id end as rid,
           (pd.kind = 'session' or coalesce(ds.scheduled, false)) as scheduled
      from people p
      left join planned_days pd on pd.user_id = p.uid and pd.day = p.today
      left join daily_suggestions ds on ds.user_id = p.uid and ds.day = p.today
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', d.uid, 'today', d.today, 'unit', d.unit, 'scheduled', coalesce(d.scheduled, false),
           'session', coalesce(d.own ->> 'name', r.name),
           'exercises', case when d.own is not null then jsonb_array_length(coalesce(d.own -> 'exercises', '[]'::jsonb))
                             else (select count(*)::int from routine_exercises re where re.routine_id = d.rid) end,
           'lift', case when d.own is null then (
              select jsonb_build_object('name', e.name, 'weight_kg', s.weight_kg, 'reps', s.reps)
                from (select re.exercise_id from routine_exercises re where re.routine_id = d.rid
                       order by re."order" limit 1) f
                join exercises e on e.id = f.exercise_id and e.metric_type = 'weight_reps'
                join workout_sets s on s.exercise_id = f.exercise_id and s.completed
                     and coalesce(s.set_type, 'normal') <> 'warmup' and s.weight_kg > 0 and s.reps > 0
                join workouts w on w.id = s.workout_id and w.user_id = d.uid
               order by w.started_at desc, s.weight_kg desc, s.reps desc limit 1) end,
           -- Sessions only: a walk the watch sent is not today's workout.
           'first_trained', (select min((w.started_at at time zone d.tz)::date) from workouts w
                              where w.user_id = d.uid and (w.source is null or w.source = 'mcp')),
           'trained', (select coalesce(jsonb_agg(distinct (w.started_at at time zone d.tz)::date), '[]'::jsonb) from workouts w
                        where w.user_id = d.uid and (w.source is null or w.source = 'mcp')
                          and w.started_at > p_now - interval '36 days'),
           'recent', (select coalesce(jsonb_agg(jsonb_build_object('sent_at', x.sent_at, 'used', x.used) order by x.sent_at desc), '[]'::jsonb)
                        from (select s.sent_at, (s.opened_at is not null or exists (
                                       select 1 from workouts w where w.user_id = d.uid and (w.source is null or w.source = 'mcp')
                                          and w.started_at between s.sent_at and s.sent_at + interval '24 hours')) as used
                                from push_sends s
                               where s.user_id = d.uid and s.kind = 'workout' and s.status = 'sent' and s.sent_at >= d.set_at
                               order by s.sent_at desc limit 3) x),
           'week_goal', push_week_goal(d.uid, d.today),
           -- Sessions only, as "trained" above: no walks or runs a watch sent.
           'week_done', (select count(*)::int from workouts w
                          where w.user_id = d.uid and w.finished_at is not null and (w.source is null or w.source = 'mcp')
                            and (w.started_at at time zone d.tz)::date between date_trunc('week', d.today)::date and d.today),
           'tokens', (select jsonb_agg(t.token order by t.updated_at desc) from push_tokens t where t.user_id = d.uid)
         ) order by d.uid), '[]'::jsonb)
    from day d
    left join routines r on r.id = d.rid
   where d.pkind is distinct from 'rest'
     and (r.name is not null or d.own ->> 'name' is not null);
$$;

notify pgrst, 'reload schema';
