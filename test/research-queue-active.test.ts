import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// One active research request per ticker, counting a run that waits for Rob's answer.
const INGEST = 'ingest-token-for-tests-only'
const E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })
const ctx = { waitUntil() {}, passThroughOnException() {} } as any
const call = (path: string, method = 'GET', body?: any) =>
  app.fetch(new Request('http://x/api/research' + path, {
    method,
    headers: { authorization: 'Bearer ' + INGEST, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }), E(), ctx)
const db = () => (env as any).RESEARCH_DB
const add = async (ticker: string, status: string) =>
  (await db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at) VALUES (?, ?, ?, ?)').bind(ticker, 'annual', status, '2026-12-01 10:00:00').run()).meta.last_row_id as number
const rowsFor = async (ticker: string) => ((await db().prepare('SELECT id, status FROM pending_research WHERE ticker = ? ORDER BY id').bind(ticker).all()).results || []) as any[]
const INDEX = `CREATE UNIQUE INDEX idx_pending_research_ticker_active ON pending_research (ticker) WHERE status IN ('pending', 'in_progress', 'awaiting_reply')`

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, requested_by_user_id INTEGER, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()
})
beforeEach(async () => {
  await db().prepare('DELETE FROM pending_research').run()
  await db().prepare('DROP INDEX IF EXISTS idx_pending_research_ticker_active').run()
  await db().prepare(INDEX).run()
})

describe('one active research request per ticker', () => {
  it('Update Research is refused while the ticker waits for an answer, and nothing is added', async () => {
    await add('BKNG', 'awaiting_reply')
    const r = await call('/update/BKNG', 'POST', { update_type: 'annual' })
    expect(r.status).toBe(409)
    expect(((await r.json()) as any).error).toMatch(/already has an active research request \(status: waiting for your reply\)/)
    expect(await rowsFor('BKNG')).toHaveLength(1)
  })
  it('still refused while pending or running, with the old wording', async () => {
    await add('ANET', 'pending')
    const r = await call('/update/ANET', 'POST', { update_type: 'annual' })
    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toMatch(/\(status: pending\/in_progress\)/)
    await add('CTSH', 'in_progress')
    expect((await call('/update/CTSH', 'POST', { update_type: 'annual' })).status).toBe(409)
  })
  it('allowed again once the earlier request is finished or cancelled', async () => {
    await add('KO', 'completed'); await add('KO', 'cancelled')
    const r = await call('/update/KO', 'POST', { update_type: 'annual' })
    expect(r.status).toBe(201)
    expect((await rowsFor('KO')).filter((x) => x.status === 'pending')).toHaveLength(1)
  })
  it('the unique index itself rejects a second active row, including one waiting for an answer', async () => {
    await add('BKNG', 'awaiting_reply')
    await expect(add('BKNG', 'pending')).rejects.toThrow(/UNIQUE/i)
    await expect(add('BKNG', 'in_progress')).rejects.toThrow(/UNIQUE/i)
    await add('BKNG', 'cancelled')              // finished rows never collide
    await add('NFLX', 'pending')                // other tickers are unaffected
  })
  it('saving a reply moves the waiting row back to pending', async () => {
    const id = await add('BKNG', 'awaiting_reply')
    const r = await call(`/queue/${id}/record-reply`, 'POST', { response: 'use override reason 1' })
    expect(r.status).toBe(200); expect(((await r.json()) as any).status).toBe('pending')
    const row = (await db().prepare('SELECT status, awaiting_reply_response AS a FROM pending_research WHERE id = ?').bind(id).first()) as any
    expect(row.status).toBe('pending'); expect(row.a).toBe('use override reason 1')
  })
  it('saving a reply that collides with a duplicate says so (409 with a reason), not a bare 500, and keeps the row waiting', async () => {
    const id = await add('BKNG', 'awaiting_reply')
    await db().prepare('DROP INDEX idx_pending_research_ticker_active').run()
    await add('BKNG', 'pending')                // a duplicate that got in before the index was widened
    await db().prepare(`CREATE UNIQUE INDEX idx_pending_research_ticker_active ON pending_research (ticker) WHERE status IN ('pending', 'in_progress')`).run()
    const r = await call(`/queue/${id}/record-reply`, 'POST', { response: 'use override reason 1' })
    expect(r.status).toBe(409)
    expect(((await r.json()) as any).error).toMatch(/another active request for BKNG already exists/)
    expect(((await db().prepare('SELECT status FROM pending_research WHERE id = ?').bind(id).first()) as any).status).toBe('awaiting_reply')
  })
  it('Retry on a cancelled row is refused while another request for the ticker is active', async () => {
    const old = await add('BKNG', 'cancelled')
    await add('BKNG', 'awaiting_reply')
    const r = await call(`/queue/${old}/retry`, 'POST')
    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toMatch(/already has an active research request/)
    expect(((await db().prepare('SELECT status FROM pending_research WHERE id = ?').bind(old).first()) as any).status).toBe('cancelled')
  })
  it('Retry still works when nothing else is active', async () => {
    const old = await add('BKNG', 'failed')
    const r = await call(`/queue/${old}/retry`, 'POST')
    expect(r.status).toBe(200)
    expect(((await db().prepare('SELECT status FROM pending_research WHERE id = ?').bind(old).first()) as any).status).toBe('pending')
  })
})
