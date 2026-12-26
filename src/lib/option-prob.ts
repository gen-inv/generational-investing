// Chance an open short option expires worthless, and what that is worth. Pure functions, no database, no imports.
// Built 2026-12-23. Rob's definition: chance of expiring worthless = 1 - |delta|.
// Delta and implied volatility are worked out here from the option's last close and the stock's close
// (Massive's free plan gives daily bars, not greeks): solve the Black-Scholes volatility that reproduces the option's price,
// then take delta at that volatility. European-style maths; early assignment (dividends, deep ITM) is flagged by the report, not modelled.

export const RISK_FREE = 0.04      // delta is not sensitive to this
export const CONTRACT = 100
export const DAYS_IN_YEAR = 365

// standard normal cumulative distribution (Abramowitz & Stegun 7.1.26, absolute error < 1.5e-7)
export function normCdf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x) / Math.SQRT2)
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(x * x) / 2)
  return x >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y)
}

function d1d2(S: number, K: number, T: number, r: number, vol: number, q: number) {
  const sd = vol * Math.sqrt(T)
  const d1 = (Math.log(S / K) + (r - q + (vol * vol) / 2) * T) / sd
  return { d1, d2: d1 - sd }
}

export function bsPrice(isCall: boolean, S: number, K: number, T: number, r: number, vol: number, q = 0): number {
  if (T <= 0 || vol <= 0) return Math.max(0, isCall ? S - K : K - S)
  const { d1, d2 } = d1d2(S, K, T, r, vol, q)
  const dfS = S * Math.exp(-q * T), dfK = K * Math.exp(-r * T)
  return isCall ? dfS * normCdf(d1) - dfK * normCdf(d2) : dfK * normCdf(-d2) - dfS * normCdf(-d1)
}

// signed delta: calls 0..1, puts -1..0
export function bsDelta(isCall: boolean, S: number, K: number, T: number, r: number, vol: number, q = 0): number {
  if (T <= 0 || vol <= 0) return isCall ? (S > K ? 1 : 0) : (S < K ? -1 : 0)
  const { d1 } = d1d2(S, K, T, r, vol, q)
  const f = Math.exp(-q * T)
  return isCall ? f * normCdf(d1) : f * (normCdf(d1) - 1)
}

// chance the stock finishes beyond the strike (in the money), by the model itself: N(d2) for a call, N(-d2) for a put
export function probItmModel(isCall: boolean, S: number, K: number, T: number, r: number, vol: number, q = 0): number {
  const { d2 } = d1d2(S, K, T, r, vol, q)
  return isCall ? normCdf(d2) : normCdf(-d2)
}

// the volatility that makes the model price equal the market price; null when no volatility can (price at or below intrinsic, bad inputs)
export function impliedVol(isCall: boolean, price: number, S: number, K: number, T: number, r: number, q = 0): number | null {
  if (!(price > 0) || !(S > 0) || !(K > 0) || !(T > 0)) return null
  const intrinsic = Math.max(0, isCall ? S * Math.exp(-q * T) - K * Math.exp(-r * T) : K * Math.exp(-r * T) - S * Math.exp(-q * T))
  if (price <= intrinsic + 1e-9) return null
  let lo = 0.005, hi = 6
  if (bsPrice(isCall, S, K, T, r, hi, q) < price) return null
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2
    if (bsPrice(isCall, S, K, T, r, mid, q) > price) hi = mid; else lo = mid
  }
  return (lo + hi) / 2
}

export interface LegGreeks { iv: number; delta: number; absDelta: number }
// last option close + stock close -> volatility and delta for one leg (null when they cannot be worked out)
export function legGreeks(isCall: boolean, optionClose: number, S: number, K: number, T: number, r = RISK_FREE): LegGreeks | null {
  const iv = impliedVol(isCall, optionClose, S, K, T, r)
  if (iv === null) return null
  const delta = bsDelta(isCall, S, K, T, r, iv)
  return { iv, delta, absDelta: Math.abs(delta) }
}

