-- Overload Connect gets AI food logging in the app (owner, 2026-12-13): the
-- Quick log, 9 in any 24 hours, on the same meter as the free tier. Until now
-- a Connect account made under the hard paywall had no in-app AI and its food
-- meter read 0. Drona's chat stays off (`ai_blocked` is still true, the chat
-- meter still 0), and Precise stays Pro: ai-coach refuses speed 'super' for
-- every 'free' state.
--
-- Only the two food meter fields change. The body is the one in
-- 20261112150000_connect_plan.sql; before applying, check that the live
-- function still matches it. Deploy ai-coach with this: the old one refuses a
-- Connect food log. Re-runnable.

create or replace function public.get_coach_access_status()
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
declare
  v_user_id          text;
  v_profile          user_profiles%rowtype;
  v_trial            coach_trials%rowtype;
  v_now              timestamptz := now();
  v_window_start     timestamptz := now() - interval '24 hours';
  v_paid_chat_limit  int := 100; -- mirror PRO_COOLDOWN.chat.heavyAfter
  v_free_chat_limit  int := 3;   -- mirror AI_LIMITS.freeChat
  v_paid_parse_limit int := 100; -- mirror PRO_COOLDOWN.food.heavyAfter
  v_free_parse_limit int := 9;   -- mirror AI_LIMITS.freeFood
  v_hard_paywall_from timestamptz := '2026-11-09T00:00:00Z'; -- mirror HARD_PAYWALL_FROM
  v_messages_today   int;
  v_parses_today     int;
  v_connect          boolean;
  v_ai_blocked       boolean;
begin
  v_user_id := current_clerk_user_id();
  if v_user_id is null then
    return jsonb_build_object('state', 'unauthenticated');
  end if;

  -- Usage from the same tables the edge function enforces against, so the
  -- client meter always shows the truth.
  select count(*)::int into v_messages_today
    from ai_coach_rate_limit
   where user_id = v_user_id
     and request_at >= v_window_start;

  select count(*)::int into v_parses_today
    from parse_meal_rate_limit
   where user_id = v_user_id
     and request_at >= v_window_start;

  select * into v_profile from user_profiles where clerk_user_id = v_user_id;
  select * into v_trial   from coach_trials  where clerk_user_id = v_user_id;

  -- Active Connect: a plan, and either lifetime (no expiry) or not expired.
  v_connect := v_profile.connect_plan is not null
    and (v_profile.connect_expires_at is null or v_profile.connect_expires_at > v_now);

  -- Paid (lifetime or active subscription)
  if v_profile.tier is not null and v_profile.tier <> 'free'
     and (v_profile.tier_expires_at is null or v_profile.tier_expires_at > v_now) then
    return jsonb_build_object(
      'state', 'paid',
      'tier', v_profile.tier,
      'expires_at', v_profile.tier_expires_at,
      'messages_today', v_messages_today,
      'daily_limit', v_paid_chat_limit,
      'messages_left', greatest(0, v_paid_chat_limit - v_messages_today),
      'parses_today', v_parses_today,
      'parse_daily_limit', v_paid_parse_limit,
      'parses_left', greatest(0, v_paid_parse_limit - v_parses_today),
      'connect', v_connect,
      'connect_plan', case when v_connect then v_profile.connect_plan end,
      'ai_blocked', false
    );
  end if;

  -- Active legacy server trial: full access until it expires, then 'free'.
  if v_trial.clerk_user_id is not null
     and v_trial.ended_at is null
     and v_trial.expires_at > v_now then
    return jsonb_build_object(
      'state', 'trialing',
      'expires_at', v_trial.expires_at,
      'days_left', extract(epoch from (v_trial.expires_at - v_now)) / 86400,
      'messages_today', v_messages_today,
      'daily_limit', v_paid_chat_limit,
      'messages_left', greatest(0, v_paid_chat_limit - v_messages_today),
      'parses_today', v_parses_today,
      'parse_daily_limit', v_paid_parse_limit,
      'parses_left', greatest(0, v_paid_parse_limit - v_parses_today),
      'connect', v_connect,
      'connect_plan', case when v_connect then v_profile.connect_plan end,
      'ai_blocked', false
    );
  end if;

  -- A Connect account made under the hard paywall: no Drona. Its one in-app
  -- AI is the Quick food log, on the free meter.
  v_ai_blocked := v_connect
    and v_profile.created_at is not null
    and v_profile.created_at >= v_hard_paywall_from;

  -- Everyone else: the metered free tier. `had_trial` lets analytics segment
  -- ex-trial users; the client does not branch on it.
  return jsonb_build_object(
    'state', 'free',
    'messages_today', v_messages_today,
    'daily_limit', case when v_ai_blocked then 0 else v_free_chat_limit end,
    'messages_left', case when v_ai_blocked then 0 else greatest(0, v_free_chat_limit - v_messages_today) end,
    'parses_today', v_parses_today,
    'parse_daily_limit', v_free_parse_limit,
    'parses_left', greatest(0, v_free_parse_limit - v_parses_today),
    'had_trial', v_trial.clerk_user_id is not null,
    'connect', v_connect,
    'connect_plan', case when v_connect then v_profile.connect_plan end,
    'ai_blocked', v_ai_blocked
  );
end;
$function$;
