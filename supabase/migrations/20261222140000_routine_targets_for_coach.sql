-- Drona reads each exercise's real target: reps, a time or a distance.
--
-- routine_exercises.reps_min / reps_max are never null, so a run or a plank
-- carries a filler (8-8, 8-12). get_user_coach_context showed only those, and
-- the plan log did not store the time at all. A 30 minute treadmill read as
-- "8-8", and Drona told a user that their 30 minutes had not been saved.
--
-- Five of the nine metric types have no reps (duration, duration_weight,
-- distance_duration, weight_distance, resistance_duration).
--
-- active_routines[].exercises[]: `reps` becomes `target` ("8-10", "30 min",
-- "5 km", "none set"), and `superset` is there when the slot has one. Only the
-- model reads this block, so no app version depends on the old key.
--
-- Bodies are the live ones (0096, 0123; checked 2026-12-21) plus these lines.
-- Safe to run again. Safe before or after the ai-coach deploy.

-- One set's target in words. The TypeScript twin is
-- supabase/functions/_shared/slotTarget.ts: change both.
create or replace function private.slot_target(
  p_metric_type text, p_reps_min integer, p_reps_max integer, p_seconds integer, p_meters numeric
)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(nullif(concat_ws(' / ',
    case when coalesce(p_metric_type, 'weight_reps')
              in ('weight_reps', 'bodyweight_reps', 'weighted_bodyweight', 'assisted_bodyweight')
           and coalesce(p_reps_max, p_reps_min, 0) > 0
      then case when coalesce(p_reps_min, 0) in (0, coalesce(p_reps_max, p_reps_min))
             then coalesce(p_reps_max, p_reps_min)::text
             else p_reps_min || '-' || p_reps_max end
    end,
    case when p_seconds > 0
      then case when p_seconds % 60 = 0 then (p_seconds / 60) || ' min' else p_seconds || 's' end
    end,
    case when p_meters >= 1000 then trim_scale(round(p_meters / 1000, 2)) || ' km'
         when p_meters > 0 then trim_scale(round(p_meters, 2)) || ' m'
    end
  ), ''), 'none set');
$$;
revoke all on function private.slot_target(text, integer, integer, integer, numeric) from public, anon, authenticated;

create or replace function public.get_user_coach_context()
 returns jsonb
 language plpgsql
 stable security definer
as $function$
declare
  uid text := current_clerk_user_id();
  result jsonb;
