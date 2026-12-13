-- "One session left this week" (.planning/notifications-plan.md, step 2). Not a
-- push of its own: the workout reminder says it, so it has the reminder's
-- switch, time and limits. The rules and words are in _shared/workoutPush.ts.
--
-- get_workout_push_candidates is the one of 20261214100000 plus week_goal and
-- week_done. The drona-push before this one does not read them.

-- Sessions a week, as the Goal screen shows it: the running phase's own goal,
-- else its days a week; with no running phase, the number in their profile.
create or replace function public.push_week_goal(p_user text, p_today date)
returns int
language sql stable security definer set search_path = public, pg_temp
as $$
  with phase as (
    select ph.id, ph.training_block as b
      from coach_programs p
      join coach_program_phases ph on ph.program_id = p.id
     where p.user_id = p_user and p.status = 'active'
       and p_today - p.start_date >= ph.start_offset_weeks * 7
       and p_today - p.start_date < (ph.start_offset_weeks + ph.duration_weeks) * 7
     order by p.created_at desc, ph.seq limit 1
  )
  select case when exists (select 1 from phase) then (
    select coalesce(
      (select round(m.target_value)::int from coach_program_phase_metrics m
        where m.phase_id = phase.id and m.kind = 'sessions_per_week' and m.target_value is not null order by m.seq limit 1),
      case when jsonb_typeof(b -> 'days_per_week') = 'number' then round((b ->> 'days_per_week')::numeric)::int end)
      from phase)
  else (select weekly_target_sessions from user_profiles where clerk_user_id = p_user) end;
$$;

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
                                       select 1 from workouts w where w.user_id = d.uid
                                          and w.started_at between s.sent_at and s.sent_at + interval '24 hours')) as used
                                from push_sends s
                               where s.user_id = d.uid and s.kind = 'workout' and s.status = 'sent' and s.sent_at >= d.set_at
                               order by s.sent_at desc limit 3) x),
           'week_goal', push_week_goal(d.uid, d.today),
           -- Counted as the Goal screen counts it (loadWeekSessions, lib/pillarData.ts).
           'week_done', (select count(*)::int from workouts w
                          where w.user_id = d.uid and w.finished_at is not null
                            and (w.started_at at time zone d.tz)::date between date_trunc('week', d.today)::date and d.today),
           'tokens', (select jsonb_agg(t.token order by t.updated_at desc) from push_tokens t where t.user_id = d.uid)
         ) order by d.uid), '[]'::jsonb)
    from day d
    left join routines r on r.id = d.rid
   where d.pkind is distinct from 'rest'
     and (r.name is not null or d.own ->> 'name' is not null);
$$;

revoke all on function public.push_week_goal(text, date) from public, anon, authenticated;
grant execute on function public.push_week_goal(text, date) to service_role;

notify pgrst, 'reload schema';
