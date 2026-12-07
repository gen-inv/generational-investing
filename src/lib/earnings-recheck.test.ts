import { describe, it, expect } from 'vitest'
import { needsEarnings, earningsDueForRecheck } from './refresh-company-data'

// A date inside the next 30 days is rechecked when it was last checked more than 7 days ago, even if it is not flagged
// as an estimate. (MU showed Dec 23 for weeks; the real day was Dec 17.)
const TODAY = '2026-12-07'
const row = (o: any = {}) => ({ ticker: 'MU', next_earnings_date: '2026-12-23', earnings_estimated: 0, refreshed_at: '2026-11-20 08:00:00', ...o }) as any

describe('earnings recheck policy', () => {
  it('rechecks a close, unflagged date that was last checked more than a week ago', () => {
    expect(earningsDueForRecheck(row(), TODAY)).toBe(true); expect(needsEarnings(row(), TODAY)).toBe(true)
  })
  it('leaves it alone when it was checked within the last 7 days', () => {
    expect(needsEarnings(row({ refreshed_at: '2026-12-02 09:00:00' }), TODAY)).toBe(false)
    expect(needsEarnings(row({ refreshed_at: '2026-11-30 09:00:00' }), TODAY)).toBe(true)
  })
  it('leaves a date more than 30 days away alone, and includes day 30', () => {
    expect(needsEarnings(row({ next_earnings_date: '2027-01-06' }), TODAY)).toBe(true)
    expect(needsEarnings(row({ next_earnings_date: '2027-01-07' }), TODAY)).toBe(false)
    expect(needsEarnings(row({ next_earnings_date: '2027-01-07', refreshed_at: null }), TODAY)).toBe(false)
  })
  it('never checked (no refresh time) counts as due when the date is close', () => {
    expect(needsEarnings(row({ refreshed_at: null }), TODAY)).toBe(true)
  })
  it('the old rules still hold: missing, passed or estimated dates are rechecked', () => {
    expect(needsEarnings(row({ next_earnings_date: null }), TODAY)).toBe(true)
    expect(needsEarnings(row({ next_earnings_date: '2026-12-01' }), TODAY)).toBe(true)
    expect(needsEarnings(row({ next_earnings_date: '2027-03-01', earnings_estimated: 1 }), TODAY)).toBe(true)
  })
  it('a date that has passed is not "due for recheck" (that is the missing/passed rule)', () => {
    expect(earningsDueForRecheck(row({ next_earnings_date: '2026-12-01' }), TODAY)).toBe(false)
  })
})
