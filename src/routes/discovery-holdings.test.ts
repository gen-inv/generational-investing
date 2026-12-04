import { describe, it, expect, vi } from 'vitest'
import { routes } from './discovery'

// GET /holdings: Rob's open stock tickers and option underlyings, for the research machine's guru-holdings alert.
const TOKEN = 'ingest-secret'
function make(opts: { stocks?: any[]; options?: any[]; names?: any[]; namesFail?: boolean } = {}) {
  const sqls: string[] = []
  const binds: any[][] = []
  const prepare = vi.fn((sql: string) => {
    sqls.push(sql)
    return {
      bind: (...args: any[]) => {
        binds.push(args)
        return {
          all: async () => {
            if (sql.includes('FROM stock_holdings')) return { results: opts.stocks ?? [] }
            if (sql.includes('FROM option_trades')) return { results: opts.options ?? [] }
            if (sql.includes('FROM companies')) {
              if (opts.namesFail) throw new Error('no such column')
              return { results: opts.names ?? [] }
            }
            return { results: [] }
          },
        }
      },
    }
  })
  return { env: { RESEARCH_INGEST_TOKEN: TOKEN, JWT_SECRET: 'x', DB: { prepare } }, prepare, sqls, binds }
}
const get = (env: any, token?: string) => routes.request('/holdings', { headers: token ? { Authorization: 'Bearer ' + token } : {} }, env)

describe('discovery holdings endpoint', () => {
  it('merges stock and option tickers, upper-cased, sorted, valid only, with company names', async () => {
    const { env } = make({
      stocks: [{ ticker: 'meta' }, { ticker: 'KO' }, { ticker: 'bad ticker!' }],
      options: [{ ticker: 'KO' }, { ticker: 'nvda' }, { ticker: null }],
      names: [{ ticker: 'META', company_name: 'Meta Platforms, Inc.' }, { ticker: 'KO', company_name: 'The Coca-Cola Company' }],
    })
    const res = await get(env, TOKEN)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      holdings: [
        { ticker: 'KO', name: 'The Coca-Cola Company', kinds: ['option', 'stock'] },
        { ticker: 'META', name: 'Meta Platforms, Inc.', kinds: ['stock'] },
        { ticker: 'NVDA', name: null, kinds: ['option'] },
      ],
    })
  })
  it('reads only open positions for the account owner (user 1)', async () => {
    const { env, sqls, binds } = make()
    await get(env, TOKEN)
    const stockSql = sqls.find((s) => s.includes('FROM stock_holdings'))!
    const optSql = sqls.find((s) => s.includes('FROM option_trades'))!
    expect(stockSql).toContain('is_open = 1')
    expect(stockSql).toContain('total_shares > 0')
    expect(optSql).toContain('is_open = 1')
    expect(binds.every((b) => b.length === 1 && b[0] === 1)).toBe(true)
  })
  it('still returns the holdings when the company-name lookup fails', async () => {
    const { env } = make({ stocks: [{ ticker: 'META' }], namesFail: true })
    const res = await get(env, TOKEN)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ holdings: [{ ticker: 'META', name: null, kinds: ['stock'] }] })
  })
  it('returns an empty list when nothing is held', async () => {
    const { env } = make()
    expect(await (await get(env, TOKEN)).json()).toEqual({ holdings: [] })
  })
  it('refuses a missing or wrong token and never reads positions for them', async () => {
    const { env, prepare } = make({ stocks: [{ ticker: 'META' }] })
    expect((await get(env)).status).toBe(401)
    expect((await get(env, 'nope')).status).toBe(401)
    expect(prepare).not.toHaveBeenCalled()
  })
  it('is closed when no ingest token is configured', async () => {
    const { env } = make()
    env.RESEARCH_INGEST_TOKEN = undefined as any
    expect((await get(env, 'anything')).status).toBe(401)
  })
})
