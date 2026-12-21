-- 20261222130000_paywall_nudge.sql
--
-- One email to each new account that is still free about 30 minutes after
-- sign-up (no store purchase, no store trial, no Pro of any kind). Half get a
-- 7-day Pro grant, half get the 20% App Store codes. The split is fixed per
-- account: the first byte of sha256(clerk id), even = trial, odd = coupon
-- (paywall-nudge/plan.ts). The codes work on iPhone only, so an account in the
-- coupon half that is not known to be on iPhone gets the trial instead; `arm`
-- keeps the half it was dealt and `variant` what it was sent. Compare the two
-- halves by `arm` among platform = 'ios' rows: comparing by `variant` would
-- count the non-iPhone coupon half as trials and bias the split.
--
-- Rows to watch: status 'failed' with variant 'trial' (Pro granted, email not
-- sent) and status 'claimed' older than an hour (a run died mid-way). Neither
-- is retried, by design: one missed email beats two.
--
-- The edge function paywall-nudge does the work every 10 minutes. This file
-- holds:
--   paywall_nudges               one row per account ever emailed (or tried):
--                                the claim that stops a second email
--   paywall_nudge_state()        what the function needs to decide, per account
--   grant_paywall_nudge_trial()  the 7-day Pro write, same columns as a manual
--                                grant (tier monthly, no purchase provider)
--   paywall_nudge_cron_ok()      the cron secret check (as drona_push_cron_ok)
--   the cron schedule            NOT scheduled until both runtime_config rows
--                                exist (bottom of this file)
--
-- RLS on with no policies: only the service role reads or writes. An account
-- delete takes the row (trigger, as quick_offer_starts has).

