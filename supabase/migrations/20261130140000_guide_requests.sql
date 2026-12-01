-- Guides we start from the server, for one person (lib/spotlightServer.ts).
--
-- Show a guide the app already has again (even if seen, even on an old account):
--   insert into guide_requests (user_id, tour_id, note)
--   values ('user_...', 'intro', 'skipped the tour on day 1');
-- Or our own words on one screen's real controls:
--   insert into guide_requests (user_id, custom, note) values ('user_...',
--     '{"screen":"home","steps":[
--        {"target":"today_card","title":"Your workout is here","body":"Tap it, then tap Start."},
--        {"target":"log_food","title":"Log your meals","body":"Type what you ate, like 2 roti and dal."}]}',
--     'never finished a workout');
-- tour_id: any id in lib/spotlight.ts TOURS (intro, food_log, start_workout, ...).
-- custom.screen: home | nutrition | workout | goal_plan; targets per screen
-- in lib/spotlightServer.ts SCREEN_TARGETS. Title and body length: SPOTLIGHT_TITLE_MAX
-- and SPOTLIGHT_BODY_MAX in lib/spotlight.ts. The database checks them at insert
-- (guide_custom_ok below) and the app checks them again before it shows a guide.
-- The app checks the rest and skips a row it cannot show (it stays pending).
--
-- The app reads its own pending rows with pending_guide_requests() on each
-- open, marks one shown with guide_request_shown(id), and ended with
-- finish_guide_request(id, how) when the user answers it. Leaving the screen
-- keeps it for the next visit. A row stops after expires_at (14 days); one
-- that never showed (its screen never came up) is tried on every open until then.
-- Read what happened:
--   select user_id, tour_id, shown_at, done_at, done_how from guide_requests order by created_at desc;
--
-- The app has no table rights: everything goes through the three functions.
-- Account delete: rows go with user_profiles (on delete cascade).

-- A custom guide the app can show, checked at insert so a hand-typed slip is
-- refused, not left unshown for 14 days. Same rules as lib/spotlightServer.ts
-- parseServerGuide (kept in sync by hand): a known screen, 1-5 steps, each
-- step a control from that screen's list (SCREEN_TARGETS), an optional known
-- shape, a title of 1-28 and a body of 1-64 characters (SPOTLIGHT_TITLE_MAX /
-- SPOTLIGHT_BODY_MAX), no long dash. Never errors: anything odd is false.
create or replace function public.guide_custom_ok(p jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select case
    when jsonb_typeof(p) is distinct from 'object' then false
    when jsonb_typeof(p -> 'steps') is distinct from 'array' then false
    when jsonb_array_length(p -> 'steps') not between 1 and 5 then false
    when jsonb_typeof(p -> 'screen') is distinct from 'string' then false
    when p ->> 'screen' not in ('home', 'nutrition', 'workout', 'goal_plan') then false
    else coalesce((
      -- IS TRUE per step: bool_and skips a NULL, so a step with a missing
      -- field (a NULL here) after a good one would otherwise pass.
      select bool_and((
               jsonb_typeof(s) = 'object'
               and jsonb_typeof(s -> 'target') = 'string'
               and jsonb_typeof(s -> 'title') = 'string'
               and jsonb_typeof(s -> 'body') = 'string'
               and (s ->> 'target') = any (case p ->> 'screen'
                     when 'home' then array['today_card', 'log_food', 'goal_button', 'fuel_tile', 'readiness_tile', 'start_button']
                     when 'nutrition' then array['food_box', 'food_send', 'log_mode']
                     when 'workout' then array['live_swap']
                     when 'goal_plan' then array['phase_card']
                   end)
               -- No shape, or "shape": null, is the control's usual shape (as in the app).
               and (s -> 'shape' is null or jsonb_typeof(s -> 'shape') = 'null'
                    or (jsonb_typeof(s -> 'shape') = 'string' and s ->> 'shape' in ('card', 'pill', 'circle')))
               -- Trimmed of spaces, no-break spaces, tabs and line breaks, as the app's copy() does.
               and length(btrim(s ->> 'title', E' \u00a0\t\n\r')) between 1 and 28
               and length(btrim(s ->> 'body', E' \u00a0\t\n\r')) between 1 and 64
               and position('—' in (s ->> 'title') || (s ->> 'body')) = 0) is true)
        from jsonb_array_elements(p -> 'steps') s), false)
  end;
$$;
revoke all on function public.guide_custom_ok(jsonb) from public, anon, authenticated;
grant execute on function public.guide_custom_ok(jsonb) to service_role;

create table if not exists public.guide_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     text not null references public.user_profiles (clerk_user_id) on delete cascade,
  tour_id     text,
  custom      jsonb,
  note        text,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '14 days',
  shown_at    timestamptz,
  done_at     timestamptz,
  done_how    text,
  constraint guide_requests_one_kind check ((tour_id is null) <> (custom is null)),
  -- IS TRUE: a NULL never passes as it would in a plain check.
  constraint guide_requests_custom_ok check (custom is null or public.guide_custom_ok(custom) is true),
  -- A JSON null, a non-object or an empty tour id is not a guide: refused at
  -- insert, not 14 days of a row the app skips.
  constraint guide_requests_shape check (
    (custom is null or jsonb_typeof(custom) = 'object')
    and (tour_id is null or tour_id <> '')
  )
);

create index if not exists guide_requests_pending
  on public.guide_requests (user_id, created_at) where done_at is null;

alter table public.guide_requests enable row level security;
-- Supabase grants every new public table to the app roles: take that back.
revoke all on public.guide_requests from public, anon, authenticated;

create or replace function public.pending_guide_requests()
returns table (id uuid, tour_id text, custom jsonb)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select g.id, g.tour_id, g.custom
    from guide_requests g
   where g.user_id = nullif(auth.jwt() ->> 'sub', '')
     and g.done_at is null
     and g.expires_at > now()
   order by g.created_at
   -- Room for rows an older build skips (they stay pending), so they never
   -- crowd out a newer row it can show.
   limit 50;
$$;

create or replace function public.guide_request_shown(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := nullif(auth.jwt() ->> 'sub', '');
  v_hit boolean;
begin
  if v_uid is null then return false; end if;
  update guide_requests set shown_at = now()
   where id = p_id and user_id = v_uid and shown_at is null
  returning true into v_hit;
  return coalesce(v_hit, false);
end;
$$;

-- how: finished | skipped | used | outside | done_already (the user did the
-- thing first). Ends it once; a second call changes nothing. A row an app
-- cannot show (an older build, a guide it does not know) is never ended: a
-- newer build may show it.
create or replace function public.finish_guide_request(p_id uuid, p_how text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := nullif(auth.jwt() ->> 'sub', '');
  v_hit boolean;
begin
  if v_uid is null then return false; end if;
  update guide_requests
     set done_at = now(),
         -- Only the app's own answers, so done_how stays countable.
         done_how = case when p_how in ('finished', 'skipped', 'used', 'outside', 'done_already')
                         then p_how else 'other' end
   where id = p_id and user_id = v_uid and done_at is null
  returning true into v_hit;
  return coalesce(v_hit, false);
end;
$$;

revoke all on function public.pending_guide_requests() from public, anon;
revoke all on function public.guide_request_shown(uuid) from public, anon;
revoke all on function public.finish_guide_request(uuid, text) from public, anon;
grant execute on function public.pending_guide_requests() to authenticated, service_role;
grant execute on function public.guide_request_shown(uuid) to authenticated, service_role;
grant execute on function public.finish_guide_request(uuid, text) to authenticated, service_role;
