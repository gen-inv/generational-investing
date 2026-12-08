import { Hono } from 'hono'
import { addCompanyToRoster } from '../lib/add-company'
import { deleteCompanySafely } from '../lib/company-delete'
import { purgeResearch, hasResearch } from '../lib/research-purge'
import { refreshCompanyData, safeEqual } from '../lib/refresh-company-data'
import { listPeTickers, storePeResults } from '../lib/pe-store'
import { addEtfToRoster, refreshEtfData } from '../lib/etf-data'
import { refreshRateBeta, BETA_NIGHTLY_BATCH } from '../lib/rate-sensitivity'
import { pickEarningsDate } from '../lib/earnings-date'
import { markDiscoveryAdded } from './discovery'
import { authMiddleware } from '../lib/auth'
import { scheduled } from '../scheduled'
import type { Bindings } from '../types'

export const routes = new Hono<{ Bindings: Bindings }>()

// ============================================================================
// COMPANY ROUTES
// ============================================================================

routes.get('/api/companies', authMiddleware, async (c) => {
  const userId = c.get('userId')
  
  const companies = await c.env.DB.prepare(`
    SELECT * FROM companies WHERE user_id = ? ORDER BY CASE WHEN kind = 'etf' THEN 1 ELSE 0 END, ticker ASC
  `).bind(userId).all()
  
  return c.json({ companies: companies.results })
})

routes.get('/api/companies/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const companyId = c.req.param('id')
  
  const company = await c.env.DB.prepare(`
    SELECT * FROM companies WHERE id = ? AND user_id = ?
  `).bind(companyId, userId).first()
  
  if (!company) {
    return c.json({ error: 'Company not found' }, 404)
  }
  
  return c.json({ company })
})

routes.post('/api/companies', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const data = await c.req.json()
  
  // Validate required fields
  if (!data.ticker) {
    return c.json({ error: 'Ticker is required' }, 400)
  }
  
  const ticker = data.ticker.toUpperCase()
  
    const result = await addCompanyToRoster(c.env, userId, ticker, { confirmReResearch: data.confirm_re_research === true })
  if (result && result.success) await markDiscoveryAdded(c.env, ticker)
  return c.json(result.success ? result : { error: result.error, code: (result as any).code, ticker: (result as any).ticker }, result.status)
})

routes.post('/api/etfs', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const data: any = await c.req.json().catch(() => null)
  if (!data || !data.ticker) return c.json({ error: 'Ticker is required' }, 400)
  // An ETF is checked (it must be an ETF or an index, and average more than 500,000 shares a day) and saved with kind = 'etf'.
  // It never starts research and never touches the Discovery "added" flags.
  const result: any = await addEtfToRoster(c.env, userId, String(data.ticker))
  return c.json(result.success ? result : { error: result.error }, result.status)
})

routes.put('/api/companies/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const companyId = c.req.param('id')
  const data = await c.req.json()
  
  // Build dynamic UPDATE query only for provided fields
  const updates: string[] = []
  const values: any[] = []
  
  if (data.ticker !== undefined) {
    updates.push('ticker = ?')
    values.push(data.ticker)
  }
  if (data.company_name !== undefined) {
    updates.push('company_name = ?')
    values.push(data.company_name)
  }
  if (data.market_cap !== undefined) {
    updates.push('market_cap = ?')
    values.push(data.market_cap)
  }
  if (data.exchange !== undefined) {
    updates.push('exchange = ?')
    values.push(data.exchange)
  }
  if (data.sector !== undefined) {
    updates.push('sector = ?')
    values.push(data.sector)
  }
  if (data.industry !== undefined) {
    updates.push('industry = ?')
    values.push(data.industry)
  }
  if (data.buy_price !== undefined) {
    updates.push('buy_price = ?')
    values.push(data.buy_price)
  }
  if (data.next_earnings_date !== undefined) {
    updates.push('next_earnings_date = ?')
    values.push(data.next_earnings_date)
  }
  
  updates.push('updated_at = CURRENT_TIMESTAMP')
  values.push(companyId, userId)
  
  const query = `UPDATE companies SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`
  await c.env.DB.prepare(query).bind(...values).run()
  
  return c.json({ success: true })
})

