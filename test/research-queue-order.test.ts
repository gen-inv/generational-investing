import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// POST /api/research/queue/:id/move-up and /move-down: reorder pending runs; the queue hands out oldest requested_at first.
const INGEST = 'ingest-token-for-tests-only'
const E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })
const ctx = { waitUntil() {}, passThroughOnException() {} } as any
const call = (path: string, method = 'GET') =>
  app.fetch(new Request('http://x/api/research' + path, { method, headers: { authorization: 'Bearer ' + INGEST } }), E(), ctx)
const db = () => (env as any).RESEARCH_DB
const add = async (ticker: string, status: string, requestedAt: string, response: string | null = null) =>
  ((await db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at, awaiting_reply_response) VALUES (?, ?, ?, ?, ?)').bind(ticker, 'new', status, requestedAt, response).run()).meta.last_row_id as number)
const pendingOrder = async () => ((await (await call('/queue')).json()) as any).queue.filter((q: any) => q.status === 'pending').map((q: any) => q.ticker)
const stampOf = async (ticker: string) => ((await db().prepare('SELECT requested_at FROM pending_research WHERE ticker = ?').bind(ticker).first()) as any).requested_at

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()
})
beforeEach(async () => { await db().prepare('DELETE FROM pending_research').run() })

describe('queue reorder', () => {
  it('moves a pending run down and up', async () => {
    const a = await add('AAPL', 'pending', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00'); await add('TGT', 'pending', '2026-12-03 10:00:00')
    const r = await call(`/queue/${a}/move-down`, 'POST')
    expect(r.status).toBe(200); expect(((await r.json()) as any).moved).toBe(true)
    expect(await pendingOrder()).toEqual(['MSFT', 'AAPL', 'TGT'])
    expect((await call(`/queue/${a}/move-up`, 'POST')).status).toBe(200)
    expect(await pendingOrder()).toEqual(['AAPL', 'MSFT', 'TGT'])
  })
  it('the run moved up is the one handed out next', async () => {
    await add('AAPL', 'pending', '2026-12-01 10:00:00'); const m = await add('MSFT', 'pending', '2026-12-02 10:00:00')
    await call(`/queue/${m}/move-up`, 'POST')
    const n = await call('/queue/next')
    expect(((await n.json()) as any).ticker).toBe('MSFT')
  })
  it('the first run cannot go up and the last cannot go down (no change, no error)', async () => {
    const a = await add('AAPL', 'pending', '2026-12-01 10:00:00'); const m = await add('MSFT', 'pending', '2026-12-02 10:00:00')
    const up = await call(`/queue/${a}/move-up`, 'POST'); expect(up.status).toBe(200); expect(((await up.json()) as any).moved).toBe(false)
    const down = await call(`/queue/${m}/move-down`, 'POST'); expect(down.status).toBe(200); expect(((await down.json()) as any).moved).toBe(false)
    expect(await pendingOrder()).toEqual(['AAPL', 'MSFT'])
  })
  it('runs added in the same second can still be reordered', async () => {
    await add('A', 'pending', '2026-12-01 10:00:00'); await add('B', 'pending', '2026-12-01 10:00:00'); const c = await add('C', 'pending', '2026-12-01 10:00:00')
    expect(await pendingOrder()).toEqual(['A', 'B', 'C'])
    await call(`/queue/${c}/move-up`, 'POST')
    expect(await pendingOrder()).toEqual(['A', 'C', 'B'])
    await call(`/queue/${c}/move-up`, 'POST')
    expect(await pendingOrder()).toEqual(['C', 'A', 'B'])
  })
  it('only pending runs without a recorded answer can be moved', async () => {
    const run = await add('RUN', 'in_progress', '2026-12-01 10:00:00'); const ans = await add('ANS', 'pending', '2026-12-02 10:00:00', 'B')
    await add('X', 'pending', '2026-12-03 10:00:00'); const done = await add('DONE', 'completed', '2026-11-01 10:00:00')
    for (const id of [run, ans, done]) expect((await call(`/queue/${id}/move-up`, 'POST')).status).toBe(409)
    expect((await call('/queue/99999/move-down', 'POST')).status).toBe(409)
  })
  it('never touches a running run or an answered run while reordering others', async () => {
    await add('RUN', 'in_progress', '2026-12-01 10:00:00'); await add('ANS', 'pending', '2026-12-02 10:00:00', 'B')
    const p = await add('P1', 'pending', '2026-12-03 10:00:00'); await add('P2', 'pending', '2026-12-04 10:00:00')
    await call(`/queue/${p}/move-down`, 'POST')
    expect(await stampOf('RUN')).toBe('2026-12-01 10:00:00'); expect(await stampOf('ANS')).toBe('2026-12-02 10:00:00')
    expect(await pendingOrder()).toEqual(['ANS', 'P2', 'P1'])
  })
  it('needs a login or the ingest token', async () => {
    const a = await add('AAPL', 'pending', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')
    const r = await app.fetch(new Request(`http://x/api/research/queue/${a}/move-down`, { method: 'POST' }), E(), ctx)
    expect([401, 403]).toContain(r.status)
    expect(await pendingOrder()).toEqual(['AAPL', 'MSFT'])
  })
})
