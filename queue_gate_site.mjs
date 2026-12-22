// queue_gate_site.mjs -- GET /api/research/queue/next: strictly one research run at a time.
//   * nothing new is handed out while any run is in_progress or awaiting_reply (a run waiting for Rob's answer is still current)
//   * a run whose question Rob has answered resumes before older pending runs
//   * adds test/research-queue-gate.test.ts (worker tests)
// Run from the repo root: node queue_gate_site.mjs   (then: npm test, npm run test:routes)
const CONFIG = {
 "stamp_tag": "qgate",
 "files": {
  "src/research-api.ts": {
   "done": "one run at a time, so nothing new is handed out",
   "ops": [
    {
     "t": "swap",
     "old": "  const db = c.env.RESEARCH_DB\n  const next = await db.prepare(`\n    SELECT id, ticker, update_type, user_notes, attempts,\n           awaiting_reply_kind, awaiting_reply_question, awaiting_reply_response\n    FROM pending_research\n    WHERE status = 'pending'\n    ORDER BY requested_at ASC\n    LIMIT 1\n  `).first()\n",
     "new": "  const db = c.env.RESEARCH_DB\n  // One research run at a time. A run is current from the moment it is claimed until it is complete,\n  // INCLUDING while it waits for Rob's answer (awaiting_reply). Nothing new is handed out meanwhile.\n  const current: any = await db.prepare(`\n    SELECT id, ticker, status FROM pending_research\n    WHERE status IN ('in_progress', 'awaiting_reply')\n    ORDER BY CASE status WHEN 'awaiting_reply' THEN 0 ELSE 1 END, requested_at ASC\n    LIMIT 1\n  `).first()\n  if (current) {\n    return c.json({ ticker: null, blocked: true, message: `${current.ticker} is ${current.status}; one run at a time, so nothing new is handed out.` })\n  }\n\n  // A run whose question Rob has answered resumes before any other pending run; otherwise oldest first.\n  const next = await db.prepare(`\n    SELECT id, ticker, update_type, user_notes, attempts,\n           awaiting_reply_kind, awaiting_reply_question, awaiting_reply_response\n    FROM pending_research\n    WHERE status = 'pending'\n    ORDER BY CASE WHEN awaiting_reply_response IS NOT NULL AND awaiting_reply_response <> '' THEN 0 ELSE 1 END, requested_at ASC\n    LIMIT 1\n  `).first()\n"
    }
   ]
  }
 },
 "new_files": {
  "test/research-queue-gate.test.ts": "import { env } from 'cloudflare:test'\nimport { describe, it, expect, beforeAll, beforeEach } from 'vitest'\nimport app from '../src/index'\n\n// GET /api/research/queue/next: strictly one research run at a time, and an answered run resumes first.\nconst INGEST = 'ingest-token-for-tests-only'\nconst E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })\nconst next = async () => {\n  const r = await app.fetch(new Request('http://x/api/research/queue/next', { headers: { authorization: 'Bearer ' + INGEST } }), E(), { waitUntil() {}, passThroughOnException() {} } as any)\n  expect(r.status).toBe(200)\n  return (await r.json()) as any\n}\nconst db = () => (env as any).RESEARCH_DB\nconst add = (ticker: string, status: string, requestedAt: string, response: string | null = null) =>\n  db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at, awaiting_reply_response) VALUES (?, ?, ?, ?, ?)').bind(ticker, 'new', status, requestedAt, response).run()\nconst statusOf = async (ticker: string) => ((await db().prepare('SELECT status FROM pending_research WHERE ticker = ?').bind(ticker).first()) as any).status\n\nbeforeAll(async () => {\n  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()\n})\nbeforeEach(async () => { await db().prepare('DELETE FROM pending_research').run() })\n\ndescribe('queue/next: one run at a time', () => {\n  it('an empty queue hands out nothing', async () => {\n    expect((await next()).ticker).toBeNull()\n  })\n  it('claims the oldest pending run and marks it in progress', async () => {\n    await add('MSFT', 'pending', '2026-12-02 10:00:00'); await add('AAPL', 'pending', '2026-12-01 10:00:00')\n    expect((await next()).ticker).toBe('AAPL')\n    expect(await statusOf('AAPL')).toBe('in_progress'); expect(await statusOf('MSFT')).toBe('pending')\n  })\n  it('hands out nothing while a run is waiting for Rob\\'s answer, and leaves the pending run alone', async () => {\n    await add('AAPL', 'awaiting_reply', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')\n    const r = await next()\n    expect(r.ticker).toBeNull(); expect(r.blocked).toBe(true); expect(r.message).toContain('AAPL is awaiting_reply')\n    expect(await statusOf('MSFT')).toBe('pending')\n  })\n  it('hands out nothing while another run is in progress', async () => {\n    await add('AAPL', 'in_progress', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')\n    const r = await next()\n    expect(r.ticker).toBeNull(); expect(r.message).toContain('AAPL is in_progress')\n    expect(await statusOf('MSFT')).toBe('pending')\n  })\n  it('a run Rob has answered resumes before older pending runs', async () => {\n    await add('GOOGL', 'pending', '2026-12-01 09:00:00'); await add('AAPL', 'pending', '2026-12-03 10:00:00', 'B')\n    const r = await next()\n    expect(r.ticker).toBe('AAPL'); expect(r.awaiting_reply_response).toBe('B')\n    expect(await statusOf('GOOGL')).toBe('pending')\n  })\n  it('completed and failed runs do not block the queue', async () => {\n    await add('KO', 'completed', '2026-11-01 10:00:00'); await add('JNJ', 'failed', '2026-11-02 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')\n    expect((await next()).ticker).toBe('MSFT')\n  })\n})\n"
 },
 "overwrite": {}
}
import fs from 'fs'
import path from 'path'
import vm from 'vm'

