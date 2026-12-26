// Options probability report: the part that touches the database.
// The nightly GitHub Action fetches daily closes (Massive) and posts them here; the maths (implied volatility, delta) is done on the
// site with src/lib/option-prob.ts so there is one tested copy of it. One row per open trade per day is kept in option_snapshots.
import {
  contractTicker, daysBetween, legGreeks, bsPrice, deltaAt, spreadIsCall, historyStats, shortOptionAnalysis, creditSpreadAnalysis, ironCondorAnalysis, coveredCallWithBasis, callIntent, NEAR_MONEY_DELTA,
  RISK_FREE, HISTORY_MIN_LOSERS, type HistoryStat,
} from './option-prob'
import { loadRealizedSells } from './stock-pl'
import { costBasisPerShare } from './cost-basis'

export const SUPPORTED = ['SELLING_PUT', 'SELLING_PUT_WHEEL', 'SELLING_PUT_LONG_TERM', 'COVERED_CALL', 'CREDIT_SPREAD', 'IRON_CONDOR']
export const STALE_AFTER_DAYS = 4      // a snapshot older than this is flagged as stale on the report
export const TOO_OLD_DAYS = 10         // prices older than this are not used at all
export interface Bar { d: string; c: number }
export interface Leg { role: 'short' | 'long' | 'short2' | 'long2'; isCall: boolean; strike: number; contract: string }
export interface Target { id: number; userId: number; ticker: string; strategy: string; expiration: string; contracts: number; premium: number; premium2: number | null; premium3: number | null; premium4: number | null; commission: number; legs: Leg[] }

const num = (v: any): number | null => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const ISO = /^\d{4}-\d{2}-\d{2}$/

// an open_trades row -> what has to be priced; null for anything this report does not cover (long options, bad rows)
export function targetFromRow(r: any): Target | null {
  const st = String((r && r.strategy_type) || '')
  if (!SUPPORTED.includes(st)) return null
  const ticker = String(r.ticker || '').trim().toUpperCase()
  const expiration = String(r.expiration_date || '').slice(0, 10)
  const k1 = num(r.strike_price) ?? num(r.short_strike)
  const contracts = num(r.quantity)
  const premium = num(r.premium)
  if (!ticker || !ISO.test(expiration) || k1 === null || k1 <= 0 || contracts === null || contracts <= 0 || premium === null) return null
  const base = { id: Number(r.id), userId: Number(r.user_id), ticker, strategy: st, expiration, contracts, premium, premium2: null as number | null, premium3: null as number | null, premium4: null as number | null, commission: num(r.commission) ?? 0 }
  if (st === 'CREDIT_SPREAD') {
    const k2 = num(r.strike_price_2) ?? num(r.long_strike)
    const p2 = num(r.premium_2)
    if (k2 === null || k2 <= 0 || k2 === k1 || p2 === null) return null
    const isCall = spreadIsCall(k1, k2)
    return { ...base, premium2: p2, legs: [
      { role: 'short', isCall, strike: k1, contract: contractTicker(ticker, expiration, isCall, k1) },
      { role: 'long', isCall, strike: k2, contract: contractTicker(ticker, expiration, isCall, k2) },
    ] }
  }
  if (st === 'IRON_CONDOR') {
    // stored as two pairs, each short then long: (strike 1, 2) and (strike 3, 4); which side comes first varies, so call or put is worked out from the strikes
    const k2 = num(r.strike_price_2), k3 = num(r.strike_price_3), k4 = num(r.strike_price_4)
    const p2 = num(r.premium_2), p3 = num(r.premium_3), p4 = num(r.premium_4)
    if (k2 === null || k3 === null || k4 === null || p2 === null || p3 === null || p4 === null) return null
    if (k2 <= 0 || k3 <= 0 || k4 <= 0 || k1 === k2 || k3 === k4) return null
    const cA = spreadIsCall(k1, k2), cB = spreadIsCall(k3, k4)
    if (cA === cB) return null       // a condor has one put side and one call side
    return { ...base, premium2: p2, premium3: p3, premium4: p4, legs: [
      { role: 'short', isCall: cA, strike: k1, contract: contractTicker(ticker, expiration, cA, k1) },
      { role: 'long', isCall: cA, strike: k2, contract: contractTicker(ticker, expiration, cA, k2) },
      { role: 'short2', isCall: cB, strike: k3, contract: contractTicker(ticker, expiration, cB, k3) },
      { role: 'long2', isCall: cB, strike: k4, contract: contractTicker(ticker, expiration, cB, k4) },
    ] }
  }
  const isCall = st === 'COVERED_CALL'
  return { ...base, legs: [{ role: 'short', isCall, strike: k1, contract: contractTicker(ticker, expiration, isCall, k1) }] }
}

