// earnings_force_site.mjs -- the Fetch button on a company now always asks FinanceBird again (it used to answer "Cached" for any
// date still in the future, so a wrong date such as MU's Dec 23 could never be corrected), and says what the provider gave.
// The date is taken from the start of an unconfirmed earnings window (earliest date ahead) and a window is flagged as estimated;
// the nightly refresh uses the same picker. If the provider has no date, the date on file is kept (it used to be erased).
// Run from the repo root: node earnings_force_site.mjs   (then: npm test)
// Every anchor must match exactly once or nothing is written. Backups: <file>.bak-<stamp>-earnings
const CONFIG = {
 "files": {
  "src/routes/companies.ts": {
   "done": "pickEarningsDate",
   "ops": [
    {
     "t": "swap",
     "old": "import { addEtfToRoster, refreshEtfData } from '../lib/etf-data'\n",
     "new": "import { addEtfToRoster, refreshEtfData } from '../lib/etf-data'\nimport { pickEarningsDate } from '../lib/earnings-date'\n"
    },
    {
     "t": "region",
     "start_rx": "^    // Smart refresh: Check if refresh is needed[ \\t]*\\n",
     "end_rx": "^  \\} catch \\(error\\) \\{[ \\t]*\\n(?=[ \\t]*console\\.error\\('Error in fetch-earnings endpoint)",
     "keep_end": true,
     "new": "    // The button always asks the provider again: a date in the future is not trusted, because it may be a wrong or estimated one.\n    // The old date is kept if the provider has none; the answer says what changed and what the provider actually gave.\n    const rapidApiKey = c.env.RAPIDAPI_KEY\n    if (!rapidApiKey) return c.json({ error: 'The FinanceBird key is not configured' }, 500)\n    const source = 'FinanceBird'\n    const response = await fetch(`https://financebird.p.rapidapi.com/quote/${encodeURIComponent(String(ticker))}/summary`, {\n      headers: { 'X-RapidAPI-Key': rapidApiKey, 'X-RapidAPI-Host': 'financebird.p.rapidapi.com' }\n    })\n    if (!response.ok) return c.json({ error: `FinanceBird answered HTTP ${response.status}` }, 502)\n    const data: any = await response.json()\n    const result = data && data.quoteResponse && data.quoteResponse.result && data.quoteResponse.result[0]\n    if (!result) return c.json({ error: `FinanceBird returned no data for ${ticker}` }, 502)\n\n    const today = new Date().toISOString().slice(0, 10)\n    const pick = pickEarningsDate(result, today)\n    const gave = [pick.start && 'start ' + pick.start, pick.stamp && 'stamp ' + pick.stamp, pick.end && 'end ' + pick.end].filter(Boolean).join(', ')\n\n    if (!pick.date) {\n      return c.json({\n        success: true,\n        next_earnings_date: currentEarningsDate || null,\n        is_estimated: false,\n        source,\n        message: 'No upcoming earnings date from FinanceBird' + (gave ? ' (it gave: ' + gave + ')' : '') + '. The date on file was not changed.'\n      })\n    }\n\n    await DB.prepare(`\n      UPDATE companies\n      SET next_earnings_date = ?, earnings_estimated = ?, updated_at = CURRENT_TIMESTAMP\n      WHERE id = ? AND user_id = ?\n    `).bind(pick.date, pick.estimated ? 1 : 0, companyId, userId).run()\n\n    const change = currentEarningsDate && currentEarningsDate !== pick.date ? `changed from ${currentEarningsDate} to ${pick.date}` : `is ${pick.date}`\n    return c.json({\n      success: true,\n      next_earnings_date: pick.date,\n      source,\n      is_estimated: pick.estimated,\n      message: `Earnings date ${change}${pick.estimated ? ' (ESTIMATED: the company has not confirmed a day yet)' : ''}. FinanceBird gave: ${gave}.`\n    })\n"
    }
   ]
  },
  "src/lib/refresh-company-data.ts": {
   "done": "pickEarningsDate",
   "ops": [
    {
     "t": "region",
     "start_rx": "^function addThreeMonths\\(d: Date\\): Date \\{[ \\t]*\\n",
     "end_rx": "^\\}[ \\t]*\\n(?:[ \\t]*\\n)?",
     "new": "import { pickEarningsDate } from './earnings-date'\n\n"
    },
    {
     "t": "region",
     "start_rx": "^  const ts = rawNumber\\(r\\.earningsTimestampEnd\\)[^\\n]*\\n",
     "end_rx": "^\\}[ \\t]*\\n",
     "keep_end": true,
     "new": "  const pick = pickEarningsDate(r, today)\n  return { marketCap, earningsDate: pick.date, estimated: pick.estimated }\n"
    }
   ]
  },
  "public/static/app.js": {
   "done": "messageDiv.remove(), 9000",
   "syntax": true,
   "ops": [
    {
     "t": "rx",
     "pattern": "(fetchBtn\\.parentElement\\.appendChild\\(messageDiv\\)[ \\t]*\\n(?:[ \\t]*\\n)*[ \\t]*setTimeout\\(\\(\\) => messageDiv\\.remove\\(\\), )3000\\)",
     "flags": "",
     "repl": "$19000)"
    }
   ]
  }
 },
 "new_files": {
  "src/lib/earnings-date.ts": "// Picks the next earnings date out of a FinanceBird (Yahoo-style) summary.\n// The provider gives up to three timestamps: the start and end of an earnings window, and \"earningsTimestamp\".\n// A confirmed date has the same day in all of them; an unconfirmed one is a window (start earlier than end).\n// The earliest date that is still ahead is used (the safe one to plan around), and a window is flagged as estimated\n// so the nightly refresh keeps checking until the company announces the day.\n\nexport type EarningsPick = { date: string | null; estimated: boolean; start: string | null; end: string | null; stamp: string | null }\n\nfunction rawNumber(v: any): number | null {\n  if (typeof v === 'number') return v\n  if (v && typeof v.raw === 'number') return v.raw\n  return null\n}\nconst dayOf = (n: number | null): string | null => (n ? new Date(n * 1000).toISOString().slice(0, 10) : null)\n\nexport function pickEarningsDate(result: any, today: string): EarningsPick {\n  const start = dayOf(rawNumber(result && result.earningsTimestampStart))\n  const end = dayOf(rawNumber(result && result.earningsTimestampEnd))\n  const stamp = dayOf(rawNumber(result && result.earningsTimestamp))\n  const known = [start, stamp, end].filter((d): d is string => !!d)\n  const ahead = known.filter((d) => d >= today).sort()\n  if (ahead.length) return { date: ahead[0], estimated: !!start && !!end && start !== end, start, end, stamp }\n  if (!known.length) return { date: null, estimated: false, start, end, stamp }\n  // the provider only knows the last report: assume the next one is a quarter later\n  const last = new Date(known.sort().reverse()[0] + 'T00:00:00Z')\n  last.setUTCMonth(last.getUTCMonth() + 3)\n  const est = last.toISOString().slice(0, 10)\n  return est >= today ? { date: est, estimated: true, start, end, stamp } : { date: null, estimated: false, start, end, stamp }\n}\n",
  "src/lib/earnings-date.test.ts": "import { describe, it, expect } from 'vitest'\nimport { pickEarningsDate } from './earnings-date'\nimport { parseSummary } from './refresh-company-data'\n\nconst ts = (d: string) => ({ raw: Date.parse(d + 'T21:00:00Z') / 1000 })\nconst TODAY = '2026-12-07'\n\ndescribe('pickEarningsDate', () => {\n  it('uses the start of an unconfirmed window, not its end (MU: Dec 17 to Dec 23)', () => {\n    const p = pickEarningsDate({ earningsTimestampStart: ts('2026-12-17'), earningsTimestampEnd: ts('2026-12-23'), earningsTimestamp: ts('2026-12-17') }, TODAY)\n    expect(p.date).toBe('2026-12-17'); expect(p.estimated).toBe(true)\n  })\n  it('a confirmed date (same day everywhere) is not an estimate', () => {\n    const d = ts('2026-12-17')\n    const p = pickEarningsDate({ earningsTimestampStart: d, earningsTimestampEnd: d, earningsTimestamp: d }, TODAY)\n    expect(p).toMatchObject({ date: '2026-12-17', estimated: false })\n  })\n  it('works with only an end, only a start, or plain numbers', () => {\n    expect(pickEarningsDate({ earningsTimestampEnd: ts('2026-12-23') }, TODAY).date).toBe('2026-12-23')\n    expect(pickEarningsDate({ earningsTimestampStart: ts('2026-12-17') }, TODAY).date).toBe('2026-12-17')\n    expect(pickEarningsDate({ earningsTimestamp: Date.parse('2026-12-20T00:00:00Z') / 1000 }, TODAY).date).toBe('2026-12-20')\n  })\n  it('ignores dates already passed when a later one exists', () => {\n    const p = pickEarningsDate({ earningsTimestampStart: ts('2026-09-20'), earningsTimestampEnd: ts('2026-12-23') }, TODAY)\n    expect(p.date).toBe('2026-12-23')\n  })\n  it('with only a past date, assumes a quarter later and flags it as estimated', () => {\n    const p = pickEarningsDate({ earningsTimestamp: ts('2026-10-01') }, TODAY)\n    expect(p).toMatchObject({ date: '2027-01-01', estimated: true })\n    expect(pickEarningsDate({ earningsTimestamp: ts('2025-01-01') }, TODAY).date).toBeNull()\n  })\n  it('no timestamps, no date; junk input does not throw', () => {\n    expect(pickEarningsDate({}, TODAY).date).toBeNull()\n    expect(pickEarningsDate(null, TODAY).date).toBeNull()\n  })\n  it('the nightly refresh reads the date the same way', () => {\n    const json = { quoteResponse: { result: [{ marketCap: { raw: 1e11 }, earningsTimestampStart: ts('2026-12-17'), earningsTimestampEnd: ts('2026-12-23') }] } }\n    expect(parseSummary(json, TODAY)).toMatchObject({ marketCap: 1e11, earningsDate: '2026-12-17', estimated: true })\n  })\n})\n",
  "src/fetch-earnings-force.test.ts": "import { describe, it, expect } from 'vitest'\nimport { readFileSync } from 'fs'\n\n// The Fetch button on a company must always ask the provider again. It used to answer \"Cached\" for any date still in\n// the future, so a wrong future date (MU showed Dec 23, the real one is Dec 17) could never be corrected.\ndescribe('fetch-earnings is a forced fetch', () => {\n  const src = readFileSync('src/routes/companies.ts', 'utf8').replace(/\\r\\n/g, '\\n')\n  const start = src.indexOf(\"routes.post('/api/companies/:id/fetch-earnings'\")\n  const body = src.slice(start, src.indexOf(\"routes.get('/api/companies/:id/research-status'\"))\n  it('has no cached shortcut and uses the shared date picker', () => {\n    expect(start).toBeGreaterThan(-1)\n    expect(body).not.toContain('no API call needed'); expect(body).not.toContain(\"source: 'Cached'\")\n    expect(body).toContain('pickEarningsDate(')\n  })\n  it('keeps the old date when the provider has none, and saves the estimate flag with a found date', () => {\n    expect(body).toContain('earnings_estimated = ?')\n    expect(body).toMatch(/if \\(!pick\\.date\\)[\\s\\S]*?The date on file was not changed/)\n  })\n})\n"
 },
 "overwrite": {}
}
import fs from 'fs'
import path from 'path'
import vm from 'vm'
const STAMP = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + 'earnings'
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
      t = t.slice(0, m.index) + op.new + rest.slice(op.keep_end ? em.index : em.index + em[0].length)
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
