-- Two dumbbells count as two.
--
-- People log the weight of ONE dumbbell (5 kg in each hand = 5 kg). Volume then
-- counted half of what they lifted. Each set now keeps how many weights were
-- held, 1 or 2, decided when the set is saved by `weightsHeld` in
-- supabase/functions/_shared/handWeights.ts (the app and the connector share it).
--
-- It is on the SET, not on the exercise, so a set saved before today stays 1:
-- no old total, chart or XP changes, and editing an old workout does not either.
-- A one-side-at-a-time set already counts each side, so it is always x1.
-- Estimated 1RM, top sets and PRs stay per dumbbell.
--
-- Apply BEFORE the app update and the mcp function that write the column.

alter table public.workout_sets add column if not exists weights_held smallint not null default 1;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'workout_sets_weights_held_check') then
    alter table public.workout_sets add constraint workout_sets_weights_held_check check (weights_held in (1, 2));
  end if;
end $$;
comment on column public.workout_sets.weights_held is
  'Dumbbells or kettlebells lifted on each rep: 2 = one in each hand. weight_kg is the weight of ONE. Volume multiplies by it.';

create or replace function public.recompute_user_volume_stat(p_user_id text, p_muscle_group text, p_week_start date)
returns void
language plpgsql
as $$
declare v_volume numeric(12,2); v_count integer;
begin
  select coalesce(sum(s.weight_kg * s.reps * case when s.is_unilateral then 1 else s.weights_held end
      + case when s.is_unilateral then coalesce(s.weight_kg_right, s.weight_kg) * coalesce(s.reps_right, 0) else 0 end), 0)::numeric(12,2), count(*)::integer
  into v_volume, v_count
  from workout_sets s
    join workouts w on w.id = s.workout_id
    join exercises e on e.id = s.exercise_id
  where w.user_id = p_user_id and e.muscle_group = p_muscle_group
    and date_trunc('week', w.started_at)::date = p_week_start
    and s.completed = true
    and s.set_type is distinct from 'warmup'
    and w.user_id is not null;

  if v_count = 0 then
    delete from user_volume_stats
      where user_id = p_user_id and muscle_group = p_muscle_group and week_start = p_week_start;
    return;
  end if;

  insert into user_volume_stats (user_id, muscle_group, week_start, total_volume_kg, set_count, updated_at)
  values (p_user_id, p_muscle_group, p_week_start, v_volume, v_count, now())
  on conflict (user_id, muscle_group, week_start) do update set
    total_volume_kg = excluded.total_volume_kg, set_count = excluded.set_count, updated_at = now();
end;
$$;

create or replace function public.coach_get_workout_detail(p_workout_id uuid)
returns jsonb
language sql
stable
as $$
  select coalesce(jsonb_build_object(
    'workout', (
      select row_to_json(w.*) from workouts w
      where w.id = p_workout_id and w.user_id = current_clerk_user_id()
    ),
    'working_volume_kg', (
      select coalesce(sum(s.weight_kg * s.reps * case when s.is_unilateral then 1 else s.weights_held end
        + case when s.is_unilateral then coalesce(s.weight_kg_right, s.weight_kg) * coalesce(s.reps_right, 0) else 0 end), 0)::numeric(12,2)
      from workout_sets s join workouts w on w.id = s.workout_id
      where s.workout_id = p_workout_id and w.user_id = current_clerk_user_id()
        and s.completed = true and s.set_type is distinct from 'warmup'
    ),
    'sets', (
      select coalesce(jsonb_agg(row_to_json(t.*) order by t.set_order), '[]'::jsonb)
      from (
        select e.name as exercise, e.muscle_group, e.metric_type,
               s."order" as set_order, s.set_type,
               s.weight_kg, s.weights_held, s.reps, s.rpe,
               s.is_unilateral, s.weight_kg_right, s.reps_right, s.rpe_right,
               s.duration_seconds, s.distance_m, s.resistance, s.completed
        from workout_sets s
          join exercises e on e.id = s.exercise_id
          join workouts  w on w.id = s.workout_id
        where s.workout_id = p_workout_id and w.user_id = current_clerk_user_id()
      ) t
    )
  ), '{}'::jsonb);
$$;

create or replace function public.mcp_workout_totals(p_workout uuid, out sets int, out volume numeric)
language sql
stable
set search_path to 'public', 'pg_temp'
as $$
  select count(*)::int,
         round(coalesce(sum(case when s.set_type = 'warmup' then 0
           else s.weight_kg * s.reps * case when s.is_unilateral then 1 else s.weights_held end
             + case when s.is_unilateral then coalesce(s.weight_kg_right, s.weight_kg) * coalesce(s.reps_right, 0) else 0 end
           end), 0), 1)
  from workout_sets s where s.workout_id = p_workout and s.completed
$$;

-- As before, plus weights_held from the connector (absent = 1).
create or replace function public.mcp_insert_sets(p_workout uuid, p_exercise uuid, p_sets jsonb, p_order int)
returns int
language plpgsql
security definer
set search_path to 'public', 'pg_temp'
as $$
declare n int;
begin
  insert into workout_sets (
    workout_id, exercise_id, weight_kg, reps, completed, "order",
    duration_seconds, distance_m, resistance, set_type, rpe,
    is_unilateral, reps_right, weight_kg_right, rpe_right, weights_held)
  select p_workout, p_exercise,
    coalesce((s->>'weight_kg')::numeric, 0), coalesce((s->>'reps')::numeric, 0), true, p_order + i - 1,
    (s->>'duration_seconds')::int, (s->>'distance_m')::numeric, (s->>'resistance')::numeric,
    coalesce(nullif(s->>'set_type', ''), 'normal'), (s->>'rpe')::numeric,
    coalesce((s->>'one_side_at_a_time')::boolean, false),
    (s->>'reps_right')::numeric, (s->>'weight_kg_right')::numeric, (s->>'rpe_right')::numeric,
    coalesce((s->>'weights_held')::smallint, 1)
  from jsonb_array_elements(p_sets) with ordinality as x(s, i);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Drona's weekly training facts add up volume in three places of one long
-- function. Change just those, in whatever version is live, and stop if it is
-- not the function we know.
do $$
declare
  f regprocedure := to_regprocedure('public.drona_rebuild_training_facts(text, date, date)');
  def text;
  was constant text := 'sum(weight_kg * reps)';
  now_is constant text := 'sum(weight_kg * reps * case when is_unilateral then 1 else weights_held end)';
begin
  if f is null then return; end if;
  def := pg_get_functiondef(f);
  if position(now_is in def) > 0 then return; end if;
  if (length(def) - length(replace(def, was, ''))) / length(was) <> 3 then
    raise exception 'drona_rebuild_training_facts: expected 3 volume sums';
  end if;
  execute replace(def, was, now_is);
end $$;

notify pgrst, 'reload schema';
