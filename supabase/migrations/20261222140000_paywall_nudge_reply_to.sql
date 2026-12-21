-- 20261222140000_paywall_nudge_reply_to.sql
--
-- The paywall nudge's Reply-To lives in private.runtime_config, like its
-- switch-on time, so it can change without a redeploy and stays out of the
-- repo:
--   insert into private.runtime_config (key, value) values ('paywall_nudge_reply_to', '<inbox>')
--     on conflict (key) do update set value = excluded.value;
-- No row (or a blank one) = no Reply-To, and both emails leave out the
-- "reply here" line. PAYWALL_NUDGE_REPLY_TO (env) is used only when there is
-- no row.
create or replace function public.paywall_nudge_reply_to()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select nullif(btrim(value), '')
    from private.runtime_config
   where key = 'paywall_nudge_reply_to';
$$;

revoke all on function public.paywall_nudge_reply_to() from public, anon, authenticated;
grant execute on function public.paywall_nudge_reply_to() to service_role;
