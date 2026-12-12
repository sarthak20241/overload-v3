-- Price Exa searches, so Precise's web lookup shows its real cost.
--
-- Precise's web lookup moved from Tavily + Jev to Exa. The edge function writes
-- what Exa charged for a parse to its own token_usage_log row (provider 'exa',
-- model 'exa-search', metadata->'exa_usd'), because server_tool_cost_usd (0113)
-- prices a row's metadata only against pricing rows of the row's own provider.
-- Without this row every search would be priced at $0.
--
-- The unit is one dollar, not one search: each Exa response says what it cost
-- (costDollars.total), and that stays right when the search type or Exa's
-- prices change. One search is about $0.007 today.
--
-- Additive and idempotent. Tavily's row stays: old usage rows were priced by it.

insert into public.server_tool_pricing (provider, tool, metadata_key, unit_usd, unit) values
  ('exa', 'search', 'exa_usd', 1.000000, 'usd')
on conflict (provider, tool) do update set
  metadata_key = excluded.metadata_key,
  unit_usd     = excluded.unit_usd,
  unit         = excluded.unit,
  updated_at   = now();

-- Verify after applying:
--   select public.server_tool_cost_usd('exa', '{"exa_usd": 0.014}'::jsonb);  -- 0.014
