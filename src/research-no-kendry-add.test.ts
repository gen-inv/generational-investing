import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// Rob decided (2026-12-03): Kendry never adds companies. Discovery is informational and
// Rob adds anything he wants himself on the website, so the research API has no add endpoint.
describe('the research API cannot add a company to the roster', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'research-api.ts'), 'utf8')
  it('has no add-to-roster route', () => {
    expect(src).not.toContain('add-to-roster')
  })
  it('no longer imports the roster add logic', () => {
    expect(src).not.toContain('addCompanyToRoster')
  })
})
