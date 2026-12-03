// "Forget a company" (Rob, 2026-12-03). Deleting a ticker's research is global (research-production has no
// user concept) but it never touches any account's Company Roster. Only the research rows go; a one-row
// tombstone keeps the Quick-5 result and scores so a later add can warn that it was researched before.

export const RESEARCH_TABLES = [
  'anti_fragile_scores', 'balance_sheets', 'cash_flow_statements', 'dividends', 'event_history', 'events',
  'fcf_trend_events', 'fgr_triangulation', 'guru_holdings', 'income_statements', 'inversions', 'key_metrics',
  'peer_comparisons', 'quick_five_overrides', 'quick_five_results', 'research_notes', 'scoresheet',
  'stock_splits', 'valuations',
]

export async function hasResearch(env: any, ticker: string): Promise<boolean> {
  const row = await env.RESEARCH_DB.prepare('SELECT id FROM companies WHERE symbol = ?').bind(ticker.toUpperCase()).first()
  return !!row
}

export async function purgeResearch(env: any, rawTicker: string): Promise<{ purged: boolean; reason?: string }> {
  const symbol = rawTicker.toUpperCase()
  const db = env.RESEARCH_DB
  const company: any = await db.prepare('SELECT id, name FROM companies WHERE symbol = ?').bind(symbol).first()
  if (!company) return { purged: false, reason: 'no research on file' }
  const id = company.id

  const [quick, score, af, val]: any[] = await Promise.all([
    db.prepare('SELECT * FROM quick_five_results WHERE company_id = ?').bind(id).first(),
    db.prepare('SELECT * FROM scoresheet WHERE company_id = ?').bind(id).first(),
    db.prepare('SELECT total_score FROM anti_fragile_scores WHERE company_id = ?').bind(id).first(),
    db.prepare('SELECT blended_buy_price FROM valuations WHERE company_id = ?').bind(id).first(),
  ])

  // One batch = one transaction: the tombstone is written and the research removed, or nothing changes.
  const stmts = [
    db.prepare(
      'INSERT OR REPLACE INTO removed_companies (symbol, name, removed_at, quick_five_status, quick_five_pass, quick_five_assessed, ' +
      'quick_five_json, scoresheet_pct, scoresheet_grade, fit_rating, scoresheet_assessed, anti_fragile_score, blended_buy_price, ' +
      'local_purged_at, re_added_at) VALUES (?, ?, CURRENT_TIMESTAMP, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)'
    ).bind(
      symbol, company.name ?? null,
      quick?.status ?? null, quick?.overall_pass ?? null, quick?.assessed_date ?? null, quick ? JSON.stringify(quick) : null,
      score?.total_pct ?? null, score?.grade ?? null, score?.fit_rating ?? null, score?.assessment_date ?? null,
      af?.total_score ?? null, val?.blended_buy_price ?? null,
    ),
    ...RESEARCH_TABLES.map((t) => db.prepare(`DELETE FROM ${t} WHERE company_id = ?`).bind(id)),
    db.prepare('DELETE FROM pending_research WHERE ticker = ?').bind(symbol),
    db.prepare('DELETE FROM companies WHERE id = ?').bind(id),
  ]
  await db.batch(stmts)
  return { purged: true }
}
