-- Companies/ETFs: ETFs live in the companies table with kind = 'etf'.
-- kind: 'stock' (default) or 'etf'. avg_volume: average daily shares over the last 3 months (NULL for an index or before the first check).
ALTER TABLE companies ADD COLUMN kind TEXT NOT NULL DEFAULT 'stock';
ALTER TABLE companies ADD COLUMN avg_volume INTEGER;
ALTER TABLE companies ADD COLUMN avg_volume_checked_at DATETIME;

-- Rows already on the roster that are really ETFs or an index (kept as they are, so trades stay attached)
UPDATE companies SET kind = 'etf' WHERE user_id = 1 AND ticker IN ('GDX', 'NFLY', 'NVDY', 'SLV', '^SPX');

-- The rest of the Discovery ETF list (research db setup_etfs, 2026-12-06). The name is the ticker until the first nightly refresh fills in the real one.
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'BND', 'BND', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'BND');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'BSOL', 'BSOL', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'BSOL');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'DIA', 'DIA', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'DIA');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'EEM', 'EEM', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'EEM');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'EFA', 'EFA', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'EFA');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'ETHA', 'ETHA', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'ETHA');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'EWW', 'EWW', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'EWW');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'EWZ', 'EWZ', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'EWZ');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'FXI', 'FXI', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'FXI');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'GLD', 'GLD', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'GLD');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'HYG', 'HYG', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'HYG');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'IBIT', 'IBIT', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'IBIT');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'IWM', 'IWM', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'IWM');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'KRE', 'KRE', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'KRE');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'KWEB', 'KWEB', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'KWEB');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'LQD', 'LQD', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'LQD');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'OIH', 'OIH', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'OIH');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'QQQ', 'QQQ', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'QQQ');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'SCHD', 'SCHD', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'SCHD');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'SMH', 'SMH', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'SMH');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'SPY', 'SPY', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'SPY');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'TLT', 'TLT', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'TLT');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'USO', 'USO', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'USO');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XBI', 'XBI', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XBI');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLB', 'XLB', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLB');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLC', 'XLC', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLC');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLE', 'XLE', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLE');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLF', 'XLF', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLF');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLI', 'XLI', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLI');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLK', 'XLK', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLK');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLP', 'XLP', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLP');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLRE', 'XLRE', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLRE');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLU', 'XLU', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLU');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLV', 'XLV', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLV');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XLY', 'XLY', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XLY');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XOP', 'XOP', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XOP');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XRP', 'XRP', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XRP');
INSERT INTO companies (user_id, ticker, company_name, kind) SELECT 1, 'XRT', 'XRT', 'etf' WHERE NOT EXISTS (SELECT 1 FROM companies WHERE user_id = 1 AND ticker = 'XRT');
