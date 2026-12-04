-- Admin Activity page: the Pro filter. Everyone who is Pro right now, with
-- when it started, when it ends and how it was paid, so the page can show
-- each of them (even the ones who did nothing in the range) next to what
-- they did.
--
-- Read-only, SECURITY DEFINER, and like the other admin_* reads it:
--   * refuses anyone who is not an admin: coalesce(is_admin(), false), since
--     is_admin() is NULL for a caller with no role claim,
--   * leaves out admin accounts (the owner's own test accounts),
--   * returns at most 1000 rows.
--
-- "Pro right now" = tier is not free and tier_expires_at is empty or later
-- than now, the same rule as the page's plan column. purchase_provider is
-- apple or google for a store purchase, and empty for Pro given by hand or
-- by a code.

create or replace function public.admin_pro_people()
returns table (
  clerk_user_id text,
  name text,
  email text,
  tier text,
  tier_started_at timestamptz,
  tier_expires_at timestamptz,
  purchase_provider text,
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
  return query
    select p.clerk_user_id, p.name, p.email, p.tier, p.tier_started_at,
           p.tier_expires_at, p.purchase_provider, p.created_at
    from user_profiles p
    where p.tier is not null and p.tier <> 'free'
      and (p.tier_expires_at is null or p.tier_expires_at > now())
      and not exists (select 1 from admin_users a where a.clerk_user_id = p.clerk_user_id)
    order by p.tier_started_at desc nulls last
    limit 1000;
end;
$$;

revoke all on function public.admin_pro_people() from public, anon;
grant execute on function public.admin_pro_people() to authenticated, service_role;
