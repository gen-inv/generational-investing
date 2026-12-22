-- Pitch Deck. One row per ticker: the request and, once the research server has built it, the finished deck (narrative + numbers) as JSON.
-- status: requested (waiting for the research server) -> generating (claimed) -> ready | failed. A rebuild keeps the previous deck until the new one is ready.
CREATE TABLE IF NOT EXISTS pitch_decks (
  ticker TEXT PRIMARY KEY,
  status TEXT NOT NULL,
  requested_at TEXT,
  claimed_at TEXT,
  generated_at TEXT,
  deck TEXT,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_pitch_decks_status ON pitch_decks (status, requested_at);