// same volatility, new stock price: what "price now" means on the report
export function deltaAt(isCall: boolean, S: number, K: number, T: number, iv: number, r = RISK_FREE): number {
  return Math.abs(bsDelta(isCall, S, K, T, r, iv))
}

export function daysBetween(fromIso: string, toIso: string): number {
  const a = Date.parse(fromIso.slice(0, 10) + 'T00:00:00Z'), b = Date.parse(toIso.slice(0, 10) + 'T00:00:00Z')
  return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86400000) : NaN
}

// Massive/OPRA contract ticker, e.g. O:NFLX270122C00072000
export function contractTicker(ticker: string, expirationIso: string, isCall: boolean, strike: number): string {
  const [y, m, d] = expirationIso.slice(0, 10).split('-')
  return 'O:' + ticker.toUpperCase() + y.slice(2) + m + d + (isCall ? 'C' : 'P') + String(Math.round(strike * 1000)).padStart(8, '0')
}

const num = (v: unknown): number => { const n = Number(v); return Number.isFinite(n) ? n : 0 }
const r2 = (n: number) => Math.round(n * 100) / 100

// ---------- history: how Rob's closed trades of one strategy actually ended ----------
export interface HistoryStat { n: number; losers: number; avgLoss: number | null; avgWin: number | null; winRate: number | null }
export const HISTORY_MIN_LOSERS = 5
// pls: profit_loss of closed trades, already divided by contracts so one contract = one unit
export function historyStats(pls: number[]): HistoryStat {
  const clean = pls.filter((p) => Number.isFinite(p))
  const losses = clean.filter((p) => p < 0), wins = clean.filter((p) => p > 0)
  const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null)
  return { n: clean.length, losers: losses.length, avgLoss: mean(losses), avgWin: mean(wins), winRate: clean.length ? wins.length / clean.length : null }
}

// ---------- single short option (short put, covered call) ----------
export interface ShortOptionInput {
  isCall: boolean; contracts: number; premium: number; commission: number    // premium per share collected
  S: number; K: number; T: number; iv: number | null; absDelta: number
  currentClose?: number | null; closeCommissionEstimate?: number
  history?: HistoryStat | null
}
export function shortOptionAnalysis(a: ShortOptionInput) {
  const c = Math.max(0, Math.trunc(num(a.contracts)))
  const probWorthless = 1 - a.absDelta
  const profitIfWorthless = r2(a.premium * CONTRACT * c - num(a.commission))
  // model: average intrinsic value at expiry given it finishes in the money = undiscounted forward option value / chance of finishing ITM
  // (no volatility or no time left, e.g. an option sitting at its intrinsic value: it is worth what it is worth today)
  const nowIntrinsic = Math.max(0, a.isCall ? a.S - a.K : a.K - a.S)
  let intrinsicIfItm = nowIntrinsic
  if (a.iv != null && a.iv > 0 && a.T > 0) {
    const pItm = probItmModel(a.isCall, a.S, a.K, a.T, RISK_FREE, a.iv)
    const fwd = bsPrice(a.isCall, a.S, a.K, a.T, RISK_FREE, a.iv) * Math.exp(RISK_FREE * a.T)
    intrinsicIfItm = pItm > 1e-9 ? fwd / pItm : 0
  }
  const resultIfItmModel = r2((a.premium - intrinsicIfItm) * CONTRACT * c - num(a.commission))
  const expectedModel = r2(probWorthless * profitIfWorthless + (1 - probWorthless) * resultIfItmModel)
  const h = a.history || null
  const useHistory = !!(h && h.losers >= HISTORY_MIN_LOSERS && h.avgLoss !== null)
  const resultIfItmHistory = useHistory ? r2((h!.avgLoss as number) * c) : null
  const expectedHistory = useHistory ? r2(probWorthless * profitIfWorthless + (1 - probWorthless) * (resultIfItmHistory as number)) : null
  const plNow = a.currentClose != null ? r2((a.premium - a.currentClose) * CONTRACT * c - num(a.commission) - num(a.closeCommissionEstimate)) : null
  const captured = a.currentClose != null && a.premium > 0 ? Math.max(-9.99, (a.premium - a.currentClose) / a.premium) : null
  return { probWorthless, probItm: a.absDelta, profitIfWorthless, resultIfItmModel, expectedModel, resultIfItmHistory, expectedHistory, historyN: h ? h.n : 0, historyLosers: h ? h.losers : 0, plNow, captured }
}

