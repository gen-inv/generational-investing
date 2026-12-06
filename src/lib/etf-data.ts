// ETFs on the Companies/ETFs screen: checking one before it is added, and keeping its average daily volume fresh.
// An ETF is never researched (no pending_research, no research tables); it only feeds the trade-setup scans and the trade pickers.

export const MIN_ETF_VOLUME = 500000      // average daily shares over the last 3 months; an ETF must average MORE than this
export const MIN_SESSIONS = 20            // fewer trading days than this and the average means nothing (a brand-new fund)
export const ETF_REFRESH_BATCH = 10       // ETFs refreshed per nightly run
const ETF_TICKER_RE = /^\^?[A-Z0-9][A-Z0-9.\-]{0,11}$/

// An index has no share volume: it is exempt from the volume rule
export const isIndexTicker = (t: string): boolean => /^[\^$]/.test(String(t || ''))

export interface EtfInfo { name: string | null; type: string | null; exchange: string | null; avgVolume: number | null; sessions: number }

// Reads the name, instrument type and 3-month average volume out of a Yahoo chart response (range=3mo, interval=1d)
export function parseEtfChart(json: any): EtfInfo | null {
  const r = json && json.chart && json.chart.result && json.chart.result[0]
  if (!r || !r.meta) return null
  const raw = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].volume) || []
  const vols = (raw as any[]).filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0)
  const avg = vols.length ? Math.round(vols.reduce((a: number, b: number) => a + b, 0) / vols.length) : null
  return {
    name: r.meta.longName || r.meta.shortName || null,
    type: r.meta.instrumentType ? String(r.meta.instrumentType).toUpperCase() : null,
    exchange: r.meta.exchangeName || r.meta.exchange || null,
    avgVolume: avg,
    sessions: vols.length,
  }
}

// null when Yahoo cannot be reached or does not know the ticker (never throws)
export async function fetchEtfInfo(fetchFn: any, ticker: string): Promise<EtfInfo | null> {
  try {
    const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(ticker) + '?interval=1d&range=3mo'
    const resp = await fetchFn(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }, signal: AbortSignal.timeout(10000) })
    if (!resp.ok) return null
    return parseEtfChart(await resp.json())
  } catch (e) {
    return null
  }
}

const fmt = (n: number) => n.toLocaleString('en-US')

// Is this really an ETF (or an index), and is it liquid enough? The error text is shown to Rob as is.
export function judgeEtf(ticker: string, info: EtfInfo): { ok: true } | { ok: false; error: string } {
  const type = info.type
  if (type === 'EQUITY') return { ok: false, error: `${ticker} is a stock, not an ETF. Add it from the Companies tab. Nothing was added.` }
  if (type === 'MUTUALFUND') return { ok: false, error: `${ticker} is a mutual fund, not an ETF. Nothing was added.` }
  if (type !== 'ETF' && type !== 'INDEX') {
    return { ok: false, error: `Could not confirm ${ticker} is an ETF (Yahoo reports its type as ${type || 'unknown'}). Nothing was added.` }
  }
  if (type === 'INDEX' || isIndexTicker(ticker)) return { ok: true }
  if (info.avgVolume === null || info.sessions < MIN_SESSIONS) {
    return { ok: false, error: `${ticker} has too little trading history (${info.sessions} sessions) to check its volume. Nothing was added.` }
  }
  if (info.avgVolume <= MIN_ETF_VOLUME) {
    return { ok: false, error: `${ticker} averages ${fmt(info.avgVolume)} shares a day over the last 3 months; an ETF needs more than ${fmt(MIN_ETF_VOLUME)}. Nothing was added.` }
  }
  return { ok: true }
}

// Adds an ETF to the roster (kind = 'etf') after the checks. Nothing is written unless every check passes.
export async function addEtfToRoster(env: any, userId: number, rawTicker: string, fetchFn: any = fetch) {
  const ticker = String(rawTicker || '').trim().toUpperCase()
  if (!ETF_TICKER_RE.test(ticker)) return { success: false, status: 400, error: `"${String(rawTicker || '').slice(0, 20)}" is not a valid ticker.` }

  const existing: any = await env.DB.prepare('SELECT id, kind, company_name FROM companies WHERE ticker = ? AND user_id = ?').bind(ticker, userId).first()
  if (existing) {
    return {
      success: false, status: 409,
      error: existing.kind === 'etf' ? `${ticker} is already on your ETFs list.` : `${existing.company_name || ticker} is already on your Companies list.`,
    }
  }

  const info = await fetchEtfInfo(fetchFn, ticker)
  if (!info) return { success: false, status: 502, error: `Could not check ${ticker} with Yahoo just now (unknown ticker or no answer). Nothing was added; try again in a minute.` }
  const verdict = judgeEtf(ticker, info)
  if (!verdict.ok) return { success: false, status: 422, error: verdict.error }

  const isIndex = info.type === 'INDEX' || isIndexTicker(ticker)
  const name = info.name || ticker
  const result = await env.DB.prepare(
    'INSERT INTO companies (user_id, ticker, company_name, exchange, kind, avg_volume, avg_volume_checked_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)'
  ).bind(userId, ticker, name, info.exchange, 'etf', isIndex ? null : info.avgVolume).run()
  return { success: true, status: 201, id: result.meta.last_row_id, ticker, company_name: name, avg_volume: isIndex ? null : info.avgVolume }
}

// Nightly: the ETFs checked longest ago (or never) get a fresh average volume. A placeholder name (the ticker) is replaced by the real one.
// A failed lookup still stamps the check date, so one bad ticker cannot hold up the rest; the screen then says "volume unavailable".
export async function refreshEtfData(deps: { db: any; fetchFn: any; batchSize?: number }) {
  const { db, fetchFn } = deps
  const summary = { checked: 0, updated: [] as string[], failed: [] as string[] }
  const res = await db.prepare(
    "SELECT id, ticker FROM companies WHERE kind = 'etf' ORDER BY COALESCE(avg_volume_checked_at, '1970-01-01') ASC, ticker ASC LIMIT ?"
  ).bind(deps.batchSize || ETF_REFRESH_BATCH).all()
  for (const r of ((res && res.results) || []) as any[]) {
    summary.checked++
    const info = await fetchEtfInfo(fetchFn, r.ticker)
    if (!info) {
      await db.prepare('UPDATE companies SET avg_volume_checked_at = CURRENT_TIMESTAMP WHERE id = ?').bind(r.id).run()
      summary.failed.push(r.ticker)
      continue
    }
    const isIndex = info.type === 'INDEX' || isIndexTicker(r.ticker)
    await db.prepare(
      'UPDATE companies SET avg_volume = ?, avg_volume_checked_at = CURRENT_TIMESTAMP, ' +
      'company_name = CASE WHEN company_name = ticker AND ? IS NOT NULL THEN ? ELSE company_name END, exchange = COALESCE(exchange, ?) WHERE id = ?'
    ).bind(isIndex ? null : info.avgVolume, info.name, info.name, info.exchange, r.id).run()
    summary.updated.push(r.ticker)
  }
  return summary
}
