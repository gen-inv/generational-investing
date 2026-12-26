// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import fs from 'fs'
import path from 'path'

const w = () => window as any
const loadScript = () => w().eval(fs.readFileSync(path.resolve(__dirname, '../../public/static/options-probability.js'), 'utf8'))
const tick = () => new Promise((r) => setTimeout(r, 0))

const putRow = (o: any = {}) => ({
  id: 1, ticker: 'ABC', strategy: 'SELLING_PUT', kind: 'Short put', account: 'Questrade', expiration: '2027-01-22', dte: 30, contracts: 2, shortStrike: 95, longStrike: null,
  premium: 1.5, spread: false, history: { group: 'PUT', n: 3, losers: 2, enough: false }, priced: true, error: null, source: 'close', snapDate: '2026-12-22', stock: 100,
  iv: 0.35, absDelta: 0.2, probProfit: 0.8, probBetween: null, probMax: null, maxProfit: 298, worstCase: -640, expectedModel: 110, expectedHistory: null, plNow: 120, plEstimated: false,
  captured: 0.4, isCall: false, flags: [], ...o,
})
const spreadRow = () => putRow({ id: 2, ticker: 'XYZ', kind: 'Put credit spread', spread: true, shortStrike: 95, longStrike: 90, probProfit: 0.7, probBetween: 0.18, probMax: 0.12, maxProfit: 128, worstCase: -372, expectedModel: 33, history: { group: 'SPREAD', n: 0, losers: 0 } })
const report = (positions: any[], extra: any = {}) => ({
  asOf: '2026-12-23', snapshotDate: '2026-12-22', positions, skipped: [], warnings: [],
  history: { PUT: { n: 3, losers: 2, avgLoss: -250, avgWin: 100, winRate: 0.67 }, CC: { n: 0 }, SPREAD: { n: 0 } },
  summary: { total: positions.length, priced: positions.filter((p) => p.priced).length, maxProfitTotal: 426, expectedModelTotal: 143, expectedHistoryTotal: 0, expectedHistoryCount: 0, plNowTotal: 120, avgProbProfit: 75, flagged: 0 },
  ...extra,
})
let get: any

beforeEach(() => {
  document.body.innerHTML = '<div id="options-probability-content"></div>'
  get = vi.fn(async () => ({ data: report([putRow(), spreadRow()]) }))
  w().api = { get }
  loadScript()
})
const text = () => document.getElementById('options-probability-content')!.textContent!.replace(/\s+/g, ' ')

