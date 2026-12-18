-- Photo food logging reads the photo with gemini-3.1-flash-lite (foodPhoto.ts,
-- FOOD_PHOTO_MODEL default). compute_token_cost returns 0 for a model with no
-- row here, so without this every photo read would cost $0 in
-- token_usage_log. Standard paid tier from the Gemini API pricing page, read
-- 2026-11-28: $0.25 input (text / image / video), $1.50 output including
-- thinking tokens. Context caching is not used for the photo read.
insert into model_pricing (model, provider, input_per_million_usd, output_per_million_usd, cache_read_per_million_usd, cache_creation_per_million_usd) values
  ('gemini-3.1-flash-lite', 'google', 0.25, 1.50, 0.025, 0.25)
on conflict (model) do update set
  input_per_million_usd          = excluded.input_per_million_usd,
  output_per_million_usd         = excluded.output_per_million_usd,
  cache_read_per_million_usd     = excluded.cache_read_per_million_usd,
  cache_creation_per_million_usd = excluded.cache_creation_per_million_usd,
  updated_at                     = now();
