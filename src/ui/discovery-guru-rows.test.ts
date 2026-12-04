// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const src = fs.readFileSync(path.resolve(__dirname, '../../public/static/discovery.js'), 'utf8')
const w = () => window as any
w().eval(src)
const V = () => w().DiscoveryView
const NOW = Date.parse('2026-12-04T12:00:00Z')

const hold = (ticker: string, activity: string, shares: any, prior: any) => ({
  scan_type: 'guru', ticker, headline: 'Guru: ' + activity, found_at: '2026-12-04T17:22:00Z',
  data: { current_holding: true, guru: 'Guru', activity, filing_date: '2026-11-16', shares, prior_shares: prior },
})
const html = (f: any, view: string) => V().render({ scans: [], findings: [f] }, 'guru', NOW, { guruView: view }).list

describe('Guru activity rows', () => {
  it('shows the share count before and after, with the change', () => {
    expect(html(hold('NVDA', 'ADDED', 1500, 1200), 'buys')).toContain('Shares: 1,200 &rarr; 1,500 (+300)')
    expect(html(hold('CRM', 'REDUCED', 800, 1000), 'sells')).toContain('Shares: 1,000 &rarr; 800 (-200)')
    expect(html(hold('GOOGL', 'NEW', 50, 0), 'buys')).toContain('Shares: 0 &rarr; 50 (+50)')
  })
  it('shows no share line when the row has no share counts, or is not a current holding', () => {
    expect(html(hold('X', 'ADDED', null, 5), 'buys')).not.toContain('data-shares-line')
    const plain = { scan_type: 'guru', ticker: 'MCO', headline: 'h', found_at: '2026-10-18T00:00:00Z', data: { shares: 5, prior_shares: 1 } }
    expect(html(plain, 'discovery')).not.toContain('data-shares-line')
  })
  it('puts a light red background on a SOLD OUT row only', () => {
    const sold = html(hold('NFLX', 'EXITED', 0, 900), 'sells')
    expect(sold).toContain('data-row-kind="sold-out"'); expect(sold).toContain('bg-red-100'); expect(sold).toContain('Shares: 900 &rarr; 0 (-900)')
    const trim = html(hold('CRM', 'REDUCED', 800, 1000), 'sells')
    expect(trim).toContain('data-row-kind="normal"'); expect(trim).not.toContain('bg-red-100')
    expect(html(hold('NVDA', 'ADDED', 2, 1), 'buys')).not.toContain('bg-red-100')
  })
  it('escapes nothing it should not: a hostile share count is shown as a number or not at all', () => {
    const evil = html(hold('X', 'ADDED', '<img src=x onerror=1>', 1), 'buys')
    expect(evil).not.toContain('<img'); expect(evil).not.toContain('data-shares-line')
  })
})
