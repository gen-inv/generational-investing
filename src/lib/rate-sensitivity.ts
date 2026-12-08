// Interest-rate sensitivity report for the Company Roster.
// Three views are combined: (A) a fixed sector grade (my judgment, shown as such), (B) a balance-sheet score from the research data
// that exists, (C) a measured rate beta: the stock's daily moves regressed on SPY and on daily changes in the 10-year yield (^TNX).
// Scores run from -10 (hurt most by rising rates) to +10 (helped). Nothing here predicts a price; it shows how exposed things are.

export const BETA_MIN_OBS = 120
export const BETA_RECHECK_DAYS = 6
export const BETA_MANUAL_BATCH = 10
export const BETA_NIGHTLY_BATCH = 6

// ---------- A. sector grade (fixed judgment) ----------
const INDUSTRY_GRADES: Record<string, number> = {
  'Residential Construction': -7,
  'Software - Application': -6, 'Software - Infrastructure': -6,
  'Semiconductors': -5, 'Semiconductor Equipment & Materials': -5,
  'Internet Content & Information': -4,
  'Computer Hardware': -3, 'Consumer Electronics': -3, 'Information Technology Services': -3,
  'Entertainment': -3, 'Specialty Retail': -3, 'Trucking': -3,
  'Restaurants': -2, 'Beverages - Non-Alcoholic': -2, 'Grocery Stores': -2,
  'Asset Management': -2, 'Credit Services': -2, 'Drug Manufacturers - General': -2,
  'Discount Stores': -1, 'Financial Data & Stock Exchanges': -1, 'Healthcare Plans': -1, 'Aerospace & Defense': -1,
  'Oil & Gas E&P': 0,
  'Banks - Regional': 3, 'Banks - Diversified': 3,
}
const SECTOR_FALLBACK: Record<string, number> = {
  'Real Estate': -8, 'Utilities': -6, 'Technology': -4, 'Communication Services': -3, 'Consumer Cyclical': -3,
  'Consumer Defensive': -2, 'Healthcare': -2, 'Industrials': -2, 'Financial Services': -1, 'Basic Materials': -1, 'Energy': 0,
}
export function gradeSector(sector: string | null, industry: string | null): { score: number | null; basis: string } {
  if (industry && industry in INDUSTRY_GRADES) return { score: INDUSTRY_GRADES[industry], basis: industry }
  if (sector && sector in SECTOR_FALLBACK) return { score: SECTOR_FALLBACK[sector], basis: (sector || '') + ' (sector default)' }
  return { score: null, basis: 'sector unknown' }
}

// ---------- B. balance-sheet score ----------
export interface BalanceInput { debtFcfYears: number | null; totalDebt: number | null; equity: number | null; pe: number | null; price: number | null; divTtm: number | null }
export interface Part { label: string; value: string; score: number }
const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))

export function balanceScore(i: BalanceInput): { score: number | null; parts: Part[] } {
  const parts: Part[] = []
  const y = num(i.debtFcfYears)
  if (y !== null && y >= 0) parts.push({ label: 'Debt / free cash flow', value: y.toFixed(1) + ' yrs', score: y <= 2 ? 0 : y <= 4 ? -2 : y <= 7 ? -4 : y <= 10 ? -6 : -8 })
  const debt = num(i.totalDebt), eq = num(i.equity)
  if (debt !== null && eq !== null) {
    if (debt <= 0) parts.push({ label: 'Debt / equity', value: 'no debt', score: 0 })
    else if (eq <= 0) parts.push({ label: 'Debt / equity', value: 'negative equity', score: -8 })
    else { const r = debt / eq; parts.push({ label: 'Debt / equity', value: r.toFixed(2), score: r < 0.3 ? 0 : r < 0.7 ? -2 : r < 1.5 ? -4 : -6 }) }
  }
  const pe = num(i.pe)
  if (pe !== null && pe > 0) parts.push({ label: 'P/E (long-duration proxy)', value: pe.toFixed(1), score: pe <= 15 ? 0 : pe <= 25 ? -2 : pe <= 40 ? -4 : -6 })
  const div = num(i.divTtm), px = num(i.price)
  if (div !== null && px !== null && px > 0 && div > 0) {
    const yl = (div / px) * 100
    if (yl >= 2.5) parts.push({ label: 'Dividend yield (bond proxy)', value: yl.toFixed(1) + '%', score: yl >= 6 ? -4 : yl >= 4 ? -3 : -2 })
  }
  if (!parts.length) return { score: null, parts }
  return { score: Math.round((parts.reduce((a, p) => a + p.score, 0) / parts.length) * 10) / 10, parts }
}

