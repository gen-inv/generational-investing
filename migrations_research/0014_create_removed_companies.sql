-- What the site remembers about a company whose research Rob deleted on request.
-- The research itself is gone; this row lets the Add Company flow warn "you researched this before"
-- and show the retained scores. local_purged_at is set when the research machine has cleaned its own copy.
CREATE TABLE IF NOT EXISTS removed_companies (
  symbol TEXT PRIMARY KEY,
  name TEXT,
  removed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  quick_five_status TEXT,
  quick_five_pass INTEGER,
  quick_five_assessed TEXT,
  quick_five_json TEXT,
  scoresheet_pct REAL,
  scoresheet_grade TEXT,
  fit_rating REAL,
  scoresheet_assessed TEXT,
  anti_fragile_score REAL,
  blended_buy_price REAL,
  local_purged_at DATETIME,
  re_added_at DATETIME
);
