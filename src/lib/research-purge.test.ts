import { describe, it, expect } from 'vitest'
import { purgeResearch, hasResearch, RESEARCH_TABLES } from './research-purge'

function fakeEnv(opts: { company?: any; quick?: any; score?: any; af?: any; val?: any }) {
  const batches: { sql: string; args: any[] }[][] = []
  const research: any = {
    batches,
    prepare(sql: string) {
      const stmt: any = {
        sql, args: [] as any[],
        bind(...a: any[]) { stmt.args = a; return stmt },
        async first() {
          if (sql.includes('FROM companies WHERE symbol')) return opts.company ?? null
          if (sql.includes('FROM quick_five_results')) return opts.quick ?? null
          if (sql.includes('FROM scoresheet')) return opts.score ?? null
          if (sql.includes('FROM anti_fragile_scores')) return opts.af ?? null
          if (sql.includes('FROM valuations')) return opts.val ?? null
          return null
        },
      }
      return stmt
    },
    async batch(stmts: any[]) { batches.push(stmts.map((s) => ({ sql: s.sql, args: s.args }))); return stmts.map(() => ({ meta: { changes: 1 } })) },
  }
  // The webapp DB (account rosters) must never be touched by a research delete.
  const DB = new Proxy({}, { get() { throw new Error('purgeResearch touched the webapp DB') } })
  return { env: { RESEARCH_DB: research, DB }, batches }
}

const CRM = { id: 7, name: 'Salesforce' }

describe('deleting a ticker\'s research', () => {
  it('does nothing when there is no research', async () => {
    const { env, batches } = fakeEnv({})
    expect(await hasResearch(env, 'zzz')).toBe(false)
    expect(await purgeResearch(env, 'zzz')).toEqual({ purged: false, reason: 'no research on file' })
    expect(batches.length).toBe(0)
  })

  it('writes the tombstone first, deletes every research table and the company last, in one batch', async () => {
    const { env, batches } = fakeEnv({ company: CRM, quick: { status: 'passed', overall_pass: 1, assessed_date: '2026-11-13' }, score: { total_pct: 82, grade: 'A', fit_rating: 5, assessment_date: '2026-11-14' }, af: { total_score: 27 }, val: { blended_buy_price: 174.87 } })
    const r = await purgeResearch(env, 'crm')
    expect(r.purged).toBe(true)
    expect(batches.length).toBe(1)
    const sqls = batches[0].map((s) => s.sql)
    expect(sqls[0]).toContain('INSERT OR REPLACE INTO removed_companies')
    for (const t of RESEARCH_TABLES) expect(sqls.some((q) => q === `DELETE FROM ${t} WHERE company_id = ?`)).toBe(true)
    expect(sqls).toContain('DELETE FROM pending_research WHERE ticker = ?')
    expect(sqls[sqls.length - 1]).toBe('DELETE FROM companies WHERE id = ?')
  })

  it('keeps the Quick-5 result and the scores in the tombstone', async () => {
    const quick = { status: 'passed', overall_pass: 1, assessed_date: '2026-11-13', roic_avg: 12 }
    const { env, batches } = fakeEnv({ company: CRM, quick, score: { total_pct: 82, grade: 'A', fit_rating: 5, assessment_date: '2026-11-14' }, af: { total_score: 27 }, val: { blended_buy_price: 174.87 } })
    await purgeResearch(env, 'CRM')
    const args = batches[0][0].args
    expect(args[0]).toBe('CRM')
    expect(args).toContain('passed')
    expect(args).toContain(82)
    expect(args).toContain(5)
    expect(args).toContain(27)
    expect(args).toContain(174.87)
    expect(JSON.parse(args[5])).toEqual(quick)
  })

  it('still records a tombstone when only some research exists', async () => {
    const { env, batches } = fakeEnv({ company: CRM })
    const r = await purgeResearch(env, 'CRM')
    expect(r.purged).toBe(true)
    expect(batches[0][0].args.slice(2, 6)).toEqual([null, null, null, null])
  })
})
