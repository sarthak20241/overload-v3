-- Talk mode's voice (the speak function) uses gemini-3.8-flash-tts.
-- compute_token_cost returns 0 for a model with no row here, so without this
-- every spoken sentence would cost $0 in token_usage_log. Standard paid tier
-- from the Gemini API pricing page, read 2026-11-29: $0.50 per 1M text tokens
-- in, $9.00 per 1M audio tokens out, through 2026-12-31. Google doubles both
-- from 2027-01-01 ($1.00 / $18.00): update this row then. No context caching.
--
-- Voice input (the transcribe function, #421) had no row either:
-- gemini-3.5-transcribe, $2.00 per 1M audio tokens in, $12.00 per 1M text
-- tokens out (about $0.003 a minute), same page, same day.
insert into model_pricing (model, provider, input_per_million_usd, output_per_million_usd, cache_read_per_million_usd, cache_creation_per_million_usd) values
  ('gemini-3.8-flash-tts', 'google', 0.50, 9.00, 0, 0),
  ('gemini-3.5-transcribe', 'google', 2.00, 12.00, 0, 0)
on conflict (model) do update set
  input_per_million_usd          = excluded.input_per_million_usd,
  output_per_million_usd         = excluded.output_per_million_usd,
  cache_read_per_million_usd     = excluded.cache_read_per_million_usd,
  cache_creation_per_million_usd = excluded.cache_creation_per_million_usd,
  updated_at                     = now();
