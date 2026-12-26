-- Only one active research request per ticker, counting a run that is waiting for Rob's answer.
-- Before this, a second request for a ticker that was awaiting_reply was allowed, and the answer could then
-- never be saved (the row could not go back to pending while the duplicate held the slot).
DROP INDEX IF EXISTS idx_pending_research_ticker_active;
CREATE UNIQUE INDEX idx_pending_research_ticker_active ON pending_research (ticker)
  WHERE status IN ('pending', 'in_progress', 'awaiting_reply');
