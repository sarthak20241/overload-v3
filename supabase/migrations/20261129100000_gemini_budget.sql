-- One shared counter for Gemini's limits, so the photo read switches to Haiku
-- BEFORE Google answers 429.
--
-- Google limits each Google Cloud project per model: requests a minute,
-- input tokens a minute, requests a day (the day ends at midnight Pacific).
-- Every ai-coach worker shares those limits, so the count lives here, not in
-- a worker's memory. The edge function passes the limits it holds itself to
-- (Google's numbers times a margin; supabase/functions/ai-coach/geminiBudget.ts),
-- so a tier change is an env change, not a migration.
--
-- Checked on PGlite: supabase/migrations/checks/gemini_budget.check.ts

create table if not exists public.gemini_calls (
  id bigint generated always as identity primary key,
  model text not null,
  created_at timestamptz not null default now(),
  -- An estimate when the call is counted; the real count after it answers.
  input_tokens integer not null default 0
);

create index if not exists gemini_calls_model_time_idx
  on public.gemini_calls (model, created_at desc);

-- A 429 from Google: no calls to this model until `until`.
create table if not exists public.gemini_backoff (
  model text primary key,
  until timestamptz not null,
  reason text not null,
  updated_at timestamptz not null default now()
);

-- Service role only.
alter table public.gemini_calls enable row level security;
alter table public.gemini_backoff enable row level security;
revoke all on public.gemini_calls from anon, authenticated;
revoke all on public.gemini_backoff from anon, authenticated;

-- Check and count one call in one step. The lock makes concurrent calls for
-- the same model wait for each other, so a burst cannot all pass the check.
create or replace function public.reserve_gemini_call(
  p_model text, p_rpm integer, p_tpm integer, p_rpd integer, p_tokens integer
)
returns table (allowed boolean, reason text, call_id bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_day_start timestamptz :=
    date_trunc('day', now() at time zone 'America/Los_Angeles') at time zone 'America/Los_Angeles';
  v_min_n   integer;
  v_min_tok bigint;
  v_day_n   integer;
  v_id      bigint;
begin
  perform pg_advisory_xact_lock(hashtext('gemini_calls:' || p_model));

  if exists (select 1 from gemini_backoff b where b.model = p_model and b.until > now()) then
    return query select false, 'backoff'::text, null::bigint; return;
  end if;

  select count(*), coalesce(sum(input_tokens), 0) into v_min_n, v_min_tok
    from gemini_calls
   where model = p_model and created_at > now() - interval '60 seconds';
  if v_min_n >= p_rpm then
    return query select false, 'rpm'::text, null::bigint; return;
  end if;
  if v_min_tok + greatest(p_tokens, 0) > p_tpm then
    return query select false, 'tpm'::text, null::bigint; return;
  end if;

  select count(*) into v_day_n
    from gemini_calls
   where model = p_model and created_at >= v_day_start;
  if v_day_n >= p_rpd then
    return query select false, 'rpd'::text, null::bigint; return;
  end if;

  insert into gemini_calls (model, input_tokens) values (p_model, greatest(p_tokens, 0))
    returning id into v_id;
  -- Only the last Pacific day is ever read; older rows go as calls come in.
  delete from gemini_calls where model = p_model and created_at < now() - interval '2 days';
  return query select true, null::text, v_id;
end;
$$;

-- The call answered: its real input tokens replace the estimate.
create or replace function public.finish_gemini_call(p_id bigint, p_tokens integer)
returns void
language sql
security definer
set search_path = public
as $$
  update gemini_calls set input_tokens = greatest(p_tokens, 0) where id = p_id;
$$;

-- Google answered 429: no calls until its wait is over. A shorter wait never
-- cuts a longer one (a day limit outlasts a minute limit). Held to 25 hours.
create or replace function public.note_gemini_limit(p_model text, p_seconds integer, p_reason text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into gemini_backoff (model, until, reason, updated_at)
  values (p_model, now() + make_interval(secs => least(greatest(p_seconds, 1), 90000)), p_reason, now())
  on conflict (model) do update
     set reason = case when excluded.until > gemini_backoff.until then excluded.reason else gemini_backoff.reason end,
         until = greatest(gemini_backoff.until, excluded.until),
         updated_at = now();
$$;

-- Only the service role (edge function) may use them.
revoke all on function public.reserve_gemini_call(text, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_gemini_call(text, integer, integer, integer, integer) to service_role;
revoke all on function public.finish_gemini_call(bigint, integer) from public, anon, authenticated;
grant execute on function public.finish_gemini_call(bigint, integer) to service_role;
revoke all on function public.note_gemini_limit(text, integer, text) from public, anon, authenticated;
grant execute on function public.note_gemini_limit(text, integer, text) to service_role;
