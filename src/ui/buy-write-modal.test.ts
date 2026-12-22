// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import fs from 'fs'
import path from 'path'
import * as Calc from '../lib/calc'

const load = (f: string) => (window as any).eval(fs.readFileSync(path.resolve(__dirname, '../../public/static/' + f), 'utf8'))
const w = () => window as any

const companies = [
  { id: 1, ticker: 'ABC', company_name: 'Alpha Beta Corp', buy_price: 48, kind: 'stock' },
  { id: 2, ticker: 'ETFX', company_name: 'Some ETF', buy_price: null, kind: 'etf' },
]
const accounts = [
  { id: 10, account_name: 'Questrade', account_type: 'RRSP' },
  { id: 11, account_name: 'Cash USD', account_type: 'Cash' },
]
let api: any

const type = (name: string, value: string) => {
  const el = document.querySelector(`#buyWriteForm [name="${name}"]`) as HTMLInputElement
  el.value = value
  el.dispatchEvent(new Event('input', { bubbles: true }))
}
const choose = (name: string, value: string) => {
  const el = document.querySelector(`#buyWriteForm [name="${name}"]`) as HTMLSelectElement
  el.value = value
  el.dispatchEvent(new Event('change', { bubbles: true }))
}
const analysis = () => document.getElementById('bw-analysis')!.textContent!.replace(/\s+/g, ' ')
const warnings = () => [...document.querySelectorAll('[data-mk="warning"]')].map((e) => e.textContent!)
const open = async () => { await w().showBuyWriteForm() }
const submit = () => document.getElementById('buyWriteForm')!.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
// 2 contracts, stock 50, the 49 call for 2.60, 5 + 5 commission, 30 days
const fillItm = () => {
  choose('company_id', '1'); choose('account_id', '10')
  type('quantity', '2'); type('stock_price', '50'); type('stock_commission', '5')
  type('strike_price', '49'); type('premium', '2.6'); type('option_commission', '5')
  type('trade_date', '2026-12-22'); type('expiration_date', '2027-01-21')
}

beforeEach(() => {
  document.body.innerHTML = ''
  api = { get: vi.fn(async () => ({ data: { accounts } })), post: vi.fn(async () => ({ data: {} })) }
  const g = w()
  g.api = api; g.Calc = Calc; g.alert = vi.fn(); g.showSection = vi.fn()
  g.fetchCompaniesWithResearch = vi.fn(async () => companies)
  g.loadStocks = vi.fn(); g.loadOptions = vi.fn(); g.loadDashboard = vi.fn()
  if (!g.ModalKit) load('modal-kit.js')
  load('modal-buy-write.js')
})