const TARGET_COLUMNS = 'id, user_id, ticker, strategy_type, strike_price, strike_price_2, strike_price_3, strike_price_4, short_strike, long_strike, premium, premium_2, premium_3, premium_4, quantity, expiration_date, commission'

// what the GitHub Action needs to price: every open trade not yet past expiry, all users
export async function listSnapshotTargets(db: any, today: string) {
  const res = await db.prepare('SELECT ' + TARGET_COLUMNS + ' FROM option_trades WHERE is_open = 1 AND expiration_date >= ? ORDER BY ticker, expiration_date').bind(today).all()
  const positions: any[] = []
  const tickers = new Set<string>()
  for (const r of ((res && res.results) || []) as any[]) {
    const t = targetFromRow(r)
    if (!t) continue
    tickers.add(t.ticker)
    positions.push({ id: t.id, ticker: t.ticker, expiration: t.expiration, legs: t.legs.map((l) => ({ role: l.role, contract: l.contract })) })
  }
  return { today, positions, tickers: [...tickers].sort() }
}

// the latest day on which the stock and every leg all have a close
export function pickSnapshot(stock: Bar[], short: Bar[], long: Bar[] | null, today: string, more?: { short2: Bar[]; long2: Bar[] }):
  { date: string; S: number; shortClose: number; longClose: number | null; short2Close?: number; long2Close?: number } | { error: string } {
  const sm = new Map(stock.map((b) => [b.d, b.c]))
  const lm = long ? new Map(long.map((b) => [b.d, b.c])) : null
  const m2 = more ? [new Map(more.short2.map((b) => [b.d, b.c])), new Map(more.long2.map((b) => [b.d, b.c]))] : null
  const days = short.map((b) => b.d).filter((d) => sm.has(d) && (!lm || lm.has(d)) && (!m2 || (m2[0].has(d) && m2[1].has(d)))).sort().reverse()
  if (!days.length) return { error: 'no day where the stock and every leg all have a closing price' }
  const date = days[0]
  const age = daysBetween(date, today)
  if (Number.isFinite(age) && age > TOO_OLD_DAYS) return { error: 'latest prices are ' + age + ' days old (' + date + ')' }
  return { date, S: sm.get(date) as number, shortClose: short.find((b) => b.d === date)!.c, longClose: lm ? (lm.get(date) as number) : null, ...(m2 ? { short2Close: m2[0].get(date) as number, long2Close: m2[1].get(date) as number } : {}) }
}

// one leg: volatility and delta from its close. An option trading at (or under) its intrinsic value has no solvable volatility: if it is
// in the money its delta is about 1, if not it is an error.
function legNumbers(leg: Leg, close: number, S: number, T: number): { iv: number | null; absDelta: number } | null {
  const g = legGreeks(leg.isCall, close, S, leg.strike, T)
  if (g) return { iv: g.iv, absDelta: g.absDelta }
  const intrinsic = leg.isCall ? S - leg.strike : leg.strike - S
  return intrinsic > 0 ? { iv: null, absDelta: 1 } : null
}

export function computeSnapshot(t: Target, pick: { date: string; S: number; shortClose: number; longClose: number | null; short2Close?: number; long2Close?: number }):
  { date: string; stock_close: number; short_close: number; long_close: number | null; short_iv: number | null; short_delta: number; long_iv: number | null; long_delta: number | null; short2_close: number | null; long2_close: number | null; short2_iv: number | null; short2_delta: number | null; long2_iv: number | null; long2_delta: number | null; dte: number } | { error: string } {
  const days = daysBetween(pick.date, t.expiration)
  if (!(days > 0)) return { error: 'expired by ' + pick.date }
  const T = days / 365
  const s = legNumbers(t.legs[0], pick.shortClose, pick.S, T)
  if (!s) return { error: 'could not work out volatility for the short leg (price ' + pick.shortClose + ' against stock ' + pick.S + ')' }
  let l: { iv: number | null; absDelta: number } | null = null
  if (t.legs[1]) {
    l = legNumbers(t.legs[1], pick.longClose as number, pick.S, T)
    if (!l) return { error: 'could not work out volatility for the long leg (price ' + pick.longClose + ')' }
  }
  let s2: { iv: number | null; absDelta: number } | null = null, l2: { iv: number | null; absDelta: number } | null = null
  if (t.legs[3]) {
    s2 = legNumbers(t.legs[2], pick.short2Close as number, pick.S, T)
    if (!s2) return { error: 'could not work out volatility for the second short leg (price ' + pick.short2Close + ')' }
    l2 = legNumbers(t.legs[3], pick.long2Close as number, pick.S, T)
    if (!l2) return { error: 'could not work out volatility for the second long leg (price ' + pick.long2Close + ')' }
  }
  return { date: pick.date, stock_close: pick.S, short_close: pick.shortClose, long_close: pick.longClose, short_iv: s.iv, short_delta: s.absDelta, long_iv: l ? l.iv : null, long_delta: l ? l.absDelta : null,
    short2_close: s2 ? (pick.short2Close as number) : null, long2_close: l2 ? (pick.long2Close as number) : null, short2_iv: s2 ? s2.iv : null, short2_delta: s2 ? s2.absDelta : null, long2_iv: l2 ? l2.iv : null, long2_delta: l2 ? l2.absDelta : null, dte: days }
}

