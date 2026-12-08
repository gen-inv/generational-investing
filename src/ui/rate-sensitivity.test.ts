// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'fs'
import path from 'path'

const src = fs.readFileSync(path.resolve(__dirname, '../../public/static/rate-sensitivity.js'), 'utf8')
const w = () => window as any

const row = (o: any) => ({
  ticker: 'AAA', name: 'Alpha', sector: 'Technology', industry: 'Software - Application', sectorScore: -6, sectorBasis: 'Software - Application',
  balanceScore: -3, balanceParts: [{ label: 'Debt / equity', value: '0.50', score: -2 }], betaScore: -10, rateBeta: -8, estMove25: -2, mktBeta: 1.2, tStat: 3, r2: 0.4, nObs: 250,
  betaChecked: '2026-12-07 10:00:00', betaError: null, combined: -7, bucket: 'high', bucketLabel: 'High', cost: 7500, weightPct: 75, putNotional: 10000, openPuts: 2,
  coveredCall: false, creditSpread: false, earnings: '2026-12-12', earningsSoon: true, ...o,
})
const data = (rows: any[]) => ({
  asOf: '2026-12-08', warnings: [], rows,
  sectors: [{ sector: 'Technology', n: 1, score: -7, cost: 7500 }, { sector: 'Energy', n: 1, score: 0, cost: 2500 }],
  summary: { total: rows.length, counts: { high: 1, elevated: 0, mild: 0, low: 1, nodata: 0 }, portfolioScore: -5.2, portfolioBucket: 'Elevated', holdingsCost: 10000, exposedPct: 75, putNotional: 10000, putTickersExposed: ['AAA'], measured: 1, earningsSoon: ['AAA'] },
})

beforeEach(() => {
  document.body.innerHTML = '<div id="rate-sensitivity-content"></div>'
  delete w().RateSensitivity
  new Function(src)()
})

describe('rate sensitivity screen', () => {
  it('shows summary cards, a heat-map tile per stock, the table and the honesty notes', () => {
    const html = w().RateSensitivity.render(data([row({}), row({ ticker: 'BBB', name: 'Beta', sector: 'Energy', industry: 'Oil & Gas E&P', combined: 0, bucket: 'low', cost: 2500, weightPct: 25, putNotional: 0, openPuts: 0, earningsSoon: false, rateBeta: null, estMove25: null, balanceScore: null })]))
    expect(html).toContain('Portfolio score'); expect(html).toContain('$10,000'); expect(html).toContain('on high/elevated names: AAA')
    expect(document.querySelectorAll('[data-tile]').length).toBe(2); expect(document.querySelector('[data-tile="AAA"]')!.textContent).toContain('-7.0')
    expect(document.querySelector('[data-row="BBB"]')!.textContent).toContain('not measured'); expect(document.querySelector('[data-row="BBB"]')!.textContent).toContain('no data')
    expect(html).toContain('it does not predict a price'); expect(html).toContain('interest expense is not yet stored')
  })
  it('opens a row detail when a tile or row is clicked', () => {
    w().RateSensitivity.render(data([row({})]))
    expect(document.querySelector('[data-tile="AAA"]')!.getAttribute('onclick')).toBe("toggleRateRow('AAA')")
    w().toggleRateRow('AAA')   // what the tile's onclick calls
    expect(document.querySelector('[data-detail-for="AAA"]')!.textContent).toContain('Debt / equity: 0.50'); expect(document.body.textContent).toContain('-8.00% per +1 point')
  })
  it('sorts by clicking a heading and flips direction on the second click', () => {
    w().RateSensitivity.render(data([row({}), row({ ticker: 'BBB', combined: 0, bucket: 'low' })]))
    const order = () => Array.from(document.querySelectorAll('[data-row]')).map((e) => e.getAttribute('data-row'))
    expect(order()).toEqual(['AAA', 'BBB'])
    w().sortRateSensitivity('ticker'); w().sortRateSensitivity('ticker'); expect(order()).toEqual(['BBB', 'AAA'])
  })
  it('escapes anything from the database', () => {
    w().RateSensitivity.render(data([row({ ticker: 'A<b>', name: '<img src=x onerror=alert(1)>', sectorBasis: '<script>x</script>', betaError: null })]))
    expect(document.querySelector('img')).toBeNull(); expect(document.querySelector('script')).toBeNull()
  })
  it('loads from the API, shows an error message when it fails, and the measure button reports what happened', async () => {
    const get = vi.fn().mockResolvedValueOnce({ data: data([row({})]) }).mockResolvedValueOnce({ data: data([row({})]) })
    const post = vi.fn().mockResolvedValue({ data: { checked: 2, ok: ['AAA'], failed: [{ ticker: 'ZZZ', error: 'no price history from Yahoo' }], remaining: 5 } })
    w().axios = { get, post }
    await w().loadRateSensitivity(); expect(get).toHaveBeenCalledWith('/api/reports/rate-sensitivity'); expect(document.querySelector('[data-tile="AAA"]')).not.toBeNull()
    await w().measureRateBeta()
    expect(post).toHaveBeenCalledWith('/api/reports/rate-sensitivity/refresh', {})
    expect(document.querySelector('[data-rs-message]')!.textContent).toBe('Measured 1 of 2 stocks; could not measure ZZZ (no price history from Yahoo). 5 still waiting: click again.')
    w().axios = { get: vi.fn().mockRejectedValue({ response: { data: { error: 'boom' } } }) }
    delete w().RateSensitivity; document.body.innerHTML = '<div id="rate-sensitivity-content"></div>'; new Function(src)()
    await w().loadRateSensitivity(); expect(document.body.textContent).toContain('could not be loaded: boom')
  })
})
