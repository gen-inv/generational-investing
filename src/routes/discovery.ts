import { Hono } from 'hono'
import type { Bindings } from '../types'
import { researchAccessMiddleware, researchMachineMiddleware, isValidTicker } from '../lib/research-auth'

// Discovery page data. Mounted at /api/research/discovery (before the research routes, so it is not mistaken for a ticker).
// Reading needs a site login or the ingest token; writing is for the research machine only (ingest token).
export const routes = new Hono<{ Bindings: Bindings }>()

export const SCAN_TYPES = ['guru', 'maturing', 'event', 'setup', 'trend']
const STATUS_RE = /^[a-z][a-z_ ]{0,29}$/
const MAX = { headline: 300, details: 8000, company: 200, tier: 40, note: 500, source_key: 120, data: 8000, setupData: 16000 }

// SQLite-style "YYYY-MM-DD HH:MM:SS" is UTC; anything else must parse as a date. Always stored as ISO.
export function normalizeTime(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null
  const s = v.trim()
  const t = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s) ? s.replace(' ', 'T') + 'Z' : s)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}

const optText = (v: unknown, max: number): string | null | undefined =>
  v === undefined || v === null || v === '' ? null : typeof v === 'string' && v.length <= max ? v : undefined
const optInt = (v: unknown): number | null => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null)

routes.post('/scans', researchMachineMiddleware, async (c) => {
  const body: any = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object') return c.json({ error: 'Request body must be JSON' }, 400)
  if (!SCAN_TYPES.includes(body.scan_type)) return c.json({ error: `scan_type must be one of: ${SCAN_TYPES.join(', ')}` }, 400)
  const lastRun = body.last_run_at === undefined ? new Date().toISOString() : normalizeTime(body.last_run_at)
  if (!lastRun) return c.json({ error: 'last_run_at is not a valid date' }, 400)
  const status = optText(body.status, 40)
  const note = optText(body.note, MAX.note)
  if (status === undefined || note === undefined) return c.json({ error: 'status or note is too long' }, 400)

  await c.env.RESEARCH_DB.prepare(`
    INSERT INTO discovery_scans (scan_type, last_run_at, gurus_scanned, candidates_found, status, note, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(scan_type) DO UPDATE SET last_run_at = excluded.last_run_at, gurus_scanned = excluded.gurus_scanned,
      candidates_found = excluded.candidates_found, status = excluded.status, note = excluded.note, updated_at = CURRENT_TIMESTAMP
  `).bind(body.scan_type, lastRun, optInt(body.gurus_scanned), optInt(body.candidates_found), status ?? 'ok', note).run()
  // trade setups pile up daily and go stale: keep 45 days
  if (body.scan_type === 'setup' || body.scan_type === 'trend') {
    await c.env.RESEARCH_DB.prepare("DELETE FROM discovery_findings WHERE scan_type = ? AND found_at < ?").bind(body.scan_type, new Date(Date.now() - 45 * 86400000).toISOString()).run()
  }
  return c.json({ success: true, scan_type: body.scan_type, last_run_at: lastRun })
})

