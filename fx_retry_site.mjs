// fx_retry_site.mjs -- a Bank of Canada outage no longer pins the month to the 1.35 fallback.
//   * src/lib/auth.ts: a successful fetch replaces a provisional (exactly 1.35) rate for that month
//   * src/routes/auth.ts: login and registration try again when the month's cached rate is the provisional 1.35 (both places)
//   * test/stock-close.test.ts: the Bank of Canada gets a normal answer, so the test run stops printing 500 errors
//   * test/exchange-rate-retry.test.ts: new
// Run from the repo root: node fx_retry_site.mjs   (then: npm test)
const CONFIG = {
 "stamp_tag": "fxretry",
 "files": {
  "src/lib/auth.ts": {
   "done": "is provisional: replace it now that the real rate",
   "ops": [
    {
     "t": "swap",
     "old": "      `).bind(month, year, usdToCad, cadToUsd).run();\n",
     "new": "      `).bind(month, year, usdToCad, cadToUsd).run();\n\n      // A fallback saved during an earlier outage (exactly 1.35) is provisional: replace it now that the real rate is in hand.\n      await DB.prepare(`\n        UPDATE exchange_rates SET usd_to_cad = ?, cad_to_usd = ? WHERE month = ? AND year = ? AND usd_to_cad = 1.35\n      `).bind(usdToCad, cadToUsd, month, year).run();\n"
    }
   ]
  },
  "src/routes/auth.ts": {
   "done": "cached.usd_to_cad === 1.35",
   "ops": [
    {
     "t": "swapall",
     "old": "      SELECT id FROM exchange_rates\n      WHERE month = ? AND year = ?\n    `).bind(currentMonth, currentYear).first();\n\n    if (!cached) {\n",
     "new": "      SELECT id, usd_to_cad FROM exchange_rates\n      WHERE month = ? AND year = ?\n    `).bind(currentMonth, currentYear).first();\n\n    // A rate of exactly 1.35 is the fallback saved while the Bank of Canada was down: try again now instead of keeping it for the month.\n    if (!cached || cached.usd_to_cad === 1.35) {\n",
     "count": 2
    }
   ]
  },
  "test/stock-close.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "swap",
     "old": "  vi.stubGlobal('fetch', async () => new Response('{}', { status: 500 }))\n",
     "new": "  // The Bank of Canada gets a normal answer (no error noise); every other fetch still fails, as before.\n  vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n    ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n    : new Response('{}', { status: 500 }))\n"
    }
   ]
  }
 },
 "new_files": {
  "test/exchange-rate-retry.test.ts": "import { env } from 'cloudflare:test'\nimport { describe, it, expect, beforeAll, afterEach, vi } from 'vitest'\nimport { fetchAndCacheExchangeRate } from '../src/lib/auth'\n\n// A fallback rate saved during a Bank of Canada outage (exactly 1.35) must not stick for the month: the next successful fetch replaces it.\nconst DB = () => (env as any).DB\nconst good = (v: string) => async () => new Response(JSON.stringify({ observations: [{ d: '2031-01-02', FXUSDCAD: { v } }] }), { status: 200 })\nconst down = async () => new Response('{}', { status: 500 })\nconst row = (m: number) => DB().prepare('SELECT usd_to_cad, cad_to_usd FROM exchange_rates WHERE month = ? AND year = 2031').bind(m).all()\n\nbeforeAll(async () => {\n  await DB().prepare(`CREATE TABLE IF NOT EXISTS exchange_rates (id INTEGER PRIMARY KEY AUTOINCREMENT, month INTEGER NOT NULL, year INTEGER NOT NULL, usd_to_cad REAL NOT NULL, cad_to_usd REAL NOT NULL, created_at DATETIME DEFAULT CURRENT_TIMESTAMP, UNIQUE(month, year))`).run()\n  vi.spyOn(console, 'log').mockImplementation(() => {})\n  vi.spyOn(console, 'error').mockImplementation(() => {})\n})\nafterEach(async () => {\n  await DB().prepare('DELETE FROM exchange_rates WHERE year = 2031').run()\n  vi.unstubAllGlobals()\n})\n\ndescribe('exchange rate fallback is provisional', () => {\n  it('an outage saves the 1.35 fallback', async () => {\n    vi.stubGlobal('fetch', down)\n    await fetchAndCacheExchangeRate(DB(), 1, 2031)\n    const r = (await row(1)).results as any[]\n    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBe(1.35)\n  })\n  it('the next successful fetch replaces it (one row, real rate)', async () => {\n    vi.stubGlobal('fetch', down)\n    await fetchAndCacheExchangeRate(DB(), 2, 2031)\n    vi.stubGlobal('fetch', good('1.4265'))\n    await fetchAndCacheExchangeRate(DB(), 2, 2031)\n    const r = (await row(2)).results as any[]\n    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBeCloseTo(1.4265, 6); expect(r[0].cad_to_usd).toBeCloseTo(1 / 1.4265, 6)\n  })\n  it('a real rate already saved is never overwritten by a later fetch', async () => {\n    vi.stubGlobal('fetch', good('1.4000'))\n    await fetchAndCacheExchangeRate(DB(), 3, 2031)\n    vi.stubGlobal('fetch', good('1.5000'))\n    await fetchAndCacheExchangeRate(DB(), 3, 2031)\n    const r = (await row(3)).results as any[]\n    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBeCloseTo(1.4, 6)\n  })\n  it('another outage leaves the fallback in place', async () => {\n    vi.stubGlobal('fetch', down)\n    await fetchAndCacheExchangeRate(DB(), 4, 2031)\n    await fetchAndCacheExchangeRate(DB(), 4, 2031)\n    const r = (await row(4)).results as any[]\n    expect(r.length).toBe(1); expect(r[0].usd_to_cad).toBe(1.35)\n  })\n})\n"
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
