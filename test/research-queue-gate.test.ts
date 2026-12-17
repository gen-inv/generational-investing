import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// GET /api/research/queue/next: strictly one research run at a time, and an answered run resumes first.
const INGEST = 'ingest-token-for-tests-only'
const E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })
const next = async () => {
  const r = await app.fetch(new Request('http://x/api/research/queue/next', { headers: { authorization: 'Bearer ' + INGEST } }), E(), { waitUntil() {}, passThroughOnException() {} } as any)
  expect(r.status).toBe(200)
  return (await r.json()) as any
}
const db = () => (env as any).RESEARCH_DB
const add = (ticker: string, status: string, requestedAt: string, response: string | null = null) =>
  db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at, awaiting_reply_response) VALUES (?, ?, ?, ?, ?)').bind(ticker, 'new', status, requestedAt, response).run()
const statusOf = async (ticker: string) => ((await db().prepare('SELECT status FROM pending_research WHERE ticker = ?').bind(ticker).first()) as any).status

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()
})
beforeEach(async () => { await db().prepare('DELETE FROM pending_research').run() })

describe('queue/next: one run at a time', () => {
  it('an empty queue hands out nothing', async () => {
    expect((await next()).ticker).toBeNull()
  })
  it('claims the oldest pending run and marks it in progress', async () => {
    await add('MSFT', 'pending', '2026-12-02 10:00:00'); await add('AAPL', 'pending', '2026-12-01 10:00:00')
    expect((await next()).ticker).toBe('AAPL')
    expect(await statusOf('AAPL')).toBe('in_progress'); expect(await statusOf('MSFT')).toBe('pending')
  })
  it('hands out nothing while a run is waiting for Rob\'s answer, and leaves the pending run alone', async () => {
    await add('AAPL', 'awaiting_reply', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')
    const r = await next()
    expect(r.ticker).toBeNull(); expect(r.blocked).toBe(true); expect(r.message).toContain('AAPL is awaiting_reply')
    expect(await statusOf('MSFT')).toBe('pending')
  })
  it('hands out nothing while another run is in progress', async () => {
    await add('AAPL', 'in_progress', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')
    const r = await next()
    expect(r.ticker).toBeNull(); expect(r.message).toContain('AAPL is in_progress')
    expect(await statusOf('MSFT')).toBe('pending')
  })
  it('a run Rob has answered resumes before older pending runs', async () => {
    await add('GOOGL', 'pending', '2026-12-01 09:00:00'); await add('AAPL', 'pending', '2026-12-03 10:00:00', 'B')
    const r = await next()
    expect(r.ticker).toBe('AAPL'); expect(r.awaiting_reply_response).toBe('B')
    expect(await statusOf('GOOGL')).toBe('pending')
  })
  it('completed and failed runs do not block the queue', async () => {
    await add('KO', 'completed', '2026-11-01 10:00:00'); await add('JNJ', 'failed', '2026-11-02 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')
    expect((await next()).ticker).toBe('MSFT')
  })
})
