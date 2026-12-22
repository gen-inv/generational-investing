// route_table_etfs.mjs -- adds the 4 routes the app now has to test/route-table.test.ts:
//   POST /api/etfs (twice, like the other routes) and GET /api/companies/:id/research-status (twice).
// Run from the repo root: node route_table_etfs.mjs   (then: npm run test:routes)
import fs from 'fs'
const file = 'test/route-table.test.ts'
const raw = fs.readFileSync(file, 'utf8')
const crlf = raw.includes('\r\n')
if (crlf && /(^|[^\r])\n/.test(raw)) { console.log('NOTHING WRITTEN: mixed line endings in ' + file); process.exit(1) }
const t = raw.replace(/\r\n/g, '\n')
if (t.includes('"POST /api/etfs"') && t.includes('research-status')) { console.log('already applied'); process.exit(0) }
const A = /^([ \t]*"POST \/api\/companies",[ \t]*\n)([ \t]*"POST \/api\/companies",[ \t]*\n)(?=[ \t]*"PUT \/api\/companies\/:id",)/gm
const B = /^([ \t]*"POST \/api\/companies\/:id\/fetch-earnings",[ \t]*\n)([ \t]*"POST \/api\/companies\/:id\/fetch-earnings",[ \t]*\n)(?=[ \t]*"DELETE \/api\/companies\/:id",)/gm
const na = (t.match(A) || []).length, nb = (t.match(B) || []).length
if (na !== 1 || nb !== 1) { console.log('NOTHING WRITTEN: anchors matched ' + na + ' and ' + nb + ' times (need 1 and 1)'); process.exit(1) }
const add = (name) => (m, a, b) => { const ind = a.match(/^[ \t]*/)[0]; return a + b + (`${ind}"${name}",\n`).repeat(2) }
let out = t
if (!t.includes('"POST /api/etfs"')) out = out.replace(A, add('POST /api/etfs'))
if (!t.includes('research-status')) out = out.replace(B, add('GET /api/companies/:id/research-status'))
fs.copyFileSync(file, file + '.bak-routes')
fs.writeFileSync(file, crlf ? out.replace(/\n/g, '\r\n') : out)
console.log('patched ' + file + ' (backup ' + file + '.bak-routes)')
