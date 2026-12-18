-- The evening food message: nothing is logged today (.planning/notifications-plan.md).
-- Rules and words: _shared/foodDayPush.ts. It has the food check-in's switch.
--
-- push_blocks is the one of 20261214100000 plus kind 'food_day'. The evening
-- message and the workout reminder do not count against each other: on a
-- training day the 17:00 reminder would else take the day's one message. So a
-- person can get two on one day, one about training and one about food.

alter table public.push_sends drop constraint if exists push_sends_kind_check;
alter table public.push_sends add constraint push_sends_kind_check check (kind in ('food_lapse', 'food_day', 'manual', 'workout'));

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

-- People inside these hours of their own clock who have no food on today, with
-- their last food day. Food put on a day to come is not today's.
create or replace function public.get_food_day_candidates(p_now timestamptz, p_from_hour int, p_until_hour int)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with evening as materialized (
    select up.clerk_user_id as uid, z.name as tz, (p_now at time zone z.name)::date as today
      from user_profiles up
      cross join lateral (select push_zone(up.timezone) as name) z
     where exists (select 1 from push_tokens t where t.user_id = up.clerk_user_id)
       and extract(hour from (p_now at time zone z.name))::int >= p_from_hour
       and extract(hour from (p_now at time zone z.name))::int < p_until_hour
  ), logged as materialized (
    select e.*, (select max((m.logged_at at time zone e.tz)::date) from meals m
                  where m.user_id = e.uid and m.logged_at > p_now - interval '15 days'
                    and (m.logged_at at time zone e.tz)::date <= e.today
                    and exists (select 1 from meal_entries x where x.meal_id = m.id)) as last
      from evening e
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'user_id', l.uid, 'today', l.today, 'last', l.last,
           'tokens', (select jsonb_agg(t.token order by t.updated_at desc) from push_tokens t where t.user_id = l.uid)
         ) order by l.uid), '[]'::jsonb)
    from logged l
   where l.last < l.today and push_blocks(l.uid, 'food_day', p_now) = '{}';
$$;

revoke all on function public.get_food_day_candidates(timestamptz, int, int) from public, anon, authenticated;
grant execute on function public.get_food_day_candidates(timestamptz, int, int) to service_role;

notify pgrst, 'reload schema';
