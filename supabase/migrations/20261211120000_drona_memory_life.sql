-- Drona's notes get a life span, can replace each other, and are thought over
-- every night (.planning/drona-memory-reflect.md).
--
-- Before this, a note lived forever. "Pull is Dec 9, then Legs Dec 10" was
-- still in front of Drona weeks later, and "has 2x5kg dumbbells" stayed next to
-- "trains in a gym now" because the two were saved under different keys.
--
--   coach_memory.kind       lasting  = true until the person says otherwise
--                                      (equipment, injury, diet, likes)
--                           for_now  = true for some weeks (a swap to try, a
--                                      travel month, a plan to check)
--                           event    = about one day or one session ("did Push
--                                      on Dec 7 in Bevel"); only useful for days
--   coach_memory.expires_on the last day the note counts (null = no end).
--                           A save without a date gets one from its kind:
--                           event 14 days, for_now 60 days, lasting none.
--                           Saving a note again with the same kind and no
--                           day keeps its end; a new kind starts its own time.
--   status 'expired'        ended by time, by a newer note, or by the nightly
--                           think. Unlike 'dismissed' (the person asked to
--                           forget it) it does not stop the note coming back.
--   replaces_key            a save can end the note it makes wrong, in the
--                           same call ("I have a gym now" ends "home equipment").
--   coach_end_fact_for      the nightly think ends a note (service role).
--   Safety notes (injury, diet, constraint) are never ended alone, and a
--                           replaces_key ends one only from a note of its own
--                           category: held here, for every writer.
--   (an ended note can come back for 90 days; after that it is deleted)
--   drona_memory_expire_due ends the notes past their day (a day of grace for
--                           time zones), and deletes ended
--                           notes after 90 days (service role, nightly).
--   coach_memory_reflections when each person was last thought over.
--   get_drona_reflect_due   who chatted since their last think (3 days back).
--   the nightly cron        drona-cards mode "memory_reflect", 21:30 UTC (03:00
--                           IST), after the 21:00 sweep has caught the day's
--                           facts. Scheduled only when the drona-cards
--                           runtime_config rows exist, like the sweep.
--
-- Safe before or after the functions ship: the old calls (4 and 5 named
-- arguments) still match, and the old readers only ask for status 'active'.

-- ── Columns ──────────────────────────────────────────────────────────────────

alter table public.coach_memory add column if not exists kind text not null default 'lasting';
alter table public.coach_memory add column if not exists expires_on date;

alter table public.coach_memory drop constraint if exists coach_memory_kind_check;
alter table public.coach_memory add constraint coach_memory_kind_check
  check (kind in ('lasting', 'for_now', 'event'));

alter table public.coach_memory drop constraint if exists coach_memory_status_check;
alter table public.coach_memory add constraint coach_memory_status_check
  check (status in ('active', 'dismissed', 'expired'));

alter table public.coach_memory drop constraint if exists coach_memory_source_check;
alter table public.coach_memory add constraint coach_memory_source_check check (source in (
  'chat', 'refine_workout', 'refine_plan', 'discuss_workout', 'discuss_plan',
  'discuss_program', 'refine_program', 'live_workout', 'user', 'food_log', 'sweep', 'reflect'));

-- ── Shared rules ─────────────────────────────────────────────────────────────

-- The last day a note counts:
--   a given day today or later wins, up to a year out;
--   a given day already past means the note is over: it ends today (never
--     "no end", whatever the kind);
--   no day given: p_keep, the note's own end when it is saved again with the
--     same kind ("travelling until the 20th" keeps the 20th), else the kind's
--     default (event 14 days, for_now 60, lasting none);
--   a safety note (injury, diet, constraint) never gets an end from its kind:
--     only a day the person gave ("no overhead press until the 20th") ends it,
--     so a "for now" limit or pain note never drops out by itself.
drop function if exists public.coach_memory_end_day(text, date);
drop function if exists public.coach_memory_end_day(text, date, date);
create or replace function public.coach_memory_end_day(
  p_kind text, p_expires_on date, p_keep date default null, p_category text default null
)
returns date
language sql
stable
set search_path = public, pg_temp
as $function$
  select case
    when p_expires_on is not null and p_expires_on >= current_date
      then least(p_expires_on, current_date + 365)
    when p_expires_on is not null then current_date
    when p_keep is not null and p_keep >= current_date then p_keep
    when p_category in ('injury', 'diet', 'constraint') then null
    when p_kind = 'event' then current_date + 14
    when p_kind = 'for_now' then current_date + 60
    else null
  end;
$function$;

revoke all on function public.coach_memory_end_day(text, date, date, text) from public, anon;
grant execute on function public.coach_memory_end_day(text, date, date, text) to authenticated, service_role;

-- ── Remember (the signed-in person; the chat coach's tool) ───────────────────

drop function if exists public.coach_remember_fact(text, text, text, text);

create or replace function public.coach_remember_fact(
  p_category text, p_key text, p_value text, p_source text default 'chat',
  p_kind text default null, p_expires_on date default null,
  p_replaces_key text default null, p_replaces_category text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  uid      text := current_clerk_user_id();
  v_key    text := lower(regexp_replace(btrim(coalesce(p_key, '')), '\s+', ' ', 'g'));
  v_rkey   text := lower(regexp_replace(btrim(coalesce(p_replaces_key, '')), '\s+', ' ', 'g'));
  v_value  text := regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g');
  v_source text := case when p_source in (
                     'chat', 'refine_workout', 'refine_plan', 'discuss_workout', 'discuss_plan',
                     'discuss_program', 'refine_program', 'live_workout', 'user')
                   then p_source else 'chat' end;
  v_cap    constant int := 60;
  v_row    public.coach_memory%rowtype;
  v_kind   text;
  v_id     uuid;
  v_active int;
  v_updated boolean := false;
  v_replaced int := 0;
begin
  if uid is null then
    return jsonb_build_object('saved', false, 'reason', 'not signed in');
  end if;
  if p_category is null or p_category not in (
       'preference', 'constraint', 'injury', 'equipment', 'schedule',
       'diet', 'goal_context', 'decision', 'other') then
    return jsonb_build_object('saved', false, 'reason',
      'category must be one of preference, constraint, injury, equipment, schedule, diet, goal_context, decision, other');
  end if;
  if length(v_key) < 1 or length(v_key) > 60 then
    return jsonb_build_object('saved', false, 'reason', 'key must be 1 to 60 characters');
  end if;
  if length(v_value) < 1 or length(v_value) > 300 then
    return jsonb_build_object('saved', false, 'reason', 'value must be 1 to 300 characters');
  end if;
  if p_kind is not null and p_kind not in ('lasting', 'for_now', 'event') then
    return jsonb_build_object('saved', false, 'reason', 'kind must be lasting, for_now or event');
  end if;

  -- Serialize saves for one user, including first inserts and reactivation,
  -- so concurrent requests cannot exceed the active cap or race the unique key.
  perform pg_advisory_xact_lock(hashtextextended('coach_memory:' || uid, 0));

  select * into v_row from public.coach_memory
   where user_id = uid and category = p_category and key = v_key;

  if found then
    -- The user asked to forget exactly this sentence: do not re-learn it. A
    -- different value under the same key is new information and re-activates.
    if v_row.status = 'dismissed' and v_row.value = v_value then
      return jsonb_build_object('saved', false, 'reason',
        'the user asked you to forget this; it was not saved again');
    end if;
    v_kind := coalesce(p_kind, v_row.kind, 'lasting');
    update public.coach_memory
       set value = v_value, source = v_source, status = 'active', kind = v_kind,
           expires_on = coach_memory_end_day(v_kind, p_expires_on,
             case when v_row.status = 'active' and v_row.kind = v_kind then v_row.expires_on end, p_category),
           updated_at = now()
     where id = v_row.id;
    v_id := v_row.id;
    v_updated := true;
  else
    v_kind := coalesce(p_kind, 'lasting');
    insert into public.coach_memory (user_id, category, key, value, source, kind, expires_on)
    values (uid, p_category, v_key, v_value, v_source, v_kind, coach_memory_end_day(v_kind, p_expires_on, null, p_category))
    returning id into v_id;
  end if;

  -- The note this one makes wrong ends now. Ended, not forgotten: it may come back.
  if length(v_rkey) > 0 then
    update public.coach_memory
       set status = 'expired', updated_at = now()
     where user_id = uid and status = 'active' and key = v_rkey and id <> v_id
       and (p_replaces_category is null or category = p_replaces_category)
       -- A safety note (injury, diet, constraint) is ended only by a note of its own category.
       and (category not in ('injury', 'diet', 'constraint') or category = p_category);
    get diagnostics v_replaced = row_count;
  end if;

  -- Cap inserts and reactivations alike. Keep the just-saved fact even when
  -- several writes share a timestamp. Safety facts go last.
  select count(*) into v_active from public.coach_memory
   where user_id = uid and status = 'active';
  if v_active > v_cap then
    delete from public.coach_memory
     where id in (
       select id from public.coach_memory
        where user_id = uid and status = 'active' and id <> v_id
        order by (category in ('injury', 'diet', 'constraint')), updated_at asc, id asc
        limit v_active - v_cap);
  end if;

  return jsonb_build_object('saved', true, 'updated', v_updated, 'id', v_id, 'kind', v_kind,
    'replaced', v_replaced);
end;
$function$;

revoke all on function public.coach_remember_fact(text, text, text, text, text, date, text, text) from public, anon;
grant execute on function public.coach_remember_fact(text, text, text, text, text, date, text, text) to authenticated;

-- ── Remember for a given person (after-reply catch, sweep, nightly think) ────

drop function if exists public.coach_remember_fact_for(text, text, text, text, text);

create or replace function public.coach_remember_fact_for(
  p_user_id text, p_category text, p_key text, p_value text, p_source text default 'sweep',
  p_kind text default null, p_expires_on date default null,
  p_replaces_key text default null, p_replaces_category text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  uid      text := p_user_id;
  v_key    text := lower(regexp_replace(btrim(coalesce(p_key, '')), '\s+', ' ', 'g'));
  v_rkey   text := lower(regexp_replace(btrim(coalesce(p_replaces_key, '')), '\s+', ' ', 'g'));
  v_value  text := regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g');
  v_source text := case when p_source in ('chat', 'food_log', 'sweep', 'reflect') then p_source else 'sweep' end;
  v_cap    constant int := 60;
  v_old    public.coach_memory%rowtype;
  v_kind   text;
  v_id     uuid;
  v_new    boolean;
  v_active int;
  v_replaced int := 0;
begin
  if uid is null or not exists (select 1 from public.user_profiles where clerk_user_id = uid) then
    return jsonb_build_object('saved', false, 'reason', 'unknown user');
  end if;
  if p_category is null or p_category not in (
       'preference', 'constraint', 'injury', 'equipment', 'schedule',
       'diet', 'goal_context', 'decision', 'other') then
    return jsonb_build_object('saved', false, 'reason', 'bad category');
  end if;
  if length(v_key) < 1 or length(v_key) > 60 then
    return jsonb_build_object('saved', false, 'reason', 'key must be 1 to 60 characters');
  end if;
  if length(v_value) < 1 or length(v_value) > 300 then
    return jsonb_build_object('saved', false, 'reason', 'value must be 1 to 300 characters');
  end if;
  if p_kind is not null and p_kind not in ('lasting', 'for_now', 'event') then
    return jsonb_build_object('saved', false, 'reason', 'bad kind');
  end if;

  -- The same lock as coach_remember_fact: one writer per person at a time.
  perform pg_advisory_xact_lock(hashtextextended('coach_memory:' || uid, 0));

  select * into v_old from public.coach_memory
   where user_id = uid and category = p_category and key = v_key;
  -- A note the person asked to forget is never written by a background pass,
  -- not even with a new value (unlike coach_remember_fact, where the person
  -- themself is saying it again in chat). Deliberate: a pass reads old texts.
  if found and v_old.status = 'dismissed' then
    return jsonb_build_object('saved', false, 'reason', 'the person asked to forget this');
  end if;
  -- A note ended in the last 3 days is not brought back by the sweep or the
  -- nightly think: they read texts up to 3 days old, which would undo the end.
  -- The person saying it again (chat, food_log) still brings it back.
  -- The nightly think never rewrites a safety note in place: a change goes in
  -- as a new note with replaces_key, so the old wording is ended, not lost.
  if found and v_old.status = 'active' and v_source = 'reflect'
     and v_old.category in ('injury', 'diet', 'constraint') and v_old.value <> v_value then
    return jsonb_build_object('saved', false, 'reason', 'a safety note is replaced with a new note, not rewritten');
  end if;
  if found and v_old.status = 'expired' and v_source in ('sweep', 'reflect')
     and v_old.updated_at > now() - interval '3 days' then
    return jsonb_build_object('saved', false, 'reason', 'ended in the last 3 days; not brought back from older texts');
  end if;
  v_kind := coalesce(p_kind, case when found then v_old.kind end, 'lasting');

  insert into public.coach_memory as m (user_id, category, key, value, source, kind, expires_on)
  values (uid, p_category, v_key, v_value, v_source, v_kind, coach_memory_end_day(v_kind, p_expires_on,
            case when found and v_old.status = 'active' and v_old.kind = v_kind then v_old.expires_on end, p_category))
  on conflict (user_id, category, key) do update
     set value = excluded.value, source = excluded.source, kind = excluded.kind,
         expires_on = excluded.expires_on, status = 'active', updated_at = now()
   where m.status in ('active', 'expired')
  returning m.id, (xmax = 0) into v_id, v_new;

  if v_id is null then
    return jsonb_build_object('saved', false, 'reason', 'the person asked to forget this');
  end if;

  if length(v_rkey) > 0 then
    update public.coach_memory
       set status = 'expired', updated_at = now()
     where user_id = uid and status = 'active' and key = v_rkey and id <> v_id
       and (p_replaces_category is null or category = p_replaces_category)
       -- A safety note (injury, diet, constraint) is ended only by a note of its own category.
       and (category not in ('injury', 'diet', 'constraint') or category = p_category);
    get diagnostics v_replaced = row_count;
  end if;

  select count(*) into v_active from public.coach_memory where user_id = uid and status = 'active';
  if v_active > v_cap then
    delete from public.coach_memory
     where id in (select id from public.coach_memory
                   where user_id = uid and status = 'active' and id <> v_id
                   -- Safety facts go last: an old allergy or injury must not
                   -- make room for a newer, smaller fact.
                   order by (category in ('injury', 'diet', 'constraint')), updated_at asc, id asc
                   limit v_active - v_cap);
  end if;

  return jsonb_build_object('saved', true, 'updated', not v_new, 'id', v_id, 'kind', v_kind,
    'replaced', v_replaced);
end;
$function$;

revoke all on function public.coach_remember_fact_for(text, text, text, text, text, text, date, text, text) from public, anon, authenticated;
grant execute on function public.coach_remember_fact_for(text, text, text, text, text, text, date, text, text) to service_role;

-- ── End a note (the nightly think) ───────────────────────────────────────────

create or replace function public.coach_end_fact_for(p_user_id text, p_category text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_key text := lower(regexp_replace(btrim(coalesce(p_key, '')), '\s+', ' ', 'g'));
  v_n   int;
begin
  if p_user_id is null or length(v_key) < 1 then
    return jsonb_build_object('ended', 0, 'reason', 'user and key are required');
  end if;
  -- A safety note never ends alone: only a newer note of its category replaces it.
  if p_category is null or p_category in ('injury', 'diet', 'constraint') then
    return jsonb_build_object('ended', 0, 'reason', 'a category is required, and injury, diet and constraint notes are only replaced');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('coach_memory:' || p_user_id, 0));
  update public.coach_memory
     set status = 'expired', updated_at = now()
   where user_id = p_user_id and key = v_key and status = 'active'
     and category = p_category;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ended', v_n);
end;
$function$;

revoke all on function public.coach_end_fact_for(text, text, text) from public, anon, authenticated;
grant execute on function public.coach_end_fact_for(text, text, text) to service_role;

-- ── Time ends notes ──────────────────────────────────────────────────────────

-- Notes past their last day end; notes ended more than 90 days ago are deleted
-- (nobody reads them, and the person's words should not be kept for nothing).
-- Forgotten notes stay: they stop the same sentence being learned again.
create or replace function public.drona_memory_expire_due()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $function$
declare
  v_ended int;
  v_deleted int;
begin
  update public.coach_memory
     set status = 'expired', updated_at = now()
   -- One day of grace: this runs on UTC's date, and the person's own day can
   -- be a day behind. Readers hide a note by the person's own date anyway.
   where status = 'active' and expires_on is not null and expires_on < current_date - 1;
  get diagnostics v_ended = row_count;
  delete from public.coach_memory
   where status = 'expired' and updated_at < now() - interval '90 days';
  get diagnostics v_deleted = row_count;
  return jsonb_build_object('ended', v_ended, 'deleted', v_deleted);
end;
$function$;

revoke all on function public.drona_memory_expire_due() from public, anon, authenticated;
grant execute on function public.drona_memory_expire_due() to service_role;

-- ── Who to think over ────────────────────────────────────────────────────────

create table if not exists public.coach_memory_reflections (
  user_id       text primary key references public.user_profiles (clerk_user_id) on delete cascade,
  -- Everything said up to here has been thought over.
  reflected_at  timestamptz not null,
  outcome       text not null check (outcome in ('changed', 'nothing', 'failed')),
  saved         int not null default 0,
  ended         int not null default 0,
  -- Failed runs in a row; at 3 the person waits for a new chat message.
  failures      int not null default 0,
  updated_at    timestamptz not null default now()
);

alter table public.coach_memory_reflections enable row level security;
revoke all on table public.coach_memory_reflections from public, anon, authenticated;
grant all on table public.coach_memory_reflections to service_role;

-- People who chatted with Drona since their last think, in the last 3 days.
-- `since` is where their unread chat starts. A failed or held think is tried
-- again on the next night, at most 3 nights in a row; after that only a new
-- message brings them back.
create or replace function public.get_drona_reflect_due(p_limit int default 200)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select coalesce(jsonb_agg(jsonb_build_object('user_id', q.user_id, 'since', q.since) order by q.last_at), '[]'::jsonb)
    from (
      select t.user_id,
             greatest(coalesce(r.reflected_at, '-infinity'::timestamptz), now() - interval '3 days') as since,
             max(t.request_at) as last_at
        from coach_traces t
        join user_profiles p on p.clerk_user_id = t.user_id
        left join coach_memory_reflections r on r.user_id = t.user_id
       where t.request_at > now() - interval '3 days'
         and t.status = 'success'
         and t.mode in ('chat', 'discuss_workout', 'discuss_plan', 'discuss_program',
                        'refine_workout', 'refine_plan', 'refine_program', 'live_workout')
         and length(btrim(coalesce(t.user_message, ''))) >= 2
         -- Under 3 failures in a row: anything after the read mark (a failed
         -- or held run keeps the mark, so the same chat is tried again).
         -- At 3: only a message newer than the last try starts it again.
         and (r.user_id is null
              or (r.failures < 3 and t.request_at > r.reflected_at)
              or (r.failures >= 3 and t.request_at > r.updated_at))
       group by t.user_id, r.reflected_at
       order by max(t.request_at)
       limit greatest(1, least(coalesce(p_limit, 200), 1000))
    ) q;
$function$;

revoke all on function public.get_drona_reflect_due(int) from public, anon, authenticated;
grant execute on function public.get_drona_reflect_due(int) to service_role;

-- ── The nightly cron ─────────────────────────────────────────────────────────
-- Not scheduled until both runtime_config rows exist; re-run this block after
-- adding them.
do $$
declare
  fn_url text;
begin
  if not exists (select 1 from pg_namespace where nspname = 'cron') then
    raise notice 'drona-memory-reflect NOT scheduled: pg_cron is missing.';
    return;
  end if;
  begin
    perform cron.unschedule('drona-memory-reflect');
  exception when others then
    null;
  end;
  select value into fn_url from private.runtime_config where key = 'drona_cards_url';
  if coalesce(fn_url, '') = ''
     or coalesce((select value from private.runtime_config where key = 'drona_cards_cron_secret'), '') = '' then
    raise notice 'drona-memory-reflect NOT scheduled: drona_cards_url or drona_cards_cron_secret missing in private.runtime_config.';
    return;
  end if;
  perform cron.schedule(
    'drona-memory-reflect',
    '30 21 * * *',
    format(
      $cmd$select net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select value from private.runtime_config where key = 'drona_cards_cron_secret')
        ),
        body := '{"mode":"memory_reflect"}'::jsonb,
        timeout_milliseconds := 140000
      )$cmd$,
      fn_url
    )
  );
exception when undefined_table or invalid_schema_name then
  raise notice 'drona-memory-reflect NOT scheduled: private.runtime_config is missing.';
end $$;

notify pgrst, 'reload schema';