describe('Options probability tab', () => {
  it('loads the report and shows one row per position with the chance of profit', async () => {
    await w().loadOptionsProbability()
    expect(get).toHaveBeenCalledWith('/api/reports/options-probability')
    expect(document.querySelectorAll('[data-row]').length).toBe(2)
    const row = document.querySelector('[data-row="1"]')!
    expect(row.textContent).toContain('ABC'); expect(row.textContent).toContain('80%'); expect(row.textContent).toContain('$298'); expect(row.textContent).toContain('-$640')
    expect(row.querySelector('[data-level]')!.getAttribute('data-level')).toBe('strong')
    expect(text()).toContain('prices as of the 2026-12-22 close')
  })
  it('credit spreads show the three odds', async () => {
    await w().loadOptionsProbability()
    const odds = document.querySelector('[data-row="2"] [data-spread-odds]')!.textContent!
    expect(odds).toContain('between 18%'); expect(odds).toContain('max loss 12%')
    expect(document.querySelector('[data-row="2"]')!.textContent).toContain('95 / 90')
  })
  describe('filters', () => {
    const mixed = () => report([
      putRow({ id: 1, ticker: 'AAA', account: 'IB', maxProfit: 100, expectedModel: 50, plNow: 10, probProfit: 0.8 }),
      putRow({ id: 2, ticker: 'BBB', account: 'TFSA', maxProfit: 200, expectedModel: 80, plNow: 20, probProfit: 0.6, flags: [{ key: 'itm', level: 'warn', text: 'x' }] }),
      putRow({ id: 3, ticker: 'CCC', account: 'IB', kind: 'Covered call', strategy: 'COVERED_CALL', maxProfit: 300, expectedModel: 120, plNow: 30, probProfit: 1 }),
      putRow({ id: 4, ticker: 'DDD', account: 'IB', kind: 'Iron condor', condor: true, spread: true, strikesText: 'put 1/2, call 3/4', maxProfit: 400, expectedModel: 90, plNow: 40, probProfit: 0.7, probBetween: 0.1, probMax: 0.2 }),
      putRow({ id: 5, ticker: 'EEE', account: null, maxProfit: 50, expectedModel: 5, plNow: 5, probProfit: 0.9 }),
    ])
    const rows = () => Array.from(document.querySelectorAll('[data-row]')).map((r) => r.getAttribute('data-row'))
    const pick = (which: string, value: string) => {
      const sel = document.querySelector('[data-filter="' + which + '"]') as HTMLSelectElement
      const o = Array.from(sel.options).find((x) => x.textContent === value || x.value === value)!
      sel.value = o.value; sel.dispatchEvent(new Event('change', { bubbles: true }))
    }
    it('lists every account and trade type, and starts on all', async () => {
      get.mockResolvedValue({ data: mixed() })
      await w().loadOptionsProbability()
      const accs = Array.from(document.querySelectorAll('[data-filter="account"] option')).map((o: any) => o.value)
      expect(Array.from(document.querySelectorAll('[data-filter="account"] option')).map((o: any) => o.textContent)).toEqual(['All accounts', '(no account)', 'IB', 'TFSA']); expect(accs).toEqual(['', '1', '2', '3'])
      expect(rows()).toEqual(['1', '2', '3', '4', '5'])
      expect(text()).toContain('5 positions')
    })
    it('an account filter keeps that account\'s rows and the summary cards follow', async () => {
      get.mockResolvedValue({ data: mixed() })
      await w().loadOptionsProbability()
      pick('account', 'IB')
      expect(rows()).toEqual(['1', '3', '4'])
      expect(text()).toContain('3 of 5 positions')
      expect(text()).toContain('$800')                         // 100 + 300 + 400 maximum profit
      expect(text()).toContain('of 3')                         // priced of total
      expect(get).toHaveBeenCalledTimes(1)                     // no new request
    })
    it('a trade type filter, on its own and with an account', async () => {
      get.mockResolvedValue({ data: mixed() })
      await w().loadOptionsProbability()
      pick('type', 'CONDOR'); expect(rows()).toEqual(['4'])
      pick('type', 'CC'); expect(rows()).toEqual(['3'])
      pick('type', 'PUT'); pick('account', 'TFSA'); expect(rows()).toEqual(['2'])
      expect(text()).toContain('1 with a warning')
    })
    it('Show all clears both, a filter with no matches says so, and the choice survives a reload', async () => {
      get.mockResolvedValue({ data: mixed() })
      await w().loadOptionsProbability()
      pick('type', 'CONDOR'); pick('account', 'TFSA')
      expect(rows()).toEqual([]); expect(text()).toContain('No positions match this filter')
      pick('account', 'IB')
      await w().loadOptionsProbability()
      expect(rows()).toEqual(['4'])                            // still IB + condors after the page reloads its data
      ;(document.querySelector('[data-filter-reset]') as HTMLElement).click()
      expect(rows()).toEqual(['1', '2', '3', '4', '5'])
    })
    it('an account that has gone from the data falls back to all', async () => {
      get.mockResolvedValue({ data: mixed() })
      await w().loadOptionsProbability()
      pick('account', 'TFSA')
      get.mockResolvedValue({ data: report([putRow({ id: 1, account: 'IB' })]) })
      await w().loadOptionsProbability()
      expect(rows()).toEqual(['1'])
    })
  })
  it('an iron condor shows both sides\' strikes and its combined odds', async () => {
    const ic = putRow({ id: 8, kind: 'Iron condor', condor: true, spread: true, strikesText: 'put 81/79, call 89.5/91.5', probProfit: 0.65, probBetween: 0.13, probMax: 0.22, maxProfit: 700, worstCase: -1300, history: { group: 'SPREAD', n: 0, losers: 0 } })
    get.mockResolvedValue({ data: report([ic]) })
    await w().loadOptionsProbability()
    const row = document.querySelector('[data-row="8"]')!
    expect(row.textContent).toContain('put 81/79, call 89.5/91.5'); expect(row.textContent).toContain('Iron condor'); expect(row.textContent).toContain('65%')
    expect(row.querySelector('[data-spread-odds]')!.textContent).toContain('between 13%'); expect(row.textContent).toContain('max loss 22%')
  })
  it('covered calls show the called-away odds, the cost of the shares and an exact outcome', async () => {
    const cc = putRow({ id: 3, kind: 'Covered call', strategy: 'COVERED_CALL', isCall: true, calledAway: true, coveredBasis: 140, intent: 'WHEEL', calledNote: 'if called away (a win)', assignmentWins: true, probProfit: 1, probAssigned: 0.69, probKeep: 0.31, worstCase: 4500, maxProfit: 949, expectedModel: 3900, expectedHistory: null,
      flags: [{ key: 'assign', level: 'info', text: 'expect to be called away' }] })
    get.mockResolvedValue({ data: report([cc]) })
    await w().loadOptionsProbability()
    const row = document.querySelector('[data-row="3"]')!
    expect(row.querySelector('[data-cc-odds]')!.textContent).toContain('called away 69%'); expect(row.querySelector('[data-cc-odds]')!.textContent).toContain('keep shares 31%')
    expect(row.textContent).toContain('Wheel, cost 140.00'); expect(row.textContent).toContain('if called away (a win)'); expect(row.textContent).toContain('$4,500')
    expect(row.textContent).toContain('n/a: outcomes are exact')
    expect(row.querySelector('[data-level]')!.getAttribute('data-level')).toBe('strong')
    expect(row.querySelector('[data-flag="assign"]')!.textContent).toBe('called away')
  })
  it('a Stockpiling call shows the target price and the failing chip', async () => {
    get.mockResolvedValue({ data: report([putRow({ id: 5, kind: 'Covered call', calledAway: true, coveredBasis: 60, intent: 'STOCKPILING', sticker: 120, assignmentWins: false, calledNote: 'if called away (below your target)', probAssigned: 0.7, probKeep: 0.3, probProfit: 0.3, worstCase: 3900,
      flags: [{ key: 'failing', level: 'warn', text: 'Failing: in the money and 40% below your target of 120.00' }] })]) })
    await w().loadOptionsProbability()
    const row = document.querySelector('[data-row="5"]')!
    expect(row.textContent).toContain('Stockpiling, cost 60.00, target 120.00'); expect(row.textContent).toContain('if called away (below your target)')
    expect(row.querySelector('[data-flag="failing"]')!.getAttribute('title')).toContain('40% below your target')
    expect(row.querySelector('[data-level]')!.getAttribute('data-level')).toBe('weak')
    expect(row.querySelector('[data-wrong]')!.className).toContain('text-amber-700')      // money, but not the plan
  })
  it('a call that would be assigned below your cost says so', async () => {
    get.mockResolvedValue({ data: report([putRow({ id: 4, kind: 'Covered call', calledAway: true, coveredBasis: 150, assignmentWins: false, probAssigned: 0.7, probKeep: 0.3, worstCase: -900 })]) })
    await w().loadOptionsProbability()
    expect(document.querySelector('[data-row="4"]')!.textContent).toContain('if called away (a loss)')
  })
  it('colours the chance by band', () => {
    const f = w().OptionsProbability.levelFor
    expect([f(0.9), f(0.8), f(0.7), f(0.55), f(0.3), f(null)]).toEqual(['strong', 'strong', 'good', 'fair', 'weak', 'none'])
  })
  it('shows why a trade could not be priced', async () => {
    get.mockResolvedValue({ data: report([putRow({ priced: false, error: 'No prices yet. The nightly job has not priced this trade.' })]) })
    await w().loadOptionsProbability()
    expect(document.querySelector('[data-row="1"]')!.getAttribute('data-priced')).toBe('no')
    expect(text()).toContain('No prices yet')
  })
  it('"Go" sends the price you typed and the row is re-worked; the cross goes back to the close', async () => {
    await w().loadOptionsProbability()
    const input = document.querySelector('[data-px-input="1"]') as HTMLInputElement
    input.value = '64.88'
    get.mockResolvedValue({ data: report([putRow({ source: 'price-now', stock: 64.88, plEstimated: true }), spreadRow()]) })
    ;(document.querySelector('[data-px-go="1"]') as HTMLElement).click()
    await tick()
    expect(get).toHaveBeenLastCalledWith('/api/reports/options-probability?px=' + encodeURIComponent('1:64.88'))
    expect(document.querySelector('[data-row="1"]')!.textContent).toContain('price now')
    expect(document.querySelector('[data-row="1"]')!.textContent).toContain('est.')
    get.mockResolvedValue({ data: report([putRow(), spreadRow()]) })
    ;(document.querySelector('[data-px-clear="1"]') as HTMLElement).click()
    await tick()
    expect(get).toHaveBeenLastCalledWith('/api/reports/options-probability')
  })
  it('pressing Enter in the box does the same as Go', async () => {
    await w().loadOptionsProbability()
    const input = document.querySelector('[data-px-input="1"]') as HTMLInputElement
    input.value = '101.5'
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()
    expect(get).toHaveBeenLastCalledWith('/api/reports/options-probability?px=' + encodeURIComponent('1:101.5'))
  })
  it('clicking a column heading sorts without going back to the server', async () => {
    await w().loadOptionsProbability()
    const calls = get.mock.calls.length
    ;(document.querySelector('[data-sort="probProfit"]') as HTMLElement).click()
    expect(get.mock.calls.length).toBe(calls)
    expect([...document.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row'))).toEqual(['2', '1'])
  })
  it('an empty or invalid price does not call the server with it', async () => {
    await w().loadOptionsProbability()
    ;(document.querySelector('[data-px-input="1"]') as HTMLInputElement).value = 'abc'
    ;(document.querySelector('[data-px-go="1"]') as HTMLElement).click()
    await tick()
    expect(get).toHaveBeenLastCalledWith('/api/reports/options-probability')
  })
  it('sorting by the chance of profit flips on a second click', async () => {
    await w().loadOptionsProbability()
    w().opSort('probProfit')
    expect([...document.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row'))).toEqual(['2', '1'])
    w().opSort('probProfit')
    expect([...document.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row'))).toEqual(['1', '2'])
  })
  it('flags appear as chips with the explanation on hover', async () => {
    get.mockResolvedValue({ data: report([putRow({ flags: [{ key: 'earnings', level: 'warn', text: 'Earnings 2027-01-10 fall before expiry' }] })]) })
    await w().loadOptionsProbability()
    const chip = document.querySelector('[data-flag="earnings"]')!
    expect(chip.getAttribute('title')).toContain('2027-01-10'); expect(chip.textContent).toBe('earnings')
  })
  it('escapes everything that comes from the server', async () => {
    get.mockResolvedValue({ data: report([putRow({ ticker: '<img src=x onerror=alert(1)>', account: '"><script>x</script>' })], { warnings: ['<b>bad</b>'], skipped: [{ ticker: '<i>x</i>', strategy: 'IRON_CONDOR' }] }) })
    await w().loadOptionsProbability()
    const html = document.getElementById('options-probability-content')!.innerHTML
    expect(html).not.toContain('<img'); expect(html).not.toContain('<script'); expect(html).not.toContain('<b>bad'); expect(html).not.toContain('<i>x')
  })
  it('lists what is not covered and shows an empty state', async () => {
    get.mockResolvedValue({ data: report([], { skipped: [{ ticker: 'SPX', strategy: 'IRON_CONDOR' }] }) })
    await w().loadOptionsProbability()
    expect(text()).toContain('No open short puts, covered calls, credit spreads or iron condors')
    expect(text()).toContain('Not covered here yet: SPX iron condor')
  })
  it('shows a message when the report fails to load', async () => {
    get.mockRejectedValue({ response: { data: { error: 'boom' } } })
    await w().loadOptionsProbability()
    expect(text()).toContain('could not be loaded: boom')
  })
  it('the history card says when there are too few losing trades', async () => {
    await w().loadOptionsProbability()
    const h = document.querySelector('[data-history="PUT"]')!.textContent!
    expect(h).toContain('3 closed'); expect(h).toContain('under 5 so not used')
    expect(document.querySelector('[data-history="CC"]')!.textContent).toContain('no closed trades yet')
  })
})