begin
  if uid is null then
    return null;
  end if;

  with profile as (
    select
      goal, experience_level, training_age_months, weekly_target_sessions,
      weight_kg, height_cm, body_fat_percent, gender,
      case when date_of_birth is not null
        then extract(year from age(date_of_birth))::int end as age_years,
      level, xp, streak
    from user_profiles
    where clerk_user_id = uid
  ),
  recent_workouts as (
    select
      count(*) filter (where started_at >= now() - interval '7 days')::int  as sessions_last_7d,
      count(*) filter (where started_at >= now() - interval '28 days')::int as sessions_last_28d,
      count(*) filter (where started_at >= now() - interval '90 days')::int as sessions_last_90d,
      max(finished_at) as last_finished_at,
      coalesce(sum(total_volume_kg)
        filter (where started_at >= now() - interval '7 days'), 0)::numeric(12, 2) as volume_last_7d,
      coalesce(sum(total_volume_kg)
        filter (where started_at >= now() - interval '28 days'), 0)::numeric(12, 2) as volume_last_28d
    from workouts
    where user_id = uid and finished_at is not null
  ),
  top_lifts as (
    select jsonb_agg(jsonb_build_object(
      'exercise', exercise_name,
      'muscle', muscle_group,
      'estimated_1rm_kg', estimated_1rm,
      'best_set_ever', jsonb_build_object('weight_kg', top_set_weight, 'reps', top_set_reps),
      'most_recent_set', jsonb_build_object('weight_kg', last_set_weight, 'reps', last_set_reps),
      'last_performed_at', last_performed_at,
      'sessions_last_28d', sessions_last_28d
    ) order by estimated_1rm desc) as items
    from (
      select * from user_lift_stats
      where user_id = uid
      order by estimated_1rm desc
      limit 8
    ) t
  ),
  weekly_volume as (
    select jsonb_agg(jsonb_build_object(
      'muscle', muscle_group,
      'volume_kg', total_volume_kg,
      'set_count', set_count,
      'week_start', week_start
    ) order by week_start desc, muscle_group) as items
    from (
      select * from user_volume_stats
      where user_id = uid
        and week_start >= (date_trunc('week', now()) - interval '4 weeks')::date
    ) t
  ),
  active_routines as (
    select jsonb_agg(jsonb_build_object(
      'name', r.name,
      'description', r.description,
      'exercises', (
        select jsonb_agg(jsonb_build_object(
          'name', e.name,
          'muscle', e.muscle_group,
          'sets', re.sets,
          'target', private.slot_target(e.metric_type, re.reps_min, re.reps_max,
            re.target_duration_seconds, re.target_distance_m),
          'superset', re.superset_group,
          'rest_s', re.rest_seconds
        ) order by re."order")
        from routine_exercises re
        join exercises e on e.id = re.exercise_id
        where re.routine_id = r.id
      )
    ) order by r.created_at desc) as items
    from routines r
    where r.user_id = uid
  ),
  recovery as (
    select case when exists (
      select 1 from daily_metrics where user_id = uid and metric_date >= current_date - 28
    ) then jsonb_strip_nulls(jsonb_build_object(
      'readiness_today', (
        select jsonb_build_object(
          'score', round(value)::int,
          'band', case when value < 40 then 'low' when value <= 66 then 'moderate' else 'high' end,
          'directive', case when value < 40 then 'ease off, protect recovery'
                            when value <= 66 then 'train as planned'
                            else 'push, good day for a hard session' end
        )
        from daily_metrics
        where user_id = uid and metric_type = 'readiness_score' and metric_date = current_date
      ),
      'is_provisional_early_read', (
        select count(*) < 7 from daily_metrics
        where user_id = uid and metric_type = 'sleep_minutes'
          and metric_date >= current_date - 28 and metric_date < current_date
      ),
      'readiness_trend_recent', (
        select jsonb_agg(jsonb_build_object('date', metric_date, 'score', round(value)::int) order by metric_date)
        from daily_metrics
        where user_id = uid and metric_type = 'readiness_score'
          and metric_date >= current_date - 13
      ),
      'signals', (
        select jsonb_object_agg(metric_type, jsonb_strip_nulls(jsonb_build_object(
          'today', today_val,
          'your_usual_28d', baseline_28d,
          'source', today_source
        )))
        from (
          select
            metric_type,
            max(value) filter (where metric_date = current_date) as today_val,
            (array_agg(source order by metric_date desc)
              filter (where metric_date = current_date))[1] as today_source,
            round(avg(value) filter (
              where metric_date >= current_date - 28 and metric_date < current_date), 1) as baseline_28d
          from daily_metrics
          where user_id = uid and metric_date >= current_date - 28
            and metric_type in ('sleep_minutes','resting_hr_bpm','hrv_sdnn_ms',
                                'steps','active_energy_kcal','bodyweight_kg','sleep_quality')
          group by metric_type
        ) s
        where today_val is not null or baseline_28d is not null
      ),
      'missing_signals', (
        select jsonb_agg(m order by m) from (
          select unnest(array['resting_hr_bpm','hrv_sdnn_ms']) as m
          except
          select distinct metric_type from daily_metrics
          where user_id = uid and metric_date >= current_date - 7
            and metric_type in ('resting_hr_bpm','hrv_sdnn_ms')
        ) x
      )
    )) else null end as block
  ),
  -- Nutrition (diet workstream). Null when the user has never logged food, so
  -- jsonb_strip_nulls drops the key for non-loggers. recent_3d_avg mirrors the
  -- readiness diet-factor window (last 3 completed days with food logged) so the
  -- number Drona cites matches what tempered the score.
  nutrition as (
    select case when exists (
      select 1 from user_nutrition_stats where user_id = uid
    ) then jsonb_strip_nulls(jsonb_build_object(
      'targets', (
        select jsonb_strip_nulls(jsonb_build_object(
          'calories', coalesce(daily_calorie_target, 2000),
          'protein_g', coalesce(protein_target_g, 125),
          'carb_g', carb_target_g,
          'fat_g', fat_target_g
        )) from user_profiles where clerk_user_id = uid
      ),
      'today_so_far', (
        select jsonb_build_object(
          'kcal', round(kcal), 'protein_g', round(protein_g),
          'carb_g', round(carb_g), 'fat_g', round(fat_g), 'entries', entry_count
        ) from user_nutrition_stats where user_id = uid and day = current_date
      ),
      'recent_3d_avg', (
        select case when count(*) > 0 then jsonb_build_object(
          'kcal', round(avg(kcal)),
          'protein_g', round(avg(protein_g)),
          'days_logged', count(*)
        ) end
        from user_nutrition_stats
        where user_id = uid and day >= current_date - 3 and day < current_date
          and (kcal > 0 or protein_g > 0)
      )
    )) else null end as block
  ),
  -- Active program (Drona Programs). Null (stripped) when the user has no active
  -- program. current_phase is derived from start_date + start_offset_weeks vs
  -- current_date; informational only (client programSync owns the authoritative
  -- local-date target application).
  active_program as (
    select case when exists (
      select 1 from coach_programs where user_id = uid and status = 'active'
    ) then (
      select jsonb_strip_nulls(jsonb_build_object(
        'title', p.title,
        'objective', p.objective,
        'goal', p.goal,
        'target_weight_kg', p.target_weight_kg,
        'target_date', p.target_date,
        'start_date', p.start_date,
        'total_weeks', p.total_weeks,
        'current_phase', (
          select jsonb_strip_nulls(jsonb_build_object(
            'seq', ph.seq,
            'name', ph.name,
            'week_in_phase', floor((current_date - (p.start_date + ph.start_offset_weeks * 7)) / 7)::int + 1,
            'weeks_total', ph.duration_weeks,
            'diet_targets', jsonb_strip_nulls(jsonb_build_object(
              'calories', ph.diet_calorie_target,
              'protein_g', ph.diet_protein_g,
              'carb_g', ph.diet_carb_g,
              'fat_g', ph.diet_fat_g
            )),
            'diet_directive', ph.diet_directive,
            'training_directive', ph.training_directive,
            'readiness_directive', ph.readiness_directive
          ))
          from coach_program_phases ph
          where ph.program_id = p.id
            and (p.start_date + ph.start_offset_weeks * 7) <= current_date
            and current_date < (p.start_date + (ph.start_offset_weeks + ph.duration_weeks) * 7)
          order by ph.seq
          limit 1
        ),
        'phases', (
          select jsonb_agg(jsonb_build_object(
            'seq', ph.seq,
            'name', ph.name,
            'duration_weeks', ph.duration_weeks,
            'start_offset_weeks', ph.start_offset_weeks,
            'calories', ph.diet_calorie_target
          ) order by ph.seq)
          from coach_program_phases ph
          where ph.program_id = p.id
        )
      ))
      from coach_programs p
      where p.user_id = uid and p.status = 'active'
      limit 1
    ) else null end as block
  )
  select jsonb_strip_nulls(jsonb_build_object(
    'profile', (select to_jsonb(p.*) from profile p),
    'activity', (select to_jsonb(rw.*) from recent_workouts rw),
    'top_lifts', (select coalesce(items, '[]'::jsonb) from top_lifts),
    'weekly_volume', (select coalesce(items, '[]'::jsonb) from weekly_volume),
    'active_routines', (select coalesce(items, '[]'::jsonb) from active_routines),
    'recovery', (select block from recovery),
    'nutrition', (select block from nutrition),
    'program', (select block from active_program),
    'training_inactive', (
      select case when (select last_finished_at from recent_workouts) is null
        or (select last_finished_at from recent_workouts) < now() - interval '14 days'
      then true else false end
    )
  )) into result;

  return result;
