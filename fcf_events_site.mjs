// fcf_events_site.mjs -- POST /api/research/:ticker/fcf-trend-events no longer fails with a blank HTTP 500.
//   * a list or object in affected_metrics / kendry_findings is stored as JSON text; years may be 2022, "2022" or "2022.0"
//   * every event is validated first and saved in one batch (nothing half-written); failures return the real reason
//   * adds test/research-fcf-events.test.ts (worker tests)
// Run from the repo root: node fcf_events_site.mjs   (then: npm test, npm run test:routes)
const CONFIG = {
 "stamp_tag": "fcfev",
 "files": {
  "src/research-api.ts": {
   "done": "Could not save the FCF trend events",
   "ops": [
    {
     "t": "block",
     "start": "researchApp.post('/:ticker/fcf-trend-events', researchAuthMiddleware, async (c) => {\n",
     "end": "export default researchApp",
     "new": "researchApp.post('/:ticker/fcf-trend-events', researchAuthMiddleware, async (c) => {\n  const db = c.env.RESEARCH_DB\n  const symbol = c.req.param('ticker').toUpperCase()\n  try {\n    const body: any = await c.req.json().catch(() => null)\n    if (!body || typeof body !== 'object') {\n      return c.json({ error: 'Request body must be JSON' }, 400)\n    }\n\n    const company: any = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()\n    if (!company) {\n      return c.json({ error: 'Company not found' }, 404)\n    }\n\n    const events = body.events\n    if (!Array.isArray(events) || events.length === 0) {\n      return c.json({ error: 'events must be a non-empty array' }, 400)\n    }\n\n    // The text columns take text. Kendry may send a list or an object (e.g. affected_metrics as [\"OCF\", \"NetIncome\"]):\n    // store it as JSON text instead of letting the database refuse it. Years can arrive as 2022, \"2022\" or \"2022.0\".\n    const text = (v: any): string | null => (v === undefined || v === null ? null : typeof v === 'string' ? v : JSON.stringify(v))\n    const year = (v: any): string | null => { const n = parseInt(String(v), 10); return Number.isFinite(n) ? String(n) : null }\n    const num = (v: any): number | null => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }\n\n    // Everything is validated first and saved in one batch: a bad event leaves nothing half-written.\n    const rows: any[][] = []\n    for (const [i, ev] of events.entries()) {\n      if (!ev || typeof ev !== 'object') {\n        return c.json({ error: `Event ${i + 1} must be an object` }, 400)\n      }\n      const start = year(ev.start_year), end = year(ev.end_year)\n      if (!start || !end || !ev.direction || !ev.flag_level) {\n        return c.json({ error: `Event ${i + 1} needs start_year, end_year, direction, flag_level` }, 400)\n      }\n      if (!['depressed', 'elevated'].includes(ev.direction)) {\n        return c.json({ error: `Invalid direction \"${ev.direction}\" -- must be 'depressed' or 'elevated'` }, 400)\n      }\n      if (parseInt(start) > parseInt(end)) {\n        return c.json({ error: `start_year (${start}) cannot be after end_year (${end})` }, 400)\n      }\n      rows.push([company.id, start, end, ev.direction, num(ev.deviation_pct), text(ev.flag_level), text(ev.kendry_findings), text(ev.affected_metrics)])\n    }\n\n    const insert = `\n      INSERT INTO fcf_trend_events (company_id, start_year, end_year, direction, deviation_pct, flag_level, kendry_findings, affected_metrics)\n      VALUES (?, ?, ?, ?, ?, ?, ?, ?)\n    `\n    const results: any[] = await db.batch(rows.map((r) => db.prepare(insert).bind(...r)))\n    const createdIds = results.map((r: any) => r.meta.last_row_id as number)\n\n    return c.json({ success: true, ticker: symbol, event_ids: createdIds })\n  } catch (error: any) {\n    console.error('fcf-trend-events insert failed:', error)\n    return c.json({ error: 'Could not save the FCF trend events: ' + String((error && error.message) || error).slice(0, 300) }, 500)\n  }\n})\n\n"
    }
   ]
  }
 },
 "new_files": {
  "test/research-fcf-events.test.ts": "import { env } from 'cloudflare:test'\nimport { describe, it, expect, beforeAll, beforeEach } from 'vitest'\nimport app from '../src/index'\n\n// POST /api/research/:ticker/fcf-trend-events: saves Kendry's candidate periods, whatever shape she sends them in.\nconst INGEST = 'ingest-token-for-tests-only'\nconst E = () => ({ ...(env as any), RESEARCH_INGEST_TOKEN: INGEST })\nconst post = (ticker: string, body: any, token: string | null = INGEST) => app.fetch(new Request('http://x/api/research/' + ticker + '/fcf-trend-events', {\n  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },\n  body: typeof body === 'string' ? body : JSON.stringify(body) }), E(), { waitUntil() {}, passThroughOnException() {} } as any)\nconst db = () => (env as any).RESEARCH_DB\nconst rows = async () => ((await db().prepare('SELECT * FROM fcf_trend_events ORDER BY id').all()) as any).results as any[]\nconst ev = (o: any = {}) => ({ start_year: 2022, end_year: 2022, direction: 'depressed', deviation_pct: 68.4, flag_level: 'hard', kendry_findings: 'OCF-only distortion', ...o })\n\nbeforeAll(async () => {\n  await db().prepare(`CREATE TABLE IF NOT EXISTS companies (id INTEGER PRIMARY KEY AUTOINCREMENT, symbol TEXT UNIQUE, name TEXT, sector TEXT, industry TEXT, last_updated TEXT DEFAULT CURRENT_TIMESTAMP)`).run()\n  await db().prepare(`CREATE TABLE IF NOT EXISTS fcf_trend_events (id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, start_year TEXT NOT NULL, end_year TEXT NOT NULL, direction TEXT NOT NULL, deviation_pct REAL, flag_level TEXT NOT NULL, excludes_prior_trend INTEGER DEFAULT 0, kendry_findings TEXT, rob_response TEXT, status TEXT NOT NULL DEFAULT 'pending_confirmation', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, resolved_at DATETIME, affected_metrics TEXT)`).run()\n})\nbeforeEach(async () => {\n  await db().prepare('DELETE FROM fcf_trend_events').run()\n  await db().prepare(\"INSERT OR IGNORE INTO companies (symbol, name) VALUES ('ANET', 'Arista Networks')\").run()\n})\n\ndescribe('POST /:ticker/fcf-trend-events', () => {\n  it('saves several events at once and returns their ids', async () => {\n    const r = await post('anet', { events: [ev(), ev({ start_year: 2024, end_year: 2025, direction: 'elevated' })] })\n    expect(r.status).toBe(200)\n    const j: any = await r.json()\n    expect(j.success).toBe(true); expect(j.event_ids).toHaveLength(2)\n    expect((await rows()).map((x) => x.status)).toEqual(['pending_confirmation', 'pending_confirmation'])\n  })\n  it('accepts a list for affected_metrics and an object for the findings, stored as JSON text (this was the HTTP 500)', async () => {\n    const r = await post('ANET', { events: [ev({ affected_metrics: ['OCF', 'FCF'], kendry_findings: { cause: 'purchase commitments', reversed: 'FY2023' } })] })\n    expect(r.status).toBe(200)\n    const [row] = await rows()\n    expect(JSON.parse(row.affected_metrics)).toEqual(['OCF', 'FCF']); expect(JSON.parse(row.kendry_findings).cause).toBe('purchase commitments')\n  })\n  it('accepts years written as numbers, strings or \"2022.0\", and stores clean text', async () => {\n    expect((await post('ANET', { events: [ev({ start_year: '2022.0', end_year: 2022 })] })).status).toBe(200)\n    const [row] = await rows(); expect([row.start_year, row.end_year]).toEqual(['2022', '2022'])\n  })\n  it('saves nothing when one event is bad', async () => {\n    const r = await post('ANET', { events: [ev(), ev({ direction: 'sideways' })] })\n    expect(r.status).toBe(400); expect(((await r.json()) as any).error).toContain('sideways')\n    expect(await rows()).toHaveLength(0)\n    expect((await post('ANET', { events: [ev({ start_year: 2025, end_year: 2022 })] })).status).toBe(400)\n    expect((await post('ANET', { events: [ev({ flag_level: undefined })] })).status).toBe(400)\n    expect((await post('ANET', { events: [] })).status).toBe(400)\n    expect((await post('ANET', { events: [null] })).status).toBe(400)\n  })\n  it('answers 400 for a body that is not JSON, 404 for an unknown ticker, 401 without the token', async () => {\n    expect((await post('ANET', 'not json')).status).toBe(400)\n    expect((await post('ZZZZ', { events: [ev()] })).status).toBe(404)\n    expect((await post('ANET', { events: [ev()] }, null)).status).toBe(401)\n  })\n})\n"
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
