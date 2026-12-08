-- Interest-rate sensitivity report: one measured row per roster ticker.
-- rate_beta: % move in the stock per +1.00 percentage point in the 10-year yield (two-factor fit: market + yield change, 1 year of daily data)
-- mkt_beta: the same fit's market (SPY) beta. t_stat: how far the rate_beta is from noise. n_obs: overlapping trading days used.
CREATE TABLE IF NOT EXISTS company_rate_beta (
  ticker TEXT PRIMARY KEY,
  rate_beta REAL,
  mkt_beta REAL,
  t_stat REAL,
  r2 REAL,
  n_obs INTEGER,
  checked_at TEXT,
  error TEXT
);
