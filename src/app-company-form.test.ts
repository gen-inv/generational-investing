import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// showCompanyForm is add-only since the company edit screen was removed (9807ed9).
const app = readFileSync('public/static/app.js', 'utf8').replace(/\r\n/g, '\n')
const start = app.indexOf('function showCompanyForm(')
const next = app.slice(start + 10).search(/\n(async )?function /)
const body = app.slice(start, next === -1 ? undefined : start + 10 + next)

describe('showCompanyForm is add-only', () => {
  it('exists and takes no arguments', () => {
    expect(start).toBeGreaterThan(-1)
    expect(app.slice(start, start + 40)).toContain('function showCompanyForm()')
  })
  it('has no edit-mode leftovers', () => {
    expect(body.length).toBeGreaterThan(200)
    expect(body).not.toMatch(/isEdit/)
    expect(body).not.toMatch(/companyId/)
  })
  it('is never called with an id', () => {
    const front = readFileSync('src/routes/frontend.ts', 'utf8')
    expect(front).toMatch(/addForCurrentTab\(\)/)   // the Add button picks company or ETF
    const tab = readFileSync('public/static/etf-tab.js', 'utf8')
    expect(tab).toMatch(/showCompanyForm\(\)/); expect(tab).not.toMatch(/showCompanyForm\(\s*[^)\s]/)
    expect(front).not.toMatch(/showCompanyForm\(\s*[^)\s]/)
  })
})
