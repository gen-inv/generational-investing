import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// POST /api/research/:ticker/fcf-trend-events: saves Kendry's candidate periods, whatever shape she sends them in.
const INGEST = 'ingest-token-for-tests-only'
const E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })
const post = (ticker: string, body: any, token: string | null = INGEST) => app.fetch(new Request('http://x/api/research/' + ticker + '/fcf-trend-events', {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: typeof body === 'string' ? body : JSON.stringify(body) }), E(), { waitUntil() {}, passThroughOnException() {} } as any)
const db = () => (env as any).RESEARCH_DB
const rows = async () => ((await db().prepare('SELECT * FROM fcf_trend_events ORDER BY id').all()) as any).results as any[]
const ev = (o: any = {}) => ({ start_year: 2022, end_year: 2022, direction: 'depressed', deviation_pct: 68.4, flag_level: 'hard', kendry_findings: 'OCF-only distortion', ...o })

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS companies (id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT UNIQUE, name TEXT, sector TEXT, industry TEXT, last_updated TEXT DEFAULT CURRENT_TIMESTAMP)`).run()
  await db().prepare(`CREATE TABLE IF NOT EXISTS fcf_trend_events (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, start_year TEXT NOT NULL, end_year TEXT NOT NULL, direction TEXT NOT NULL, deviation_pct REAL, flag_level TEXT NOT NULL, excludes_prior_trend INTEGER DEFAULT 0, kendry_findings TEXT, rob_response TEXT, status TEXT NOT NULL DEFAULT 'pending_confirmation', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, resolved_at DATETIME, affected_metrics TEXT)`).run()
})
beforeEach(async () => {
  await db().prepare('DELETE FROM fcf_trend_events').run()
  await db().prepare("INSERT OR IGNORE INTO companies (symbol, name) VALUES ('ANET', 'Arista Networks')").run()
})

describe('POST /:ticker/fcf-trend-events', () => {
  it('saves several events at once and returns their ids', async () => {
    const r = await post('anet', { events: [ev(), ev({ start_year: 2024, end_year: 2025, direction: 'elevated' })] })
    expect(r.status).toBe(200)
    const j: any = await r.json()
    expect(j.success).toBe(true); expect(j.event_ids).toHaveLength(2)
    expect((await rows()).map((x) => x.status)).toEqual(['pending_confirmation', 'pending_confirmation'])
  })
  it('accepts a list for affected_metrics and an object for the findings, stored as JSON text (this was the HTTP 500)', async () => {
    const r = await post('ANET', { events: [ev({ affected_metrics: ['OCF', 'FCF'], kendry_findings: { cause: 'purchase commitments', reversed: 'FY2023' } })] })
    expect(r.status).toBe(200)
    const [row] = await rows()
    expect(JSON.parse(row.affected_metrics)).toEqual(['OCF', 'FCF']); expect(JSON.parse(row.kendry_findings).cause).toBe('purchase commitments')
  })
  it('accepts years written as numbers, strings or "2022.0", and stores clean text', async () => {
    expect((await post('ANET', { events: [ev({ start_year: '2022.0', end_year: 2022 })] })).status).toBe(200)
    const [row] = await rows(); expect([row.start_year, row.end_year]).toEqual(['2022', '2022'])
  })
  it('saves nothing when one event is bad', async () => {
    const r = await post('ANET', { events: [ev(), ev({ direction: 'sideways' })] })
    expect(r.status).toBe(400); expect(((await r.json()) as any).error).toContain('sideways')
    expect(await rows()).toHaveLength(0)
    expect((await post('ANET', { events: [ev({ start_year: 2025, end_year: 2022 })] })).status).toBe(400)
    expect((await post('ANET', { events: [ev({ flag_level: undefined })] })).status).toBe(400)
    expect((await post('ANET', { events: [] })).status).toBe(400)
    expect((await post('ANET', { events: [null] })).status).toBe(400)
  })
  it('answers 400 for a body that is not JSON, 404 for an unknown ticker, 401 without the token', async () => {
    expect((await post('ANET', 'not json')).status).toBe(400)
    expect((await post('ZZZZ', { events: [ev()] })).status).toBe(404)
    expect((await post('ANET', { events: [ev()] }, null)).status).toBe(401)
  })
})