const cleanBars = (x: any): Bar[] => (Array.isArray(x) ? x : []).map((b: any) => ({ d: String((b && b.d) || '').slice(0, 10), c: Number(b && b.c) })).filter((b) => ISO.test(b.d) && Number.isFinite(b.c) && b.c > 0)

// the nightly job posts raw closes; this works out the numbers and saves them. A trade that cannot be priced gets an error row (so the report can say why).
export async function storeSnapshots(db: any, items: any[], today: string) {
  let stored = 0, errors = 0
  const failed: { id: any; error: string }[] = []
  for (const it of items.slice(0, 200)) {
    const id = Number(it && it.id)
    const row: any = Number.isFinite(id) ? await db.prepare('SELECT ' + TARGET_COLUMNS + ' FROM option_trades WHERE id = ? AND is_open = 1').bind(id).first() : null
    const t = row ? targetFromRow(row) : null
    if (!t) { errors++; failed.push({ id: it && it.id, error: 'not an open trade this report covers' }); continue }
    let error: string | null = typeof it.error === 'string' && it.error ? it.error.slice(0, 200) : null
    let calc: any = null
    if (!error) {
      const pick = pickSnapshot(cleanBars(it.stock), cleanBars(it.short), t.legs[1] ? cleanBars(it.long) : null, today, t.legs[3] ? { short2: cleanBars(it.short2), long2: cleanBars(it.long2) } : undefined)
      if ('error' in pick) error = pick.error
      else {
        const c = computeSnapshot(t, pick)
        if ('error' in c) error = c.error; else calc = c
      }
    }
    if (calc) {
      await db.prepare(
        'INSERT INTO option_snapshots (option_trade_id, snap_date, user_id, ticker, stock_close, short_close, long_close, short_iv, short_delta, long_iv, long_delta, dte, short2_close, long2_close, short2_iv, short2_delta, long2_iv, long2_delta, error) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL) ' +
        'ON CONFLICT(option_trade_id, snap_date) DO UPDATE SET stock_close = excluded.stock_close, short_close = excluded.short_close, long_close = excluded.long_close, ' +
        'short_iv = excluded.short_iv, short_delta = excluded.short_delta, long_iv = excluded.long_iv, long_delta = excluded.long_delta, dte = excluded.dte, short2_close = excluded.short2_close, long2_close = excluded.long2_close, short2_iv = excluded.short2_iv, short2_delta = excluded.short2_delta, long2_iv = excluded.long2_iv, long2_delta = excluded.long2_delta, error = NULL, created_at = CURRENT_TIMESTAMP'
      ).bind(t.id, calc.date, t.userId, t.ticker, calc.stock_close, calc.short_close, calc.long_close, calc.short_iv, calc.short_delta, calc.long_iv, calc.long_delta, calc.dte, calc.short2_close, calc.long2_close, calc.short2_iv, calc.short2_delta, calc.long2_iv, calc.long2_delta).run()
      stored++
    } else {
      // never overwrite a good row from the same day with an error
      await db.prepare('INSERT INTO option_snapshots (option_trade_id, snap_date, user_id, ticker, error) VALUES (?, ?, ?, ?, ?) ON CONFLICT(option_trade_id, snap_date) DO NOTHING')
        .bind(t.id, today, t.userId, t.ticker, error).run()
      errors++; failed.push({ id: t.id, error: error || 'unknown' })
    }
  }
  try { await db.prepare("DELETE FROM option_snapshots WHERE snap_date < date(?, '-200 days')").bind(today).run() } catch (e) { /* tidying only */ }
  return { stored, errors, failed }
}

