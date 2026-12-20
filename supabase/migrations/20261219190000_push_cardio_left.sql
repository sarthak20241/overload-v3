-- One message a week when the phase's cardio goal is still open on Saturday or
-- Sunday afternoon (_shared/cardioPush.ts has the rules and the words). The key
-- is the week's Monday, so it goes out once. It follows the workout reminder's
-- switch and list, and the usual limits: one push a day, four in seven days.

alter table public.push_sends drop constraint if exists push_sends_kind_check;
alter table public.push_sends add constraint push_sends_kind_check check (kind in ('food_lapse', 'food_day', 'manual', 'workout', 'cardio'));

-- As in 20261214140000; only the 'cardio' line is new.
create or replace function public.push_blocks(p_user text, p_kind text, p_now timestamptz default now())
returns text[]
language sql stable security definer set search_path = public, pg_temp
as $$
  with zone as (
    select coalesce((select push_zone(up.timezone) from user_profiles up where up.clerk_user_id = p_user), 'UTC') as tz
  ), prefs as (
    select (select pp.workout from push_prefs pp where pp.user_id = p_user) as workout,
           coalesce((select pp.food from push_prefs pp where pp.user_id = p_user), true) as food,
           coalesce((select pp.news from push_prefs pp where pp.user_id = p_user), true) as news
  )
  select array_remove(array[
    case when case p_kind when 'workout' then prefs.workout is false
                          when 'cardio' then prefs.workout is false
                          when 'food_lapse' then not prefs.food
                          when 'food_day' then not prefs.food
                          else not prefs.news end then 'switched_off' end,
    case when not push_has_access(p_user, p_now) then 'no_access' end,
    case when not (p_kind = 'workout' and prefs.workout is true) and exists (
           select 1 from push_sends s
            where s.user_id = p_user and s.status in ('claimed', 'sent')
              and not (p_kind = 'food_day' and s.kind = 'workout') and not (p_kind = 'workout' and s.kind = 'food_day')
              and (s.sent_at at time zone zone.tz)::date = (p_now at time zone zone.tz)::date
         ) then 'daily_limit' end,
    case when not (p_kind = 'workout' and prefs.workout is true) and (
           select count(*) from push_sends s
            where s.user_id = p_user and not (s.kind = 'workout' and prefs.workout is true) and s.status in ('claimed', 'sent')
              and not (p_kind = 'food_day' and s.kind = 'workout') and not (p_kind = 'workout' and s.kind = 'food_day')
              and s.sent_at > p_now - interval '7 days'
         ) >= 4 then 'weekly_limit' end
  ], null)
  from zone, prefs;
$$;

-- A cardio session is counted as the app counts it (_shared/activityGoals.ts
-- isCardioSet): a finished workout with a done, non-warmup set of a timed Cardio
-- exercise. A program that began inside this week waits for its first full one.
create or replace function public.get_cardio_push_candidates(p_now timestamptz, p_from_hour int, p_until_hour int)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with weekend as materialized (
    select up.clerk_user_id as uid, z.name as tz, (p_now at time zone z.name)::date as today,
           date_trunc('week', p_now at time zone z.name)::date as week
      from user_profiles up
      cross join lateral (select push_zone(up.timezone) as name) z
     where exists (select 1 from push_tokens t where t.user_id = up.clerk_user_id)
       and extract(isodow from (p_now at time zone z.name)) >= 6
       and extract(hour from (p_now at time zone z.name))::int >= p_from_hour
       and extract(hour from (p_now at time zone z.name))::int < p_until_hour
       and push_workout_open(up.clerk_user_id)
  ), goals as materialized (
    select w.*, ph.goal
      from weekend w
      cross join lateral (
        select h.cardio_sessions_per_week as goal, p.start_date
          from coach_programs p
          join coach_program_phases h on h.program_id = p.id
         where p.user_id = w.uid and p.status = 'active'
           and w.today - p.start_date >= h.start_offset_weeks * 7
           and w.today - p.start_date < (h.start_offset_weeks + h.duration_weeks) * 7
         order by p.created_at desc, h.seq limit 1) ph
     where ph.goal > 0 and ph.start_date <= w.week
  ), counted as materialized (
    select g.*, c.done, c.done_today
      from goals g
      cross join lateral (
        select count(*)::int as done, coalesce(bool_or((w.started_at at time zone g.tz)::date = g.today), false) as done_today
          from workouts w
         where w.user_id = g.uid and w.finished_at is not null
           and (w.started_at at time zone g.tz)::date between g.week and g.today
           and exists (select 1 from workout_sets s join exercises e on e.id = s.exercise_id
                        where s.workout_id = w.id and s.completed and coalesce(s.set_type, 'normal') <> 'warmup'
                          and e.muscle_group = 'Cardio'
                          and e.metric_type in ('duration', 'distance_duration', 'resistance_duration'))) c
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', c.uid, 'week', c.week, 'goal', c.goal, 'done', c.done, 'done_today', c.done_today,
           'tokens', (select jsonb_agg(t.token order by t.updated_at desc) from push_tokens t where t.user_id = c.uid)
         ) order by c.uid), '[]'::jsonb)
    from counted c
   where c.done < c.goal
     and not exists (select 1 from push_sends s where s.user_id = c.uid and s.kind = 'cardio' and s.lapse_key = c.week::text)
     and push_blocks(c.uid, 'cardio', p_now) = '{}';
$$;

revoke all on function public.get_cardio_push_candidates(timestamptz, int, int) from public, anon, authenticated;
grant execute on function public.get_cardio_push_candidates(timestamptz, int, int) to service_role;

notify pgrst, 'reload schema';
