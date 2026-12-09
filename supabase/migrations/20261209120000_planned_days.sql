-- Days planned by hand through Drona: "make today Pull", "move today's
-- session to tomorrow", "skip Saturday", "Legs on Monday", "today, 3 sets of
-- bench instead of 4", "build me a hotel gym workout for Friday".
--
-- One row per user per local day. A row replaces the TODAY pick for that day
-- only (supabase/functions/_shared/plannedDays.ts, dailySuggestion.ts); every
-- other day keeps the rotation, which reads what was actually trained.
--
--   planned_days   written only by the daily-suggestion function (service
--                  role, mode "plan"), which checks each change first and then
--                  remakes the day's daily_suggestions row. Users read their own.
--
-- Account delete: cascades from user_profiles, like daily_suggestions.
--
-- Safe to apply before or after the functions ship: the function reads this
-- table fail-soft (no table = no planned days), and the app only writes
-- through the function.

create table if not exists public.planned_days (
  user_id     text not null references public.user_profiles (clerk_user_id) on delete cascade,
  day         date not null,
  kind        text not null check (kind in ('session', 'rest')),
  -- session: the routine to train that day. A deleted routine takes its
  -- planned day with it, and the day falls back to the rotation.
  routine_id  uuid references public.routines (id) on delete cascade,
  -- session: this day's own workout, when Drona set one (shape:
  -- _shared/plannedDays.ts DayWorkout). With routine_id it is a changed copy
  -- of that routine for this day only, and still counts as it in the
  -- rotation; without, a one-off. The saved routine is never changed.
  workout     jsonb,
  source      text not null default 'coach' check (source in ('coach')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (user_id, day),
  constraint planned_days_routine_matches_kind check (
    (kind = 'session' and (routine_id is not null or workout is not null))
    or (kind = 'rest' and routine_id is null and workout is null)
  ),
  constraint planned_days_workout_size check (workout is null or octet_length(workout::text) <= 20000)
);

create index if not exists planned_days_day_idx on public.planned_days (day);

alter table public.planned_days enable row level security;

-- New public tables start FULLY granted to authenticated. A bare GRANT never
-- narrows, so revoke first, then give back only reads.
revoke all on public.planned_days from anon, authenticated;
grant select on public.planned_days to authenticated;

drop policy if exists "own planned days select" on public.planned_days;
create policy "own planned days select" on public.planned_days
  for select to authenticated using (user_id = current_clerk_user_id());

notify pgrst, 'reload schema';