// ---------------------------------------------------------------------------------------------------------------------------------
// the report
// ---------------------------------------------------------------------------------------------------------------------------------
async function rows(db: any, tries: [string, any[]][], warnings: string[], what: string): Promise<any[]> {
  let last = ''
  for (const [sql, args] of tries) {
    try { const r = await db.prepare(sql).bind(...args).all(); return (r && r.results) || [] } catch (e: any) { last = String((e && e.message) || e) }
  }
  warnings.push(what + ' could not be read (' + last.slice(0, 120) + ')')
  return []
}

export function historyGroup(strategy: string): 'PUT' | 'CC' | 'SPREAD' | null {
  if (strategy === 'SELLING_PUT' || strategy === 'SELLING_PUT_WHEEL' || strategy === 'SELLING_PUT_LONG_TERM') return 'PUT'
  if (strategy === 'COVERED_CALL') return 'CC'
  if (strategy === 'CREDIT_SPREAD') return 'SPREAD'
  return null
}

// "12:64.88,15:101.2" -> { 12: 64.88, 15: 101.2 } (the "price now" boxes)
export function parsePx(q: string | undefined | null): Record<number, number> {
  const out: Record<number, number> = {}
  for (const part of String(q || '').split(',')) {
    const [a, b] = part.split(':')
    const id = Number(a), px = Number(b)
    if (a && b && Number.isFinite(id) && Number.isFinite(px) && px > 0 && px < 1e6) out[id] = px
  }
  return out
}

const money = (n: number) => Math.round(n * 100) / 100
export const KIND: Record<string, string> = { SELLING_PUT: 'Short put', SELLING_PUT_WHEEL: 'Short put (Wheel)', SELLING_PUT_LONG_TERM: 'Short put (long term)', COVERED_CALL: 'Covered call' }

