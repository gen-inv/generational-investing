import { describe, it, expect, vi } from 'vitest'

// GET /etfs: the ETFs for the trade-setup scans, read from the Companies/ETFs screen (kind = 'etf'). Anyone logged in or the research machine may read it.
// The list can no longer be changed here: ETFs are added and removed on the ETFs tab.
vi.mock('../lib/auth', () => ({ verifyToken: async (t: string) => (t === 'owner' ? { userId: 1 } : t === 'other' ? { userId: 2 } : null) }))
import { routes } from './discovery'

const TOKEN = 'ingest-secret'
const make = (rows: string[] = ['SPY', 'QQQ']) => {
  const bind = vi.fn((..._args: any[]) => ({ all: async () => ({ results: rows.map((t) => ({ ticker: t })) }) }))
  const prepare = vi.fn((_sql: string) => ({ bind }))
  return { env: { RESEARCH_INGEST_TOKEN: TOKEN, JWT_SECRET: 'x', DB: { prepare } }, prepare, bind }
}
const get = (env: any, token?: string) => routes.request('/etfs', { headers: token ? { Authorization: 'Bearer ' + token } : {} }, env)

describe('ETF list endpoint', () => {
  it('lets the research machine and a site login read the list, and refuses everyone else', async () => {
    const { env } = make()
    expect(await (await get(env, TOKEN)).json()).toEqual({ tickers: ['SPY', 'QQQ'] })
    expect((await get(env, 'owner')).status).toBe(200)
    expect((await get(env)).status).toBe(401)
    expect((await get(env, 'nope')).status).toBe(401)
  })
  it('reads the ETFs on the Companies/ETFs screen: kind etf, no indexes, and only those above 500,000 shares or not yet checked', async () => {
    const { env, prepare, bind } = make()
    await get(env, TOKEN)
    const sql = String(prepare.mock.calls[0][0])
    expect(sql).toContain("kind = 'etf'"); expect(sql).toContain("NOT LIKE '^%'"); expect(sql).toContain('avg_volume IS NULL OR avg_volume > ?'); expect(sql).toContain('FROM companies')
    expect(bind).toHaveBeenCalledWith(1, 500000)
  })
  it('the list can no longer be changed here', async () => {
    const { env } = make()
    for (const token of [TOKEN, 'owner', undefined]) {
      const res = await routes.request('/etfs', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify({ tickers: ['SPY'] }) }, env)
      expect(res.status).toBe(404)
    }
  })
  it('never reads the roster for a stranger', async () => {
    const { env, prepare } = make()
    await get(env, 'nope'); await get(env)
    expect(prepare).not.toHaveBeenCalled()
  })
})
