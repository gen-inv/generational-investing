import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// Run next: POST /queue/run-now (site login or ingest token), GET /queue/run-request and POST /queue/run-request/consume (ingest token).
const INGEST = 'ingest-token-for-tests-only'
const E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })
const ctx = { waitUntil() {}, passThroughOnException() {} } as any
const call = (path: string, method = 'GET', auth = true) =>
  app.fetch(new Request('http://x/api/research' + path, { method, headers: auth ? { authorization: 'Bearer ' + INGEST } : {} }), E(), ctx)
const db = () => (env as any).RESEARCH_DB
const add = (ticker: string, status: string) =>
  db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at) VALUES (?, ?, ?, ?)').bind(ticker, 'new', status, '2026-12-01 10:00:00').run()
const openRequests = async () => ((await db().prepare(`SELECT COUNT(*) AS n FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now')`).first()) as any).n

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()
  await db().prepare(`CREATE TABLE IF NOT EXISTS run_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, consumed_at TEXT)`).run()
})
beforeEach(async () => {
  await db().prepare('DELETE FROM pending_research').run()
  await db().prepare('DELETE FROM run_requests').run()
})

describe('run next', () => {
  it('records one request when something is pending and nothing is current', async () => {
    await add('TGT', 'pending')
    const r = await call('/queue/run-now', 'POST')
    expect(r.status).toBe(200)
    const j = (await r.json()) as any
    expect(j.success).toBe(true); expect(j.already).toBe(false); expect(typeof j.expires_at).toBe('string')
    expect(await openRequests()).toBe(1)
  })
  it('a second press while a request is open does not add another', async () => {
    await add('TGT', 'pending')
    await call('/queue/run-now', 'POST')
    const r = await call('/queue/run-now', 'POST')
    expect(((await r.json()) as any).already).toBe(true)
    expect(await openRequests()).toBe(1)
  })
  it('refuses while a run is running, with the reason', async () => {
    await add('ANET', 'in_progress'); await add('TGT', 'pending')
    const r = await call('/queue/run-now', 'POST')
    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toBe('ANET is running')
    expect(await openRequests()).toBe(0)
  })
  it('a run waiting for Rob\'s answer does NOT block: Run next is how he says he has answered', async () => {
    await add('AAPL', 'awaiting_reply'); await add('TGT', 'pending')
    const r = await call('/queue/run-now', 'POST')
    expect(r.status).toBe(200); expect(((await r.json()) as any).waiting).toBe('AAPL')
    expect(await openRequests()).toBe(1)
  })
  it('works with only a waiting run and nothing else pending', async () => {
    await add('AAPL', 'awaiting_reply')
    const r = await call('/queue/run-now', 'POST')
    expect(r.status).toBe(200)
  })
  it('refuses when nothing is pending', async () => {
    await add('KO', 'completed')
    const r = await call('/queue/run-now', 'POST')
    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toBe('Nothing is pending')
  })
  it('the poller sees the request, consumes it once, and then sees none', async () => {
    await add('TGT', 'pending'); await call('/queue/run-now', 'POST')
    expect(((await (await call('/queue/run-request')).json()) as any).requested).toBe(true)
    expect(((await (await call('/queue/run-request/consume', 'POST')).json()) as any).consumed).toBe(true)
    expect(((await (await call('/queue/run-request')).json()) as any).requested).toBe(false)
    expect(((await (await call('/queue/run-request/consume', 'POST')).json()) as any).consumed).toBe(false)
  })
  it('an expired request is ignored and cannot be consumed', async () => {
    await db().prepare(`INSERT INTO run_requests (expires_at) VALUES (datetime('now', '-1 minutes'))`).run()
    expect(((await (await call('/queue/run-request')).json()) as any).requested).toBe(false)
    expect(((await (await call('/queue/run-request/consume', 'POST')).json()) as any).consumed).toBe(false)
  })
  it('GET /queue carries the open request so the page can show it', async () => {
    await add('TGT', 'pending'); await call('/queue/run-now', 'POST')
    const j = (await (await call('/queue')).json()) as any
    expect(j.run_request && typeof j.run_request.expires_at).toBe('string')
    await call('/queue/run-request/consume', 'POST')
    expect(((await (await call('/queue')).json()) as any).run_request).toBeNull()
  })
  it('needs a login or the ingest token', async () => {
    await add('TGT', 'pending')
    const a = await call('/queue/run-now', 'POST', false)
    expect([401, 403]).toContain(a.status)
    const b = await call('/queue/run-request', 'GET', false)
    expect([401, 403]).toContain(b.status)
    expect(await openRequests()).toBe(0)
  })
})
