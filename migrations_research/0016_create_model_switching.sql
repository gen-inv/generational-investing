-- AI model switching. model_state is one row (id 1): what the SER8 last reported (primary, backups, available models)
-- plus a change Rob asked for on the website that the SER8 has not applied yet (want_*).
-- research_run_models records, per research run (one log), which models actually answered and how many calls each made.
CREATE TABLE IF NOT EXISTS model_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  active_primary TEXT,
  fallbacks TEXT,
  options TEXT,
  reported_at TEXT,
  want_action TEXT,
  want_model TEXT,
  want_requested_at TEXT,
  last_result_ok INTEGER,
  last_result_message TEXT,
  last_result_at TEXT
);
CREATE TABLE IF NOT EXISTS research_run_models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker TEXT NOT NULL,
  pending_id INTEGER,
  log_name TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  calls INTEGER NOT NULL,
  recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (log_name, provider, model)
);
CREATE INDEX IF NOT EXISTS idx_research_run_models_ticker ON research_run_models (ticker, id);
