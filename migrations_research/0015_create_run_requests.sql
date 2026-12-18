-- Run next: a button press on the Research Queue page records a request here; the SER8 poller picks it up.
-- A request is valid for 10 minutes and is consumed once, so a stale press can never start a run later.
CREATE TABLE IF NOT EXISTS run_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at TEXT NOT NULL,
  consumed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_run_requests_open ON run_requests (consumed_at, expires_at);
