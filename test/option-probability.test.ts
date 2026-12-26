import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, vi } from 'vitest'
import schema from './schema'
import app from '../src/index'

const DB = () => (env as any).DB
const SECRET = 'cron-secret-for-tests'
let token = '', otherToken = '', accountId = 0
let putId = 0, spreadId = 0, ironId = 0, otherId = 0, ccId = 0

const call = (path: string, method = 'GET', body?: any, auth = token) =>
  app.fetch(new Request('http://x' + path, {
    method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + auth },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), { ...(env as any), COMPANY_REFRESH_SECRET: SECRET } as any)
const cron = (path: string, method = 'GET', body?: any) => call(path, method, body, SECRET)

const MIGRATION = `CREATE TABLE IF NOT EXISTS option_snapshots (
  option_trade_id INTEGER NOT NULL, snap_date TEXT NOT NULL, user_id INTEGER NOT NULL, ticker TEXT NOT NULL,
  stock_close REAL, short_close REAL, long_close REAL, short_iv REAL, short_delta REAL, long_iv REAL, long_delta REAL, dte INTEGER, short2_close REAL, long2_close REAL, short2_iv REAL, short2_delta REAL, long2_iv REAL, long2_delta REAL, error TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (option_trade_id, snap_date))`
const today = () => new Date().toISOString().slice(0, 10)
const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
const ago = (n: number) => inDays(-n)

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')
    ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })
    : new Response('{}', { status: 500 }))
  const stmts = schema.split(/;\s*\n/).map(s => s.trim()).filter(s => s && !/^PRAGMA/i.test(s) && !/sqlite_sequence/i.test(s))
  for (const s of stmts) await DB().prepare(s).run()
  await DB().prepare(MIGRATION).run()
  const reg = async (email: string) => ((await (await app.fetch(new Request('http://x/api/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'pw', name: 'T' }),
  }), env as any)).json()) as any).token
  token = await reg('op@t.com'); otherToken = await reg('op2@t.com')
  accountId = (await DB().prepare("INSERT INTO accounts (user_id, account_name, account_type) VALUES (1, 'Questrade RRSP', 'RRSP')").run()).meta.last_row_id
  await DB().prepare("INSERT INTO companies (user_id, ticker, company_name, next_earnings_date) VALUES (1, 'OPT', 'Opt Test', ?)").bind(inDays(10)).run()
  const trade = async (user: number, ticker: string, strategy: string, k: number, k2: number | null, prem: number, prem2: number | null, exp: string) =>
    (await DB().prepare('INSERT INTO option_trades (user_id, ticker, strategy_type, strike_price, strike_price_2, premium, premium_2, quantity, expiration_date, account_type, trade_date, is_open, account_id, commission) VALUES (?, ?, ?, ?, ?, ?, ?, 2, ?, ?, ?, 1, ?, 2)')
      .bind(user, ticker, strategy, k, k2, prem, prem2, exp, 'RRSP', ago(10), accountId).run()).meta.last_row_id
  putId = await trade(1, 'OPT', 'SELLING_PUT', 95, null, 1.5, null, inDays(30))
  spreadId = await trade(1, 'OPT', 'CREDIT_SPREAD', 95, 90, 2.5, 1.2, inDays(30))
  ironId = await trade(1, 'OPT', 'IRON_CONDOR', 95, 90, 1, 1, inDays(30))
  otherId = await trade(2, 'ZZZ', 'SELLING_PUT', 50, null, 1, null, inDays(30))
  ccId = await trade(1, 'WHL', 'COVERED_CALL', 100, null, 1, null, inDays(30))
  await DB().prepare("INSERT INTO stock_holdings (user_id, ticker, account_id, total_shares, average_price, is_open, opened_date, strategy_type) VALUES (1, 'WHL', ?, 200, 92, 1, ?, 'WHEEL')").bind(accountId, ago(40)).run()
  // the same ticker held in another account as Stockpiling at a much higher cost: the call must be judged against its own account's lot
  await DB().prepare("INSERT INTO stock_holdings (user_id, ticker, account_id, total_shares, average_price, is_open, opened_date, strategy_type) VALUES (1, 'WHL', ?, 500, 150, 1, ?, 'STOCKPILING')").bind((await DB().prepare("INSERT INTO accounts (user_id, account_name, account_type) VALUES (1, 'Other TFSA', 'TFSA')").run()).meta.last_row_id, ago(40)).run()
  // closed history for user 1: six losing puts so "your history" is used
  for (const pl of [100, -200, -300, -100, -100, -250, -150]) {
    await DB().prepare("INSERT INTO option_trades (user_id, ticker, strategy_type, strike_price, premium, quantity, expiration_date, account_type, trade_date, is_open, profit_loss) VALUES (1, 'OLD', 'SELLING_PUT', 40, 1, 1, ?, 'RRSP', ?, 0, ?)").bind(ago(60), ago(90), pl).run()
  }
})