-- paywall_pro_grants (the paywall-pro-grant function's ledger) was made in
-- production outside this folder. The functions below read it, so a fresh
-- database needs it too. Same shape as production; a no-op there.
create table if not exists public.paywall_pro_grants (
  clerk_user_id    text primary key references public.user_profiles(clerk_user_id) on delete cascade,
  paywall_event_id uuid not null,
  granted_at       timestamptz not null,
  expires_at       timestamptz not null
);
alter table public.paywall_pro_grants enable row level security;
revoke all on public.paywall_pro_grants from anon, authenticated;

-- Once only is this table's job, not paywall_pro_grants': a nudge grant is
-- recorded here (pro_until) and an account has at most one row.
create table if not exists public.paywall_nudges (
  user_id       text primary key,
  arm           text not null check (arm in ('trial', 'coupon')),
  variant       text not null check (variant in ('trial', 'coupon')),
  platform      text not null check (platform in ('ios', 'android', 'unknown')),
  apple_relay   boolean not null default false,
  signed_up_at  timestamptz not null,
  status        text not null default 'claimed'
                  check (status in ('claimed', 'sent', 'skipped', 'failed')),
  detail        text,
  resend_id     text,
  pro_until     timestamptz,
  created_at    timestamptz not null default now(),
  sent_at       timestamptz
);

alter table public.paywall_nudges enable row level security;
revoke all on public.paywall_nudges from anon, authenticated;

create index if not exists paywall_nudges_created_idx on public.paywall_nudges (created_at);

-- Everything the function needs about a batch of Clerk ids, in one call.
-- An id with no user_profiles row comes back with has_profile false: the app
-- makes that row lazily, so a brand-new account often has none yet, and it has
-- never bought anything (RevenueCat creates the row on a purchase).
create or replace function public.paywall_nudge_state(p_user_ids text[])
returns table (
  user_id           text,
  has_profile       boolean,
  tier              text,
  purchase_provider text,
  purchase_id       text,
  timezone          text,
  trialing          boolean,
  connect           boolean,
  granted_before    boolean,
  nudged            boolean,
  push_platform     text
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    u.id,
    p.clerk_user_id is not null,
    p.tier,
    p.purchase_provider,
    p.purchase_id,
    p.timezone,
    exists (
      select 1 from public.coach_trials t
       where t.clerk_user_id = u.id and t.ended_at is null and t.expires_at > now()
    ),
    coalesce(
      p.connect_plan is not null
        and (p.connect_expires_at is null or p.connect_expires_at > now()),
      false
    ),
    exists (select 1 from public.paywall_pro_grants g where g.clerk_user_id = u.id),
    exists (select 1 from public.paywall_nudges n where n.user_id = u.id),
    (select t.platform from public.push_tokens t
      where t.user_id = u.id
      order by t.updated_at desc nulls last
      limit 1)
  from unnest(p_user_ids) as u(id)
  left join public.user_profiles p on p.clerk_user_id = u.id;
$$;

revoke all on function public.paywall_nudge_state(text[]) from public, anon, authenticated;
grant execute on function public.paywall_nudge_state(text[]) to service_role;

-- The trial half: 7 days of Pro, written like the manual grants (tier
-- 'monthly', tier_started_at, tier_expires_at, no purchase provider or id).
-- Only for an account whose nudge row is claimed as a trial and not yet sent,
-- and only while it is still free: the profile row is locked first, so a
-- RevenueCat purchase landing at the same moment wins and this returns null.
-- Returns the end of the grant, or null when nothing was written.
create or replace function public.grant_paywall_nudge_trial(p_clerk_user_id text, p_days int default 7)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  profile  public.user_profiles%rowtype;
  v_start  timestamptz := now();
  v_end    timestamptz;
begin
  if p_days is null or p_days < 1 or p_days > 14 then
    raise exception 'p_days must be 1 to 14';
  end if;
  if p_clerk_user_id is null or p_clerk_user_id !~ '^user_[A-Za-z0-9]+$' then
    return null;
  end if;
  if not exists (
    select 1 from public.paywall_nudges n
     where n.user_id = p_clerk_user_id and n.variant = 'trial' and n.status = 'claimed'
  ) then
    return null;
  end if;

  -- A brand-new account may have no row yet. Every other column has a default.
  insert into public.user_profiles (clerk_user_id) values (p_clerk_user_id)
    on conflict (clerk_user_id) do nothing;

  select * into profile
    from public.user_profiles
   where clerk_user_id = p_clerk_user_id
   for update;

  if not found
     or profile.purchase_provider is not null
     or profile.purchase_id is not null
     or coalesce(profile.tier, 'free') <> 'free' then
    return null;
  end if;
  if profile.connect_plan is not null
     and (profile.connect_expires_at is null or profile.connect_expires_at > now()) then
    return null;
  end if;
  if exists (
    select 1 from public.coach_trials t
     where t.clerk_user_id = p_clerk_user_id and t.ended_at is null and t.expires_at > now()
  ) or exists (
    select 1 from public.paywall_pro_grants g where g.clerk_user_id = p_clerk_user_id
  ) then
    return null;
  end if;

  v_end := v_start + make_interval(days => p_days);

  update public.user_profiles
     set tier = 'monthly', tier_started_at = v_start, tier_expires_at = v_end
   where clerk_user_id = p_clerk_user_id;

  update public.paywall_nudges
     set pro_until = v_end
   where user_id = p_clerk_user_id;

  return v_end;
end;
$$;

revoke all on function public.grant_paywall_nudge_trial(text, int) from public, anon, authenticated;
grant execute on function public.grant_paywall_nudge_trial(text, int) to service_role;

-- Account delete: the nudge row goes with the profile.
create or replace function public.delete_paywall_nudge_on_profile_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.paywall_nudges where user_id = old.clerk_user_id;
  return old;
end;
$$;

revoke all on function public.delete_paywall_nudge_on_profile_delete() from public, anon, authenticated;

drop trigger if exists trg_delete_paywall_nudge_on_profile_delete on public.user_profiles;
create trigger trg_delete_paywall_nudge_on_profile_delete
  after delete on public.user_profiles
  for each row execute function public.delete_paywall_nudge_on_profile_delete();

-- Cron secret check, same shape as drona_push_cron_ok (20261120120100).
create or replace function public.paywall_nudge_cron_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(length(p_secret) >= 32, false)
     and exists (
       select 1 from private.runtime_config
        where key = 'paywall_nudge_cron_secret' and value = p_secret
     );
$$;

revoke all on function public.paywall_nudge_cron_ok(text) from public, anon, authenticated;
grant execute on function public.paywall_nudge_cron_ok(text) to service_role;

-- The switch-on time: no account that signed up before it is ever emailed,
-- and with no row a cron run sends nothing. A runtime_config row, so turning
-- it on or off needs no redeploy:
--   insert into private.runtime_config (key, value) values ('paywall_nudge_from', now()::text)
--     on conflict (key) do update set value = excluded.value;
--   delete from private.runtime_config where key = 'paywall_nudge_from';  -- off
-- (If the PAYWALL_NUDGE_FROM env fallback is set, unset it too, or stop the
-- runs with cron.unschedule('paywall-nudge').)
create or replace function public.paywall_nudge_from()
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v text;
begin
  select value into v from private.runtime_config where key = 'paywall_nudge_from';
  if v is null or btrim(v) = '' then
    return null;
  end if;
  return v::timestamptz;
exception when others then
  return null;
end;
$$;

revoke all on function public.paywall_nudge_from() from public, anon, authenticated;
grant execute on function public.paywall_nudge_from() to service_role;

-- Every 10 minutes. NOT scheduled until both runtime_config rows exist. Add
-- them only after paywall-nudge is deployed with its secrets set, then re-run
-- this DO block:
--   insert into private.runtime_config (key, value) values
--     ('paywall_nudge_url', 'https://<ref>.supabase.co/functions/v1/paywall-nudge'),
--     ('paywall_nudge_cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''));
-- To stop it: select cron.unschedule('paywall-nudge');
do $$
declare
  fn_url text;
begin
  begin
    perform cron.unschedule('paywall-nudge');
  exception when others then
    null; -- not scheduled yet
  end;

  select value into fn_url from private.runtime_config where key = 'paywall_nudge_url';
  if fn_url is null or fn_url = '' then
    raise notice 'paywall-nudge NOT scheduled: no private.runtime_config row for paywall_nudge_url.';
    return;
  end if;
  if coalesce((select value from private.runtime_config where key = 'paywall_nudge_cron_secret'), '') = '' then
    raise notice 'paywall-nudge NOT scheduled: paywall_nudge_url is set but paywall_nudge_cron_secret is missing.';
    return;
  end if;

  perform cron.schedule(
    'paywall-nudge',
    '*/10 * * * *',
    format(
      $cmd$select net.http_post(
        url := %L,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-cron-secret', (select value from private.runtime_config where key = 'paywall_nudge_cron_secret')
        ),
        body := '{"mode":"cron"}'::jsonb,
        timeout_milliseconds := 55000
      )$cmd$,
      fn_url
    )
  );
end $$;