// ---------- covered call judged against what the shares cost ----------
// Wheel covered calls are often sold in the money on purpose: being called away at a strike above your cost is the win.
// So when the cost of the shares is known, the two outcomes are exact: the call expires (keep the premium and the shares) or the shares are
// sold at the strike (premium plus the gain on the shares). Chance called away = |delta|. What the shares do in between is not modelled.
export const STOCKPILE_ACCEPT = 0.95    // a Stockpiling call may be called away if its strike is at least this share of the stock's target (sticker) price
export const NEAR_MONEY_DELTA = 0.35    // "approaching the money": delta at or above this, or already in the money
// Is being called away what this call is for? Wheel holdings: yes. Stockpiling holdings: only at a strike at or near the target (sticker) price.
export function callIntent(holdingStrategy: string | null | undefined, strike: number, sticker: number | null | undefined) {
  const intent: 'WHEEL' | 'STOCKPILING' = String(holdingStrategy || '').toUpperCase() === 'WHEEL' ? 'WHEEL' : 'STOCKPILING'
  const strikeVsSticker = sticker && sticker > 0 ? strike / sticker : null
  const assignmentIntended = intent === 'WHEEL' || (strikeVsSticker !== null && strikeVsSticker >= STOCKPILE_ACCEPT)
  return { intent, assignmentIntended, strikeVsSticker }
}
export interface CoveredCallBasisInput {
  contracts: number; premium: number; commission: number; strike: number; basis: number; absDelta: number
  currentClose?: number | null; closeCommissionEstimate?: number
  assignmentIntended?: boolean      // default true: judge assignment as a win when it makes money
}
export function coveredCallWithBasis(a: CoveredCallBasisInput) {
  const c = Math.max(0, Math.trunc(num(a.contracts)))
  const pAssigned = Math.min(1, Math.max(0, a.absDelta)), pKeep = 1 - pAssigned
  const keepResult = r2(a.premium * CONTRACT * c - num(a.commission))
  const calledResult = r2((a.strike - a.basis + a.premium) * CONTRACT * c - num(a.commission))
  const assignmentWins = a.assignmentIntended !== false && calledResult > 0
  const expected = r2(pKeep * keepResult + pAssigned * calledResult)
  const plNow = a.currentClose != null ? r2((a.premium - a.currentClose) * CONTRACT * c - num(a.commission) - num(a.closeCommissionEstimate)) : null
  const captured = a.currentClose != null && a.premium > 0 ? Math.max(-9.99, (a.premium - a.currentClose) / a.premium) : null
  return { pAssigned, pKeep, probProfit: assignmentWins ? 1 : pKeep, keepResult, calledResult, assignmentWins, expected, plNow, captured }
}

// ---------- credit spread ----------
// short strike nearer the money than the long one. Put spread: short strike above the long. Call spread: short strike below the long.
export function spreadIsCall(shortStrike: number, longStrike: number): boolean { return shortStrike < longStrike }

