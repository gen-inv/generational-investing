import { describe, it, expect } from 'vitest'
import { describeRemoved } from './removed-company'

describe('describing a removed company', () => {
  it('lists every kept result', () => {
    const s = describeRemoved({
      symbol: 'CRM', removed_at: '2026-12-03 18:00:00', quick_five_pass: 1, quick_five_status: 'passed', quick_five_assessed: '2026-11-13',
      scoresheet_pct: 81.6, scoresheet_grade: 'A', fit_rating: 5, anti_fragile_score: 27, blended_buy_price: 174.87,
    })
    expect(s).toContain('CRM was researched before, and its research was deleted on 2026-12-03.')
    expect(s).toContain('Quick-5 passed (assessed 2026-11-13)')
    expect(s).toContain('scoresheet 82% (grade A), fit rating 5')
    expect(s).toContain('anti-fragile 27')
    expect(s).toContain('buy price $174.87')
  })
  it('says a failed Quick-5 plainly', () => {
    expect(describeRemoved({ symbol: 'XYZ', removed_at: '2026-12-03', quick_five_pass: 0, quick_five_status: 'disqualified' })).toContain('Quick-5 did not pass')
  })
  it('handles a company with nothing kept', () => {
    expect(describeRemoved({ symbol: 'XYZ', removed_at: '2026-12-03' })).toContain('No scores were kept.')
  })
  it('falls back to the status text when there is no pass flag', () => {
    expect(describeRemoved({ symbol: 'XYZ', removed_at: '2026-12-03', quick_five_status: 'in review' })).toContain('Quick-5 in review')
  })
})
