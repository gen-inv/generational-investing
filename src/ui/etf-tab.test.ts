// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'fs'
import path from 'path'

const src = fs.readFileSync(path.resolve(__dirname, '../../public/static/etf-tab.js'), 'utf8')
const w = () => window as any
w().eval(src)
const E = () => w().EtfTab

const SECTION = '<div id="companies-section"><div><h2>Companies/ETFs</h2>' +
  '<button data-companies-tab="companies">Companies</button><button data-companies-tab="etfs">ETFs</button>' +
  '<span id="companies-filter-count"></span><select id="companies-filter"></select>' +
  '<button id="companies-add-btn"><span id="companies-add-label">Add Company</span></button></div><div class="card" id="stock-card">stocks</div></div>'
const row = (o: any = {}) => ({ id: 5, ticker: 'SPY', company_name: 'SPDR S&P 500 ETF Trust', kind: 'etf', avg_volume: 9_000_000, avg_volume_checked_at: '2026-12-05 08:15:00', ...o })

beforeEach(() => { document.body.innerHTML = SECTION; localStorage.clear(); E().setTab('companies') })

describe('ETFs tab: rows', () => {
  it('classifies each ETF: ok, below 500,000, index, unchecked, unavailable', () => {
    const k = (o: any) => E().statusFor(row(o)).key
    expect(k({})).toBe('ok'); expect(k({ avg_volume: 500000 })).toBe('low'); expect(k({ avg_volume: 500001 })).toBe('ok')
    expect(k({ ticker: '^SPX', avg_volume: null })).toBe('index')
    expect(k({ avg_volume: null, avg_volume_checked_at: null })).toBe('unchecked')
    expect(k({ avg_volume: null })).toBe('unavailable')
  })
  it('lists ETFs A-Z with volume, check date, a status badge and a delete button', () => {
    const html = E().rowsHtml([row({ id: 2, ticker: 'XLE', avg_volume: 400000 }), row({ id: 1, ticker: 'BND' })])
    expect(html.indexOf('data-etf-row="BND"')).toBeLessThan(html.indexOf('data-etf-row="XLE"'))
    expect(html).toContain('9,000,000'); expect(html).toContain('Dec 5, 2026')
    expect(html).toContain('data-etf-status="low"'); expect(html).toContain('Below 500,000: not scanned'); expect(html).toContain('deleteCompany(2)')
  })
  it('a placeholder name (the ticker) shows as pending, and an empty list explains itself', () => {
    expect(E().rowsHtml([row({ company_name: 'SPY' })])).toContain('name pending')
    expect(E().rowsHtml([])).toContain('No ETFs yet')
  })
  it('escapes names and tickers from Yahoo', () => {
    const html = E().rowsHtml([row({ ticker: '<b>', company_name: '<img src=x onerror=alert(1)>', id: '1);alert(1' })])
    expect(html).not.toContain('<img'); expect(html).not.toContain('<b>'); expect(html).not.toContain('1);alert(1'); expect(html).toContain('deleteCompany(NaN)')
  })
})

describe('ETFs tab: screen', () => {
  it('update() draws the card with the footnote about the 500,000 rule', () => {
    E().update([row()])
    const card = document.getElementById('etf-card')!
    expect(card.textContent).toContain('SPY'); expect(card.textContent).toContain('more than 500,000 shares a day')
  })
  it('switching tabs swaps the cards, hides the roster filter and renames the Add button', () => {
    E().update([row()])
    const stock = document.getElementById('stock-card')!, etf = document.getElementById('etf-card')!
    expect([stock.classList.contains('hidden'), etf.classList.contains('hidden')]).toEqual([false, true])
    expect(document.getElementById('companies-add-label')!.textContent).toBe('Add Company')
    E().setTab('etfs')
    expect([stock.classList.contains('hidden'), etf.classList.contains('hidden')]).toEqual([true, false])
    expect(document.getElementById('companies-filter')!.classList.contains('hidden')).toBe(true)
    expect(document.getElementById('companies-add-label')!.textContent).toBe('Add ETF')
    expect(document.querySelector('[data-companies-tab="etfs"]')!.className).toContain('bg-brand-teal')
    expect(localStorage.getItem('companiesTab')).toBe('etfs')
    E().setTab('companies')
    expect(document.getElementById('companies-filter')!.classList.contains('hidden')).toBe(false)
  })
  it('the Add button opens the ETF form on the ETFs tab and the company form on the Companies tab', () => {
    const showCompanyForm = vi.fn(); w().showCompanyForm = showCompanyForm
    E().addForCurrentTab(); expect(showCompanyForm).toHaveBeenCalledTimes(1)
    E().setTab('etfs'); E().addForCurrentTab()
    expect(showCompanyForm).toHaveBeenCalledTimes(1); expect(document.getElementById('etf-form-modal')).not.toBeNull()
  })
})

describe('ETFs tab: add form', () => {
  const open = () => { E().setTab('etfs'); E().showForm(); return document.getElementById('etf-form-modal')! }
  const submit = async (m: HTMLElement, ticker: string) => {
    ;(m.querySelector('input[name="ticker"]') as HTMLInputElement).value = ticker
    ;(m.querySelector('#etfForm') as HTMLFormElement).dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }))
    await new Promise((r) => setTimeout(r, 0))
  }
  it('posts the ticker upper-cased, then closes, reloads the list and says so', async () => {
    const post = vi.fn(async () => ({ data: { company_name: 'SPDR S&P 500 ETF Trust' } })); w().api = { post }
    const loadCompanies = vi.fn(), showNotification = vi.fn(); w().loadCompanies = loadCompanies; w().showNotification = showNotification
    const m = open(); await submit(m, ' spy ')
    expect(post).toHaveBeenCalledWith('/api/etfs', { ticker: 'SPY' })
    expect(document.getElementById('etf-form-modal')).toBeNull(); expect(loadCompanies).toHaveBeenCalled()
    expect(showNotification.mock.calls[0][0]).toContain('SPDR S&P 500 ETF Trust added')
  })
  it('keeps the form open and shows the reason when the ETF is refused', async () => {
    w().api = { post: vi.fn(async () => { throw { response: { data: { error: 'NVDY averages 312,345 shares a day over the last 3 months; an ETF needs more than 500,000. Nothing was added.' } } } }) }
    const m = open(); await submit(m, 'nvdy')
    expect(document.getElementById('etf-form-modal')).not.toBeNull()
    expect(m.querySelector('[data-etf-error]')!.textContent).toContain('312,345')
    expect((m.querySelector('[data-etf-save]') as HTMLButtonElement).disabled).toBe(false)
  })
  it('cancel closes it without posting', () => {
    const post = vi.fn(); w().api = { post }
    const m = open(); ;(m.querySelector('[data-etf-cancel]') as HTMLElement).click()
    expect(document.getElementById('etf-form-modal')).toBeNull(); expect(post).not.toHaveBeenCalled()
  })
})
