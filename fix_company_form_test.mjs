// fix_company_form_test.mjs -- the Add button now calls addForCurrentTab(), which calls showCompanyForm() with no arguments.
// Updates src/app-company-form.test.ts to check that instead. Run from the repo root: node fix_company_form_test.mjs
import fs from 'fs'
const file = 'src/app-company-form.test.ts'
const raw = fs.readFileSync(file, 'utf8')
const crlf = raw.includes('\r\n')
const t = raw.replace(/\r\n/g, '\n')
if (t.includes('addForCurrentTab')) { console.log('already applied'); process.exit(0) }
const re = /^([ \t]*)expect\(front\)\.toMatch\(\/showCompanyForm\\\(\\\)\/\)[ \t]*\n/gm
const n = (t.match(re) || []).length
if (n !== 1) { console.log('NOTHING WRITTEN: expected the showCompanyForm() assertion once, found ' + n); process.exit(1) }
const out = t.replace(re, (m, ind) =>
  ind + "expect(front).toMatch(/addForCurrentTab\\(\\)/)   // the Add button picks company or ETF\n" +
  ind + "const tab = readFileSync('public/static/etf-tab.js', 'utf8')\n" +
  ind + "expect(tab).toMatch(/showCompanyForm\\(\\)/); expect(tab).not.toMatch(/showCompanyForm\\(\\s*[^)\\s]/)\n")
fs.copyFileSync(file, file + '.bak-fixform')
fs.writeFileSync(file, crlf ? out.replace(/\n/g, '\r\n') : out)
console.log('patched ' + file + ' (backup ' + file + '.bak-fixform)')