// ---------- C. rate beta ----------
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
export interface BetaRow { rate_beta: number | null; mkt_beta: number | null; t_stat: number | null; r2: number | null; n_obs: number | null; checked_at: string | null; error: string | null }
// rate_beta is % move per +1 percentage point in the 10-year yield, so a +25 bp move is rate_beta * 0.25 percent
export const estMove25 = (rateBeta: number) => rateBeta * 0.25
export function betaScore(b: BetaRow | null | undefined): { score: number | null; weight: number } {
  if (!b || b.rate_beta === null || b.rate_beta === undefined || !Number.isFinite(Number(b.rate_beta))) return { score: null, weight: 0 }
  const t = Math.abs(Number(b.t_stat) || 0)
  return { score: clamp(Math.round(estMove25(Number(b.rate_beta)) * 5), -10, 10), weight: t >= 2 ? 2 : t >= 1 ? 1 : 0.5 }
}

// inverse of a small square matrix (Gauss-Jordan); null when singular
function invert(m: number[][]): number[][] | null {
  const n = m.length
  const a = m.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))])
  for (let c = 0; c < n; c++) {
    let p = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r
    if (Math.abs(a[p][c]) < 1e-12) return null
    ;[a[c], a[p]] = [a[p], a[c]]
    const d = a[c][c]
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c]; if (f) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j] }
  }
  return a.map((r) => r.slice(n))
}

// y = a + b1*spy + b2*dy.  Returns null when the data cannot support the fit.
export function regressRateBeta(y: number[], spy: number[], dy: number[]) {
  const n = y.length
  if (n < BETA_MIN_OBS || spy.length !== n || dy.length !== n) return null
  const X = y.map((_, i) => [1, spy[i], dy[i]])
  const k = 3
  const xtx = Array.from({ length: k }, () => Array(k).fill(0))
  const xty = Array(k).fill(0)
  for (let i = 0; i < n; i++) for (let a = 0; a < k; a++) { xty[a] += X[i][a] * y[i]; for (let b = 0; b < k; b++) xtx[a][b] += X[i][a] * X[i][b] }
  const inv = invert(xtx)
  if (!inv) return null
  const beta = inv.map((row) => row.reduce((s, v, j) => s + v * xty[j], 0))
  let rss = 0, tss = 0
  const ym = y.reduce((a, b) => a + b, 0) / n
  for (let i = 0; i < n; i++) { const f = beta[0] + beta[1] * spy[i] + beta[2] * dy[i]; rss += (y[i] - f) ** 2; tss += (y[i] - ym) ** 2 }
  const s2 = rss / (n - k)
  const se = Math.sqrt(s2 * inv[2][2])
  return { rate_beta: beta[2] * 100, mkt_beta: beta[1], t_stat: se > 0 ? beta[2] / se : 0, r2: tss > 0 ? 1 - rss / tss : 0, n_obs: n }
}

