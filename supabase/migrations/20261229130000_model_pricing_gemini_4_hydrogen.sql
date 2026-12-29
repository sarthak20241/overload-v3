-- gemini-4-hydrogen stands in for Claude Sonnet when Claude does not answer
-- (supabase/functions/_shared/claudeBackup.ts). compute_token_cost returns 0
-- for a model with no row here. Google's paid price, read 2026-12-29.
insert into model_pricing (model, provider, input_per_million_usd, output_per_million_usd, cache_read_per_million_usd, cache_creation_per_million_usd) values
  ('gemini-4-hydrogen', 'google', 1.50, 7.50, 0.075, 0)
on conflict (model) do update set
  input_per_million_usd          = excluded.input_per_million_usd,
  output_per_million_usd         = excluded.output_per_million_usd,
  cache_read_per_million_usd     = excluded.cache_read_per_million_usd,
  cache_creation_per_million_usd = excluded.cache_creation_per_million_usd,
  updated_at                     = now();
