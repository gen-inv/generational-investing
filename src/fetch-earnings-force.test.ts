import { describe, it, expect } from 'vitest'
import { readFileSync } from 'fs'

// The Fetch button on a company must always ask the provider again. It used to answer "Cached" for any date still in
// the future, so a wrong future date (MU showed Dec 23, the real one is Dec 17) could never be corrected.
describe('fetch-earnings is a forced fetch', () => {
  const src = readFileSync('src/routes/companies.ts', 'utf8').replace(/\r\n/g, '\n')
  const start = src.indexOf("routes.post('/api/companies/:id/fetch-earnings'")
  const body = src.slice(start, src.indexOf("routes.get('/api/companies/:id/research-status'"))
  it('has no cached shortcut and uses the shared date picker', () => {
    expect(start).toBeGreaterThan(-1)
    expect(body).not.toContain('no API call needed'); expect(body).not.toContain("source: 'Cached'")
    expect(body).toContain('pickEarningsDate(')
  })
  it('keeps the old date when the provider has none, and saves the estimate flag with a found date', () => {
    expect(body).toContain('earnings_estimated = ?')
    expect(body).toMatch(/if \(!pick\.date\)[\s\S]*?The date on file was not changed/)
  })
})
