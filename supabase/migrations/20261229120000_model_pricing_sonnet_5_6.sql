-- Every Sonnet call moves to claude-sonnet-5-6. compute_token_cost returns 0
-- for a model with no row here, so without this every coach turn would cost $0
-- in token_usage_log. Same price as 5.5: cache read $0.10, 5-minute write 1.25x.
insert into model_pricing (model, provider, input_per_million_usd, output_per_million_usd, cache_read_per_million_usd, cache_creation_per_million_usd) values
  ('claude-sonnet-5-6', 'anthropic', 2.00, 10.00, 0.10, 2.50)
on conflict (model) do update set
  input_per_million_usd          = excluded.input_per_million_usd,
  output_per_million_usd         = excluded.output_per_million_usd,
  cache_read_per_million_usd     = excluded.cache_read_per_million_usd,
  cache_creation_per_million_usd = excluded.cache_creation_per_million_usd,
  updated_at                     = now();