// Nightly refresh of Market Cap and Next Earnings Date (called by the GitHub Action "Refresh company data")
routes.post('/api/cron/refresh-company-data', async (c) => {
  const env: any = c.env
  const given = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (!env.COMPANY_REFRESH_SECRET || !safeEqual(given, env.COMPANY_REFRESH_SECRET)) {
    return c.json({ error: 'Unauthorized' }, 401)
  }
  let etfTickers: string[] = []
  try {
    const etfs = await env.DB.prepare("SELECT ticker FROM companies WHERE kind = 'etf'").all()
    etfTickers = (etfs.results || []).map((r: any) => r.ticker)
  } catch (e) {
    // the ETF list is a convenience: if it cannot be read the refresh still runs
  }
  const summary = await refreshCompanyData({ db: env.DB, fetchFn: fetch, rapidApiKey: env.RAPIDAPI_KEY || null, etfTickers })
  // the ETFs get their average daily volume refreshed in the same nightly run (10 at a time); it never breaks the company refresh
  try { await refreshEtfData({ db: env.DB, fetchFn: fetch }) } catch (e) { console.error('ETF volume refresh failed:', e) }
  // the rate-sensitivity betas fill in a few stocks per night (Yahoo prices only, no API key); it never breaks the company refresh
  try { await refreshRateBeta({ db: env.DB, fetchFn: fetch, batchSize: BETA_NIGHTLY_BATCH }) } catch (e) { console.error('Rate beta refresh failed:', e) }
  return c.json(summary)
})

// 10-year P/E ranges (a "how the market sees it" view): the weekly GitHub Action "Refresh P/E history" gets the roster list here
// and posts its results back. Both routes use the same Bearer secret as the nightly refresh.
const peCronAuth = (c: any): boolean => {
  const given = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '')
  return !!(c.env as any).COMPANY_REFRESH_SECRET && safeEqual(given, (c.env as any).COMPANY_REFRESH_SECRET)
}
routes.get('/api/cron/pe-history/companies', async (c) => {
  if (!peCronAuth(c)) return c.json({ error: 'Unauthorized' }, 401)
  const env: any = c.env
  let etfTickers: string[] = []
  try {
    const etfs = await env.DB.prepare("SELECT ticker FROM companies WHERE kind = 'etf'").all()
    etfTickers = (etfs.results || []).map((r: any) => r.ticker)
  } catch (e) {
    // the ETF list is a convenience: without it funds are still filtered by sector, exchange and the skip list
  }
  return c.json({ tickers: await listPeTickers(env.DB, etfTickers) })
})
routes.post('/api/cron/pe-history', async (c) => {
  if (!peCronAuth(c)) return c.json({ error: 'Unauthorized' }, 401)
  let body: any
  try { body = await c.req.json() } catch (e) { return c.json({ error: 'Invalid JSON' }, 400) }
  return c.json(await storePeResults((c.env as any).DB, Array.isArray(body && body.results) ? body.results : []))
})