const bars = (c: number, d = ago(1)) => [{ d, c }]
const goodPost = () => ({ items: [
  { id: putId, stock: bars(100), short: bars(1.2) },
  { id: spreadId, stock: bars(100), short: bars(2.5), long: bars(1.2) },
  { id: otherId, stock: bars(50), short: bars(1) },
  { id: ccId, stock: bars(104), short: bars(6) },        // another user's trade is still priced by the job (it is cron, all users)
] })

describe('cron routes', () => {
  it('need the secret', async () => {
    expect((await call('/api/cron/option-snapshots/positions', 'GET', undefined, 'wrong')).status).toBe(401)
    expect((await call('/api/cron/option-snapshots', 'POST', { items: [] }, 'wrong')).status).toBe(401)
    expect((await app.fetch(new Request('http://x/api/cron/option-snapshots/positions'), env as any)).status).toBe(401)
  })
  it('positions lists every covered open trade of every user with its contract tickers', async () => {
    const res = await cron('/api/cron/option-snapshots/positions')
    expect(res.status).toBe(200)
    const out: any = await res.json()
    const ids = out.positions.map((p: any) => p.id)
    expect(ids).toEqual(expect.arrayContaining([putId, spreadId, otherId])); expect(ids).not.toContain(ironId)
    const sp = out.positions.find((p: any) => p.id === spreadId)
    expect(sp.legs.map((l: any) => l.role)).toEqual(['short', 'long'])
    expect(sp.legs[0].contract).toMatch(/^O:OPT\d{6}P00095000$/); expect(sp.legs[1].contract).toMatch(/P00090000$/)
    expect(out.tickers).toEqual(expect.arrayContaining(['OPT', 'ZZZ']))
  })
  it('saves the numbers it works out, one row per trade per day, and re-posting updates instead of duplicating', async () => {
    const first: any = await (await cron('/api/cron/option-snapshots', 'POST', goodPost())).json()
    expect(first).toMatchObject({ stored: 4, errors: 0 })
    await cron('/api/cron/option-snapshots', 'POST', goodPost())
    const rows: any = await DB().prepare('SELECT * FROM option_snapshots WHERE option_trade_id = ?').bind(putId).all()
    expect(rows.results.length).toBe(1)
    expect(rows.results[0].short_delta).toBeGreaterThan(0); expect(rows.results[0].short_delta).toBeLessThan(0.5)
    expect(rows.results[0].error).toBeNull()
  })
  it('a trade with no usable prices gets an error row instead of a number', async () => {
    const out: any = await (await cron('/api/cron/option-snapshots', 'POST', { items: [{ id: ironId, stock: bars(100), short: bars(1) }, { id: spreadId, stock: bars(100), short: bars(2.5), long: [] }] })).json()
    expect(out.errors).toBe(2)
    const good: any = await DB().prepare('SELECT * FROM option_snapshots WHERE option_trade_id = ? AND error IS NULL').bind(spreadId).first()
    expect(good).not.toBeNull()          // the earlier good row is still there
  })
  it('rejects bad JSON', async () => {
    const res = await app.fetch(new Request('http://x/api/cron/option-snapshots', { method: 'POST', headers: { authorization: 'Bearer ' + SECRET }, body: '{nope' }), { ...(env as any), COMPANY_REFRESH_SECRET: SECRET } as any)
    expect(res.status).toBe(400)
  })
})