const UA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
// date -> close for one Yahoo symbol over the last year; null when unavailable (never throws)
export async function fetchCloses(fetchFn: any, symbol: string): Promise<Map<string, number> | null> {
  try {
    const resp = await fetchFn('https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol) + '?interval=1d&range=1y', { headers: UA, signal: AbortSignal.timeout(10000) })
    if (!resp.ok) return null
    const j: any = await resp.json()
    const r = j && j.chart && j.chart.result && j.chart.result[0]
    const ts: number[] = (r && r.timestamp) || []
    const cl: any[] = (r && r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || []
    const m = new Map<string, number>()
    ts.forEach((t, i) => { const c = cl[i]; if (typeof c === 'number' && Number.isFinite(c) && c > 0) m.set(new Date(t * 1000).toISOString().slice(0, 10), c) })
    return m.size ? m : null
  } catch (e) { return null }
}

// Aligns the stock with SPY and the yield on common dates, then fits. Returns { fit } or { error }.
export function fitFromCloses(stock: Map<string, number>, spy: Map<string, number>, tnx: Map<string, number>) {
  const dates = [...stock.keys()].filter((d) => spy.has(d) && tnx.has(d)).sort()
  const y: number[] = [], s: number[] = [], d: number[] = []
  for (let i = 1; i < dates.length; i++) {
    const p = dates[i - 1], q = dates[i]
    y.push(stock.get(q)! / stock.get(p)! - 1)
    s.push(spy.get(q)! / spy.get(p)! - 1)
    d.push(tnx.get(q)! - tnx.get(p)!)   // ^TNX is quoted in percent, so this is percentage points
  }
  if (y.length < BETA_MIN_OBS) return { error: 'only ' + y.length + ' overlapping trading days (need ' + BETA_MIN_OBS + ')' }
  const fit = regressRateBeta(y, s, d)
  return fit ? { fit } : { error: 'the fit could not be computed' }
}

// Measures the roster tickers checked longest ago (or never), `batchSize` at a time. Failures are stored with their reason and stamped.
export async function refreshRateBeta(deps: { db: any; fetchFn: any; batchSize?: number; userId?: number; tickers?: string[] }) {
  const { db, fetchFn } = deps
  const out = { checked: 0, ok: [] as string[], failed: [] as { ticker: string; error: string }[], remaining: 0 }
  const cutoff = new Date(Date.now() - BETA_RECHECK_DAYS * 86400000).toISOString().slice(0, 19).replace('T', ' ')
  const res = await db.prepare(
    "SELECT c.ticker AS ticker FROM companies c LEFT JOIN company_rate_beta b ON b.ticker = c.ticker " +
    "WHERE c.user_id = ? AND COALESCE(c.kind, 'stock') <> 'etf' AND c.ticker NOT LIKE '^%' AND (b.checked_at IS NULL OR b.checked_at < ?) " +
    "ORDER BY COALESCE(b.checked_at, '1970-01-01') ASC, c.ticker ASC"
  ).bind(deps.userId || 1, cutoff).all()
  let due: string[] = ((res && res.results) || []).map((r: any) => String(r.ticker))
  if (deps.tickers && deps.tickers.length) { const want = new Set(deps.tickers.map((t) => t.toUpperCase())); due = due.filter((t) => want.has(t.toUpperCase())) }
  const batch = due.slice(0, deps.batchSize || BETA_MANUAL_BATCH)
  out.remaining = due.length - batch.length
  if (!batch.length) return out
  const [spy, tnx] = await Promise.all([fetchCloses(fetchFn, 'SPY'), fetchCloses(fetchFn, '^TNX')])
  const save = (t: string, f: any, err: string | null) => db.prepare(
    'INSERT OR REPLACE INTO company_rate_beta (ticker, rate_beta, mkt_beta, t_stat, r2, n_obs, checked_at, error) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)'
  ).bind(t, f ? f.rate_beta : null, f ? f.mkt_beta : null, f ? f.t_stat : null, f ? f.r2 : null, f ? f.n_obs : null, err).run()
  for (const t of batch) {
    out.checked++
    let err: string | null = null, fit: any = null
    if (!spy || !tnx) err = 'could not read SPY or the 10-year yield from Yahoo just now'
    else {
      const closes = await fetchCloses(fetchFn, t.replace(/\./g, '-').replace(/-TO$/, '.TO').replace(/-V$/, '.V'))
      if (!closes) err = 'no price history from Yahoo'
      else { const r: any = fitFromCloses(closes, spy, tnx); if (r.error) err = r.error; else fit = r.fit }
    }
    await save(t, fit, err)
    if (err) out.failed.push({ ticker: t, error: err }); else out.ok.push(t)
  }
  return out
}

// ---------- the report ----------
export function bucketFor(score: number | null): { key: string; label: string } {
  if (score === null) return { key: 'nodata', label: 'No data' }
  if (score <= -6) return { key: 'high', label: 'High' }
  if (score <= -3) return { key: 'elevated', label: 'Elevated' }
  if (score <= -1) return { key: 'mild', label: 'Mild' }
  return { key: 'low', label: 'Low / benefit' }
}

export function combine(sector: number | null, balance: { score: number | null; parts: Part[] }, beta: { score: number | null; weight: number }): number | null {
  let w = 0, s = 0
  if (sector !== null) { w += 1; s += sector }
  if (balance.score !== null) { const bw = balance.parts.length === 1 ? 0.5 : 1; w += bw; s += balance.score * bw }
  if (beta.score !== null) { w += beta.weight; s += beta.score * beta.weight }
  return w ? Math.round((s / w) * 10) / 10 : null
}

// first query that works wins (the real column set is not known to this code, so each read has a fallback and a failure becomes a warning, not a crash)
async function rows(db: any, tries: [string, any[]][], warnings: string[], what: string): Promise<any[]> {
  let last = ''
  for (const [sql, args] of tries) {
    try { const r = await db.prepare(sql).bind(...args).all(); return (r && r.results) || [] } catch (e: any) { last = String((e && e.message) || e) }
  }
  warnings.push(what + ' could not be read (' + last.slice(0, 120) + ')')
  return []
}

export async function buildRateReport(deps: { db: any; researchDb: any; userId: number; today: string }) {
  const { db, researchDb, userId, today } = deps
  const warnings: string[] = []
  const roster = await rows(db, [["SELECT ticker, company_name, sector, industry, pe_current, next_earnings_date FROM companies WHERE user_id = ? AND COALESCE(kind, 'stock') <> 'etf' AND ticker NOT LIKE '^%' ORDER BY ticker", [userId]]], warnings, 'The roster')
  const holdRows = await rows(db, [
    ['SELECT sh.ticker AS ticker, SUM(sh.total_shares * sh.average_price) AS cost FROM stock_holdings sh JOIN accounts a ON a.id = sh.account_id WHERE a.user_id = ? AND sh.is_open = 1 GROUP BY sh.ticker', [userId]],
    ['SELECT ticker, SUM(total_shares * average_price) AS cost FROM stock_holdings WHERE is_open = 1 GROUP BY ticker', []],
  ], warnings, 'Open stock holdings')
  const optRows = await rows(db, [
    ['SELECT ticker, strategy_type, strike_price, short_strike, quantity FROM option_trades WHERE user_id = ? AND is_open = 1', [userId]],
    ['SELECT ticker, strategy_type, strike_price, short_strike, quantity FROM option_trades WHERE is_open = 1', []],
  ], warnings, 'Open option trades')
  const betaRows = await rows(db, [['SELECT ticker, rate_beta, mkt_beta, t_stat, r2, n_obs, checked_at, error FROM company_rate_beta', []]], warnings, 'Measured rate betas')

  const yearAgo = new Date(new Date(today + 'T00:00:00Z').getTime() - 365 * 86400000).toISOString().slice(0, 10)
  let fcf: any[] = [], bs: any[] = [], px: any[] = [], dv: any[] = []
  if (researchDb) {
    fcf = await rows(researchDb, [['SELECT c.symbol AS symbol, q.debt_fcf_years AS v FROM quick_five_results q JOIN companies c ON c.id = q.company_id WHERE q.assessed_date = (SELECT MAX(q2.assessed_date) FROM quick_five_results q2 WHERE q2.company_id = q.company_id)', []]], warnings, 'Debt / free cash flow')
    bs = await rows(researchDb, [['SELECT c.symbol AS symbol, b.total_debt AS debt, b.total_stockholders_equity AS equity FROM balance_sheets b JOIN companies c ON c.id = b.company_id WHERE b.date = (SELECT MAX(b2.date) FROM balance_sheets b2 WHERE b2.company_id = b.company_id)', []]], warnings, 'Balance sheets')
    px = await rows(researchDb, [['SELECT c.symbol AS symbol, v.current_price AS price FROM valuations v JOIN companies c ON c.id = v.company_id WHERE v.valuation_date = (SELECT MAX(v2.valuation_date) FROM valuations v2 WHERE v2.company_id = v.company_id)', []]], warnings, 'Prices')
    dv = await rows(researchDb, [['SELECT c.symbol AS symbol, SUM(d.dividend_amount) AS ttm FROM dividends d JOIN companies c ON c.id = d.company_id WHERE d.date >= ? GROUP BY c.symbol', [yearAgo]]], warnings, 'Dividends')
  } else warnings.push('The research database is not connected, so balance-sheet scores are unavailable')
  const by = (list: any[], key: string) => { const m = new Map<string, any>(); for (const r of list) m.set(String(r[key]).toUpperCase(), r); return m }
  const fcfM = by(fcf, 'symbol'), bsM = by(bs, 'symbol'), pxM = by(px, 'symbol'), dvM = by(dv, 'symbol'), betaM = by(betaRows, 'ticker'), holdM = by(holdRows, 'ticker')

  const opts = new Map<string, { putNotional: number; puts: number; cc: boolean; spread: boolean }>()
  for (const o of optRows) {
    const t = String(o.ticker || '').toUpperCase(); if (!t) continue
    const e = opts.get(t) || { putNotional: 0, puts: 0, cc: false, spread: false }
    const st = String(o.strategy_type || '')
    if (st === 'SELLING_PUT' || st === 'SELLING_PUT_LONG_TERM') { e.puts++; e.putNotional += (num(o.strike_price) || 0) * (num(o.quantity) || 0) * 100 }
    else if (st === 'COVERED_CALL') e.cc = true
    else if (st === 'CREDIT_SPREAD') e.spread = true
    opts.set(t, e)
  }
  const in14 = new Date(new Date(today + 'T00:00:00Z').getTime() + 14 * 86400000).toISOString().slice(0, 10)
  const totalCost = holdRows.reduce((a, r) => a + (num(r.cost) || 0), 0)

  const out = roster.map((c: any) => {
    const T = String(c.ticker).toUpperCase()
    const sec = gradeSector(c.sector, c.industry)
    const bal = balanceScore({ debtFcfYears: num((fcfM.get(T) || {}).v), totalDebt: num((bsM.get(T) || {}).debt), equity: num((bsM.get(T) || {}).equity), pe: num(c.pe_current), price: num((pxM.get(T) || {}).price), divTtm: num((dvM.get(T) || {}).ttm) })
    const b = betaM.get(T) || null
    const bs2 = betaScore(b)
    const combined = combine(sec.score, bal, bs2)
    const bucket = bucketFor(combined)
    const cost = num((holdM.get(T) || {}).cost) || 0
    const o = opts.get(T)
    const earnings = c.next_earnings_date ? String(c.next_earnings_date).slice(0, 10) : null
    return {
      ticker: c.ticker, name: c.company_name, sector: c.sector || 'Unknown', industry: c.industry || null,
      sectorScore: sec.score, sectorBasis: sec.basis, balanceScore: bal.score, balanceParts: bal.parts,
      betaScore: bs2.score, rateBeta: b && b.rate_beta !== null ? Number(b.rate_beta) : null, estMove25: b && b.rate_beta !== null ? Math.round(estMove25(Number(b.rate_beta)) * 100) / 100 : null,
      mktBeta: b && b.mkt_beta !== null ? Number(b.mkt_beta) : null, tStat: b && b.t_stat !== null ? Number(b.t_stat) : null, r2: b && b.r2 !== null ? Number(b.r2) : null, nObs: b ? b.n_obs : null,
      betaChecked: b ? b.checked_at : null, betaError: b ? b.error : null,
      combined, bucket: bucket.key, bucketLabel: bucket.label,
      cost: Math.round(cost), weightPct: totalCost > 0 ? Math.round((cost / totalCost) * 1000) / 10 : 0,
      putNotional: o ? Math.round(o.putNotional) : 0, openPuts: o ? o.puts : 0, coveredCall: !!(o && o.cc), creditSpread: !!(o && o.spread),
      earnings, earningsSoon: !!(earnings && earnings >= today && earnings <= in14 && (bucket.key === 'high' || bucket.key === 'elevated')),
    }
  })

  const held = out.filter((r) => r.cost > 0 && r.combined !== null)
  const heldCost = held.reduce((a, r) => a + r.cost, 0)
  const portfolioScore = heldCost > 0 ? Math.round((held.reduce((a, r) => a + r.cost * (r.combined as number), 0) / heldCost) * 10) / 10 : null
  const counts: Record<string, number> = { high: 0, elevated: 0, mild: 0, low: 0, nodata: 0 }
  out.forEach((r) => { counts[r.bucket]++ })
  const exposedCost = out.filter((r) => r.bucket === 'high' || r.bucket === 'elevated').reduce((a, r) => a + r.cost, 0)
  const sectors = new Map<string, { sector: string; n: number; sum: number; k: number; cost: number }>()
  out.forEach((r) => { const e = sectors.get(r.sector) || { sector: r.sector, n: 0, sum: 0, k: 0, cost: 0 }; e.n++; e.cost += r.cost; if (r.combined !== null) { e.sum += r.combined; e.k++ } sectors.set(r.sector, e) })
  const putTotal = out.reduce((a, r) => a + r.putNotional, 0)
  return {
    asOf: today, warnings,
    summary: {
      total: out.length, counts, portfolioScore, portfolioBucket: bucketFor(portfolioScore).label,
      holdingsCost: Math.round(totalCost), exposedPct: totalCost > 0 ? Math.round((exposedCost / totalCost) * 1000) / 10 : 0,
      putNotional: putTotal, putTickersExposed: out.filter((r) => r.putNotional > 0 && (r.bucket === 'high' || r.bucket === 'elevated')).map((r) => r.ticker),
      measured: out.filter((r) => r.rateBeta !== null).length, earningsSoon: out.filter((r) => r.earningsSoon).map((r) => r.ticker),
    },
    sectors: [...sectors.values()].map((s) => ({ sector: s.sector, n: s.n, score: s.k ? Math.round((s.sum / s.k) * 10) / 10 : null, cost: s.cost })).sort((a, b) => (a.score ?? 99) - (b.score ?? 99)),
    rows: out.sort((a, b) => (a.combined ?? 99) - (b.combined ?? 99)),
  }
}
