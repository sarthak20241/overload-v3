-- 20261213150000_user_inputs.sql
--
-- Owner rule, 2026-12-13: every input by the user must be saved.
--
-- What was lost until now:
-- - words typed in the dashboard's "change today" box (only Drona's reply was kept);
-- - messages refused at a limit or a paywall;
-- - changes a visitor asked for on the plan reveal, before sign-up;
-- - every chat word after 90 days (prune_coach_traces). drona_word_facts keeps
--   the first 200 letters of some chats, and nothing from a plan chat;
-- - the old text when an answer in the profile was changed (injuries, training
--   preferences), and the date it was written.
--
-- user_inputs keeps them: one row per thing they said, with its time and place.
-- Append only.
-- It lives as long as the account and goes with it. A visitor's row
-- (user_id 'anon:...') moves to the account at sign-up, or is deleted after 90 days.
--
-- Writers: ai-coach when a message arrives (userInputs.ts); the trigger on
-- coach_traces as the safety net (same trace_id, so never two rows); the
-- trigger on user_profiles. Both triggers swallow their own errors: keeping a
-- copy must never stop the thing itself.
--
-- The app cannot read or write this table. Safe to apply before or after the
-- ai-coach deploy; before is better.

create table if not exists public.user_inputs (
  id       bigint generated always as identity primary key,
  user_id  text not null,
  said_at  timestamptz not null default now(),
  -- A chat mode, 'food', 'change_today', 'onboarding_edit' or 'profile.<column>'.
  place    text not null check (char_length(place) between 1 and 60),
  words    text not null check (char_length(words) between 1 and 20000),
  -- The coach_traces row of the same request. Null for a profile answer.
  trace_id uuid unique
);

create index if not exists user_inputs_user_time_idx on public.user_inputs (user_id, said_at desc);

alter table public.user_inputs enable row level security;
revoke all on public.user_inputs from anon, authenticated;
grant select, insert, update, delete on public.user_inputs to service_role;

-- ── The safety net behind ai-coach's own write ───────────────────────────────
create or replace function private.user_input_from_trace()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- The food box writes its trace with no mode; every chat names one.
  if new.user_id is not null and nullif(btrim(new.user_message), '') is not null then
    insert into user_inputs (user_id, said_at, place, words, trace_id)
    values (new.user_id, coalesce(new.request_at, now()), left(coalesce(nullif(new.mode, ''), 'food'), 60),
            left(btrim(new.user_message), 20000), new.id)
    on conflict (trace_id) do nothing;
  end if;
  return null;
exception when others then
  raise warning 'user_inputs from trace: %', sqlerrm;
  return null;
end;
$$;
revoke all on function private.user_input_from_trace() from public, anon, authenticated;

drop trigger if exists trg_user_input_from_trace on public.coach_traces;
create trigger trg_user_input_from_trace
  after insert on public.coach_traces
  for each row execute function private.user_input_from_trace();

-- ── Answers in the profile ───────────────────────────────────────────────────
-- plan_changes already dates the goal, goal detail, goal weight and date, focus
-- areas and days a week. These are the answers it does not.
create or replace function private.user_input_from_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  f     text;
  v_new text;
  v_old text;
begin
  foreach f in array array['injury_notes', 'training_preferences', 'session_minutes', 'diet_preference',
                           'goals', 'experience_level'] loop
    v_new := nullif(btrim(to_jsonb(new) ->> f), '');
    v_old := case when tg_op = 'UPDATE' then nullif(btrim(to_jsonb(old) ->> f), '') end;
    continue when v_new is not distinct from v_old;
    -- An answer older than this table has no row yet: keep it before it is gone,
    -- dated to the start of the account (the day it was written is not known).
    if v_old is not null and not exists (
      select 1 from user_inputs i where i.user_id = new.clerk_user_id and i.place = 'profile.' || f
    ) then
      insert into user_inputs (user_id, said_at, place, words)
      values (new.clerk_user_id, coalesce(old.created_at, now()), 'profile.' || f, left(v_old, 20000));
    end if;
    insert into user_inputs (user_id, place, words)
    values (new.clerk_user_id, 'profile.' || f, left(coalesce(v_new, '(cleared)'), 20000));
  end loop;
  return null;
