// boc_quiet_site.mjs -- the test run stops printing Bank of Canada 500 errors.
//   Ten test files each fake every fetch as a 500; the Bank of Canada now gets a normal answer instead (all other fetches still fail).
//   Test files only; no app code changes. Run from the repo root: node boc_quiet_site.mjs   (then: npm test)
const CONFIG = {
 "stamp_tag": "bocquiet",
 "files": {
  "test/auth-tokens.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/cc-adjustment.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/cc-edit.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/cost-basis.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/cron-secrets.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/dashboard.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/option-reduce.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/options.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/put-assignment.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  },
  "test/sell-edit.test.ts": {
   "done": "The Bank of Canada gets a normal answer",
   "ops": [
    {
     "t": "rx",
     "flags": "m",
     "pattern": "^([ \\t]*)vi\\.stubGlobal\\('fetch', async \\(\\) => new Response\\('\\{\\}', \\{ status: 500 \\}\\)\\)[ \\t]*$",
     "repl": "$1// The Bank of Canada gets a normal answer (no error noise in the test output); every other fetch still fails, as before.\n$1vi.stubGlobal('fetch', async (input: any) => String((input && input.url) || input).includes('bankofcanada')\n$1  ? new Response(JSON.stringify({ observations: [{ d: '2026-02-26', FXUSDCAD: { v: '1.3688' } }] }), { status: 200 })\n$1  : new Response('{}', { status: 500 }))"
    }
   ]
  }
 },
 "new_files": {},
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
