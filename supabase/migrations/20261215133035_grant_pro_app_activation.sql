-- Direct Pro grants in production have a tier start and no purchase provider
-- or store transaction. Older complimentary grants may carry a comp: ID.
-- Redeemed codes and store purchases have their own purchase records.
alter table public.user_profiles
  add column grant_pro_opened_at timestamptz,
  add column grant_pro_pending_app_open boolean generated always as (
    tier in ('monthly', 'annual', 'founding_lifetime')
    and tier_started_at is not null
    and purchase_provider is null
    and (purchase_id is null or purchase_id like 'comp:%')
    and (grant_pro_opened_at is null or grant_pro_opened_at <= tier_started_at)
  ) stored not null;

-- Preserve existing activations where an app request already provides dated
-- evidence. Use the suggestion creation time since cron can edit it later.
update public.user_profiles p
set grant_pro_opened_at = seen.opened_at
from (
  select p.clerk_user_id, greatest(
    (select max(t.updated_at) from public.push_tokens t where t.user_id = p.clerk_user_id),
    (select max(s.created_at) from public.daily_suggestions s
      where s.user_id = p.clerk_user_id and s.source = 'app'),
    (select max(r.created_at) from public.routines r
      where r.user_id = p.clerk_user_id and r.program_phase_id is not null and r.source is distinct from 'mcp'),
    (select max(c.request_at) from public.coach_traces c
      where c.user_id = p.clerk_user_id and c.status = 'success'
        and c.tool_calls && array['generate_plan', 'generate_program'])
  ) as opened_at
  from public.user_profiles p
  where p.grant_pro_pending_app_open
) seen
where p.clerk_user_id = seen.clerk_user_id
  and seen.opened_at > p.tier_started_at;

-- The caller's profile RLS applies. The normal foreground call writes once
-- per grant. A regrant with a newer tier_started_at requires another open.
create function public.record_granted_pro_app_open()
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.user_profiles
     set grant_pro_opened_at = statement_timestamp()
   where clerk_user_id = (select auth.jwt() ->> 'sub')
     and grant_pro_pending_app_open
     and tier_started_at < statement_timestamp();
$$;

revoke all on function public.record_granted_pro_app_open() from public, anon, authenticated;
grant execute on function public.record_granted_pro_app_open() to authenticated;

-- An older app may build directly from Goal & Plan without visiting Home.
-- Successful signed-in build requests already land in the service trace log.
create function private.record_granted_pro_build()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.user_profiles
     set grant_pro_opened_at = new.request_at
   where clerk_user_id = new.user_id
     and grant_pro_pending_app_open
     and tier_started_at < new.request_at;
  return null;
end;
$$;

revoke all on function private.record_granted_pro_build() from public, anon, authenticated;

create trigger record_granted_pro_build
after insert on public.coach_traces
for each row
when (new.user_id is not null and new.status = 'success'
      and new.tool_calls && array['generate_plan', 'generate_program'])
execute function private.record_granted_pro_build();
