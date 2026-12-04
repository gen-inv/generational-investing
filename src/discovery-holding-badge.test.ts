import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

// A finding marked current_holding shows a CURRENT HOLDING badge on the Discovery page (Guru purchases tab).
const js = readFileSync('public/static/discovery.js', 'utf8').replace(/\r\n/g, '\n')

describe('Discovery page: CURRENT HOLDING badge', () => {
  it('is drawn only when the finding data says current_holding is true', () => {
    expect(js).toContain("f.data && f.data.current_holding === true")
    expect(js).toContain('data-current-holding="1"')
    expect(js).toContain('>CURRENT HOLDING</span>')
  })
  it('sits next to the tier and status badges in each finding row', () => {
    expect(js).toMatch(/escapeHtml\(f\.headline\) \+ '<\/span>' \+ tier \+ held \+ statusBadge\(f\.status\)/)
  })
  it('the empty-list text mentions holdings', () => {
    expect(js).toContain('plus any guru purchase of a company you hold')
  })
})