describe('GET /api/reports/options-probability', () => {
  it('needs a login', async () => {
    expect((await app.fetch(new Request('http://x/api/reports/options-probability'), env as any)).status).toBe(401)
  })
  it("shows the user's own priced trades only, with the chance of profit, the spread odds, history and flags", async () => {
    const res = await call('/api/reports/options-probability')
    expect(res.status).toBe(200)
    const r: any = await res.json()
    expect(r.positions.map((p: any) => p.id).sort()).toEqual([putId, spreadId, ccId].sort())
    const p = r.positions.find((x: any) => x.id === putId)
    expect(p).toMatchObject({ priced: true, kind: 'Short put', ticker: 'OPT', contracts: 2 })
    expect(p.probProfit).toBeGreaterThan(0.5); expect(p.probProfit).toBeLessThan(1)
    expect(p.maxProfit).toBe(298)
    expect(p.expectedHistory).not.toBeNull()                 // six losers on file
    expect(p.flags.map((f: any) => f.key)).toContain('earnings')
    const s = r.positions.find((x: any) => x.id === spreadId)
    expect(s.kind).toBe('Put credit spread');
    expect(s.probProfit + s.probBetween + s.probMax).toBeCloseTo(1, 6)
    expect(s.maxProfit).toBe(258); expect(s.worstCase).toBe(-742)
    expect(r.skipped.map((x: any) => x.id)).toEqual([ironId])
    expect(r.history.PUT.losers).toBe(6)
    expect(r.snapshotDate).toBe(ago(1))
  })
  it('a covered call is judged against the cost of the shares in the same account', async () => {
    const r: any = await (await call('/api/reports/options-probability')).json()
    const p = r.positions.find((x: any) => x.id === ccId)
    expect(p).toMatchObject({ kind: 'Covered call', calledAway: true, coveredBasis: 92, intent: 'WHEEL', assignmentWins: true, probProfit: 1 })
    expect(p.worstCase).toBe(Math.round(((100 - 92 + 1) * 200 - 2) * 100) / 100)     // 1.00 premium, 2 contracts, 2 commission
    expect(p.expectedHistory).toBeNull()
    expect(p.flags.map((f: any) => f.key)).toContain('assign')
  })
  it('the cost of the shares is premium-adjusted, as on Reports > Positions', async () => {
    // 200 shares at 100 less 800 of dividends and option premiums = 96 a share (created here so the other tests' trade lists stay as they are)
    const adjCcId = (await DB().prepare('INSERT INTO option_trades (user_id, ticker, strategy_type, strike_price, premium, quantity, expiration_date, account_type, trade_date, is_open, account_id, commission) VALUES (1, ?, ?, 110, 1, 2, ?, ?, ?, 1, ?, 2)')
      .bind('ADJ', 'COVERED_CALL', inDays(30), 'RRSP', ago(10), accountId).run()).meta.last_row_id
    const adjHolding = (await DB().prepare("INSERT INTO stock_holdings (user_id, ticker, account_id, total_shares, average_price, is_open, opened_date, strategy_type) VALUES (1, 'ADJ', ?, 200, 100, 1, ?, 'WHEEL')").bind(accountId, ago(40)).run()).meta.last_row_id
    await DB().prepare("INSERT INTO cost_basis_adjustments (user_id, holding_id, adjustment_type, amount, adjustment_date) VALUES (1, ?, 'DIVIDEND', 300, ?)").bind(adjHolding, ago(20)).run()
    await DB().prepare("INSERT INTO cost_basis_adjustments (user_id, holding_id, adjustment_type, amount, adjustment_date) VALUES (1, ?, 'COVERED_CALL', 500, ?)").bind(adjHolding, ago(15)).run()
    await cron('/api/cron/option-snapshots', 'POST', { items: [{ id: adjCcId, stock: bars(104), short: bars(2.5) }] })
    const r: any = await (await call('/api/reports/options-probability')).json()
    const p = r.positions.find((x: any) => x.id === adjCcId)
    expect(p).toMatchObject({ calledAway: true, coveredBasis: 96, averagePrice: 100 })
    await DB().prepare('UPDATE option_trades SET is_open = 0 WHERE id = ?').bind(adjCcId).run()
  })
  it('an iron condor is priced on all four legs and shown as one row', async () => {
    const c = (await DB().prepare('INSERT INTO option_trades (user_id, ticker, strategy_type, strike_price, strike_price_2, strike_price_3, strike_price_4, premium, premium_2, premium_3, premium_4, quantity, expiration_date, account_type, trade_date, is_open, account_id, commission) VALUES (1, ?, ?, 89.5, 91.5, 81, 79, 0.75, 0.44, 0.97, 0.58, 10, ?, ?, ?, 1, ?, 0)')
      .bind('XRT', 'IRON_CONDOR', inDays(30), 'RRSP', ago(5), accountId).run()).meta.last_row_id
    const list: any = await (await cron('/api/cron/option-snapshots/positions')).json()
    expect(list.positions.find((p: any) => p.id === c).legs.map((l: any) => l.role)).toEqual(['short', 'long', 'short2', 'long2'])
    const out: any = await (await cron('/api/cron/option-snapshots', 'POST', { items: [{ id: c, stock: bars(85), short: bars(0.5), long: bars(0.2), short2: bars(0.6), long2: bars(0.3) }] })).json()
    expect(out).toMatchObject({ stored: 1, errors: 0 })
    const r: any = await (await call('/api/reports/options-probability')).json()
    const p = r.positions.find((x: any) => x.id === c)
    expect(p).toMatchObject({ priced: true, kind: 'Iron condor', condor: true, strikesText: 'put 81/79, call 89.5/91.5' })
    expect(p.maxProfit).toBe(700); expect(p.worstCase).toBe(-1300)
    expect(p.probProfit + p.probBetween + p.probMax).toBeCloseTo(1, 6)
    await DB().prepare('UPDATE option_trades SET is_open = 0 WHERE id = ?').bind(c).run()
  })
  it('does not show another user\'s trades', async () => {
    const r: any = await (await call('/api/reports/options-probability', 'GET', undefined, otherToken)).json()
    expect(r.positions.map((p: any) => p.id)).toEqual([otherId])
  })
  it('?px= re-works one trade at the price given, and saves nothing', async () => {
    const before: any = await DB().prepare('SELECT COUNT(*) n FROM option_snapshots').first()
    const base: any = await (await call('/api/reports/options-probability')).json()
    const r: any = await (await call('/api/reports/options-probability?px=' + encodeURIComponent(putId + ':92'))).json()
    const p = r.positions.find((x: any) => x.id === putId)
    expect(p.source).toBe('price-now'); expect(p.stock).toBe(92); expect(p.plEstimated).toBe(true)
    expect(p.probProfit).toBeLessThan(base.positions.find((x: any) => x.id === putId).probProfit)
    expect(p.flags.map((f: any) => f.key)).toContain('itm')
    const after: any = await DB().prepare('SELECT COUNT(*) n FROM option_snapshots').first()
    expect(after.n).toBe(before.n)
  })
})
