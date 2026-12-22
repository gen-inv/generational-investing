import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, vi } from 'vitest'
import schema from './schema'
import app from '../src/index'

const DB = () => (env as any).DB
let token = '', accountId = 0, otherAccountId = 0, companyId = 0

const call = (path: string, method = 'GET', body?: any) =>
  app.fetch(new Request('http://x' + path, {
    method, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), env as any)

const good = () => ({
  company_id: companyId, account_id: accountId, quantity: 2, stock_price: 50, strike_price: 49, premium: 2.6,
  expiration_date: '2027-01-15', trade_date: '2026-12-22', stock_commission: 5, option_commission: 5, notes: 'test',
})
const counts = async () => ({
  holdings: (await DB().prepare('SELECT COUNT(*) n FROM stock_holdings').first() as any).n,
  txs: (await DB().prepare('SELECT COUNT(*) n FROM stock_transactions').first() as any).n,
  options: (await DB().prepare('SELECT COUNT(*) n FROM option_trades').first() as any).n,
})

beforeAll(async () => {
  vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')
    ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })
    : new Response('{}', { status: 500 }))
  const stmts = schema.split(/;\s*\n/).map(s => s.trim()).filter(s => s && !/^PRAGMA/i.test(s) && !/sqlite_sequence/i.test(s))
  for (const s of stmts) await DB().prepare(s).run()
  const reg = await app.fetch(new Request('http://x/api/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'bw@t.com', password: 'pw', name: 'BW' }),
  }), env as any)
  token = ((await reg.json()) as any).token
  await app.fetch(new Request('http://x/api/auth/register', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'other@t.com', password: 'pw', name: 'Other' }),
  }), env as any)
  accountId = (await DB().prepare("INSERT INTO accounts (user_id, account_name, account_type) VALUES (1, 'Questrade RRSP', 'RRSP')").run()).meta.last_row_id
  otherAccountId = (await DB().prepare("INSERT INTO accounts (user_id, account_name, account_type) VALUES (2, 'Someone else', 'RRSP')").run()).meta.last_row_id
  companyId = (await DB().prepare("INSERT INTO companies (user_id, ticker, company_name) VALUES (1, 'BWT', 'Buy Write Test')").run()).meta.last_row_id
})

describe('POST /api/stocks/buy-write', () => {
  it('buys the shares and records the covered call together', async () => {
    const res = await call('/api/stocks/buy-write', 'POST', good())
    expect(res.status).toBe(201)
    const out: any = await res.json()
    const h: any = await DB().prepare('SELECT * FROM stock_holdings WHERE id = ?').bind(out.holding_id).first()
    expect(h.ticker).toBe('BWT'); expect(h.total_shares).toBe(200); expect(h.average_price).toBe(50)
    expect(h.strategy_type).toBe('WHEEL'); expect(h.is_open).toBe(1); expect(h.opened_date).toBe('2026-12-22'); expect(h.account_id).toBe(accountId)
    const t: any = await DB().prepare('SELECT * FROM stock_transactions WHERE id = ?').bind(out.transaction_id).first()
    expect(t.holding_id).toBe(out.holding_id); expect(t.transaction_type).toBe('BUY'); expect(t.shares).toBe(200)
    expect(t.price_per_share).toBe(50); expect(t.commission).toBe(5); expect(t.notes).toBe('Buy-write. test')
    const o: any = await DB().prepare('SELECT * FROM option_trades WHERE id = ?').bind(out.option_trade_id).first()
    expect(o.strategy_type).toBe('COVERED_CALL'); expect(o.ticker).toBe('BWT'); expect(o.strike_price).toBe(49); expect(o.premium).toBe(2.6)
    expect(o.quantity).toBe(2); expect(o.is_open).toBe(1); expect(o.commission).toBe(5); expect(o.account_id).toBe(accountId)
    expect(o.account_type).toBe('RRSP'); expect(o.expiration_date).toBe('2027-01-15'); expect(o.trade_date).toBe('2026-12-22')
  })

  it('the shares show up in the stock list with the covered call attached to them', async () => {
    const list: any[] = (await (await call('/api/stocks')).json()) as any[]
    const row = list.find((s) => s.ticker === 'BWT')
    expect(row.quantity).toBe(200)
    expect(row.nearest_cc_expiration).toBe('2027-01-15')
    const ccs: any[] = (await (await call(`/api/stocks/${row.id}/covered-calls`)).json()) as any[]
    expect(ccs.length).toBe(1)
  })

  it('a second buy-write in the same account adds to the open position at a weighted average price', async () => {
    const before = await counts()
    const res = await call('/api/stocks/buy-write', 'POST', { ...good(), quantity: 1, stock_price: 53, strike_price: 52 })
    expect(res.status).toBe(201)
    const h: any = await DB().prepare("SELECT * FROM stock_holdings WHERE ticker = 'BWT' AND is_open = 1").first()
    expect(h.total_shares).toBe(300)
    expect(h.average_price).toBeCloseTo((200 * 50 + 100 * 53) / 300, 8)
    const after = await counts()
    expect(after.holdings).toBe(before.holdings)
    expect(after.txs).toBe(before.txs + 1); expect(after.options).toBe(before.options + 1)
  })

  it('rejects bad input and records nothing', async () => {
    const before = await counts()
    const bad = async (patch: any, msg: RegExp) => {
      const res = await call('/api/stocks/buy-write', 'POST', { ...good(), ...patch })
      expect(res.status).toBe(400)
      expect(((await res.json()) as any).error).toMatch(msg)
    }
    await bad({ quantity: 0 }, /Contracts/)
    await bad({ quantity: 1.5 }, /Contracts/)
    await bad({ stock_price: 0 }, /Stock price/)
    await bad({ strike_price: '' }, /Strike/)
    await bad({ premium: -1 }, /Premium/)
    await bad({ stock_commission: -2 }, /Commission/)
    await bad({ expiration_date: '2026-12-01' }, /expire before/)
    await bad({ trade_date: 'soon' }, /date/)
    await bad({ company_id: undefined }, /Company/)
    await bad({ account_id: undefined }, /Account/)
    expect(await counts()).toEqual(before)
  })

  it('refuses a company or account that is not yours', async () => {
    const before = await counts()
    expect((await call('/api/stocks/buy-write', 'POST', { ...good(), account_id: otherAccountId })).status).toBe(404)
    expect((await call('/api/stocks/buy-write', 'POST', { ...good(), company_id: 9999 })).status).toBe(404)
    expect(await counts()).toEqual(before)
  })

  it('needs a login', async () => {
    const res = await app.fetch(new Request('http://x/api/stocks/buy-write', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(good()) }), env as any)
    expect(res.status).toBe(401)
  })
})