const STAMP = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + CONFIG.stamp_tag
const misses = []
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const nlTolerant = (s) => s.split('\n').map(esc).join('[ \\t]*\\n')   // a line may end in stray spaces
const count = (t, re) => (t.match(re) || []).length

function apply(file, t, ops) {
  for (const [i, op] of ops.entries()) {
    const label = file + ' edit ' + (i + 1)
    if (op.t === 'swap' || op.t === 'swapall') {
      const re = new RegExp(nlTolerant(op.old), 'g')
      const n = count(t, re), want = op.count || 1
      if (n !== want) { misses.push(label + ': anchor matched ' + n + ' times (need ' + want + '): ' + op.old.trim().slice(0, 80).replace(/\n/g, ' | ')); continue }
      t = t.replace(re, () => op.new)
    } else if (op.t === 'rx') {
      const re = new RegExp(op.pattern, op.flags || '')
      const n = count(t, new RegExp(op.pattern, (op.flags || '') + 'g'))
      if (n !== 1) { misses.push(label + ': pattern matched ' + n + ' times (need 1): ' + op.pattern.slice(0, 80)); continue }
      t = t.replace(re, (...m) => op.repl.replace(/\$(\d)/g, (_, d) => m[Number(d)] || ''))
    } else if (op.t === 'region') {
      const sre = new RegExp(op.start_rx, 'gm')
      const ns = count(t, sre)
      if (ns !== 1) { misses.push(label + ': start marker matched ' + ns + ' times (need 1): ' + op.start_rx.slice(0, 70)); continue }
      const m = new RegExp(op.start_rx, 'm').exec(t)
      const rest = t.slice(m.index + m[0].length)
      const em = new RegExp(op.end_rx, 'm').exec(rest)
      if (!em) { misses.push(label + ': no end marker after ' + op.start_rx.slice(0, 60)); continue }
      t = t.slice(0, m.index) + op.new + rest.slice(em.index + em[0].length)
    } else if (op.t === 'block') {
      const sre = op.start_rx ? new RegExp(op.start_rx, 'gm') : new RegExp(nlTolerant(op.start), 'g')
      const ere = new RegExp(nlTolerant(op.end), 'g')
      const ns = count(t, sre), ne = count(t, ere)
      if (ns !== 1 || ne !== 1) { misses.push(label + ': block markers matched ' + ns + ' and ' + ne + ' times (need 1 and 1): ' + (op.start_rx || op.start).slice(0, 70).replace(/\n/g, ' | ')); continue }
      const i0 = t.search(sre), i1 = t.search(ere)
      if (i1 < i0) { misses.push(label + ': block markers are out of order'); continue }
      t = t.slice(0, i0) + op.new + t.slice(i1)
    }
  }
  return t
}

const plans = [], notes = []
for (const [file, spec] of Object.entries(CONFIG.files)) {
  if (!fs.existsSync(file)) { misses.push(file + ' not found (run this from the repo root)'); continue }
  const raw = fs.readFileSync(file, 'utf8')
  const crlf = raw.includes('\r\n')
  if (crlf && /(^|[^\r])\n/.test(raw)) { misses.push(file + ' has mixed line endings; not touching it'); continue }
  const text = raw.replace(/\r\n/g, '\n')
  if (text.includes(spec.done)) { notes.push('already applied: ' + file); continue }
  const out = apply(file, text, spec.ops)
  if (spec.syntax) { try { new vm.Script(out, { filename: file }) } catch (e) { misses.push('the patched ' + file + ' does not parse: ' + e.message) } }
  plans.push({ file, out: crlf ? out.replace(/\n/g, '\r\n') : out })
}
const adds = []
for (const [file, content] of Object.entries(CONFIG.new_files)) {
  if (fs.existsSync(file)) {
    if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === content) notes.push('already there: ' + file)
    else misses.push(file + ' already exists with different content; not overwriting it')
  } else adds.push({ file, content })
}
const overs = []
for (const [file, content] of Object.entries(CONFIG.overwrite)) {
  if (!fs.existsSync(file)) { adds.push({ file, content }); continue }
  if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === content) notes.push('already updated: ' + file)
  else overs.push({ file, content })
}
notes.forEach((n) => console.log(n))
if (misses.length) {
  console.log('NOTHING WRITTEN. The installer stopped:')
  misses.forEach((m) => console.log('  - ' + m))
  process.exit(1)
}
for (const p of plans) {
  fs.copyFileSync(p.file, p.file + '.bak-' + STAMP)
  fs.writeFileSync(p.file, p.out)
  console.log('patched ' + p.file + ' (backup ' + path.basename(p.file) + '.bak-' + STAMP + ')')
}
for (const o of overs) {
  fs.copyFileSync(o.file, o.file + '.bak-' + STAMP)
  fs.writeFileSync(o.file, o.content)
  console.log('replaced ' + o.file + ' (backup ' + path.basename(o.file) + '.bak-' + STAMP + ')')
}
for (const a of adds) {
  fs.mkdirSync(path.dirname(a.file), { recursive: true })
  fs.writeFileSync(a.file, a.content)
  console.log('wrote ' + a.file)
}
if (!plans.length && !overs.length && !adds.length) console.log('Nothing to do.')
