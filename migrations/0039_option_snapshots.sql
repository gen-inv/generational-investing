-- Nightly pricing of open short options and credit spreads (GitHub Action "Price open options"), for the Reports > Options probability tab.
-- One row per open trade per trading day. short_* / long_* are the leg numbers worked out from the day's closes (delta is the absolute value).
-- A row with error set means that night the trade could not be priced (no bars, no volatility solution, ...).
CREATE TABLE IF NOT EXISTS option_snapshots (
  option_trade_id INTEGER NOT NULL,
  snap_date TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  ticker TEXT NOT NULL,
  stock_close REAL,
  short_close REAL,
  long_close REAL,
  short_iv REAL,
  short_delta REAL,
  long_iv REAL,
  long_delta REAL,
  dte INTEGER,
  error TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (option_trade_id, snap_date)
);
CREATE INDEX IF NOT EXISTS idx_option_snapshots_user_date ON option_snapshots(user_id, snap_date);
