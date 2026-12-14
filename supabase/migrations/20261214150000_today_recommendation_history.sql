-- Immutable first observations of each Today recommendation version.
-- Clients record their own on-device events; only the backend records scheduled
-- suggestions. No exercise payloads are sent to third-party analytics.
create table public.today_recommendation_history (
  user_id text not null references public.user_profiles(clerk_user_id) on delete cascade,
  day date not null,
  event text not null check (event in ('suggested', 'seen', 'opened', 'started')),
  snapshot jsonb not null check (
    jsonb_typeof(snapshot) = 'object'
    and (snapshot->>'kind' in ('planned', 'rest', 'new')) is true
    and (snapshot->>'source' in ('plan', 'routine', 'history', 'drona', 'rest', 'none')) is true
    and (jsonb_typeof(snapshot->'exercises') = 'array') is true
    and octet_length(snapshot::text) <= 16000
  ),
  fingerprint text generated always as (md5(snapshot::text)) stored,
  created_at timestamptz not null default now(),
  primary key (user_id, day, event, fingerprint)
);

create index today_recommendation_history_days on public.today_recommendation_history(day);
create index today_recommendation_history_recent on public.today_recommendation_history(created_at desc);
alter table public.today_recommendation_history enable row level security;
revoke all on public.today_recommendation_history from public, anon, authenticated;
grant select on public.today_recommendation_history to authenticated;
grant insert (user_id, day, event, snapshot) on public.today_recommendation_history to authenticated;
grant select, insert, delete on public.today_recommendation_history to service_role;

-- ON CONFLICT uses a SELECT policy even for DO NOTHING. Permit the user to
-- read only their own rows; the admin page is separately gated.
create policy "own or admin reads Today history" on public.today_recommendation_history
  for select to authenticated using (
    user_id = (select public.current_clerk_user_id()) or (select public.is_admin())
  );

create policy "record own Today interaction" on public.today_recommendation_history
  for insert to authenticated with check (
    user_id = (select public.current_clerk_user_id())
    and event in ('seen', 'opened', 'started')
    and day between (now() at time zone 'UTC')::date - 1 and (now() at time zone 'UTC')::date + 1
  );

-- Write the generated snapshot in the same transaction as the published pick.
-- Existing rows and old writers leave this null; no backfilled impressions.
alter table public.daily_suggestions add column recommendation_snapshot jsonb;

create function public.append_today_recommendation_history() returns trigger
  language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.today_recommendation_history (user_id, day, event, snapshot)
    values (new.user_id, new.day, 'suggested', new.recommendation_snapshot)
    on conflict (user_id, day, event, fingerprint) do nothing;
  return new;
end;
$$;

revoke execute on function public.append_today_recommendation_history() from public, anon, authenticated;
grant execute on function public.append_today_recommendation_history() to service_role;

create trigger append_today_recommendation_history
  after insert or update of recommendation_snapshot on public.daily_suggestions
  for each row when (new.recommendation_snapshot is not null)
  execute function public.append_today_recommendation_history();
