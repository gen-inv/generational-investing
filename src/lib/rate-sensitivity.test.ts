import { describe, it, expect, vi } from 'vitest'
import { gradeSector, balanceScore, betaScore, regressRateBeta, fitFromCloses, combine, bucketFor, buildRateReport, refreshRateBeta, estMove25 } from './rate-sensitivity'

// small deterministic random numbers so the fit tests never flake
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 - 0.5 }

describe('sector grade', () => {
  it('uses the industry first, then the sector default, then says unknown', () => {
    expect(gradeSector('Technology', 'Software - Application')).toEqual({ score: -6, basis: 'Software - Application' })
    expect(gradeSector('Energy', 'Oil & Gas E&P').score).toBe(0)
    expect(gradeSector('Real Estate', 'REIT - Retail')).toEqual({ score: -8, basis: 'Real Estate (sector default)' })
    expect(gradeSector(null, null)).toEqual({ score: null, basis: 'sector unknown' })
  })
})

describe('balance-sheet score', () => {
  it('averages the parts that exist and lists each one', () => {
    const b = balanceScore({ debtFcfYears: 5, totalDebt: 100, equity: 100, pe: 30, price: 100, divTtm: 5 })
    expect(b.parts.map((p) => p.label)).toEqual(['Debt / free cash flow', 'Debt / equity', 'P/E (long-duration proxy)', 'Dividend yield (bond proxy)'])
    expect(b.parts.map((p) => p.score)).toEqual([-4, -4, -4, -3]); expect(b.score).toBe(-3.7)
  })
  it('says no data when nothing is available, and ignores a small dividend', () => {
    expect(balanceScore({ debtFcfYears: null, totalDebt: null, equity: null, pe: null, price: 50, divTtm: 0.5 })).toEqual({ score: null, parts: [] })
  })
  it('handles no debt and negative equity', () => {
    expect(balanceScore({ debtFcfYears: null, totalDebt: 0, equity: 10, pe: null, price: null, divTtm: null }).score).toBe(0)
    expect(balanceScore({ debtFcfYears: null, totalDebt: 10, equity: -5, pe: null, price: null, divTtm: null }).score).toBe(-8)
  })
})

describe('rate beta fit', () => {
  const make = (n: number, bRate: number, bMkt: number, noise: number) => {
    const r = rng(7), spy: number[] = [], dy: number[] = [], y: number[] = []
    for (let i = 0; i < n; i++) { const s = r() * 0.02, d = r() * 0.2; spy.push(s); dy.push(d); y.push(0.0003 + bMkt * s + (bRate / 100) * d + r() * noise) }
    return { y, spy, dy }
  }
  it('recovers a known rate beta (percent per +1 percentage point) and market beta', () => {
    const { y, spy, dy } = make(250, -4, 1.2, 0.002)
    const f = regressRateBeta(y, spy, dy)!
    expect(f.rate_beta).toBeGreaterThan(-4.6); expect(f.rate_beta).toBeLessThan(-3.4)
    expect(f.mkt_beta).toBeGreaterThan(1.1); expect(f.mkt_beta).toBeLessThan(1.3)
    expect(Math.abs(f.t_stat)).toBeGreaterThan(2); expect(f.n_obs).toBe(250)
  })
  it('refuses a short history', () => { const { y, spy, dy } = make(60, -4, 1, 0.001); expect(regressRateBeta(y, spy, dy)).toBeNull() })
  it('aligns on common dates and reports a short overlap', () => {
    const mk = (n: number) => { const m = new Map<string, number>(); for (let i = 0; i < n; i++) m.set(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 100 + i); return m }
    expect((fitFromCloses(mk(50), mk(300), mk(300)) as any).error).toContain('only 49 overlapping')
  })
  it('scores the beta, weights it by confidence, and converts to a 25 bp move', () => {
    expect(estMove25(-8)).toBe(-2)
    expect(betaScore({ rate_beta: -8, mkt_beta: 1, t_stat: 2.5, r2: 0.3, n_obs: 250, checked_at: 'x', error: null })).toEqual({ score: -10, weight: 2 })
    expect(betaScore({ rate_beta: -1, mkt_beta: 1, t_stat: 0.4, r2: 0.3, n_obs: 250, checked_at: 'x', error: null })).toEqual({ score: -1, weight: 0.5 })
    expect(betaScore(null)).toEqual({ score: null, weight: 0 })
  })
})

describe('combining', () => {
  it('weights the parts and drops the ones that are missing', () => {
    expect(combine(-6, { score: null, parts: [] }, { score: null, weight: 0 })).toBe(-6)
    expect(combine(-6, { score: -2, parts: [{ label: 'a', value: '', score: -2 }, { label: 'b', value: '', score: -2 }] }, { score: -10, weight: 2 })).toBe(-7)
    expect(combine(null, { score: null, parts: [] }, { score: null, weight: 0 })).toBeNull()
  })
  it('buckets', () => {
    expect([-8, -6, -5, -3, -2, -1, 0, 2].map((s) => bucketFor(s).key)).toEqual(['high', 'high', 'elevated', 'elevated', 'mild', 'mild', 'low', 'low'])
    expect(bucketFor(null).key).toBe('nodata')
  })
})

