import { describe, it, expect, vi } from 'vitest'
import { MIN_ETF_VOLUME, parseEtfChart, judgeEtf, addEtfToRoster, refreshEtfData, isIndexTicker } from './etf-data'

const chart = (over: any = {}, vols: any[] = Array.from({ length: 62 }, () => 1_000_000)) => ({
  chart: { result: [{ meta: { longName: 'SPDR S&P 500 ETF Trust', instrumentType: 'ETF', exchangeName: 'PCX', ...over }, indicators: { quote: [{ volume: vols }] } }] },
})
const yahoo = (json: any, ok = true) => vi.fn(async () => ({ ok, json: async () => json }))

// a tiny stand-in for D1: remembers what was run and answers .first() from `existing`
const makeDb = (existing: any = null, rows: any[] = []) => {
  const runs: { sql: string; args: any[] }[] = []
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: any[]) => ({
        first: async () => existing,
        all: async () => ({ results: rows }),
        run: async () => { runs.push({ sql, args }); return { meta: { last_row_id: 77 } } },
      }),
    }),
  }
  return { db, runs }
}

describe('ETF checks', () => {
  it('the volume floor is 500,000 and is a strict "more than"', () => {
    expect(MIN_ETF_VOLUME).toBe(500000)
    const info = (avg: number) => ({ name: 'X', type: 'ETF', exchange: 'PCX', avgVolume: avg, sessions: 60 })
    expect(judgeEtf('XYZ', info(500000)).ok).toBe(false)
    expect(judgeEtf('XYZ', info(500001)).ok).toBe(true)
  })
  it('averages the 3-month volumes and reads name and type', () => {
    const p = parseEtfChart(chart({}, [100, 300, null, 200]))!
    expect(p).toMatchObject({ name: 'SPDR S&P 500 ETF Trust', type: 'ETF', exchange: 'PCX', avgVolume: 200, sessions: 3 })
    expect(parseEtfChart({})).toBeNull()
  })
  it('rejects stocks, mutual funds and unknown types with a message that says what happened', () => {
    const base = { name: 'X', exchange: 'NYQ', avgVolume: 9_000_000, sessions: 60 }
    expect((judgeEtf('AAPL', { ...base, type: 'EQUITY' }) as any).error).toContain('is a stock, not an ETF')
    expect((judgeEtf('VFIAX', { ...base, type: 'MUTUALFUND' }) as any).error).toContain('mutual fund')
    expect((judgeEtf('ZZZ', { ...base, type: null }) as any).error).toContain('Could not confirm ZZZ is an ETF')
  })
  it('exempts an index from the volume rule, and rejects a brand-new fund with too little history', () => {
    expect(isIndexTicker('^SPX')).toBe(true); expect(isIndexTicker('SPY')).toBe(false)
    expect(judgeEtf('^SPX', { name: 'S&P 500', type: 'INDEX', exchange: 'WCB', avgVolume: null, sessions: 0 }).ok).toBe(true)
    expect((judgeEtf('NEW', { name: 'N', type: 'ETF', exchange: 'PCX', avgVolume: 9_000_000, sessions: 5 }) as any).error).toContain('too little trading history')
  })
  it('says how low the volume is', () => {
    const v = judgeEtf('NVDY', { name: 'N', type: 'ETF', exchange: 'PCX', avgVolume: 312_345, sessions: 60 }) as any
    expect(v.error).toContain('312,345'); expect(v.error).toContain('more than 500,000'); expect(v.error).toContain('Nothing was added')
  })
})

describe('adding an ETF', () => {
  it('saves a liquid ETF as kind etf with its volume, and starts no research', async () => {
    const { db, runs } = makeDb()
    const r: any = await addEtfToRoster({ DB: db }, 1, ' spy ', yahoo(chart()))
    expect(r).toMatchObject({ success: true, status: 201, id: 77, ticker: 'SPY', company_name: 'SPDR S&P 500 ETF Trust', avg_volume: 1_000_000 })
    expect(runs).toHaveLength(1)
    expect(runs[0].sql).toContain('INSERT INTO companies'); expect(runs[0].sql).not.toContain('pending_research')
    expect(runs[0].args).toEqual([1, 'SPY', 'SPDR S&P 500 ETF Trust', 'PCX', 'etf', 1_000_000])
  })
  it('saves an index with no volume', async () => {
    const { db, runs } = makeDb()
    const r: any = await addEtfToRoster({ DB: db }, 1, '^spx', yahoo(chart({ instrumentType: 'INDEX', longName: 'S&P 500' }, [])))
    expect(r.success).toBe(true); expect(runs[0].args.slice(-1)).toEqual([null])
  })
  it('writes nothing for a stock, a thin ETF, a Yahoo failure or a bad ticker', async () => {
    for (const [fetchFn, ticker, status] of [
      [yahoo(chart({ instrumentType: 'EQUITY' })), 'AAPL', 422],
      [yahoo(chart({}, Array.from({ length: 62 }, () => 100_000))), 'THIN', 422],
      [yahoo({}, false), 'NOPE', 502],
      [vi.fn(async () => { throw new Error('offline') }), 'SPY', 502],
      [yahoo(chart()), 'bad ticker!', 400],
    ] as any[]) {
      const { db, runs } = makeDb()
      const r: any = await addEtfToRoster({ DB: db }, 1, ticker, fetchFn)
      expect([r.success, r.status]).toEqual([false, status]); expect(runs).toHaveLength(0)
    }
  })
  it('does not add a ticker that is already there, and says which list it is on', async () => {
    const f = yahoo(chart())
    const etf: any = await addEtfToRoster({ DB: makeDb({ id: 1, kind: 'etf', company_name: 'X' }).db }, 1, 'SPY', f)
    expect([etf.status, etf.error]).toEqual([409, 'SPY is already on your ETFs list.'])
    const stock: any = await addEtfToRoster({ DB: makeDb({ id: 2, kind: 'stock', company_name: 'Apple Inc.' }).db }, 1, 'AAPL', f)
    expect([stock.status, stock.error]).toEqual([409, 'Apple Inc. is already on your Companies list.'])
    expect(f).not.toHaveBeenCalled()
  })
})

describe('nightly ETF refresh', () => {
  it('updates volume and replaces a placeholder name only, and stamps a failed lookup so it does not block the rest', async () => {
    const { db, runs } = makeDb(null, [{ id: 1, ticker: 'SPY' }, { id: 2, ticker: 'BAD' }, { id: 3, ticker: '^SPX' }])
    const fetchFn = vi.fn(async (url: string) => (url.includes('BAD') ? { ok: false, json: async () => ({}) } : { ok: true, json: async () => chart(url.includes('SPX') ? { instrumentType: 'INDEX' } : {}) }))
    const s = await refreshEtfData({ db, fetchFn })
    expect(s).toEqual({ checked: 3, updated: ['SPY', '^SPX'], failed: ['BAD'] })
    expect(runs[0].sql).toContain('company_name = CASE WHEN company_name = ticker'); expect(runs[0].args[0]).toBe(1_000_000)
    expect(runs[1].sql).toBe('UPDATE companies SET avg_volume_checked_at = CURRENT_TIMESTAMP WHERE id = ?'); expect(runs[1].args).toEqual([2])
    expect(runs[2].args[0]).toBeNull()
  })
})
