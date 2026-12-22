import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// Pitch Deck: request / status / data (site login or ingest token); pending / claim / result (ingest token).
const INGEST = 'ingest-token-for-tests-only'
const E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })
const ctx = { waitUntil() {}, passThroughOnException() {} } as any
const call = (path: string, method = 'GET', body?: any, auth = true) =>
  app.fetch(new Request('http://x/api/research' + path, {
    method,
    headers: { ...(auth ? { authorization: 'Bearer ' + INGEST } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), E(), ctx)
const json = async (r: Response) => (await r.json()) as any
const db = () => (env as any).RESEARCH_DB
const DECK = { ticker: 'ANET', narrative: { conclusion: { state: 'x' } }, bundle: { name: 'Arista', price: { current_price: 224.23 } } }

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS pitch_decks (ticker TEXT PRIMARY KEY, status TEXT NOT NULL, requested_at TEXT, claimed_at TEXT, generated_at TEXT, deck TEXT, error TEXT)`).run()
})
beforeEach(async () => {
  await db().prepare('DELETE FROM pitch_decks').run()
})

describe('pitch deck requests', () => {
  it('nothing yet: status none, nothing pending, no data', async () => {
    expect((await json(await call('/pitch-deck/anet'))).status).toBe('none')
    expect((await json(await call('/pitch-deck/pending'))).pending).toBe(false)
    expect((await call('/pitch-deck/ANET/data')).status).toBe(404)
  })
  it('a request is queued once; asking again while it waits changes nothing', async () => {
    const a = await json(await call('/pitch-deck/anet/request', 'POST', {}))
    expect(a.status).toBe('requested'); expect(a.has_deck).toBe(false)
    const b = await json(await call('/pitch-deck/ANET/request', 'POST', {}))
    expect(b.status).toBe('requested'); expect(b.requested_at).toBe(a.requested_at)
    const p = await json(await call('/pitch-deck/pending'))
    expect(p.pending).toBe(true); expect(p.count).toBe(1)
  })
  it('a malformed ticker is refused', async () => {
    expect((await call('/pitch-deck/x%20y/request', 'POST', {})).status).toBe(400)
    expect((await call('/pitch-deck/%3Cb%3E/request', 'POST', {})).status).toBe(400)
  })
  it('claim hands out the oldest request exactly once and marks it generating', async () => {
    await db().prepare(`INSERT INTO pitch_decks (ticker, status, requested_at) VALUES ('AAPL', 'requested', '2026-12-22 10:00:00'), ('ANET', 'requested', '2026-12-22 09:00:00')`).run()
    expect((await json(await call('/pitch-deck/claim', 'POST', {}))).request.ticker).toBe('ANET')
    expect((await json(await call('/pitch-deck/claim', 'POST', {}))).request.ticker).toBe('AAPL')
    expect((await json(await call('/pitch-deck/claim', 'POST', {}))).request).toBeNull()
    expect((await json(await call('/pitch-deck/ANET'))).status).toBe('generating')
    expect((await json(await call('/pitch-deck/pending'))).pending).toBe(false)
  })
  it('a request claimed long ago whose job never answered goes back in the queue', async () => {
    await db().prepare(`INSERT INTO pitch_decks (ticker, status, requested_at, claimed_at) VALUES ('ANET', 'generating', '2026-12-20 09:00:00', datetime('now', '-3 hours'))`).run()
    expect((await json(await call('/pitch-deck/claim', 'POST', {}))).request.ticker).toBe('ANET')
    await db().prepare(`UPDATE pitch_decks SET claimed_at = datetime('now', '-5 minutes') WHERE ticker = 'ANET'`).run()
    expect((await json(await call('/pitch-deck/claim', 'POST', {}))).request).toBeNull()
  })
})

describe('pitch deck results', () => {
  const queue = async () => { await call('/pitch-deck/ANET/request', 'POST', {}); await call('/pitch-deck/claim', 'POST', {}) }
  it('a ready deck is stored and can be read back', async () => {
    await queue()
    expect((await call('/pitch-deck/ANET/result', 'POST', { status: 'ready', deck: DECK })).status).toBe(200)
    const s = await json(await call('/pitch-deck/ANET'))
    expect(s.status).toBe('ready'); expect(s.has_deck).toBe(true); expect(typeof s.generated_at).toBe('string'); expect(s.error).toBeNull()
    const d = await json(await call('/pitch-deck/ANET/data'))
    expect(d.deck.bundle.price.current_price).toBe(224.23); expect(d.deck.narrative.conclusion.state).toBe('x')
  })
  it('a failure is recorded with its reason', async () => {
    await queue()
    await call('/pitch-deck/ANET/result', 'POST', { status: 'failed', error: 'no readable research notes for ANET' })
    const s = await json(await call('/pitch-deck/ANET'))
    expect(s.status).toBe('failed'); expect(s.error).toContain('no readable'); expect(s.has_deck).toBe(false)
  })
  it('a rebuild keeps the old deck while it runs and when it fails', async () => {
    await queue()
    await call('/pitch-deck/ANET/result', 'POST', { status: 'ready', deck: DECK })
    const r = await json(await call('/pitch-deck/ANET/request', 'POST', {}))
    expect(r.status).toBe('requested'); expect(r.has_deck).toBe(true)
    expect((await call('/pitch-deck/ANET/data')).status).toBe(200)
    await call('/pitch-deck/claim', 'POST', {})
    await call('/pitch-deck/ANET/result', 'POST', { status: 'failed', error: 'sec down' })
    const s = await json(await call('/pitch-deck/ANET'))
    expect(s.status).toBe('failed'); expect(s.has_deck).toBe(true)
    expect((await call('/pitch-deck/ANET/data')).status).toBe(200)
  })
  it('refuses a result nobody asked for, a deck without its parts, an oversized deck and an unknown status', async () => {
    expect((await call('/pitch-deck/ANET/result', 'POST', { status: 'ready', deck: DECK })).status).toBe(404)
    await queue()
    expect((await call('/pitch-deck/ANET/result', 'POST', { status: 'ready', deck: { narrative: {} } })).status).toBe(400)
    expect((await call('/pitch-deck/ANET/result', 'POST', { status: 'ready', deck: { ...DECK, bundle: { blob: 'x'.repeat(960000) } } })).status).toBe(413)
    expect((await call('/pitch-deck/ANET/result', 'POST', { status: 'weird' })).status).toBe(400)
    expect((await json(await call('/pitch-deck/ANET'))).status).toBe('generating')
  })
  it('needs a login or the ingest token; the SER8 routes take the token only', async () => {
    for (const [path, method] of [['/pitch-deck/ANET', 'GET'], ['/pitch-deck/ANET/data', 'GET'], ['/pitch-deck/ANET/request', 'POST'], ['/pitch-deck/pending', 'GET'], ['/pitch-deck/claim', 'POST'], ['/pitch-deck/ANET/result', 'POST']] as const) {
      const r = await call(path, method, method === 'POST' ? { status: 'failed' } : undefined, false)
      expect([401, 403]).toContain(r.status)
    }
  })
})