// a fake database that answers by looking for a table name in the SQL
const fakeDb = (answers: Record<string, any[] | Error>, runs: any[] = []) => ({
  prepare: (sql: string) => ({
    bind: (...args: any[]) => ({
      all: async () => {
        const key = Object.keys(answers).find((k) => sql.includes(k))
        const a = key ? answers[key] : []
        if (a instanceof Error) throw a
        return { results: a }
      },
      run: async () => { runs.push({ sql, args }); return {} },
    }),
  }),
})

describe('report', () => {
  const db = fakeDb({
    'FROM companies': [
      { ticker: 'AAA', company_name: 'Alpha', sector: 'Technology', industry: 'Software - Application', pe_current: 45, next_earnings_date: '2026-12-12' },
      { ticker: 'BBB', company_name: 'Beta', sector: 'Energy', industry: 'Oil & Gas E&P', pe_current: null, next_earnings_date: null },
      { ticker: 'CCC', company_name: 'Gamma', sector: null, industry: null, pe_current: null, next_earnings_date: null },
    ],
    'FROM stock_holdings': [{ ticker: 'AAA', cost: 7500 }, { ticker: 'BBB', cost: 2500 }],
    'FROM option_trades': [{ ticker: 'AAA', strategy_type: 'SELLING_PUT', strike_price: 50, short_strike: null, quantity: 2 }, { ticker: 'BBB', strategy_type: 'COVERED_CALL', strike_price: 30, quantity: 1 }],
    'FROM company_rate_beta': [{ ticker: 'AAA', rate_beta: -8, mkt_beta: 1.3, t_stat: 3, r2: 0.4, n_obs: 250, checked_at: '2026-12-07 10:00:00', error: null }],
  })
  const research = fakeDb({ quick_five_results: [{ symbol: 'AAA', v: 6 }], balance_sheets: [{ symbol: 'AAA', debt: 200, equity: 100 }] })
  it('builds the rows, summary and position exposure', async () => {
    const r = await buildRateReport({ db, researchDb: research, userId: 1, today: '2026-12-08' })
    const a = r.rows.find((x) => x.ticker === 'AAA')!
    expect(a.bucket).toBe('high'); expect(a.weightPct).toBe(75); expect(a.putNotional).toBe(10000); expect(a.earningsSoon).toBe(true); expect(a.estMove25).toBe(-2)
    expect(a.balanceParts.map((p) => p.label)).toContain('Debt / free cash flow')
    const b = r.rows.find((x) => x.ticker === 'BBB')!
    expect(b.bucket).toBe('low'); expect(b.coveredCall).toBe(true)
    expect(r.rows.find((x) => x.ticker === 'CCC')!.bucket).toBe('nodata')
    expect(r.summary.counts).toMatchObject({ high: 1, low: 1, nodata: 1 }); expect(r.summary.exposedPct).toBe(75)
    expect(r.summary.putTickersExposed).toEqual(['AAA']); expect(r.summary.measured).toBe(1); expect(r.rows[0].ticker).toBe('AAA')
  })
  it('turns a failing read into a warning and still builds the report', async () => {
    const bad = fakeDb({ 'FROM companies': [{ ticker: 'AAA', company_name: 'A', sector: 'Utilities', industry: null }], 'FROM option_trades': new Error('no such column: user_id') })
    const r = await buildRateReport({ db: bad, researchDb: null, userId: 1, today: '2026-12-08' })
    expect(r.rows).toHaveLength(1); expect(r.rows[0].sectorScore).toBe(-6)
    expect(r.warnings.join(' ')).toContain('Open option trades could not be read'); expect(r.warnings.join(' ')).toContain('research database is not connected')
  })
})

describe('refresh', () => {
  it('measures a batch, stores failures with the reason, and reports what is left', async () => {
    const runs: any[] = []
    const db = fakeDb({ 'FROM companies c': [{ ticker: 'AAA' }, { ticker: 'NOPE' }, { ticker: 'ZZZ' }] }, runs)
    const days = 300, r = rng(3)
    const series = (f: (i: number) => number) => ({ ok: true, json: async () => ({ chart: { result: [{ timestamp: Array.from({ length: days }, (_, i) => 1_700_000_000 + i * 86400), indicators: { quote: [{ close: Array.from({ length: days }, (_, i) => f(i)) }] } }] } }) })
    const fetchFn = vi.fn(async (url: string) => url.includes('NOPE') ? { ok: false, json: async () => ({}) } : url.includes('TNX') ? series((i) => 4 + Math.sin(i / 5) * 0.3 + r() * 0.05) : series((i) => 100 + i * 0.1 + Math.cos(i / 3) * 2 + r()))
    const s = await refreshRateBeta({ db, fetchFn, batchSize: 2 })
    expect(s).toMatchObject({ checked: 2, ok: ['AAA'], remaining: 1 }); expect(s.failed).toEqual([{ ticker: 'NOPE', error: 'no price history from Yahoo' }])
    expect(runs).toHaveLength(2); expect(runs[0].args[0]).toBe('AAA'); expect(typeof runs[0].args[1]).toBe('number'); expect(runs[1].args[6]).toBe('no price history from Yahoo')
  })
})
