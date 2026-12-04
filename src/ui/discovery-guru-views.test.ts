// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const src = fs.readFileSync(path.resolve(__dirname, '../../public/static/discovery.js'), 'utf8')
const w = () => window as any
w().eval(src)
const V = () => w().DiscoveryView
const NOW = Date.parse('2026-12-04T12:00:00Z')

const hold = (ticker: string, guru: string, filed: string, activity: string, extra: any = {}) => ({
  scan_type: 'guru', ticker, headline: guru + ' ' + activity, found_at: '2026-12-04T17:22:00Z',
  data: { current_holding: true, guru, activity, filing_date: filed, ...extra },
})
const disc = (ticker: string, found = '2026-11-20T00:00:00Z') => ({ scan_type: 'guru', ticker, headline: 'found ' + ticker, found_at: found, data: { k: 1 } })
const state = (findings: any[]) => ({ scans: [], findings })
const list = (findings: any[], view?: string) => V().render(state(findings), 'guru', NOW, view ? { guruView: view } : undefined).list
const order = (html: string, tickers: string[]) => tickers.map((t) => html.indexOf('>' + t + '<'))

describe('Guru activity: sub-tabs', () => {
  const rows = [
    hold('NVDA', 'Tiger', '2026-11-16', 'ADDED'),
    hold('CRM', 'Hillman', '2026-11-16', 'REDUCED'),
    disc('MCO'),
    hold('NFLX', 'Greenlea', '2026-11-16', 'EXITED'),
    hold('GOOGL', 'Lone Pine', '2026-11-16', 'NEW'),
    hold('SHOP', 'Polen', '2026-11-13', 'ADDED', { side: 'sell' }),
  ]
  it('the tab is called Guru activity', () => {
    expect(V().TABS.guru.label).toBe('Guru activity')
  })
  it('shows the three sub-tabs with their counts, and marks the active one', () => {
    const html = list(rows, 'buys')
    expect(html).toContain('>Current Holdings - Purchases (2)</button>')
    expect(html).toContain('>Current Holdings - Sells (3)</button>')
    expect(html).toContain('>Discovery (1)</button>')
    expect(html).toMatch(/data-guru-view="buys" class="[^"]*bg-brand-teal text-white/)
    expect(html).not.toMatch(/data-guru-view="sells" class="[^"]*bg-brand-teal/)
  })
  it('Purchases holds only current-holding buys, Sells only sales (by activity or by side), Discovery the rest', () => {
    const b = list(rows, 'buys'), s = list(rows, 'sells'), d = list(rows, 'discovery')
    expect(b).toContain('>NVDA<'); expect(b).toContain('>GOOGL<')
    for (const t of ['CRM', 'NFLX', 'SHOP', 'MCO']) expect(b).not.toContain('>' + t + '<')
    for (const t of ['CRM', 'NFLX', 'SHOP']) expect(s).toContain('>' + t + '<')
    for (const t of ['NVDA', 'GOOGL', 'MCO']) expect(s).not.toContain('>' + t + '<')
    expect(d).toContain('>MCO<')
    for (const t of ['NVDA', 'CRM', 'GOOGL']) expect(d).not.toContain('>' + t + '<')
  })
  it('sorts holdings by ticker, then newest filing, then guru', () => {
    const r = [
      hold('V', 'Polen', '2026-11-13', 'ADDED'), hold('MU', 'Tepper', '2026-11-16', 'ADDED'),
      hold('V', 'Akre', '2026-11-13', 'ADDED'), hold('V', 'Lone Pine', '2026-11-16', 'ADDED'), hold('CMG', 'Zed', '2026-10-01', 'NEW'),
    ]
    const html = list(r, 'buys')
    const at = (t: string, g: string) => html.indexOf(g + ' ADDED', html.indexOf('>' + t + '<'))
    expect(html.indexOf('>CMG<')).toBeLessThan(html.indexOf('>MU<'))
    expect(html.indexOf('>MU<')).toBeLessThan(html.indexOf('>V<'))
    const rows3 = [...html.matchAll(/<span class="font-bold w-20 shrink-0">(\w+)<\/span><span class="flex-1"><span class="text-gray-800">([^<]*)</g)].map((m) => m[1] + ':' + m[2])
    expect(rows3).toEqual(['CMG:Zed NEW', 'MU:Tepper ADDED', 'V:Lone Pine ADDED', 'V:Akre ADDED', 'V:Polen ADDED'])
    expect(at('V', 'Lone Pine')).toBeGreaterThan(-1)
  })
  it('keeps the Discovery view in the order the server sent (newest first)', () => {
    const html = list([disc('ZZZ', '2026-11-25T00:00:00Z'), disc('AAA', '2026-11-20T00:00:00Z')], 'discovery')
    expect(html.indexOf('>ZZZ<')).toBeLessThan(html.indexOf('>AAA<'))
  })
  it('each view has its own empty text', () => {
    expect(list([], 'buys')).toContain('No guru purchases of companies you hold')
    expect(list([], 'sells')).toContain('No guru sales of companies you hold')
    expect(list([], 'discovery')).toContain('No guru purchases have been reported yet')
  })
  it('without a view the list is unchanged: every finding, no sub-tabs', () => {
    const html = list(rows)
    expect(html).not.toContain('data-guru-view')
    for (const t of ['NVDA', 'CRM', 'MCO', 'NFLX', 'GOOGL', 'SHOP']) expect(html).toContain('>' + t + '<')
  })
  it('the page asks for up to 500 findings and wires the sub-tab buttons', () => {
    expect(src).toContain("'/api/research/discovery?limit=500'")
    expect(src).toContain('guruView: current.guruView')
    expect(src).toContain("current.guruView = b.getAttribute('data-guru-view')")
  })
  it('the top-level button says Guru activity', () => {
    const fe = fs.readFileSync(path.resolve(__dirname, '../routes/frontend.ts'), 'utf8')
    expect(fe).toContain('>Guru activity</button>')
    expect(fe).not.toContain('>Guru purchases</button>')
  })
})