describe('Add Buy-Write modal', () => {
  it('opens with its own light-blue header, titled Add Buy-Write, with both legs to fill in', async () => {
    await open()
    const modal = document.getElementById('buy-write-modal')!
    expect(modal).toBeTruthy()
    expect(modal.querySelector('[data-mk="header"]')!.className).toContain('from-sky-500')
    expect(modal.querySelector('[data-mk="header"]')!.className).not.toContain('from-amber')
    expect(modal.textContent).toContain('Add Buy-Write')
    expect(modal.textContent).toContain('1. Buy the shares')
    expect(modal.textContent).toContain('2. Sell the call')
    expect(modal.textContent).toContain('Questrade (RRSP)')
    expect(modal.textContent).toContain('ABC - Alpha Beta Corp')
  })

  it('the light blue is its own colour: other windows keep theirs', () => {
    const K = w().ModalKit
    expect(K.theme('COVERED_CALL').header).toContain('from-amber-600')
    expect(K.theme('LONG_CALL').header).toContain('from-sky-600')
    expect(K.theme('STOCK').header).toContain('from-blue-600')
    expect(K.theme('BUY_WRITE').header).toBe('bg-gradient-to-r from-sky-500 to-sky-600')
    expect(K.theme('BUY_WRITE').button).toBe('bg-sky-600 hover:bg-sky-700')
  })

  it('asks for the numbers until contracts, stock price, strike and premium are in', async () => {
    await open()
    expect(analysis()).toContain('Enter contracts, stock price, strike and premium')
    type('stock_price', '50'); type('strike_price', '49')
    expect(analysis()).toContain('Enter contracts, stock price, strike and premium')
  })

  it('live analysis of both legs together matches the tested calculation', async () => {
    await open(); fillItm()
    const t = analysis()
    expect(t).toContain('Shares 200 2 contracts')
    expect(t).toContain('Stock cost $10,000.00')
    expect(t).toContain('Call premium received +$520.00')
    expect(t).toContain('Commissions (both legs) $10.00')
    expect(t).toContain('Cash required (net debit) $9,490.00')
    expect(t).toMatch(/Return if called away 3\.27% \+\$310\.00 39\.7% annualized/)
    expect(t).toMatch(/Return if Call Expires Worthless 5\.37% \+\$510\.00 65\.4% annualized/)
    expect(t).toContain('Break-even price $47.45 / share')
    expect(t).toContain('Downside protection 5.10%')
    expect(t).toContain('Intrinsic value $1.00 / share')
    expect(t).toContain('Time value $1.60 / share')
    expect(t).toContain('Days to expiry 30')
    expect(t).toContain('2.0% in the money')
  })

  it('shows the stock-move table with six columns and the capped gain', async () => {
    await open(); fillItm()
    const table = document.querySelector('#bw-analysis [data-mk="scenarios"] table')!
    expect(table.querySelectorAll('thead th').length).toBe(7)           // label + six moves
    expect(table.textContent).toContain('-20%'); expect(table.textContent).toContain('+10%')
    expect(table.textContent).toContain('Called away'); expect(table.textContent).toContain('Expires')
    const text = table.textContent!.replace(/\s+/g, ' ')
    expect(text).toContain('+$310.00')                                  // flat and up: called away at 49
    expect(text).toContain('-$')                                         // the -20% column loses money
  })

  it('updates as the inputs change', async () => {
    await open(); fillItm()
    const first = analysis()
    type('premium', '3')
    expect(analysis()).not.toEqual(first)
    expect(analysis()).toContain('Call premium received +$600.00')
  })

  it('warns about early assignment for an in-the-money call, not for at the money', async () => {
    await open(); fillItm()
    expect(warnings().some((x) => /In-the-money call.*ex-dividend/.test(x))).toBe(true)
    type('strike_price', '50')
    expect(warnings().some((x) => /In-the-money call/.test(x))).toBe(false)
  })

  it('warns when even being called away loses money', async () => {
    await open(); fillItm()
    type('strike_price', '44'); type('premium', '2.6')
    expect(warnings().some((x) => /loses \$/.test(x) && /below your net cost/.test(x))).toBe(true)
  })

  it('shows the research target buy price and warns when the stock price is above it', async () => {
    await open()
    choose('company_id', '1')
    expect(document.getElementById('bw-buy-price-info')!.classList.contains('hidden')).toBe(false)
    expect(document.getElementById('bw-target-buy-price')!.textContent).toBe('$48.00')
    fillItm()
    expect(warnings().some((x) => /above your research target buy price of \$48\.00/.test(x))).toBe(true)
    type('stock_price', '45'); type('strike_price', '45')
    expect(warnings().some((x) => /target buy price/.test(x))).toBe(false)
    choose('company_id', '2')
    expect(document.getElementById('bw-buy-price-info')!.classList.contains('hidden')).toBe(true)
  })

  it('defaults the trade date to the local date, not the UTC date', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 26, 20, 30))
    try {
      await open()
      expect((document.querySelector('#buyWriteForm [name="trade_date"]') as HTMLInputElement).value).toBe('2026-10-26')
    } finally { vi.useRealTimers() }
  })

  it('saves both legs in one request, then refreshes the lists', async () => {
    await open(); fillItm(); type('notes', 'ATM wheel')
    submit()
    await vi.waitFor(() => expect(api.post).toHaveBeenCalled())
    expect(api.post).toHaveBeenCalledWith('/api/stocks/buy-write', {
      company_id: 1, account_id: 10, quantity: 2, stock_price: 50, stock_commission: 5,
      strike_price: 49, premium: 2.6, option_commission: 5, expiration_date: '2027-01-21', trade_date: '2026-12-22', notes: 'ATM wheel',
    })
    await vi.waitFor(() => expect(w().loadStocks).toHaveBeenCalled())
    expect(w().loadOptions).toHaveBeenCalled(); expect(w().loadDashboard).toHaveBeenCalled()
    expect(w().alert.mock.calls[0][0]).toContain('Buy-write recorded')
    expect(document.getElementById('buy-write-modal')).toBeNull()
  })

  it('will not save without a company, or with the call expiring before the trade date', async () => {
    await open(); fillItm(); choose('company_id', '')
    submit(); await Promise.resolve()
    expect(api.post).not.toHaveBeenCalled(); expect(w().alert).toHaveBeenCalledWith('Please select a company')
    choose('company_id', '1'); type('expiration_date', '2026-12-01')
    submit(); await Promise.resolve()
    expect(api.post).not.toHaveBeenCalled(); expect(w().alert).toHaveBeenCalledWith('The call cannot expire before the trade date')
  })

  it('a server error is shown and the window stays open with everything typed', async () => {
    api.post.mockRejectedValueOnce({ response: { data: { error: 'Account not found' } } })
    await open(); fillItm()
    submit()
    await vi.waitFor(() => expect(w().alert).toHaveBeenCalledWith('Account not found'))
    expect(document.getElementById('buy-write-modal')).not.toBeNull()
    expect((document.querySelector('#buyWriteForm [name="premium"]') as HTMLInputElement).value).toBe('2.6')
  })

  it('Cancel and the X close the window without saving', async () => {
    await open()
    ;(document.querySelector('[data-mk="cancel"]') as HTMLElement).click()
    expect(document.getElementById('buy-write-modal')).toBeNull()
    await open()
    ;(document.querySelector('[data-mk="x"]') as HTMLElement).click()
    expect(document.getElementById('buy-write-modal')).toBeNull()
    expect(api.post).not.toHaveBeenCalled()
  })

  it('sends you to add companies or accounts first when there are none', async () => {
    w().fetchCompaniesWithResearch = vi.fn(async () => [])
    await open()
    expect(w().alert).toHaveBeenCalledWith('Please add companies first before creating a buy-write.')
    expect(w().showSection).toHaveBeenCalledWith('companies')
    w().fetchCompaniesWithResearch = vi.fn(async () => companies)
    api.get.mockResolvedValueOnce({ data: { accounts: [] } })
    await open()
    expect(w().showSection).toHaveBeenCalledWith('accounts')
    expect(document.getElementById('buy-write-modal')).toBeNull()
  })
})
