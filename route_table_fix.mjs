// route_table_fix.mjs -- adds the two "POST /api/stocks/buy-write" entries to test/route-table.test.ts, right after the purchase-history entries.
import fs from 'fs'
const f = 'test/route-table.test.ts'
if (!fs.existsSync(f)) { console.log('STOP: ' + f + ' not found (run from the repo root)'); process.exit(1) }
const raw = fs.readFileSync(f, 'utf8')
const crlf = (raw.match(/\r\n/g) || []).length, lf = (raw.match(/\n/g) || []).length - crlf
if (crlf && lf) { console.log('STOP: mixed line endings'); process.exit(1) }
const eol = crlf ? '\r\n' : '\n'
const lines = raw.split(eol)
if (lines.some((l) => l.includes('POST /api/stocks/buy-write'))) { console.log('Already applied.'); process.exit(0) }
const idx = []
lines.forEach((l, i) => { if (l.includes('GET /api/stocks/:id/purchase-history')) idx.push(i) })
if (idx.length !== 2 || idx[1] !== idx[0] + 1) { console.log('STOP: expected 2 consecutive purchase-history lines, found ' + idx.length + ' at ' + idx.join(',')); process.exit(1) }
const tmpl = lines[idx[1]]
const add = tmpl.replace('GET /api/stocks/:id/purchase-history', 'POST /api/stocks/buy-write')
fs.copyFileSync(f, f + '.bak-' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '-buywrite')
lines.splice(idx[1] + 1, 0, add, add)
fs.writeFileSync(f, lines.join(eol), 'utf8')
console.log('Added 2 lines after line ' + (idx[1] + 1) + ':\n' + add)
