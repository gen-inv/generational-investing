import { env } from 'cloudflare:test'
import { describe, it, expect, beforeAll, beforeEach } from 'vitest'
import app from '../src/index'

// AI model switching: GET/POST /model-settings (site login or ingest token); pending/report/applied/run (ingest token); GET /model-settings/for/:ticker.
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
const report = (primary = 'openai/gpt-5.5', fallbacks = ['anthropic/claude-sonnet-4-6', 'google/gemini-3.5-flash'], options = ['openai/gpt-5.5', 'anthropic/claude-sonnet-4-6', 'google/gemini-3.5-flash', 'deepseek/deepseek-chat']) =>
  call('/model-settings/report', 'POST', { primary, fallbacks, options })

beforeAll(async () => {
  await db().prepare(`CREATE TABLE IF NOT EXISTS model_state (id INTEGER PRIMARY KEY CHECK (id = 1), active_primary TEXT, fallbacks TEXT, options TEXT, reported_at TEXT, want_action TEXT, want_model TEXT, want_requested_at TEXT, last_result_ok INTEGER, last_result_message TEXT, last_result_at TEXT)`).run()
  await db().prepare(`CREATE TABLE IF NOT EXISTS research_run_models (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT NOT NULL, pending_id INTEGER, log_name TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, calls INTEGER NOT NULL, recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (log_name, provider, model))`).run()
})
beforeEach(async () => {
  await db().prepare('DELETE FROM model_state').run()
  await db().prepare('DELETE FROM research_run_models').run()
})

describe('model settings', () => {
  it('before the research server reports, nothing is known and a change is refused', async () => {
    const j = await json(await call('/model-settings'))
    expect(j.reported).toBe(false); expect(j.primary).toBeNull()
    const r = await call('/model-settings', 'POST', { action: 'swap' })
    expect(r.status).toBe(409)
  })
  it('a report is stored and returned, and is the same when sent again', async () => {
    expect((await report()).status).toBe(200)
    await report()
    const j = await json(await call('/model-settings'))
    expect(j.reported).toBe(true); expect(j.primary).toBe('openai/gpt-5.5')
    expect(j.fallbacks).toEqual(['anthropic/claude-sonnet-4-6', 'google/gemini-3.5-flash']); expect(j.options).toContain('deepseek/deepseek-chat')
    expect(j.pending).toBeNull()
  })
  it('swap asks for the first backup; the poller sees it', async () => {
    await report()
    const r = await call('/model-settings', 'POST', { action: 'swap' })
    expect(r.status).toBe(200); expect((await json(r)).pending.model).toBe('anthropic/claude-sonnet-4-6')
    const p = await json(await call('/model-settings/pending'))
    expect(p.pending).toBe(true); expect(p.action).toBe('swap'); expect(p.model).toBe('anthropic/claude-sonnet-4-6'); expect(p.reported).toBe(true)
    expect((await json(await call('/model-settings'))).pending.model).toBe('anthropic/claude-sonnet-4-6')
  })
  it('swap with no backup is refused', async () => {
    await report('openai/gpt-5.5', [])
    expect((await call('/model-settings', 'POST', { action: 'swap' })).status).toBe(409)
  })
  it('set accepts an available model, refuses the primary, an unknown model and a malformed one', async () => {
    await report()
    expect((await call('/model-settings', 'POST', { action: 'set', model: 'deepseek/deepseek-chat' })).status).toBe(200)
    expect((await call('/model-settings', 'POST', { action: 'set', model: 'openai/gpt-5.5' })).status).toBe(409)
    expect((await call('/model-settings', 'POST', { action: 'set', model: 'evil/model' })).status).toBe(400)
    expect((await call('/model-settings', 'POST', { action: 'set', model: 'x y; DROP' })).status).toBe(400)
    expect((await call('/model-settings', 'POST', { action: 'bogus' })).status).toBe(400)
    expect((await json(await call('/model-settings/pending'))).model).toBe('deepseek/deepseek-chat')
  })
  it('a newer request replaces an older one, and cancel clears it', async () => {
    await report()
    await call('/model-settings', 'POST', { action: 'swap' })
    await call('/model-settings', 'POST', { action: 'set', model: 'deepseek/deepseek-chat' })
    expect((await json(await call('/model-settings/pending'))).model).toBe('deepseek/deepseek-chat')
    await call('/model-settings', 'POST', { action: 'cancel' })
    expect((await json(await call('/model-settings/pending'))).pending).toBe(false)
  })
  it('applied clears the request it answered, keeps the result, and takes the new primary and backups', async () => {
    await report()
    await call('/model-settings', 'POST', { action: 'swap' })
    const p = await json(await call('/model-settings/pending'))
    await call('/model-settings/applied', 'POST', { ok: true, message: 'Primary model switched.', requested_at: p.requested_at, primary: 'anthropic/claude-sonnet-4-6', fallbacks: ['openai/gpt-5.5', 'google/gemini-3.5-flash'] })
    const j = await json(await call('/model-settings'))
    expect(j.pending).toBeNull(); expect(j.primary).toBe('anthropic/claude-sonnet-4-6'); expect(j.fallbacks[0]).toBe('openai/gpt-5.5')
    expect(j.last_result.ok).toBe(true); expect(j.last_result.message).toBe('Primary model switched.')
  })
  it('applied does not clear a newer request made in the meantime', async () => {
    await report()
    await call('/model-settings', 'POST', { action: 'swap' })
    await call('/model-settings/applied', 'POST', { ok: false, message: 'x', requested_at: '2000-01-01 00:00:00' })
    expect((await json(await call('/model-settings/pending'))).pending).toBe(true)
  })
  it('a failed change shows the reason', async () => {
    await report()
    await call('/model-settings', 'POST', { action: 'swap' })
    const p = await json(await call('/model-settings/pending'))
    await call('/model-settings/applied', 'POST', { ok: false, message: 'OpenClaw did not accept the change', requested_at: p.requested_at })
    const j = await json(await call('/model-settings'))
    expect(j.last_result.ok).toBe(false); expect(j.last_result.message).toContain('did not accept'); expect(j.pending).toBeNull()
  })
  it('the report needs a valid primary', async () => {
    expect((await call('/model-settings/report', 'POST', { primary: '', fallbacks: [] })).status).toBe(400)
  })
  it('needs a login or the ingest token; the SER8 endpoints take the token only', async () => {
    for (const [path, method] of [['/model-settings', 'GET'], ['/model-settings', 'POST'], ['/model-settings/pending', 'GET'], ['/model-settings/report', 'POST'], ['/model-settings/applied', 'POST'], ['/model-settings/run', 'POST'], ['/model-settings/for/ANET', 'GET']]) {
      const r = await call(path, method, method === 'POST' ? { action: 'swap' } : undefined, false)
      expect([401, 403]).toContain(r.status)
    }
  })
})

