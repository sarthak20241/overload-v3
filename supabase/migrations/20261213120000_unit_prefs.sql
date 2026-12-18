-- user_profiles.unit_prefs: the units a person reads and types, as
-- {"lift":"kg|lbs","body":"kg|lbs","length":"cm|ft","distance":"km|mi","food":"g|oz"}.
-- The app starts them from the country (lib/unitPrefs.ts) and the person can
-- change each one. Display only: every stored number stays metric.
--
-- ai-coach reads it so Drona speaks in these units
-- (supabase/functions/ai-coach/userUnits.ts). Null = not set yet, read as
-- metric. Both the app and ai-coach work before this lands.
--
-- A new column on an existing table: the users' own-row policies already cover
-- it, and account delete removes the whole row. Apply to live via Supabase MCP
-- apply_migration only (never db push).

alter table public.user_profiles
  add column if not exists unit_prefs jsonb
  check (unit_prefs is null or (jsonb_typeof(unit_prefs) = 'object' and pg_column_size(unit_prefs) < 500));

comment on column public.user_profiles.unit_prefs is
  'Units shown to the user: lift, body, length, distance, food. Display only; stored numbers are metric.';

notify pgrst, 'reload schema';
