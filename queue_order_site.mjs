// queue_order_site.mjs -- up/down arrows on the Research Queue page to reorder PENDING runs.
//   * POST /api/research/queue/:id/move-up and /move-down (site login or ingest token): swaps the run with its neighbour
//     by handing the existing requested_at timestamps back out in the new order (no migration); ties are nudged one second apart
//   * arrows show only on pending runs without a recorded answer; first has no up, last has no down
//   * adds test/research-queue-order.test.ts (worker tests)
// Run from the repo root: node queue_order_site.mjs   (then: npm test, npm run test:routes)
const CONFIG = {
 "stamp_tag": "qorder",
 "files": {
  "src/research-api.ts": {
   "done": "researchApp.post('/queue/:id/move-up'",
   "ops": [
    {
     "t": "swap",
     "old": "  return c.json({ success: true, ticker: row.ticker, status: 'cancelled' })\n})\n",
     "new": "  return c.json({ success: true, ticker: row.ticker, status: 'cancelled' })\n})\n\n// --- POST /queue/:id/move-up and /move-down: reorder a PENDING run. Needs a site login or the ingest token. ---\n// The queue is handed out oldest requested_at first, so moving a run means handing the existing timestamps back out in the new order.\n// Equal timestamps (several runs added in the same second) are nudged apart by one second so the order is always strict.\n// Runs that already hold Rob's answer resume before everything else and cannot be moved; running and waiting runs are never touched.\nasync function moveQueueRow(c: any, direction: 'up' | 'down') {\n  const db = c.env.RESEARCH_DB\n  const id = Number(c.req.param('id'))\n  const rows = ((await db.prepare(`\n    SELECT id, ticker, requested_at FROM pending_research\n    WHERE status = 'pending' AND (awaiting_reply_response IS NULL OR awaiting_reply_response = '')\n    ORDER BY requested_at ASC, id ASC\n  `).all()).results || []) as any[]\n  const i = rows.findIndex((r) => Number(r.id) === id)\n  if (i < 0) {\n    return c.json({ error: 'Only a pending run without a recorded answer can be moved' }, 409)\n  }\n  const j = direction === 'up' ? i - 1 : i + 1\n  if (j < 0 || j >= rows.length) {\n    return c.json({ success: true, moved: false, ticker: rows[i].ticker, position: i + 1 })\n  }\n  const order = rows.slice()\n  const held = order[i]\n  order[i] = order[j]\n  order[j] = held\n\n  const parse = (s: any) => Date.parse(String(s).replace(' ', 'T') + 'Z')\n  const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')\n  const stamps: string[] = []\n  let prev = -Infinity\n  for (const r of rows) {\n    let t = parse(r.requested_at)\n    if (!Number.isFinite(t)) t = Number.isFinite(prev) ? prev + 1000 : Date.now()\n    if (t <= prev) t = prev + 1000\n    prev = t\n    stamps.push(fmt(t))\n  }\n  const statements: any[] = []\n  order.forEach((r, k) => {\n    if (r.requested_at !== stamps[k]) {\n      statements.push(db.prepare(`UPDATE pending_research SET requested_at = ? WHERE id = ? AND status = 'pending'`).bind(stamps[k], r.id))\n    }\n  })\n  if (statements.length) await db.batch(statements)\n  return c.json({ success: true, moved: true, ticker: rows[i].ticker, position: j + 1 })\n}\n\nresearchApp.post('/queue/:id/move-up', researchAccessMiddleware, (c) => moveQueueRow(c, 'up'))\nresearchApp.post('/queue/:id/move-down', researchAccessMiddleware, (c) => moveQueueRow(c, 'down'))\n"
    }
   ]
  },
  "public/static/app.js": {
   "done": "function queueMoveButtons(",
   "syntax": true,
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)tbody\\.innerHTML = queue\\.map\\(item => \\{",
     "repl": "$1const movable = queue.filter(q => q.status === 'pending' && !q.awaiting_reply_response)\n$1tbody.innerHTML = queue.map(item => {"
    },
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)<button onclick=\\\"retryQueueItem\\(\\$\\{item\\.id\\}\\)\\\"",
     "repl": "$1${queueMoveButtons(item, movable)}\n$1<button onclick=\"retryQueueItem(${item.id})\""
    },
    {
     "t": "swap",
     "old": "alert('Failed to cancel item.')\n    }\n}",
     "new": "alert('Failed to cancel item.')\n    }\n}\n\n// Up/down arrows for a pending run. Only runs that wait their turn can move; the first one cannot go up, the last cannot go down.\nfunction queueMoveButtons(item, movable) {\n    if (item.status !== 'pending' || item.awaiting_reply_response) return ''\n    const i = movable.findIndex(q => q.id === item.id)\n    if (i < 0) return ''\n    const btn = (dir, icon, off) => off\n        ? `<button disabled class=\"px-2 py-1 bg-gray-100 text-gray-300 rounded text-sm mr-1 cursor-not-allowed\"><i class=\"fas ${icon}\"></i></button>`\n        : `<button onclick=\"moveQueueItem(${item.id}, '${dir}')\" title=\"Move ${dir}\" class=\"px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm hover:bg-gray-200 mr-1\"><i class=\"fas ${icon}\"></i></button>`\n    return btn('up', 'fa-arrow-up', i === 0) + btn('down', 'fa-arrow-down', i === movable.length - 1)\n}\n\nasync function moveQueueItem(id, direction) {\n    try {\n        const response = await researchFetch(`/queue/${id}/move-${direction}`, { method: 'POST' })\n        if (!response.ok) throw new Error('Move failed: ' + response.status)\n    } catch (error) {\n        alert('Failed to move item.')\n    }\n    loadResearchQueue()\n}"
    }
   ]
  }
 },
 "new_files": {
  "test/research-queue-order.test.ts": "import { env } from 'cloudflare:test'\nimport { describe, it, expect, beforeAll, beforeEach } from 'vitest'\nimport app from '../src/index'\n\n// POST /api/research/queue/:id/move-up and /move-down: reorder pending runs; the queue hands out oldest requested_at first.\nconst INGEST = 'ingest-token-for-tests-only'\nconst E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })\nconst ctx = { waitUntil() {}, passThroughOnException() {} } as any\nconst call = (path: string, method = 'GET') =>\n  app.fetch(new Request('http://x/api/research' + path, { method, headers: { authorization: 'Bearer ' + INGEST } }), E(), ctx)\nconst db = () => (env as any).RESEARCH_DB\nconst add = async (ticker: string, status: string, requestedAt: string, response: string | null = null) =>\n  ((await db().prepare('INSERT INTO pending_research (ticker, update_type, status, requested_at, awaiting_reply_response) VALUES (?, ?, ?, ?, ?)').bind(ticker, 'new', status, requestedAt, response).run()).meta.last_row_id as number)\nconst pendingOrder = async () => ((await (await call('/queue')).json()) as any).queue.filter((q: any) => q.status === 'pending').map((q: any) => q.ticker)\nconst stampOf = async (ticker: string) => ((await db().prepare('SELECT requested_at FROM pending_research WHERE ticker = ?').bind(ticker).first()) as any).requested_at\n\nbeforeAll(async () => {\n  await db().prepare(`CREATE TABLE IF NOT EXISTS pending_research (id INTEGER PRIMARY KEY AUTOINCREMENT, ticker TEXT, update_type TEXT, user_notes TEXT, status TEXT DEFAULT 'pending', attempts INTEGER DEFAULT 0, requested_at TEXT DEFAULT CURRENT_TIMESTAMP, claimed_at TEXT, completed_at TEXT, awaiting_reply_kind TEXT, awaiting_reply_question TEXT, awaiting_reply_response TEXT, awaiting_reply_sent_at TEXT)`).run()\n})\nbeforeEach(async () => { await db().prepare('DELETE FROM pending_research').run() })\n\ndescribe('queue reorder', () => {\n  it('moves a pending run down and up', async () => {\n    const a = await add('AAPL', 'pending', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00'); await add('TGT', 'pending', '2026-12-03 10:00:00')\n    const r = await call(`/queue/${a}/move-down`, 'POST')\n    expect(r.status).toBe(200); expect(((await r.json()) as any).moved).toBe(true)\n    expect(await pendingOrder()).toEqual(['MSFT', 'AAPL', 'TGT'])\n    expect((await call(`/queue/${a}/move-up`, 'POST')).status).toBe(200)\n    expect(await pendingOrder()).toEqual(['AAPL', 'MSFT', 'TGT'])\n  })\n  it('the run moved up is the one handed out next', async () => {\n    await add('AAPL', 'pending', '2026-12-01 10:00:00'); const m = await add('MSFT', 'pending', '2026-12-02 10:00:00')\n    await call(`/queue/${m}/move-up`, 'POST')\n    const n = await call('/queue/next')\n    expect(((await n.json()) as any).ticker).toBe('MSFT')\n  })\n  it('the first run cannot go up and the last cannot go down (no change, no error)', async () => {\n    const a = await add('AAPL', 'pending', '2026-12-01 10:00:00'); const m = await add('MSFT', 'pending', '2026-12-02 10:00:00')\n    const up = await call(`/queue/${a}/move-up`, 'POST'); expect(up.status).toBe(200); expect(((await up.json()) as any).moved).toBe(false)\n    const down = await call(`/queue/${m}/move-down`, 'POST'); expect(down.status).toBe(200); expect(((await down.json()) as any).moved).toBe(false)\n    expect(await pendingOrder()).toEqual(['AAPL', 'MSFT'])\n  })\n  it('runs added in the same second can still be reordered', async () => {\n    await add('A', 'pending', '2026-12-01 10:00:00'); await add('B', 'pending', '2026-12-01 10:00:00'); const c = await add('C', 'pending', '2026-12-01 10:00:00')\n    expect(await pendingOrder()).toEqual(['A', 'B', 'C'])\n    await call(`/queue/${c}/move-up`, 'POST')\n    expect(await pendingOrder()).toEqual(['A', 'C', 'B'])\n    await call(`/queue/${c}/move-up`, 'POST')\n    expect(await pendingOrder()).toEqual(['C', 'A', 'B'])\n  })\n  it('only pending runs without a recorded answer can be moved', async () => {\n    const run = await add('RUN', 'in_progress', '2026-12-01 10:00:00'); const ans = await add('ANS', 'pending', '2026-12-02 10:00:00', 'B')\n    await add('X', 'pending', '2026-12-03 10:00:00'); const done = await add('DONE', 'completed', '2026-11-01 10:00:00')\n    for (const id of [run, ans, done]) expect((await call(`/queue/${id}/move-up`, 'POST')).status).toBe(409)\n    expect((await call('/queue/99999/move-down', 'POST')).status).toBe(409)\n  })\n  it('never touches a running run or an answered run while reordering others', async () => {\n    await add('RUN', 'in_progress', '2026-12-01 10:00:00'); await add('ANS', 'pending', '2026-12-02 10:00:00', 'B')\n    const p = await add('P1', 'pending', '2026-12-03 10:00:00'); await add('P2', 'pending', '2026-12-04 10:00:00')\n    await call(`/queue/${p}/move-down`, 'POST')\n    expect(await stampOf('RUN')).toBe('2026-12-01 10:00:00'); expect(await stampOf('ANS')).toBe('2026-12-02 10:00:00')\n    expect(await pendingOrder()).toEqual(['ANS', 'P2', 'P1'])\n  })\n  it('needs a login or the ingest token', async () => {\n    const a = await add('AAPL', 'pending', '2026-12-01 10:00:00'); await add('MSFT', 'pending', '2026-12-02 10:00:00')\n    const r = await app.fetch(new Request(`http://x/api/research/queue/${a}/move-down`, { method: 'POST' }), E(), ctx)\n    expect([401, 403]).toContain(r.status)\n    expect(await pendingOrder()).toEqual(['AAPL', 'MSFT'])\n  })\n})\n"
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