export async function buildOptionProbReport(deps: { db: any; researchDb?: any; userId: number; today: string; px?: Record<number, number> }) {
  const { db, userId, today } = deps
  const px = deps.px || {}
  const warnings: string[] = []
  const open = await rows(db, [
    ['SELECT ot.id, ot.user_id, ot.ticker, ot.strategy_type, ot.strike_price, ot.strike_price_2, ot.strike_price_3, ot.strike_price_4, ot.short_strike, ot.long_strike, ot.premium, ot.premium_2, ot.premium_3, ot.premium_4, ot.quantity, ot.expiration_date, ot.commission, ot.account_id AS account_id, a.account_name AS account_name FROM option_trades ot LEFT JOIN accounts a ON a.id = ot.account_id WHERE ot.user_id = ? AND ot.is_open = 1 ORDER BY ot.expiration_date, ot.ticker', [userId]],
    ['SELECT id, user_id, ticker, strategy_type, strike_price, strike_price_2, strike_price_3, strike_price_4, short_strike, long_strike, premium, premium_2, premium_3, premium_4, quantity, expiration_date, commission FROM option_trades WHERE user_id = ? AND is_open = 1 ORDER BY expiration_date, ticker', [userId]],
  ], warnings, 'Open option trades')
  const since = new Date(new Date(today + 'T00:00:00Z').getTime() - 30 * 86400000).toISOString().slice(0, 10)
  const snaps = await rows(db, [['SELECT * FROM option_snapshots WHERE user_id = ? AND snap_date >= ? ORDER BY snap_date DESC, created_at DESC', [userId, since]]], warnings, 'The nightly price snapshots')
  const closed = await rows(db, [['SELECT strategy_type, profit_loss, quantity FROM option_trades WHERE user_id = ? AND is_open = 0 AND profit_loss IS NOT NULL', [userId]]], warnings, 'Closed trades')
  const comp = await rows(db, [['SELECT ticker, next_earnings_date FROM companies WHERE user_id = ?', [userId]]], warnings, 'Earnings dates')
  const divs = await rows(db, [['SELECT ticker, ex_date, amount FROM dividend_repository WHERE ex_date >= ?', [today]]], warnings, 'Ex-dividend dates')
  // premium-adjusted cost: dividends, covered-call and put premiums, and the result of shares already sold are folded in by the same rule Reports > Positions uses (lib/cost-basis.ts)
  const holdings = await rows(db, [
    ["SELECT sh.id AS id, sh.ticker, sh.account_id, sh.total_shares, sh.average_price, sh.strategy_type, (SELECT COALESCE(SUM(cba.amount), 0) FROM cost_basis_adjustments cba WHERE cba.holding_id = sh.id AND cba.adjustment_type IN ('DIVIDEND', 'COVERED_CALL', 'SELLING_PUT')) AS total_adjustments FROM stock_holdings sh WHERE sh.user_id = ? AND sh.is_open = 1", [userId]],
    ['SELECT ticker, account_id, total_shares, average_price, strategy_type FROM stock_holdings WHERE user_id = ? AND is_open = 1', [userId]],
  ], warnings, 'Share holdings')
  const realizedByHolding = new Map<number, number>()
  if (holdings.length) {
    try { for (const s of await loadRealizedSells(db, userId)) realizedByHolding.set(Number(s.holding_id), (realizedByHolding.get(Number(s.holding_id)) || 0) + Number(s.realized_pl || 0)) }
    catch (e: any) { warnings.push('Results of shares already sold could not be read (' + String((e && e.message) || e).slice(0, 120) + '); cost is shown without them') }
  }
  // the target (sticker) price from the research database, for Stockpiling calls
  const stickers = new Map<string, number>()
  if (deps.researchDb) {
    const sx = await rows(deps.researchDb, [['SELECT c.symbol AS symbol, v.blended_sticker AS sticker FROM valuations v JOIN companies c ON c.id = v.company_id WHERE v.valuation_date = (SELECT MAX(v2.valuation_date) FROM valuations v2 WHERE v2.company_id = v.company_id)', []]], warnings, 'Sticker prices')
    for (const x of sx) if (Number(x.sticker) > 0) stickers.set(String(x.symbol).toUpperCase(), Number(x.sticker))
  }

  const good = new Map<number, any>(), bad = new Map<number, any>()
  for (const s of snaps) {
    const id = Number(s.option_trade_id)
    if (s.error) { if (!bad.has(id)) bad.set(id, s) } else if (!good.has(id)) good.set(id, s)
  }
  const earn = new Map<string, string>()
  for (const c of comp) if (c.next_earnings_date) earn.set(String(c.ticker).toUpperCase(), String(c.next_earnings_date).slice(0, 10))
  const exDiv = new Map<string, string>()
  for (const d of divs) { const k = String(d.ticker).toUpperCase(), ex = String(d.ex_date).slice(0, 10); if (!exDiv.has(k) || ex < (exDiv.get(k) as string)) exDiv.set(k, ex) }

  // what the shares cost: same account first, else every open lot of that ticker
  const basisFor = (ticker: string, accountId: any): { basis: number; avg: number; shares: number; strategy: string } | null => {
    const mine = holdings.filter((h) => String(h.ticker).toUpperCase() === ticker && Number(h.total_shares) > 0 && Number(h.average_price) > 0)
    const sameAccount = accountId !== null && accountId !== undefined ? mine.filter((h) => Number(h.account_id) === Number(accountId)) : []
    const lots = sameAccount.length ? sameAccount : mine
    const shares = lots.reduce((s, h) => s + Number(h.total_shares), 0)
    if (!(shares > 0)) return null
    const wheelShares = lots.filter((h) => String(h.strategy_type || '').toUpperCase() === 'WHEEL').reduce((s, h) => s + Number(h.total_shares), 0)
    const lotBasis = (h: any) => {
      const adj = Number(h.total_adjustments) || 0, sold = h.id !== undefined ? realizedByHolding.get(Number(h.id)) || 0 : 0
      const b = costBasisPerShare(Number(h.average_price), Number(h.total_shares), adj, sold)
      return Number.isFinite(b) ? b : Number(h.average_price)
    }
    return {
      basis: lots.reduce((s, h) => s + Number(h.total_shares) * lotBasis(h), 0) / shares,
      avg: lots.reduce((s, h) => s + Number(h.total_shares) * Number(h.average_price), 0) / shares,
      shares, strategy: wheelShares * 2 >= shares ? 'WHEEL' : 'STOCKPILING',
    }
  }

  const perContract: Record<string, number[]> = { PUT: [], CC: [], SPREAD: [] }
  for (const r of closed) {
    const g = historyGroup(String(r.strategy_type)); const pl = num(r.profit_loss); const q = num(r.quantity)
    if (g && pl !== null) perContract[g].push(pl / Math.max(1, q || 1))
  }
  const history: Record<string, HistoryStat> = { PUT: historyStats(perContract.PUT), CC: historyStats(perContract.CC), SPREAD: historyStats(perContract.SPREAD) }

  const positions: any[] = []
  const skipped: { id: number; ticker: string; strategy: string }[] = []
  for (const r of open) {
    const t = targetFromRow(r)
    if (!t) { skipped.push({ id: Number(r.id), ticker: String(r.ticker), strategy: String(r.strategy_type) }); continue }
    const condor = t.legs.length === 4
    const spread = t.legs.length === 2 || condor
    const group = (condor ? 'SPREAD' : historyGroup(t.strategy)) as 'PUT' | 'CC' | 'SPREAD'
    const sLeg = t.legs[0], lLeg = t.legs[1] || null
    const s2Leg = t.legs[2] || null, l2Leg = t.legs[3] || null
    const dte = daysBetween(today, t.expiration)
    const kind = condor ? 'Iron condor' : spread ? (sLeg.isCall ? 'Call credit spread' : 'Put credit spread') : KIND[t.strategy]
    const putSide = condor ? (sLeg.isCall ? [s2Leg!, l2Leg!] : [sLeg, lLeg!]) : null, callSide = condor ? (sLeg.isCall ? [sLeg, lLeg!] : [s2Leg!, l2Leg!]) : null
    const strikesText = condor ? 'put ' + putSide![0].strike + '/' + putSide![1].strike + ', call ' + callSide![0].strike + '/' + callSide![1].strike : null
    const base: any = {
      id: t.id, ticker: t.ticker, strategy: t.strategy, kind, account: r.account_name || null, expiration: t.expiration, dte, contracts: t.contracts,
      shortStrike: sLeg.strike, longStrike: lLeg ? lLeg.strike : null, strikesText, condor, premium: money(condor ? (t.premium - (t.premium2 as number)) + ((t.premium3 as number) - (t.premium4 as number)) : spread ? t.premium - (t.premium2 as number) : t.premium), spread,
      history: { group, ...history[group], enough: history[group].losers >= HISTORY_MIN_LOSERS },
    }
    const snap = good.get(t.id)
    if (!snap) {
      const e = bad.get(t.id)
      positions.push({ ...base, priced: false, error: e ? 'Could not be priced: ' + e.error : 'No prices yet. The nightly job has not priced this trade.', flags: dte < 0 ? [{ key: 'expired', level: 'warn', text: 'Past its expiration date but still open: close it or record the assignment' }] : [] })
      continue
    }
    const manual = px[t.id] !== undefined
    const S = manual ? px[t.id] : Number(snap.stock_close)
    const basis = manual ? today : String(snap.snap_date)
    const T = Math.max(0, daysBetween(basis, t.expiration)) / 365
    const sIv = num(snap.short_iv), lIv = num(snap.long_iv)
    let sDelta = Number(snap.short_delta), lDelta = num(snap.long_delta)
    let sClose: number | null = Number(snap.short_close), lClose: number | null = num(snap.long_close)
    const s2Iv = num(snap.short2_iv), l2Iv = num(snap.long2_iv)
    let s2Delta = num(snap.short2_delta), l2Delta = num(snap.long2_delta)
    let s2Close: number | null = num(snap.short2_close), l2Close: number | null = num(snap.long2_close)
    if (manual) {
      sDelta = sIv ? deltaAt(sLeg.isCall, S, sLeg.strike, T, sIv) : (sLeg.isCall ? S > sLeg.strike : S < sLeg.strike) ? 1 : sDelta
      sClose = sIv && T > 0 ? bsPrice(sLeg.isCall, S, sLeg.strike, T, RISK_FREE, sIv) : Math.max(0, sLeg.isCall ? S - sLeg.strike : sLeg.strike - S)
      if (lLeg) {
        lDelta = lIv ? deltaAt(lLeg.isCall, S, lLeg.strike, T, lIv) : (lLeg.isCall ? S > lLeg.strike : S < lLeg.strike) ? 1 : lDelta
        lClose = lIv && T > 0 ? bsPrice(lLeg.isCall, S, lLeg.strike, T, RISK_FREE, lIv) : Math.max(0, lLeg.isCall ? S - lLeg.strike : lLeg.strike - S)
      }
      if (condor) {
        s2Delta = s2Iv ? deltaAt(s2Leg!.isCall, S, s2Leg!.strike, T, s2Iv) : (s2Leg!.isCall ? S > s2Leg!.strike : S < s2Leg!.strike) ? 1 : s2Delta
        s2Close = s2Iv && T > 0 ? bsPrice(s2Leg!.isCall, S, s2Leg!.strike, T, RISK_FREE, s2Iv) : Math.max(0, s2Leg!.isCall ? S - s2Leg!.strike : s2Leg!.strike - S)
        l2Delta = l2Iv ? deltaAt(l2Leg!.isCall, S, l2Leg!.strike, T, l2Iv) : (l2Leg!.isCall ? S > l2Leg!.strike : S < l2Leg!.strike) ? 1 : l2Delta
        l2Close = l2Iv && T > 0 ? bsPrice(l2Leg!.isCall, S, l2Leg!.strike, T, RISK_FREE, l2Iv) : Math.max(0, l2Leg!.isCall ? S - l2Leg!.strike : l2Leg!.strike - S)
      }
    }
    const own = t.strategy === 'COVERED_CALL' ? basisFor(t.ticker, r.account_id) : null
    const sticker = stickers.get(t.ticker) ?? null
    const intent = own ? callIntent(own.strategy, sLeg.strike, sticker) : null
    const cc: any = own ? coveredCallWithBasis({ contracts: t.contracts, premium: t.premium, commission: t.commission, strike: sLeg.strike, basis: own.basis, absDelta: sDelta, currentClose: sClose, assignmentIntended: intent!.assignmentIntended }) : null
    const a: any = cc ? { ...cc, expectedModel: cc.expected, profitIfWorthless: cc.keepResult, resultIfItmModel: cc.calledResult, expectedHistory: null, probWorthless: cc.probProfit } : condor
      ? ironCondorAnalysis({ contracts: t.contracts, commission: t.commission,
          a: { shortStrike: sLeg.strike, longStrike: (lLeg as Leg).strike, shortPremium: t.premium, longPremium: t.premium2 as number, absDeltaShort: sDelta, absDeltaLong: lDelta as number, shortClose: sClose, longClose: lClose },
          b: { shortStrike: (s2Leg as Leg).strike, longStrike: (l2Leg as Leg).strike, shortPremium: t.premium3 as number, longPremium: t.premium4 as number, absDeltaShort: s2Delta as number, absDeltaLong: l2Delta as number, shortClose: s2Close, longClose: l2Close } })
      : spread
      ? creditSpreadAnalysis({ contracts: t.contracts, shortPremium: t.premium, longPremium: t.premium2 as number, shortStrike: sLeg.strike, longStrike: (lLeg as Leg).strike, commission: t.commission, absDeltaShort: sDelta, absDeltaLong: lDelta as number, shortClose: sClose, longClose: lClose })
      : shortOptionAnalysis({ isCall: sLeg.isCall, contracts: t.contracts, premium: t.premium, commission: t.commission, S, K: sLeg.strike, T, iv: sIv, absDelta: sDelta, currentClose: sClose, history: history[group] })
    const itm = (sLeg.isCall ? S > sLeg.strike : S < sLeg.strike) || (condor && (s2Leg!.isCall ? S > s2Leg!.strike : S < s2Leg!.strike))
    const age = daysBetween(String(snap.snap_date), today)
    const flags: { key: string; level: string; text: string }[] = []
    if (dte < 0) flags.push({ key: 'expired', level: 'warn', text: 'Past its expiration date but still open: close it or record the assignment' })
    else if (dte <= 21) flags.push({ key: 'dte21', level: 'info', text: dte + ' days left: inside the 21-day mark, when gamma risk rises' })
    if (itm && cc && cc.assignmentWins) flags.push({ key: 'assign', level: 'info', text: 'In the money at ' + S.toFixed(2) + ': expect to be called away at ' + sLeg.strike + ', about ' + money(cc.calledResult) + ' with the premium (your cost ' + own!.basis.toFixed(2) + ')' })
    else if (itm && condor) flags.push({ key: 'itm', level: 'warn', text: 'Stock at ' + S.toFixed(2) + ' is past a short strike (put ' + putSide![0].strike + ', call ' + callSide![0].strike + ')' })
    else if (itm) flags.push({ key: 'itm', level: 'warn', text: 'In the money at ' + S.toFixed(2) + ' against the ' + sLeg.strike + ' strike' })
    if (cc && intent!.assignmentIntended && !cc.assignmentWins) flags.push({ key: 'assignloss', level: 'warn', text: 'Being called away at ' + sLeg.strike + ' is below your cost of ' + own!.basis.toFixed(2) + ': it locks in ' + money(cc.calledResult) + ' with the premium' })
    // a Stockpiling call is not meant to be assigned, unless the strike is at or near your target price
    if (cc && intent!.intent === 'STOCKPILING' && !intent!.assignmentIntended && (itm || sDelta >= NEAR_MONEY_DELTA)) {
      flags.push({ key: 'failing', level: 'warn', text: intent!.strikeVsSticker !== null
        ? 'Failing: ' + (itm ? 'in the money' : 'delta ' + sDelta.toFixed(2)) + ' and the ' + sLeg.strike + ' strike is ' + Math.round((1 - (intent!.strikeVsSticker as number)) * 100) + '% below your target of ' + (sticker as number).toFixed(2) + ', so being called away sells the shares cheaply'
        : 'In the money or close to it on a Stockpiling holding, with no target price on file to say whether assignment is acceptable' })
    }
    if (own && t.strategy === 'COVERED_CALL' && own.shares < t.contracts * 100) flags.push({ key: 'shares', level: 'info', text: 'Only ' + Math.round(own.shares) + ' shares on file for ' + t.contracts + ' contracts' })
    if (a.captured !== null && a.captured !== undefined && a.captured >= 0.5) flags.push({ key: 'profit50', level: 'good', text: Math.round(a.captured * 100) + '% of the premium captured: past the 50% target' })
    const e = earn.get(t.ticker)
    if (e && e >= today && e <= t.expiration) flags.push({ key: 'earnings', level: 'warn', text: 'Earnings ' + e + ' fall before expiry; implied volatility will drop and the stock can gap' })
    const ex = exDiv.get(t.ticker)
    if (t.strategy === 'COVERED_CALL' && ex && ex <= t.expiration && S >= sLeg.strike * 0.97) flags.push({ key: 'exdiv', level: 'warn', text: 'Ex-dividend ' + ex + ' with the call near or in the money: early assignment risk' })
    if (!manual && Number.isFinite(age) && age > STALE_AFTER_DAYS) flags.push({ key: 'stale', level: 'info', text: 'Prices are ' + age + ' days old (' + snap.snap_date + ')' })
    positions.push({
      ...base, priced: true, error: null, source: manual ? 'price-now' : 'close', snapDate: String(snap.snap_date), stock: money(S), manualPrice: manual ? S : null,
      iv: sIv, absDelta: sDelta, probProfit: spread ? a.pFull : a.probWorthless,
      calledAway: !!cc, coveredBasis: own ? Math.round(own.basis * 100) / 100 : null, averagePrice: own ? Math.round(own.avg * 100) / 100 : null, intent: intent ? intent.intent : null, sticker, strikeVsSticker: intent ? intent.strikeVsSticker : null, assignmentIntended: intent ? intent.assignmentIntended : null,
      calledNote: cc ? (cc.assignmentWins ? 'if called away (a win)' : !intent!.assignmentIntended ? (intent!.strikeVsSticker !== null ? 'if called away (below your target)' : 'if called away (not the plan)') : 'if called away (a loss)') : null,
      assignmentWins: cc ? cc.assignmentWins : null, probAssigned: cc ? cc.pAssigned : null, probKeep: cc ? cc.pKeep : null, probBetween: spread ? a.pMid : null, probMax: spread ? a.pMax : null,
      maxProfit: spread ? a.maxProfit : a.profitIfWorthless, worstCase: spread ? a.maxLoss : a.resultIfItmModel,
      expectedModel: a.expectedModel !== undefined ? a.expectedModel : a.expected, expectedHistory: spread ? null : a.expectedHistory,
      plNow: a.plNow, plEstimated: manual, captured: a.captured, isCall: sLeg.isCall, flags,
    })
  }
  const priced = positions.filter((p) => p.priced)
  const sum = (f: (p: any) => number | null) => money(priced.reduce((s, p) => s + (f(p) || 0), 0))
  const dates = priced.map((p) => p.snapDate).sort()
  return {
    asOf: today, snapshotDate: dates.length ? dates[dates.length - 1] : null, positions, skipped, history, warnings,
    summary: {
      total: positions.length, priced: priced.length,
      maxProfitTotal: sum((p) => p.maxProfit), expectedModelTotal: sum((p) => p.expectedModel),
      expectedHistoryTotal: sum((p) => p.expectedHistory), expectedHistoryCount: priced.filter((p) => p.expectedHistory !== null && p.expectedHistory !== undefined).length,
      plNowTotal: sum((p) => p.plNow),
      avgProbProfit: priced.length ? Math.round((priced.reduce((s, p) => s + p.probProfit, 0) / priced.length) * 1000) / 10 : null,
      flagged: positions.filter((p) => p.flags.some((f: any) => f.level === 'warn')).length,
    },
  }
}