// Fetch earnings date for a company
routes.post('/api/companies/:id/fetch-earnings', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const companyId = c.req.param('id')
  const { DB } = c.env
  
  try {
    // Get company ticker and current earnings date
    const company = await DB.prepare(`
      SELECT ticker, next_earnings_date FROM companies WHERE id = ? AND user_id = ?
    `).bind(companyId, userId).first()
    
    if (!company) {
      return c.json({ error: 'Company not found' }, 404)
    }
    
    const ticker = company.ticker
    const currentEarningsDate = company.next_earnings_date
    
    // Check if test environment
    const isTestEnv = c.env.ENVIRONMENT === 'test' || process.env.NODE_ENV === 'test'
    
    if (isTestEnv) {
      console.log(`🧪 Test environment detected - using mock earnings data for ${ticker}`)
      const mockEarningsDate = '2025-04-30'
      
      // Update the company record
      await DB.prepare(`
        UPDATE companies 
        SET next_earnings_date = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?
      `).bind(mockEarningsDate, companyId, userId).run()
      
      return c.json({ 
        success: true, 
        next_earnings_date: mockEarningsDate,
        source: 'Mock (Test)',
        is_estimated: false,
        message: `✅ Earnings date updated (test mode): ${mockEarningsDate}`
      })
    }
    
    // The button always asks the provider again: a date in the future is not trusted, because it may be a wrong or estimated one.
    // The old date is kept if the provider has none; the answer says what changed and what the provider actually gave.
    const rapidApiKey = c.env.RAPIDAPI_KEY
    if (!rapidApiKey) return c.json({ error: 'The FinanceBird key is not configured' }, 500)
    const source = 'FinanceBird'
    const response = await fetch(`https://financebird.p.rapidapi.com/quote/${encodeURIComponent(String(ticker))}/summary`, {
      headers: { 'X-RapidAPI-Key': rapidApiKey, 'X-RapidAPI-Host': 'financebird.p.rapidapi.com' }
    })
    if (!response.ok) return c.json({ error: `FinanceBird answered HTTP ${response.status}` }, 502)
    const data: any = await response.json()
    const result = data && data.quoteResponse && data.quoteResponse.result && data.quoteResponse.result[0]
    if (!result) return c.json({ error: `FinanceBird returned no data for ${ticker}` }, 502)

    const today = new Date().toISOString().slice(0, 10)
    const pick = pickEarningsDate(result, today)
    const gave = [pick.start && 'start ' + pick.start, pick.stamp && 'stamp ' + pick.stamp, pick.end && 'end ' + pick.end].filter(Boolean).join(', ')

    if (!pick.date) {
      return c.json({
        success: true,
        next_earnings_date: currentEarningsDate || null,
        is_estimated: false,
        source,
        message: 'No upcoming earnings date from FinanceBird' + (gave ? ' (it gave: ' + gave + ')' : '') + '. The date on file was not changed.'
      })
    }

    await DB.prepare(`
      UPDATE companies
      SET next_earnings_date = ?, earnings_estimated = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ?
    `).bind(pick.date, pick.estimated ? 1 : 0, companyId, userId).run()

    const change = currentEarningsDate && currentEarningsDate !== pick.date ? `changed from ${currentEarningsDate} to ${pick.date}` : `is ${pick.date}`
    return c.json({
      success: true,
      next_earnings_date: pick.date,
      source,
      is_estimated: pick.estimated,
      message: `Earnings date ${change}${pick.estimated ? ' (ESTIMATED: the company has not confirmed a day yet)' : ''}. FinanceBird gave: ${gave}.`
    })
  } catch (error) {
    console.error('Error in fetch-earnings endpoint:', error)
    return c.json({ error: 'Internal server error' }, 500)
  }
})

// Used by the roster's Delete button: only Rob's account is offered "also delete all research", and only when research exists.
routes.get('/api/companies/:id/research-status', authMiddleware, async (c) => {
  const userId = c.get('userId')
  if (userId !== 1) return c.json({ can_purge: false })
  const company: any = await c.env.DB.prepare(`SELECT ticker FROM companies WHERE id = ? AND user_id = ?`).bind(c.req.param('id'), userId).first()
  if (!company) return c.json({ can_purge: false })
  return c.json({ can_purge: await hasResearch(c.env, String(company.ticker)), ticker: company.ticker })
})

routes.delete('/api/companies/:id', authMiddleware, async (c) => {
  const userId = c.get('userId')
  const companyId = c.req.param('id')
  
  // Never a bare DELETE: stock_holdings cascades from companies, which would erase positions, sells and dividends
  // Rob's account only: ?purge_research=1 also deletes all research on the ticker (research is global, rosters are not touched)
  const wantPurge = c.req.query('purge_research') === '1' && userId === 1
  const before: any = wantPurge
    ? await c.env.DB.prepare(`SELECT ticker FROM companies WHERE id = ? AND user_id = ?`).bind(companyId, userId).first()
    : null
  const result = await deleteCompanySafely(c.env.DB, userId, companyId)
  if (!result.ok) return c.json({ error: result.error, open_positions: result.openPositions ?? 0, open_option_trades: result.openOptionTrades ?? 0 }, result.status)
  let researchPurged = false
  if (wantPurge && before && before.ticker) {
    try {
      researchPurged = (await purgeResearch(c.env, String(before.ticker))).purged
    } catch (e) {
      console.error('Research purge failed (the company itself was removed):', e)
    }
  }
  return c.json({ success: true, detached_closed_positions: result.detached, research_purged: researchPurged })
})
