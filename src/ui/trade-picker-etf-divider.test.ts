import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'

// Both trade pickers list companies first, then a disabled "----ETFs----" line, then the ETFs.
const K = { esc: (s: any) => String(s) }
const rows = [
  { id: 1, ticker: 'AAPL', company_name: 'Apple', kind: 'stock' }, { id: 2, ticker: 'MSFT', company_name: 'Microsoft' },
  { id: 3, ticker: 'GDX', company_name: 'Gold Miners', kind: 'etf' }, { id: 4, ticker: 'SPY', company_name: 'S&P 500', kind: 'etf' },
]
for (const file of ['public/static/modal-stock.js', 'public/static/modal-option.js']) {
  describe(file, () => {
    const src = readFileSync(file, 'utf8')
    const m = src.match(/companies\.map\(\(c, i\) =>[\s\S]*?\)\.join\(''\)/)
    it('has the divider expression', () => { expect(m).not.toBeNull() })
    const build = (companies: any[]) => new Function('companies', 'K', 'return ' + m![0])(companies, K) as string
    it('puts one disabled divider before the first ETF only', () => {
      const html = build(rows)
      expect(html.split('----ETFs----').length - 1).toBe(1)
      expect(html.indexOf('MSFT')).toBeLessThan(html.indexOf('----ETFs----')); expect(html.indexOf('----ETFs----')).toBeLessThan(html.indexOf('GDX'))
      expect(html).toContain('disabled>----ETFs----')
    })
    it('adds no divider without ETFs, and none when the list starts with ETFs only after companies', () => {
      expect(build(rows.slice(0, 2))).not.toContain('----ETFs----')
    })
  })
}