describe('models used by a research run', () => {
  const run = (log: string, pending_id: number, models: any[], ticker = 'ANET') => call('/model-settings/run', 'POST', { ticker, pending_id, log_name: log, models })
  it('nothing recorded: an empty list (older research has no note)', async () => {
    const j = await json(await call('/model-settings/for/ANET'))
    expect(j.models).toEqual([]); expect(j.total_calls).toBe(0)
  })
  it('one run: models listed most calls first', async () => {
    await run('ANET_1.log', 7, [{ provider: 'anthropic', model: 'claude-sonnet-4-6', calls: 5 }, { provider: 'openai', model: 'gpt-5.5', calls: 35 }])
    const j = await json(await call('/model-settings/for/anet'))
    expect(j.models.map((m: any) => m.provider + '/' + m.model)).toEqual(['openai/gpt-5.5', 'anthropic/claude-sonnet-4-6'])
    expect(j.total_calls).toBe(40); expect(j.runs).toBe(1); expect(typeof j.until).toBe('string')
  })
  it('several runs of one round are added together; the same log sent twice counts once', async () => {
    await run('ANET_1.log', 7, [{ provider: 'openai', model: 'gpt-5.5', calls: 30 }])
    await run('ANET_1.log', 7, [{ provider: 'openai', model: 'gpt-5.5', calls: 30 }])
    await run('ANET_2.log', 7, [{ provider: 'openai', model: 'gpt-5.5', calls: 12 }])
    const j = await json(await call('/model-settings/for/ANET'))
    expect(j.models).toEqual([{ provider: 'openai', model: 'gpt-5.5', calls: 42 }]); expect(j.runs).toBe(2)
  })
  it('only the latest round counts, and other tickers are separate', async () => {
    await run('ANET_1.log', 7, [{ provider: 'anthropic', model: 'claude-sonnet-4-6', calls: 50 }])
    await run('AAPL_1.log', 9, [{ provider: 'google', model: 'gemini-3.5-flash', calls: 4 }], 'AAPL')
    await run('ANET_2.log', 11, [{ provider: 'openai', model: 'gpt-5.5', calls: 8 }])
    const j = await json(await call('/model-settings/for/ANET'))
    expect(j.models).toEqual([{ provider: 'openai', model: 'gpt-5.5', calls: 8 }])
    expect((await json(await call('/model-settings/for/AAPL'))).models[0].model).toBe('gemini-3.5-flash')
  })
  it('malformed entries are skipped, not fatal', async () => {
    const r = await run('ANET_1.log', 7, [{ provider: 'openai', model: 'gpt-5.5', calls: 0 }, { provider: 'bad value', model: 'x', calls: 3 }, { provider: 'openai', model: 'gpt-5.5', calls: 2 }])
    expect((await json(r)).recorded).toBe(1)
    expect((await call('/model-settings/run', 'POST', { ticker: '', log_name: 'x', models: [] })).status).toBe(400)
  })
})
