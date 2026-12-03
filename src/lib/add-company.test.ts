import { describe, it, expect, vi } from 'vitest'

vi.mock('./company-data', () => ({
  fetchYahooFinanceData: vi.fn(async () => ({
    company_name: 'Salesforce', market_cap: 1, exchange: 'NYQ', sector: 'Technology', industry: 'Software', next_earnings_date: null,
  })),
}))

import { addCompanyToRoster } from './add-company'

const TOMB = {
  symbol: 'CRM', removed_at: '2026-12-03 18:00:00', quick_five_pass: 1, quick_five_status: 'passed', quick_five_assessed: '2026-11-13',
  scoresheet_pct: 82, scoresheet_grade: 'A', fit_rating: 5, anti_fragile_score: 27, blended_buy_price: 174.87,
  local_purged_at: '2026-12-03 18:30:00', re_added_at: null,
}

function fakeEnv(opts: { existing?: any; tomb?: any } = {}) {
  const ran: string[] = []
  const make = (name: string, firstFor: (sql: string) => any) => ({
    prepare(sql: string) {
      const stmt: any = {
        sql, args: [] as any[],
        bind(...a: any[]) { stmt.args = a; return stmt },
        async first() { return firstFor(sql) },
        async run() { ran.push(`${name}: ${sql}`); return { meta: { last_row_id: 99 } } },
      }
      return stmt
    },
  })
  const env: any = {
    DB: make('DB', (sql) => (sql.includes('FROM companies') ? opts.existing ?? null : null)),
    RESEARCH_DB: make('RESEARCH_DB', (sql) => {
      if (sql.includes('FROM removed_companies')) return opts.tomb ?? null
      return null // no research on file (it was deleted), nothing already queued
    }),
  }
  return { env, ran }
}

describe('adding a ticker whose research was deleted', () => {
  it('stops Rob with the retained scores and adds nothing', async () => {
    const { env, ran } = fakeEnv({ tomb: TOMB })
    const r: any = await addCompanyToRoster(env, 1, 'crm')
    expect(r.success).toBe(false)
    expect(r.status).toBe(409)
    expect(r.code).toBe('previously_researched')
    expect(r.ticker).toBe('CRM')
    expect(r.error).toContain('deleted on 2026-12-03')
    expect(r.error).toContain('scoresheet 82%')
    expect(ran.some((q) => q.includes('INSERT INTO companies'))).toBe(false)
    expect(ran.some((q) => q.includes('pending_research'))).toBe(false)
  })

  it('waits while the research machine still has the old files', async () => {
    const { env, ran } = fakeEnv({ tomb: { ...TOMB, local_purged_at: null } })
    const r: any = await addCompanyToRoster(env, 1, 'CRM', { confirmReResearch: true })
    expect(r.code).toBe('cleanup_pending')
    expect(r.status).toBe(409)
    expect(ran.some((q) => q.includes('INSERT INTO companies'))).toBe(false)
  })

  it('adds, queues research and marks the tombstone re-added once Rob confirms', async () => {
    const { env, ran } = fakeEnv({ tomb: TOMB })
    const r: any = await addCompanyToRoster(env, 1, 'CRM', { confirmReResearch: true })
    expect(r.success).toBe(true)
    expect(r.status).toBe(201)
    expect(ran.some((q) => q.includes('INSERT INTO companies'))).toBe(true)
    expect(ran.some((q) => q.includes('INSERT INTO pending_research'))).toBe(true)
    expect(ran.some((q) => q.includes('UPDATE removed_companies SET re_added_at'))).toBe(true)
  })

  it('does not stop other accounts, queues no research and leaves the tombstone alone', async () => {
    const { env, ran } = fakeEnv({ tomb: TOMB })
    const r: any = await addCompanyToRoster(env, 2, 'CRM')
    expect(r.success).toBe(true)
    expect(ran.some((q) => q.includes('INSERT INTO pending_research'))).toBe(false)
    expect(ran.some((q) => q.includes('removed_companies'))).toBe(false)
  })

  it('adds a never-removed ticker exactly as before', async () => {
    const { env, ran } = fakeEnv({})
    const r: any = await addCompanyToRoster(env, 1, 'NVDA')
    expect(r.success).toBe(true)
    expect(ran.some((q) => q.includes('INSERT INTO pending_research'))).toBe(true)
    expect(ran.some((q) => q.includes('removed_companies'))).toBe(false)
  })

  it('still refuses a ticker already on the roster, without looking at the tombstone', async () => {
    const { env } = fakeEnv({ existing: { id: 3, ticker: 'CRM', company_name: 'Salesforce' }, tomb: TOMB })
    const r: any = await addCompanyToRoster(env, 1, 'CRM')
    expect(r.status).toBe(409)
    expect(r.code).toBeUndefined()
    expect(r.error).toContain('already in your portfolio')
  })

  it('a failing tombstone lookup never blocks an add', async () => {
    const { env } = fakeEnv({})
    env.RESEARCH_DB.prepare = () => { throw new Error('no such table: removed_companies') }
    const r: any = await addCompanyToRoster(env, 1, 'NVDA')
    expect(r.success).toBe(true)
  })
})
