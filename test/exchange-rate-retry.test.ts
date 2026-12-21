import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'
import { fetchAndCacheExchangeRate } from '../src/lib/auth'

// A fallback rate saved during a Bank of Canada outage (exactly 1.35) must not stick for the month: the next successful fetch replaces it.
const DB = () => (env as any).DB
const good = (v: string) => async () => new Response(JSON.stringify({ observations: [{ d: '2031-01-02', FXUSDCAD: { v } }] }), { status: 200 })
const down = async () => new Response('{}', { status: 500 })
const row = (m: number) => DB().prepare('SELECT usd_to_cad, cad_to_usd FROM exchange_rates WHERE month = ? AND year = 2031').bind(m).all()

beforeAll(async () => {
  await DB().prepare(`CREATE TABLE IF NOT EXISTS exchange_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, month INTEGER NOT NULL, year INTEGER NOT NULL, usd_to_cad REAL NOT NULL, cad_to_usd REAL NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(month, year))`).run()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(async () => {
  await DB().prepare('DELETE FROM exchange_rates WHERE year = 2031').run()
  vi.unstubAllGlobals()
})

describe('exchange rate fallback is provisional', () => {
  it('an outage saves the 1.35 fallback', async () => {
    vi.stubGlobal('fetch', down)
    await fetchAndCacheExchangeRate(DB(), 1, 2031)
    const r = (await row(1)).results as any[]
    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBe(1.35)
  })
  it('the next successful fetch replaces it (one row, real rate)', async () => {
    vi.stubGlobal('fetch', down)
    await fetchAndCacheExchangeRate(DB(), 2, 2031)
    vi.stubGlobal('fetch', good('1.4265'))
    await fetchAndCacheExchangeRate(DB(), 2, 2031)
    const r = (await row(2)).results as any[]
    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBeCloseTo(1.4265, 6); expect(r[0].cad_to_usd).toBeCloseTo(1 / 1.4265, 6)
  })
  it('a real rate already saved is never overwritten by a later fetch', async () => {
    vi.stubGlobal('fetch', good('1.4000'))
    await fetchAndCacheExchangeRate(DB(), 3, 2031)
    vi.stubGlobal('fetch', good('1.5000'))
    await fetchAndCacheExchangeRate(DB(), 3, 2031)
    const r = (await row(3)).results as any[]
    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBeCloseTo(1.4, 6)
  })
  it('another outage leaves the fallback in place', async () => {
    vi.stubGlobal('fetch', down)
    await fetchAndCacheExchangeRate(DB(), 4, 2031)
    await fetchAndCacheExchangeRate(DB(), 4, 2031)
    const r = (await row(4)).results as any[]
    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBe(1.35)
  })
})
