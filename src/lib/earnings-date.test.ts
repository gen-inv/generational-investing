import { describe, it, expect } from 'vitest'
import { pickEarningsDate } from './earnings-date'
import { parseSummary } from './refresh-company-data'

const ts = (d: string) => ({ raw: Date.parse(d + 'T21:00:00Z') / 1000 })
const TODAY = '2026-12-07'

describe('pickEarningsDate', () => {
  it('uses the start of an unconfirmed window, not its end (MU: Dec 17 to Dec 23)', () => {
    const p = pickEarningsDate({ earningsTimestampStart: ts('2026-12-17'), earningsTimestampEnd: ts('2026-12-23'), earningsTimestamp: ts('2026-12-17') }, TODAY)
    expect(p.date).toBe('2026-12-17'); expect(p.estimated).toBe(true)
  })
  it('a confirmed date (same day everywhere) is not an estimate', () => {
    const d = ts('2026-12-17')
    const p = pickEarningsDate({ earningsTimestampStart: d, earningsTimestampEnd: d, earningsTimestamp: d }, TODAY)
    expect(p).toMatchObject({ date: '2026-12-17', estimated: false })
  })
  it('works with only an end, only a start, or plain numbers', () => {
    expect(pickEarningsDate({ earningsTimestampEnd: ts('2026-12-23') }, TODAY).date).toBe('2026-12-23')
    expect(pickEarningsDate({ earningsTimestampStart: ts('2026-12-17') }, TODAY).date).toBe('2026-12-17')
    expect(pickEarningsDate({ earningsTimestamp: Date.parse('2026-12-20T00:00:00Z') / 1000 }, TODAY).date).toBe('2026-12-20')
  })
  it('ignores dates already passed when a later one exists', () => {
    const p = pickEarningsDate({ earningsTimestampStart: ts('2026-09-20'), earningsTimestampEnd: ts('2026-12-23') }, TODAY)
    expect(p.date).toBe('2026-12-23')
  })
  it('with only a past date, assumes a quarter later and flags it as estimated', () => {
    const p = pickEarningsDate({ earningsTimestamp: ts('2026-10-01') }, TODAY)
    expect(p).toMatchObject({ date: '2027-01-01', estimated: true })
    expect(pickEarningsDate({ earningsTimestamp: ts('2025-01-01') }, TODAY).date).toBeNull()
  })
  it('no timestamps, no date; junk input does not throw', () => {
    expect(pickEarningsDate({}, TODAY).date).toBeNull()
    expect(pickEarningsDate(null, TODAY).date).toBeNull()
  })
  it('the nightly refresh reads the date the same way', () => {
    const json = { quoteResponse: { result: [{ marketCap: { raw: 1e11 }, earningsTimestampStart: ts('2026-12-17'), earningsTimestampEnd: ts('2026-12-23') }] } }
    expect(parseSummary(json, TODAY)).toMatchObject({ marketCap: 1e11, earningsDate: '2026-12-17', estimated: true })
  })
})