routes.post('/findings', researchMachineMiddleware, async (c) => {
  const body: any = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object') return c.json({ error: 'Request body must be JSON' }, 400)
  if (!SCAN_TYPES.includes(body.scan_type)) return c.json({ error: `scan_type must be one of: ${SCAN_TYPES.join(', ')}` }, 400)
  const ticker = typeof body.ticker === 'string' ? body.ticker.toUpperCase() : ''
  if (!isValidTicker(ticker)) return c.json({ error: 'Invalid ticker symbol' }, 400)
  if (typeof body.headline !== 'string' || !body.headline.trim() || body.headline.length > MAX.headline) {
    return c.json({ error: `headline is required (up to ${MAX.headline} characters)` }, 400)
  }
  const foundAt = body.found_at === undefined ? new Date().toISOString() : normalizeTime(body.found_at)
  if (!foundAt) return c.json({ error: 'found_at is not a valid date' }, 400)
  const company = optText(body.company_name, MAX.company)
  const tier = optText(body.tier, MAX.tier)
  const details = optText(body.details, MAX.details)
  const sourceKey = body.source_key === undefined ? `${ticker}|${foundAt.slice(0, 10)}` : optText(body.source_key, MAX.source_key)
  const status = body.status === undefined ? 'alerted' : body.status
  if (company === undefined || tier === undefined || details === undefined || !sourceKey) return c.json({ error: 'A text field is too long' }, 400)
  if (typeof status !== 'string' || !STATUS_RE.test(status)) return c.json({ error: 'status must be lowercase letters (up to 30)' }, 400)
  let dataJson: string | null = null
  if (body.data !== undefined && body.data !== null) {
    if (typeof body.data !== 'object' || Array.isArray(body.data)) return c.json({ error: 'data must be an object' }, 400)
    dataJson = JSON.stringify(body.data)
    if (dataJson.length > (body.scan_type === 'setup' || body.scan_type === 'trend' ? MAX.setupData : MAX.data)) return c.json({ error: 'data is too large' }, 400)
  }

  const db = c.env.RESEARCH_DB
  const existing = await db.prepare('SELECT id FROM discovery_findings WHERE scan_type = ? AND source_key = ?').bind(body.scan_type, sourceKey).first()
  if (existing) {
    await db.prepare(`UPDATE discovery_findings SET ticker = ?, company_name = ?, found_at = ?, tier = ?, status = ?, headline = ?, details = ?, data_json = ? WHERE id = ?`)
      .bind(ticker, company, foundAt, tier, status, body.headline.trim(), details, dataJson, existing.id).run()
    return c.json({ success: true, id: existing.id, created: false })
  }
  const result = await db.prepare(`
    INSERT INTO discovery_findings (scan_type, ticker, company_name, found_at, tier, status, headline, details, data_json, source_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(body.scan_type, ticker, company, foundAt, tier, status, body.headline.trim(), details, dataJson, sourceKey).run()
  return c.json({ success: true, id: result.meta.last_row_id, created: true }, 201)
})

routes.get('/', researchAccessMiddleware, async (c) => {
  const scanType = c.req.query('scan_type')
  if (scanType && !SCAN_TYPES.includes(scanType)) return c.json({ error: `scan_type must be one of: ${SCAN_TYPES.join(', ')}` }, 400)
  const limit = Math.min(Math.max(parseInt(c.req.query('limit') || '200', 10) || 200, 1), 500)
  const db = c.env.RESEARCH_DB
  const scans = await db.prepare('SELECT scan_type, last_run_at, gurus_scanned, candidates_found, status, note FROM discovery_scans ORDER BY scan_type').all()
  const cols = 'id, scan_type, ticker, company_name, found_at, tier, status, headline, details, data_json'
  // the limit applies per scan type, so a busy tab (trade setups) can never push another tab's findings off the list
  const one = (t: string) => db.prepare(`SELECT ${cols} FROM discovery_findings WHERE scan_type = ? ORDER BY found_at DESC, id DESC LIMIT ?`).bind(t, limit).all()
  const results = scanType ? (await one(scanType)).results : (await Promise.all(SCAN_TYPES.map(one))).flatMap((r) => r.results)
  const findings = (results as any[]).map(({ data_json, ...rest }) => {
    let data = null
    try { data = data_json ? JSON.parse(data_json) : null } catch { data = null }
    return { ...rest, data }
  })
  return c.json({ scans: scans.results, findings })
})

// The tickers on Rob's Company Roster (user 1), for the trade-setup scan on the research machine. Ingest token only: a site login is not enough.
routes.get('/roster', researchMachineMiddleware, async (c) => {
  const rows = await c.env.DB.prepare('SELECT ticker FROM companies WHERE user_id = ? ORDER BY ticker ASC').bind(1).all()
  const tickers = [...new Set(((rows.results || []) as any[]).map((r) => String(r.ticker || '').trim().toUpperCase()).filter(isValidTicker))].sort()
  return c.json({ tickers })
})

// The tickers Rob (user 1) holds right now: open stock positions and the underlyings of open option trades, with company names
// (13F filings list names, not tickers). Read by the research machine's guru-holdings alert. Ingest token only: a site login is not enough.
routes.get('/holdings', researchMachineMiddleware, async (c) => {
  const db = c.env.DB
  const kinds = new Map<string, Set<string>>()
  const add = (rows: any[], kind: string) => {
    for (const r of rows || []) {
      const t = String(r.ticker || '').trim().toUpperCase()
      if (!isValidTicker(t)) continue
      if (!kinds.has(t)) kinds.set(t, new Set())
      kinds.get(t)!.add(kind)
    }
  }
  const stocks = await db.prepare('SELECT DISTINCT ticker FROM stock_holdings WHERE user_id = ? AND is_open = 1 AND total_shares > 0').bind(1).all()
  const options = await db.prepare('SELECT DISTINCT ticker FROM option_trades WHERE user_id = ? AND is_open = 1').bind(1).all()
  add(stocks.results as any[], 'stock')
  add(options.results as any[], 'option')
  const names = new Map<string, string>()
  try {
    const rows = await db.prepare('SELECT ticker, company_name FROM companies WHERE user_id = ?').bind(1).all()
    for (const r of (rows.results || []) as any[]) {
      const t = String(r.ticker || '').trim().toUpperCase()
      if (t && r.company_name) names.set(t, String(r.company_name))
    }
  } catch {
    // names are a convenience: the holdings still go out without them
  }
  const holdings = [...kinds.keys()].sort().map((t) => ({ ticker: t, name: names.get(t) ?? null, kinds: [...kinds.get(t)!].sort() }))
  return c.json({ holdings })
})

// The ETFs the trade-setup scan covers besides the roster. Rob edits them on the Discovery page; the research machine reads them before every scan.
// Reading: a site login or the ingest token. Changing: Rob's own site login only (the ingest token is not enough).
const MAX_ETFS = 200
async function readEtfs(db: any): Promise<string[]> {
  const r = await db.prepare('SELECT ticker FROM setup_etfs ORDER BY ticker ASC').all()
  return ((r.results || []) as any[]).map((x) => String(x.ticker))
}

routes.get('/etfs', researchAccessMiddleware, async (c) => {
  return c.json({ tickers: await readEtfs(c.env.RESEARCH_DB) })
})

routes.put('/etfs', researchAccessMiddleware, async (c) => {
  if ((c as any).get('userId') !== 1) return c.json({ error: 'Only the account owner can change the ETF list' }, 403)
  const body: any = await c.req.json().catch(() => null)
  if (!body || !Array.isArray(body.tickers)) return c.json({ error: 'tickers must be a list' }, 400)
  const bad: string[] = []
  const tickers: string[] = []
  for (const raw of body.tickers) {
    const t = typeof raw === 'string' ? raw.trim().toUpperCase() : ''
    if (!isValidTicker(t)) { bad.push(String(raw).slice(0, 20)); continue }
    if (!tickers.includes(t)) tickers.push(t)
  }
  if (bad.length) return c.json({ error: 'Not a valid ticker: ' + bad.slice(0, 5).join(', ') }, 400)
  if (tickers.length > MAX_ETFS) return c.json({ error: 'The list can hold up to ' + MAX_ETFS + ' ETFs' }, 400)
  tickers.sort()
  const db = c.env.RESEARCH_DB
  // one batch = one transaction: the list is replaced whole or not at all
  await db.batch([db.prepare('DELETE FROM setup_etfs'), ...tickers.map((t) => db.prepare('INSERT INTO setup_etfs (ticker) VALUES (?)').bind(t))])
  return c.json({ tickers })
})

// Called when a company is added to the roster (by the website or by Kendry): marks any open discovery finding for that ticker "added".
// Never throws -- a Discovery hiccup must not break adding a company.
export async function markDiscoveryAdded(env: any, ticker: string): Promise<void> {
  try {
    await env.RESEARCH_DB.prepare(
      "UPDATE discovery_findings SET status = 'added' WHERE ticker = ? AND status IN ('alerted', 'potential_override')"
    ).bind(String(ticker).toUpperCase()).run()
  } catch {
    // ignore
  }
}
