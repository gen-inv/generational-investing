// picker_divider_site.mjs -- puts a disabled "----ETFs----" line between the companies and the ETFs in the stock and option trade pickers.
// The server already lists companies first, then ETFs. Run from the repo root: node picker_divider_site.mjs
// Every anchor must match exactly once or nothing is written. Backups: <file>.bak-<stamp>-picker
import fs from 'fs'
const STAMP = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-picker'
const FILES = ['public/static/modal-option.js', 'public/static/modal-stock.js']
const re = /companies\.map\(c =>([ \t]*\n[ \t]*`<option value="\$\{c\.id\}" data-buy-price)/g
const NEW = "companies.map((c, i) => (c.kind === 'etf' && (i === 0 || companies[i - 1].kind !== 'etf') ? '<option value=\"\" disabled>----ETFs----</option>' : '') +$1"
const TEST = `import { describe, it, expect } from 'vitest'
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
    const m = src.match(/companies\\.map\\(\\(c, i\\) =>[\\s\\S]*?\\)\\.join\\(''\\)/)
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
`
const plans = []; const misses = []
for (const f of FILES) {
  if (!fs.existsSync(f)) { misses.push(f + ' not found (run from the repo root)'); continue }
  const raw = fs.readFileSync(f, 'utf8'); const crlf = raw.includes('\r\n')
  if (crlf && /(^|[^\r])\n/.test(raw)) { misses.push(f + ' has mixed line endings; not touching it'); continue }
  const t = raw.replace(/\r\n/g, '\n')
  if (t.includes('----ETFs----')) { console.log('already applied: ' + f); continue }
  const n = (t.match(re) || []).length
  if (n !== 1) { misses.push(f + ': picker anchor matched ' + n + ' times (need 1)'); continue }
  plans.push({ f, out: t.replace(re, NEW), crlf })
}
const tf = 'src/ui/trade-picker-etf-divider.test.ts'
const addTest = !fs.existsSync(tf)
if (misses.length) { console.log('NOTHING WRITTEN:'); misses.forEach((m) => console.log('  - ' + m)); process.exit(1) }
for (const p of plans) { fs.copyFileSync(p.f, p.f + '.bak-' + STAMP); fs.writeFileSync(p.f, p.crlf ? p.out.replace(/\n/g, '\r\n') : p.out); console.log('patched ' + p.f) }
if (addTest) { fs.writeFileSync(tf, TEST); console.log('wrote ' + tf) }
if (!plans.length && !addTest) console.log('Nothing to do.')
