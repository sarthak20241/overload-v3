-- Admin Activity page (admin site /activity): read one person's foods and
-- workouts for a day, and the profile rows the page needs, for admins only.
--
-- PostHog holds what people tapped but no free text (no food names, no
-- exercise names). These functions fill those in from our own tables.
--
-- Every function:
--   * runs as SECURITY DEFINER (RLS would hide other people's rows),
--   * refuses anyone who is not an admin: coalesce(is_admin(), false), since
--     is_admin() is NULL for a caller with no role claim,
--   * takes a time bound and caps it, so no call reads a whole table.
--
-- Re-runnable. Nothing here writes.

create or replace function public.admin_user_activity(
  p_user_id text,
  p_from timestamptz,
  p_to timestamptz
) returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(is_admin(), false) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_user_id is null or p_from is null or p_to is null
     or p_to <= p_from or p_to - p_from > interval '32 days' then
    raise exception 'bad range' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'foods', (
      select coalesce(jsonb_agg(f order by f->>'at', (f->>'position')::int), '[]'::jsonb)
      from (
        select jsonb_build_object(
          'meal_id', m.id,
          'meal_type', m.meal_type,
          'logged_at', m.logged_at,
          'at', coalesce(e.created_at, m.created_at),
          'food_name', e.food_name,
          'quantity', e.quantity,
          'serving_unit', e.serving_unit,
          'kcal', round(e.kcal),
          'protein_g', round(e.protein_g),
          'logged_via', e.logged_via,
          'tier', e.tier,
          'origin', e.origin,
          'position', e."position"
        ) f
        from meals m
        join meal_entries e on e.meal_id = m.id
        where m.user_id = p_user_id
          and coalesce(e.created_at, m.created_at) >= p_from
          and coalesce(e.created_at, m.created_at) < p_to
        limit 500
      ) x
    ),
    'workouts', (
      select coalesce(jsonb_agg(wk order by wk->>'started_at'), '[]'::jsonb)
      from (
        select jsonb_build_object(
          'id', w.id,
          'name', w.name,
          'source', w.source,
          'started_at', w.started_at,
          'finished_at', w.finished_at,
          'duration_seconds', w.duration_seconds,
          'total_volume_kg', round(w.total_volume_kg),
          'exercises', (
            select coalesce(jsonb_agg(jsonb_build_object(
              'name', ex.name, 'sets', ex.sets, 'done', ex.done
            ) order by ex.first_order), '[]'::jsonb)
            from (
              select x.name,
                     count(*) as sets,
                     count(*) filter (where s.completed) as done,
                     min(s."order") as first_order
              from workout_sets s
              join exercises x on x.id = s.exercise_id
              where s.workout_id = w.id
              group by x.name
            ) ex
          )
        ) wk
        from workouts w
        where w.user_id = p_user_id
          and w.started_at >= p_from
          and w.started_at < p_to
        limit 50
      ) y
    )
  );
end;
$$;

-- Plan, name and email for the people in the table (PostHog has the name and
-- email too, but only for people who signed in after identify shipped).
create or replace function public.admin_user_profiles(p_user_ids text[])
returns table (
  clerk_user_id text,
  name text,
  email text,
  tier text,
  connect_plan text,
  tier_expires_at timestamptz,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(is_admin(), false) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_user_ids is null or cardinality(p_user_ids) > 1000 then
    raise exception 'too many ids' using errcode = '22023';
  end if;
  return query
    select p.clerk_user_id, p.name, p.email, p.tier, p.connect_plan,
           p.tier_expires_at, p.created_at
    from user_profiles p
    where p.clerk_user_id = any (p_user_ids);
end;
$$;

-- New accounts made in [p_from, p_to). Capped at a year and a bit.
create or replace function public.admin_signup_count(p_from timestamptz, p_to timestamptz)
returns bigint
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not coalesce(is_admin(), false) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '400 days' then
    raise exception 'bad range' using errcode = '22023';
  end if;
  return (select count(*) from user_profiles where created_at >= p_from and created_at < p_to);
end;
$$;

revoke all on function public.admin_user_activity(text, timestamptz, timestamptz) from public, anon;
revoke all on function public.admin_user_profiles(text[]) from public, anon;
revoke all on function public.admin_signup_count(timestamptz, timestamptz) from public, anon;
grant execute on function public.admin_user_activity(text, timestamptz, timestamptz) to authenticated, service_role;
grant execute on function public.admin_user_profiles(text[]) to authenticated, service_role;
grant execute on function public.admin_signup_count(timestamptz, timestamptz) to authenticated, service_role;