end;
$function$;

-- ── The plan log (plan_changes) ─────────────────────────────────────────────

create or replace function private.routine_exercise_map(p_routine_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb)
    from (
      select re.exercise_id::text || '#' || row_number() over (partition by re.exercise_id order by re."order", re.id) as k,
             jsonb_build_object(
               'exercise_id', re.exercise_id, 'name', e.name, 'order', re."order",
               'sets', re.sets, 'reps_min', re.reps_min, 'reps_max', re.reps_max,
               'rest_seconds', re.rest_seconds, 'superset_group', re.superset_group, 'note', re.note,
               'metric_type', e.metric_type, 'target_duration_seconds', re.target_duration_seconds,
               'target_distance_m', re.target_distance_m
             ) as v
        from routine_exercises re
        left join exercises e on e.id = re.exercise_id
       where re.routine_id = p_routine_id
    ) rows;
$$;

create or replace function private.diff_routine_exercises(p_routine_id uuid, p_is_delete boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_now jsonb := private.routine_exercise_map(p_routine_id);
  v_prev jsonb;
  v_user text;
  v_name text;
  v_added jsonb := '[]'::jsonb;
  v_removed jsonb := '[]'::jsonb;
  v_changed jsonb := '[]'::jsonb;
  v_reordered boolean := false;
  v_fields jsonb;
  k text;
  f text;
begin
  select user_id, name into v_user, v_name from routines where id = p_routine_id;
  if v_user is null then
    return; -- the routine itself is gone; its removal is logged on routines
  end if;

  -- A save deletes every exercise, then inserts the list again as a SECOND
  -- request. The empty moment in between is not a change; the insert that
  -- follows is compared with the snapshot as a whole.
  if p_is_delete and v_now = '{}'::jsonb then
    return;
  end if;

  select exercises into v_prev from routine_snapshots where routine_id = p_routine_id;
  v_prev := coalesce(v_prev, '{}'::jsonb);

  for k in select jsonb_object_keys(v_now) loop
    if not v_prev ? k then
      -- Brackets matter: `-` binds tighter than `->`, so v_now->k - 'order'
      -- would read as v_now -> (k - 'order') and fail.
      v_added := v_added || jsonb_build_array((v_now->k) - 'order' - 'note');
    else
      v_fields := '{}'::jsonb;
      foreach f in array array['sets', 'reps_min', 'reps_max', 'rest_seconds', 'superset_group', 'note'] loop
        if (v_prev->k->f) is distinct from (v_now->k->f) then
          v_fields := v_fields || jsonb_build_object(f, jsonb_build_object('from', v_prev->k->f, 'to', v_now->k->f));
        end if;
      end loop;
      -- As text: a key an older snapshot never had equals a target that is null.
      foreach f in array array['target_duration_seconds', 'target_distance_m'] loop
        if (v_prev->k->>f) is distinct from (v_now->k->>f) then
          v_fields := v_fields || jsonb_build_object(f, jsonb_build_object('from', v_prev->k->f, 'to', v_now->k->f));
        end if;
      end loop;
      if v_fields <> '{}'::jsonb then
        v_changed := v_changed || jsonb_build_array(jsonb_build_object(
          'exercise_id', v_now->k->'exercise_id', 'name', v_now->k->'name',
          'metric_type', v_now->k->'metric_type', 'fields', v_fields));
      end if;
    end if;
  end loop;
  for k in select jsonb_object_keys(v_prev) loop
    if not v_now ? k then
      v_removed := v_removed || jsonb_build_array((v_prev->k) - 'order' - 'note');
    end if;
  end loop;

  -- Reordered: the kept exercises run in a different sequence.
  v_reordered := (
    select coalesce(array_agg(key order by (value->>'order')::int, key), '{}')
      from jsonb_each(v_now) where v_prev ? key
  ) is distinct from (
    select coalesce(array_agg(key order by (value->>'order')::int, key), '{}')
      from jsonb_each(v_prev) where v_now ? key
  );

  if jsonb_array_length(v_added) > 0 or jsonb_array_length(v_removed) > 0
     or jsonb_array_length(v_changed) > 0 or v_reordered then
    perform private.record_plan_change(v_user, 'routine_exercises', p_routine_id::text, 'changed',
      jsonb_strip_nulls(jsonb_build_object(
        'added', nullif(v_added, '[]'::jsonb),
        'removed', nullif(v_removed, '[]'::jsonb),
        'changed', nullif(v_changed, '[]'::jsonb),
        'reordered', case when v_reordered then true end
      )), v_name);
  end if;

  insert into routine_snapshots (routine_id, user_id, exercises, updated_at)
  values (p_routine_id, v_user, v_now, now())
  on conflict (routine_id) do update set exercises = excluded.exercises, updated_at = now();
exception when others then
  raise warning 'routine change not recorded: %', sqlerrm;
end;
$$;

-- Snapshots kept so far do not have the targets. Give them today's, or the
-- next save of every timed routine would log "time added" for no change.
update public.routine_snapshots s
   set exercises = (
     select coalesce(jsonb_object_agg(p.key, p.value || coalesce(jsonb_build_object(
              'metric_type', n.now->p.key->'metric_type',
              'target_duration_seconds', n.now->p.key->'target_duration_seconds',
              'target_distance_m', n.now->p.key->'target_distance_m'), '{}'::jsonb)), '{}'::jsonb)
       from (select private.routine_exercise_map(s.routine_id) as now) n,
            jsonb_each(s.exercises) p
   );
