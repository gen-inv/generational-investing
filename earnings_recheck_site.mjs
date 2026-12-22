// earnings_recheck_site.mjs -- the nightly refresh also rechecks an unflagged earnings date once it is close:
// a date inside the next 30 days that was last checked more than 7 days ago. (MU's Dec 23 stayed wrong until the day passed.)
// Run from the repo root: node earnings_recheck_site.mjs   (then: npm test)
// Every anchor must match exactly once or nothing is written. Backup: <file>.bak-<stamp>-recheck
const CONFIG = {
 "files": {
  "src/lib/refresh-company-data.ts": {
   "done": "earningsDueForRecheck",
   "ops": [
    {
     "t": "region",
     "start_rx": "^export function needsEarnings\\(r: RosterTicker, today: string\\): boolean \\{[ \\t]*\\n",
     "end_rx": "^\\}[ \\t]*\\n",
     "new": "// Also, a date that is not flagged is rechecked once it is close: inside the next 30 days, when it was last checked more\n// than 7 days ago. Companies often announce the real day after an early estimate was saved, and a date that looked firm\n// (as MU's Dec 23 did, when the real day was Dec 17) must not stay wrong until the day passes.\nconst RECHECK_WINDOW_DAYS = 30\nconst RECHECK_AFTER_DAYS = 7\n\nfunction addDays(iso: string, n: number): string {\n  const d = new Date(iso + 'T00:00:00Z')\n  d.setUTCDate(d.getUTCDate() + n)\n  return d.toISOString().slice(0, 10)\n}\n\nexport function earningsDueForRecheck(r: RosterTicker, today: string): boolean {\n  if (!r.next_earnings_date || r.next_earnings_date < today) return false\n  if (r.next_earnings_date > addDays(today, RECHECK_WINDOW_DAYS)) return false\n  const last = String((r as any).refreshed_at || '1970-01-01').slice(0, 10)\n  return last <= addDays(today, -RECHECK_AFTER_DAYS)\n}\n\nexport function needsEarnings(r: RosterTicker, today: string): boolean {\n  return earningsPassedOrMissing(r, today) || r.earnings_estimated === 1 || earningsDueForRecheck(r, today)\n}\n"
    }
   ]
  }
 },
 "new_files": {
  "src/lib/earnings-recheck.test.ts": "import { describe, it, expect } from 'vitest'\nimport { needsEarnings, earningsDueForRecheck } from './refresh-company-data'\n\n// A date inside the next 30 days is rechecked when it was last checked more than 7 days ago, even if it is not flagged\n// as an estimate. (MU showed Dec 23 for weeks; the real day was Dec 17.)\nconst TODAY = '2026-12-07'\nconst row = (o: any = {}) => ({ ticker: 'MU', next_earnings_date: '2026-12-23', earnings_estimated: 0, refreshed_at: '2026-11-20 08:00:00', ...o }) as any\n\ndescribe('earnings recheck policy', () => {\n  it('rechecks a close, unflagged date that was last checked more than a week ago', () => {\n    expect(earningsDueForRecheck(row(), TODAY)).toBe(true); expect(needsEarnings(row(), TODAY)).toBe(true)\n  })\n  it('leaves it alone when it was checked within the last 7 days', () => {\n    expect(needsEarnings(row({ refreshed_at: '2026-12-02 09:00:00' }), TODAY)).toBe(false)\n    expect(needsEarnings(row({ refreshed_at: '2026-11-30 09:00:00' }), TODAY)).toBe(true)\n  })\n  it('leaves a date more than 30 days away alone, and includes day 30', () => {\n    expect(needsEarnings(row({ next_earnings_date: '2027-01-06' }), TODAY)).toBe(true)\n    expect(needsEarnings(row({ next_earnings_date: '2027-01-07' }), TODAY)).toBe(false)\n    expect(needsEarnings(row({ next_earnings_date: '2027-01-07', refreshed_at: null }), TODAY)).toBe(false)\n  })\n  it('never checked (no refresh time) counts as due when the date is close', () => {\n    expect(needsEarnings(row({ refreshed_at: null }), TODAY)).toBe(true)\n  })\n  it('the old rules still hold: missing, passed or estimated dates are rechecked', () => {\n    expect(needsEarnings(row({ next_earnings_date: null }), TODAY)).toBe(true)\n    expect(needsEarnings(row({ next_earnings_date: '2026-12-01' }), TODAY)).toBe(true)\n    expect(needsEarnings(row({ next_earnings_date: '2027-03-01', earnings_estimated: 1 }), TODAY)).toBe(true)\n  })\n  it('a date that has passed is not \"due for recheck\" (that is the missing/passed rule)', () => {\n    expect(earningsDueForRecheck(row({ next_earnings_date: '2026-12-01' }), TODAY)).toBe(false)\n  })\n})\n"
 },
 "overwrite": {}
}
import fs from 'fs'
import path from 'path'
import vm from 'vm'
const STAMP = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-' + 'recheck'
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