export interface CreditSpreadInput {
  contracts: number; shortPremium: number; longPremium: number; shortStrike: number; longStrike: number; commission: number
  absDeltaShort: number; absDeltaLong: number
  shortClose?: number | null; longClose?: number | null; closeCommissionEstimate?: number
}
export function creditSpreadAnalysis(a: CreditSpreadInput) {
  const c = Math.max(0, Math.trunc(num(a.contracts)))
  const credit = a.shortPremium - a.longPremium
  const width = Math.abs(a.shortStrike - a.longStrike)
  const comm = num(a.commission)
  const pFull = Math.min(1, Math.max(0, 1 - a.absDeltaShort))
  const pMax = Math.min(1 - pFull, Math.max(0, a.absDeltaLong))
  const pMid = Math.max(0, 1 - pFull - pMax)
  const maxProfit = r2(credit * CONTRACT * c - comm)
  const maxLoss = r2((credit - width) * CONTRACT * c - comm)
  const midResult = r2((credit - width / 2) * CONTRACT * c - comm)   // finishing between the strikes: valued at the halfway point (approximate)
  const expected = r2(pFull * maxProfit + pMid * midResult + pMax * maxLoss)
  let plNow: number | null = null, captured: number | null = null
  if (a.shortClose != null && a.longClose != null) {
    const costToClose = a.shortClose - a.longClose
    plNow = r2((credit - costToClose) * CONTRACT * c - comm - num(a.closeCommissionEstimate))
    captured = credit > 0 ? (credit - costToClose) / credit : null
  }
  return { credit: r2(credit), width, pFull, pMid, pMax, maxProfit, maxLoss, midResult, expected, plNow, captured, isCall: spreadIsCall(a.shortStrike, a.longStrike) }
}

// Iron condor = a put credit spread and a call credit spread on the same stock and expiry. Each side is read like a credit spread; the stock can only
// finish past one side, so the odds add: full profit = 1 - |delta short put| - |delta short call|, and a loss on a side comes with the other side kept.
export interface CondorSide { shortStrike: number; longStrike: number; shortPremium: number; longPremium: number; absDeltaShort: number; absDeltaLong: number; shortClose?: number | null; longClose?: number | null }
export interface IronCondorInput { contracts: number; commission: number; a: CondorSide; b: CondorSide; closeCommissionEstimate?: number }
export function ironCondorAnalysis(x: IronCondorInput) {
  const c = Math.max(0, Math.trunc(num(x.contracts)))
  const comm = num(x.commission)
  const sides = [x.a, x.b]
  const creditOf = (s: CondorSide) => s.shortPremium - s.longPremium
  const credit = creditOf(x.a) + creditOf(x.b)
  const pShort = sides.map((s) => Math.min(1, Math.max(0, s.absDeltaShort)))
  const pFull = Math.max(0, 1 - pShort[0] - pShort[1])
  const pMaxSide = sides.map((s, i) => Math.min(pShort[i], Math.max(0, s.absDeltaLong)))
  const pMidSide = sides.map((_, i) => Math.max(0, pShort[i] - pMaxSide[i]))
  const widths = sides.map((s) => Math.abs(s.shortStrike - s.longStrike))
  const result = (loss: number) => r2((credit - loss) * CONTRACT * c - comm)
  const maxProfit = result(0)
  const maxLoss = result(Math.max(widths[0], widths[1]))
  let expected = pFull * maxProfit
  sides.forEach((_, i) => { expected += pMidSide[i] * result(widths[i] / 2) + pMaxSide[i] * result(widths[i]) })
  const pMid = pMidSide[0] + pMidSide[1], pMax = pMaxSide[0] + pMaxSide[1]
  let plNow: number | null = null, captured: number | null = null
  if (sides.every((s) => s.shortClose != null && s.longClose != null)) {
    const costToClose = sides.reduce((t, s) => t + ((s.shortClose as number) - (s.longClose as number)), 0)
    plNow = r2((credit - costToClose) * CONTRACT * c - comm - num(x.closeCommissionEstimate))
    captured = credit > 0 ? (credit - costToClose) / credit : null
  }
  return { credit: r2(credit), widths, pFull, pMid, pMax, pMidSide, pMaxSide, maxProfit, maxLoss, expected: r2(expected), plNow, captured }
}