exception when others then
  raise warning 'user_inputs from profile: %', sqlerrm;
  return null;
end;
$$;
revoke all on function private.user_input_from_profile() from public, anon, authenticated;

drop trigger if exists trg_user_input_from_profile on public.user_profiles;
create trigger trg_user_input_from_profile
  after insert or update on public.user_profiles
  for each row execute function private.user_input_from_profile();

-- ── A visitor signs up: what they said moves to the account ──────────────────
-- ai-coach names a visitor by the first 12 letters of the device id, so this
-- does too. Only a whole device id is accepted, and only fresh rows move.
create or replace function public.claim_visitor_inputs(p_device_id text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid text := current_clerk_user_id();
  v_n   integer;
begin
  if v_uid is null or p_device_id is null or btrim(p_device_id) !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    return 0;
  end if;
  update user_inputs set user_id = v_uid
   where user_id = 'anon:' || left(btrim(p_device_id), 12) and said_at > now() - interval '7 days';
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.claim_visitor_inputs(text) from public, anon;
grant execute on function public.claim_visitor_inputs(text) to authenticated;

-- ── Gone with the account; a visitor's after 90 days ─────────────────────────
create or replace function public.delete_user_inputs_on_profile_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from public.user_inputs where user_id = old.clerk_user_id;
  return old;
end;
$$;
revoke all on function public.delete_user_inputs_on_profile_delete() from public, anon, authenticated;

drop trigger if exists trg_delete_user_inputs_on_profile_delete on public.user_profiles;
create trigger trg_delete_user_inputs_on_profile_delete
  after delete on public.user_profiles
  for each row execute function public.delete_user_inputs_on_profile_delete();

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    return;
  end if;
  begin
    perform cron.unschedule('visitor-inputs-retention');
  exception when others then
    null;
  end;
  perform cron.schedule(
    'visitor-inputs-retention',
    '50 21 * * *',
    $cmd$delete from public.user_inputs where user_id like 'anon:%' and said_at < now() - interval '90 days'$cmd$
  );
end
$$;

-- ── What we still have today ─────────────────────────────────────────────────
-- Full text where the trace has it, else its first 200 letters. No mode is the
-- food box, except a few chats from before 2026-09-18: those looked up research.
insert into public.user_inputs (user_id, said_at, place, words, trace_id)
select t.user_id, t.request_at, left(coalesce(nullif(t.mode, ''), case when t.retrieval_status is null then 'food' else 'chat' end), 60),
       left(btrim(coalesce(nullif(btrim(t.user_message), ''), t.last_user_message_preview)), 20000), t.id
  from public.coach_traces t
 where t.user_id is not null
   and nullif(btrim(coalesce(nullif(btrim(t.user_message), ''), t.last_user_message_preview)), '') is not null
   -- An account deleted since then stays deleted.
   and (t.user_id like 'anon:%' or exists (select 1 from public.user_profiles p where p.clerk_user_id = t.user_id))
on conflict (trace_id) do nothing;

-- Chats older than the traces: the day is known, not the hour.
do $$
begin
  if to_regclass('public.drona_word_facts') is null then
    return;
  end if;
  execute $q$
    insert into public.user_inputs (user_id, said_at, place, words, trace_id)
    select w.user_id, w.day::timestamptz, left(coalesce(nullif(w.context, ''), 'chat'), 60), btrim(w.text), w.source_id::uuid
      from public.drona_word_facts w
     where w.kind = 'chat_message' and nullif(btrim(w.text), '') is not null
       and w.source_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
       and exists (select 1 from public.user_profiles p where p.clerk_user_id = w.user_id)
    on conflict (trace_id) do nothing$q$;
end
$$;

notify pgrst, 'reload schema';
