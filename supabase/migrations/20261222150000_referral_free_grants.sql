-- Referrals: a free Pro grant is not a store purchase.
--
-- invite_is_paying() said "paying" for any unexpired tier. Pro grants given
-- by hand, and the 7-day grants from the paywall-nudge emails, set
-- user_profiles.tier with no purchase_provider and no purchase_id, so they
-- read as paying:
--   * a friend on such a grant who redeemed a referral code was refused
--     with already_pro, and
--   * a sharer on such a grant earned no month when a friend joined, and their
--     share message left out "we both get a month".
--
-- 1. invite_is_paying() now counts only a store purchase: an unexpired tier
--    with a purchase_provider or a purchase_id (Apple, Google, Stripe, Dodo,
--    AppSumo). Free grants are not paying.
-- 2. invite_extend_trial() stacks referral days after a free grant that is
--    still running, so the month is not used up underneath the grant. Before,
--    a friend with 5 days of grant left would get a 30-day trial that ran
--    alongside it and was worth only 25 extra days.
--
-- Store-paying accounts are unchanged: still refused as friends, still earn
-- nothing as sharers.

create or replace function invite_is_paying(p_user_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from user_profiles
     where clerk_user_id = p_user_id
       and tier is not null and tier <> 'free'
       and (tier_expires_at is null or tier_expires_at > now())
       and (purchase_provider is not null or purchase_id is not null)
  )
$$;

revoke all on function invite_is_paying(text) from public, anon, authenticated;

-- Give p_user_id p_days of the server trial, stacked on any trial time left,
-- or, when a free grant runs longer, on the end of that grant.
create or replace function invite_extend_trial(p_user_id text, p_days int)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expires   timestamptz;
  v_grant_end timestamptz;
  v_base      timestamptz;
begin
  select tier_expires_at into v_grant_end
    from user_profiles
   where clerk_user_id = p_user_id
     and tier is not null and tier <> 'free'
     and tier_expires_at > now()
     and purchase_provider is null and purchase_id is null;
  v_base := greatest(now(), coalesce(v_grant_end, now()));

  insert into coach_trials (clerk_user_id, started_at, expires_at)
    values (p_user_id, now(), v_base + make_interval(days => p_days))
  on conflict (clerk_user_id) do update
    set expires_at = case
          when coach_trials.ended_at is null and coach_trials.expires_at > now()
            then greatest(coach_trials.expires_at, v_base) + make_interval(days => p_days)
          else v_base + make_interval(days => p_days)
        end,
        started_at = case
          when coach_trials.ended_at is null and coach_trials.expires_at > now()
            then coach_trials.started_at
          else now()
        end,
        ended_at   = null,
        end_reason = null
  returning expires_at into v_expires;
  return v_expires;
end;
$$;

revoke all on function invite_extend_trial(text, int) from public, anon, authenticated;
