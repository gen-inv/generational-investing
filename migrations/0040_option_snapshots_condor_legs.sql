-- Iron condors: the second pair of legs (short2 / long2) gets its own closing price, volatility and delta in the nightly snapshot.
ALTER TABLE option_snapshots ADD COLUMN short2_close REAL;
ALTER TABLE option_snapshots ADD COLUMN long2_close REAL;
ALTER TABLE option_snapshots ADD COLUMN short2_iv REAL;
ALTER TABLE option_snapshots ADD COLUMN short2_delta REAL;
ALTER TABLE option_snapshots ADD COLUMN long2_iv REAL;
ALTER TABLE option_snapshots ADD COLUMN long2_delta REAL;
