// Plain-language summary of a removed_companies tombstone, shown when Rob adds a ticker he deleted research for.

export function describeRemoved(t: any): string {
  const day = (v: any) => (v ? String(v).slice(0, 10) : 'an earlier date')
  const parts: string[] = []
  if (t.quick_five_pass != null || t.quick_five_status) {
    const verdict = t.quick_five_pass === 1 ? 'passed' : t.quick_five_pass === 0 ? 'did not pass' : String(t.quick_five_status)
    parts.push(`Quick-5 ${verdict}${t.quick_five_assessed ? ` (assessed ${day(t.quick_five_assessed)})` : ''}`)
  }
  if (t.scoresheet_pct != null) {
    parts.push(
      `scoresheet ${Math.round(Number(t.scoresheet_pct))}%` +
      (t.scoresheet_grade ? ` (grade ${t.scoresheet_grade})` : '') +
      (t.fit_rating != null ? `, fit rating ${t.fit_rating}` : '')
    )
  }
  if (t.anti_fragile_score != null) parts.push(`anti-fragile ${t.anti_fragile_score}`)
  if (t.blended_buy_price != null) parts.push(`buy price $${Number(t.blended_buy_price).toFixed(2)}`)
  const kept = parts.length ? ` Kept results: ${parts.join('; ')}.` : ' No scores were kept.'
  return `${t.symbol} was researched before, and its research was deleted on ${day(t.removed_at)}.${kept}`
}
