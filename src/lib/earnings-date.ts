// Picks the next earnings date out of a FinanceBird (Yahoo-style) summary.
// The provider gives up to three timestamps: the start and end of an earnings window, and "earningsTimestamp".
// A confirmed date has the same day in all of them; an unconfirmed one is a window (start earlier than end).
// The earliest date that is still ahead is used (the safe one to plan around), and a window is flagged as estimated
// so the nightly refresh keeps checking until the company announces the day.

export type EarningsPick = { date: string | null; estimated: boolean; start: string | null; end: string | null; stamp: string | null }

function rawNumber(v: any): number | null {
  if (typeof v === 'number') return v
  if (v && typeof v.raw === 'number') return v.raw
  return null
}
const dayOf = (n: number | null): string | null => (n ? new Date(n * 1000).toISOString().slice(0, 10) : null)

export function pickEarningsDate(result: any, today: string): EarningsPick {
  const start = dayOf(rawNumber(result && result.earningsTimestampStart))
  const end = dayOf(rawNumber(result && result.earningsTimestampEnd))
  const stamp = dayOf(rawNumber(result && result.earningsTimestamp))
  const known = [start, stamp, end].filter((d): d is string => !!d)
  const ahead = known.filter((d) => d >= today).sort()
  if (ahead.length) return { date: ahead[0], estimated: !!start && !!end && start !== end, start, end, stamp }
  if (!known.length) return { date: null, estimated: false, start, end, stamp }
  // the provider only knows the last report: assume the next one is a quarter later
  const last = new Date(known.sort().reverse()[0] + 'T00:00:00Z')
  last.setUTCMonth(last.getUTCMonth() + 3)
  const est = last.toISOString().slice(0, 10)
  return est >= today ? { date: est, estimated: true, start, end, stamp } : { date: null, estimated: false, start, end, stamp }
}
