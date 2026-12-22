// run_next_site.mjs -- 'Run next' button on the Research Queue page (website half).
//   * POST /api/research/queue/run-now (site login or ingest token): records a run-now request valid for 10 minutes;
//     refused only while a run is running, or when nothing is pending or waiting. A run waiting for Rob's answer does not block it.
//   * GET /api/research/queue/run-request and POST .../run-request/consume (ingest token): what the SER8 poller uses
//   * GET /api/research/queue also returns the open request so the page can show it
//   * migrations_research/0015_create_run_requests.sql (apply BEFORE deploying), test/research-run-next.test.ts
// Run from the repo root: node run_next_site.mjs   (then: npm test, npm run test:routes)
const CONFIG = {
 "stamp_tag": "runnext",
 "files": {
  "src/research-api.ts": {
   "done": "researchApp.post('/queue/run-now'",
   "ops": [
    {
     "t": "swap",
     "old": "  return c.json({ queue: results.results })\n",
     "new": "  // A pending Run-next press (if any) so the page can show it. The table arrives with migration 0015; before that, no request.\n  let run_request: any = null\n  try {\n    run_request = await db.prepare(`\n      SELECT expires_at FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1\n    `).first()\n  } catch (e) {\n    run_request = null\n  }\n  return c.json({ queue: results.results, run_request })\n"
    },
    {
     "t": "swap",
     "old": "researchApp.post('/queue/:id/move-down', researchAccessMiddleware, (c) => moveQueueRow(c, 'down'))\n",
     "new": "researchApp.post('/queue/:id/move-down', researchAccessMiddleware, (c) => moveQueueRow(c, 'down'))\n\n// --- Run next. The site records a run-now request (valid 10 minutes); the SER8 poller sees it within a minute and runs the\n// queue part of the orchestrator once (record any answer Rob sent, then claim the next run). The SER8 can never be reached from here, so a flag it polls for is the only way. ---\nresearchApp.post('/queue/run-now', researchAccessMiddleware, async (c) => {\n  const db = c.env.RESEARCH_DB\n  // Only a run that is actually running blocks the button. A run waiting for Rob's answer does NOT: his answer arrives by Telegram and\n  // is only recorded when the SER8 next looks, so Run next is how he says \"I have answered, pick it up and continue\".\n  const running: any = await db.prepare(`SELECT ticker FROM pending_research WHERE status = 'in_progress' ORDER BY requested_at ASC LIMIT 1`).first()\n  if (running) {\n    return c.json({ error: `${running.ticker} is running`, blocked: true }, 409)\n  }\n  const waiting: any = await db.prepare(`SELECT ticker FROM pending_research WHERE status = 'awaiting_reply' ORDER BY requested_at ASC LIMIT 1`).first()\n  const pending: any = await db.prepare(`SELECT COUNT(*) AS n FROM pending_research WHERE status = 'pending'`).first()\n  if (!waiting && (!pending || !pending.n)) {\n    return c.json({ error: 'Nothing is pending', blocked: true }, 409)\n  }\n  const open: any = await db.prepare(`\n    SELECT expires_at FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1\n  `).first()\n  if (open) {\n    return c.json({ success: true, already: true, expires_at: open.expires_at, waiting: waiting ? waiting.ticker : null })\n  }\n  await db.prepare(`INSERT INTO run_requests (expires_at) VALUES (datetime('now', '+10 minutes'))`).run()\n  const made: any = await db.prepare(`SELECT expires_at FROM run_requests ORDER BY id DESC LIMIT 1`).first()\n  return c.json({ success: true, already: false, expires_at: made ? made.expires_at : null, waiting: waiting ? waiting.ticker : null })\n})\n\n// --- GET /queue/run-request: SER8 poller, one cheap call a minute. Ingest token only. ---\nresearchApp.get('/queue/run-request', researchAuthMiddleware, async (c) => {\n  const db = c.env.RESEARCH_DB\n  const open: any = await db.prepare(`\n    SELECT expires_at FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1\n  `).first()\n  return c.json({ requested: !!open, expires_at: open ? open.expires_at : null })\n})\n\n// --- POST /queue/run-request/consume: the poller takes the request once, just before it starts the run. ---\nresearchApp.post('/queue/run-request/consume', researchAuthMiddleware, async (c) => {\n  const db = c.env.RESEARCH_DB\n  const r: any = await db.prepare(`UPDATE run_requests SET consumed_at = datetime('now') WHERE consumed_at IS NULL AND expires_at > datetime('now')`).run()\n  const n = r && r.meta ? r.meta.changes : 0\n  return c.json({ consumed: n > 0 })\n})\n"
    }
   ]
  },
  "src/routes/frontend.ts": {
   "done": "id=\"run-next-btn\"",
   "ops": [
    {
     "t": "swap",
     "old": "                                        <button onclick=\"loadResearchQueue()\" class=\"px-4 py-2 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300\">\n                                            <i class=\"fas fa-sync mr-2\"></i>Refresh\n                                        </button>\n",
     "new": "                                        <div class=\"flex items-center gap-3\">\n                                            <span id=\"run-next-note\" class=\"text-sm text-gray-600\"></span>\n                                            <button id=\"run-next-btn\" onclick=\"runNextResearch()\" disabled class=\"px-4 py-2 bg-gray-200 text-gray-400 rounded-lg font-semibold cursor-not-allowed\">\n                                                <i class=\"fas fa-play mr-2\"></i>Run next\n                                            </button>\n                                            <button onclick=\"loadResearchQueue()\" class=\"px-4 py-2 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300\">\n                                                <i class=\"fas fa-sync mr-2\"></i>Refresh\n                                            </button>\n                                        </div>\n"
    }
   ]
  },
  "public/static/app.js": {
   "done": "function updateRunNextButton(",
   "syntax": true,
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)const queue = data\\.queue \\|\\| \\[\\]",
     "repl": "$1const queue = data.queue || []\n$1updateRunNextButton(queue, data.run_request)"
    },
    {
     "t": "swap",
     "old": "alert('Failed to move item.')\n    }\n    loadResearchQueue()\n}",
     "new": "alert('Failed to move item.')\n    }\n    loadResearchQueue()\n}\n\nfunction updateRunNextButton(queue, runRequest) {\n    const btn = document.getElementById('run-next-btn')\n    const note = document.getElementById('run-next-note')\n    if (!btn) return\n    const running = queue.find(q => q.status === 'in_progress')\n    const waiting = queue.find(q => q.status === 'awaiting_reply')\n    const pending = queue.filter(q => q.status === 'pending')\n    const next = pending.find(q => q.awaiting_reply_response) || pending[0]\n    let reason = ''\n    let hint = ''\n    if (runRequest) {\n        const t = new Date(String(runRequest.expires_at).replace(' ', 'T') + 'Z')\n        const when = isNaN(t.getTime()) ? '' : ' (expires ' + t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ')'\n        reason = 'Run requested; the research server starts it within a minute' + when\n    } else if (running) {\n        reason = running.ticker + ' is running'\n    } else if (!waiting && !next) {\n        reason = 'Nothing is pending'\n    } else if (waiting) {\n        hint = waiting.ticker + ' is waiting for your answer; Run next picks it up if you have sent it'\n    }\n    btn.disabled = !!reason\n    btn.dataset.next = waiting ? waiting.ticker : (next ? next.ticker : '')\n    btn.dataset.mode = waiting ? 'reply' : 'start'\n    btn.className = reason\n        ? 'px-4 py-2 bg-gray-200 text-gray-400 rounded-lg font-semibold cursor-not-allowed'\n        : 'px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700'\n    if (note) note.textContent = reason || hint\n}\n\nasync function runNextResearch() {\n    const btn = document.getElementById('run-next-btn')\n    const next = (btn && btn.dataset.next) || 'the next pending run'\n    const question = btn && btn.dataset.mode === 'reply'\n        ? 'Check for your answer on ' + next + ' and continue its research?'\n        : 'Start research on ' + next + ' now?'\n    if (!confirm(question)) return\n    try {\n        const response = await researchFetch('/queue/run-now', { method: 'POST' })\n        if (!response.ok) {\n            let msg = 'Could not start a run.'\n            try { msg = (await response.json()).error || msg } catch (e) { /* keep the generic message */ }\n            alert(msg)\n        }\n    } catch (error) {\n        alert('Failed to request a run.')\n    }\n    loadResearchQueue()\n}"
    }
   ]
  }
 },
 "new_files": {
  "migrations_research/0015_create_run_requests.sql": "-- Run next: a button press on the Research Queue page records a request here; the SER8 poller picks it up.\n-- A request is valid for 10 minutes and is consumed once, so a stale press can never start a run later.\nCREATE TABLE IF NOT EXISTS run_requests (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,\n  expires_at TEXT NOT NULL,\n  consumed_at TEXT\n);\nCREATE INDEX IF NOT EXISTS idx_run_requests_open ON run_requests (consumed_at, expires_at);\n",
  "test/research-run-next.test.ts": "import { env } from 'cloudflare:test'\nimport { describe, it, expect, beforeAll, beforeEach } from 'vitest'\nimport app from '../src/index'\n\n// Run next: POST /queue/run-now (site login or ingest token), GET /queue/run-request and POST /queue/run-request/consume (ingest token).\nconst INGEST = 'ingest-token-for-tests-only'\nconst E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })\nconst ctx = { waitUntil() {}, passThroughOnException() {} } as any\nconst call = (path: string, method = 'GET', auth = true) =>\n  app.fetch(new Request('http://x/api/research' + path, { method, headers: auth ? { authorization: 'Bearer ' + INGEST } : {} }), E(), ctx)\nconst db = () => (env as any).RESEARCH_DB\nconst add = (ticker: string, status: string) =>\n  db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at) VALUES (?, ?, ?, ?)').bind(ticker, 'new', status, '2026-12-01 10:00:00').run()\nconst openRequests = async () => ((await db().prepare(`SELECT COUNT(*) AS n FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now')`).first()) as any).n\n\nbeforeAll(async () => {\n  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()\n  await db().prepare(`CREATE TABLE IF NOT EXISTS run_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, requested_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, consumed_at TEXT)`).run()\n})\nbeforeEach(async () => {\n  await db().prepare('DELETE FROM pending_research').run()\n  await db().prepare('DELETE FROM run_requests').run()\n})\n\ndescribe('run next', () => {\n  it('records one request when something is pending and nothing is current', async () => {\n    await add('TGT', 'pending')\n    const r = await call('/queue/run-now', 'POST')\n    expect(r.status).toBe(200)\n    const j = (await r.json()) as any\n    expect(j.success).toBe(true); expect(j.already).toBe(false); expect(typeof j.expires_at).toBe('string')\n    expect(await openRequests()).toBe(1)\n  })\n  it('a second press while a request is open does not add another', async () => {\n    await add('TGT', 'pending')\n    await call('/queue/run-now', 'POST')\n    const r = await call('/queue/run-now', 'POST')\n    expect(((await r.json()) as any).already).toBe(true)\n    expect(await openRequests()).toBe(1)\n  })\n  it('refuses while a run is running, with the reason', async () => {\n    await add('ANET', 'in_progress'); await add('TGT', 'pending')\n    const r = await call('/queue/run-now', 'POST')\n    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toBe('ANET is running')\n    expect(await openRequests()).toBe(0)\n  })\n  it('a run waiting for Rob\\'s answer does NOT block: Run next is how he says he has answered', async () => {\n    await add('AAPL', 'awaiting_reply'); await add('TGT', 'pending')\n    const r = await call('/queue/run-now', 'POST')\n    expect(r.status).toBe(200); expect(((await r.json()) as any).waiting).toBe('AAPL')\n    expect(await openRequests()).toBe(1)\n  })\n  it('works with only a waiting run and nothing else pending', async () => {\n    await add('AAPL', 'awaiting_reply')\n    const r = await call('/queue/run-now', 'POST')\n    expect(r.status).toBe(200)\n  })\n  it('refuses when nothing is pending', async () => {\n    await add('KO', 'completed')\n    const r = await call('/queue/run-now', 'POST')\n    expect(r.status).toBe(409); expect(((await r.json()) as any).error).toBe('Nothing is pending')\n  })\n  it('the poller sees the request, consumes it once, and then sees none', async () => {\n    await add('TGT', 'pending'); await call('/queue/run-now', 'POST')\n    expect(((await (await call('/queue/run-request')).json()) as any).requested).toBe(true)\n    expect(((await (await call('/queue/run-request/consume', 'POST')).json()) as any).consumed).toBe(true)\n    expect(((await (await call('/queue/run-request')).json()) as any).requested).toBe(false)\n    expect(((await (await call('/queue/run-request/consume', 'POST')).json()) as any).consumed).toBe(false)\n  })\n  it('an expired request is ignored and cannot be consumed', async () => {\n    await db().prepare(`INSERT INTO run_requests (expires_at) VALUES (datetime('now', '-1 minutes'))`).run()\n    expect(((await (await call('/queue/run-request')).json()) as any).requested).toBe(false)\n    expect(((await (await call('/queue/run-request/consume', 'POST')).json()) as any).consumed).toBe(false)\n  })\n  it('GET /queue carries the open request so the page can show it', async () => {\n    await add('TGT', 'pending'); await call('/queue/run-now', 'POST')\n    const j = (await (await call('/queue')).json()) as any\n    expect(j.run_request && typeof j.run_request.expires_at).toBe('string')\n    await call('/queue/run-request/consume', 'POST')\n    expect(((await (await call('/queue')).json()) as any).run_request).toBeNull()\n  })\n  it('needs a login or the ingest token', async () => {\n    await add('TGT', 'pending')\n    const a = await call('/queue/run-now', 'POST', false)\n    expect([401, 403]).toContain(a.status)\n    const b = await call('/queue/run-request', 'GET', false)\n    expect([401, 403]).toContain(b.status)\n    expect(await openRequests()).toBe(0)\n  })\n})\n"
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
