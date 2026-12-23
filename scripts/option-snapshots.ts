// Nightly job (GitHub Action "Price open options"): for every open short option / credit spread on the site, fetch the last daily closes of
// each option contract and of the stock from Massive, then post them to the site, which works out implied volatility and delta.
// Run:  npx tsx scripts/option-snapshots.ts      Needs REFRESH_SECRET (the site's cron secret) and MASSIVE_API_KEY.
// The free Massive plan allows 5 calls a minute, so calls are spaced 13 seconds apart (a 429 waits a minute and tries again).
const SITE = (process.env.SITE_URL || 'https://generational-investing.pages.dev').replace(/\/$/, '')
const SECRET = process.env.REFRESH_SECRET || ''
const KEY = process.env.MASSIVE_API_KEY || ''
const BASE = process.env.MASSIVE_BASE || 'https://api.massive.com'
const SPACING_MS = Number(process.env.MASSIVE_SPACING_MS || 13000)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const die = (msg: string): never => { console.error(msg); process.exit(1) }
const iso = (d: Date) => d.toISOString().slice(0, 10)

interface Bar { d: string; c: number }
let lastCall = 0
async function bars(symbol: string, today: string): Promise<Bar[]> {
  const from = iso(new Date(Date.parse(today + 'T00:00:00Z') - 16 * 86400000))
  const to = iso(new Date(Date.parse(today + 'T00:00:00Z') + 86400000))
  const url = BASE + '/v2/aggs/ticker/' + encodeURIComponent(symbol) + '/range/1/day/' + from + '/' + to + '?adjusted=true&sort=desc&limit=10'
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastCall + SPACING_MS - Date.now()
    if (wait > 0) await sleep(wait)
    lastCall = Date.now()
    const res = await fetch(url, { headers: { Authorization: 'Bearer ' + KEY }, signal: AbortSignal.timeout(30000) })
    if (res.status === 429) { console.log('  rate limited on ' + symbol + ', waiting a minute'); await sleep(65000); continue }
    if (res.status === 404) return []
    if (!res.ok) throw new Error('Massive answered HTTP ' + res.status + ' for ' + symbol)
    const body: any = await res.json()
    return (body.results || []).map((r: any) => ({ d: iso(new Date(r.t)), c: Number(r.c) })).filter((b: Bar) => Number.isFinite(b.c) && b.c > 0)
  }
  throw new Error('Massive kept rate limiting ' + symbol)
}

async function main() {
  if (!SECRET) die('REFRESH_SECRET is not set')
  if (!KEY) die('MASSIVE_API_KEY is not set')
  const list = await fetch(SITE + '/api/cron/option-snapshots/positions', { headers: { Authorization: 'Bearer ' + SECRET }, signal: AbortSignal.timeout(30000) })
  if (!list.ok) die('could not get the open trades from the site: HTTP ' + list.status)
  const data: any = await list.json()
  const positions: any[] = data.positions || []
  const today: string = data.today || iso(new Date())
  if (!positions.length) { console.log('No open options to price.'); return }

  const cache = new Map<string, Bar[] | Error>()
  const get = async (symbol: string): Promise<Bar[]> => {
    if (!cache.has(symbol)) {
      try { cache.set(symbol, await bars(symbol, today)); console.log('fetched ' + symbol) } catch (e: any) { cache.set(symbol, new Error(e && e.message ? e.message : String(e))); console.log('FAILED  ' + symbol + ': ' + (e && e.message)) }
    }
    const v = cache.get(symbol) as Bar[] | Error
    if (v instanceof Error) throw v
    return v
  }

  const items: any[] = []
  for (const p of positions) {
    try {
      const item: any = { id: p.id, stock: await get(p.ticker) }
      for (const leg of p.legs) item[leg.role] = await get(leg.contract)
      items.push(item)
    } catch (e: any) {
      items.push({ id: p.id, error: e && e.message ? e.message : String(e) })
    }
  }

  let stored = 0, errors = 0
  const failed: any[] = []
  for (let i = 0; i < items.length; i += 25) {
    const post = await fetch(SITE + '/api/cron/option-snapshots', {
      method: 'POST', headers: { Authorization: 'Bearer ' + SECRET, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: items.slice(i, i + 25) }), signal: AbortSignal.timeout(60000),
    })
    if (!post.ok) die('posting prices failed: HTTP ' + post.status)
    const out: any = await post.json()
    stored += out.stored || 0; errors += out.errors || 0
    for (const f of out.failed || []) failed.push(f)
  }
  console.log(JSON.stringify({ positions: positions.length, stored, errors, failed }))
}

main().catch((e) => die('Option pricing job failed: ' + (e && e.message ? e.message : String(e))))
