import { describe, it, expect } from 'vitest'
import { normCdf, bsPrice, bsDelta, impliedVol, legGreeks, deltaAt, daysBetween, contractTicker, historyStats, shortOptionAnalysis, creditSpreadAnalysis, spreadIsCall, probItmModel, RISK_FREE } from './option-prob'

describe('normal distribution and Black-Scholes', () => {
  it('normCdf matches known values', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 7)
    expect(normCdf(1.96)).toBeCloseTo(0.9750021, 6)
    expect(normCdf(-1)).toBeCloseTo(0.1586553, 6)
    expect(normCdf(-8)).toBeLessThan(1e-9)
  })
  it('prices match textbook values (S=100, K=100, T=1, r=5%, vol=20%)', () => {
    expect(bsPrice(true, 100, 100, 1, 0.05, 0.2)).toBeCloseTo(10.4506, 3)
    expect(bsPrice(false, 100, 100, 1, 0.05, 0.2)).toBeCloseTo(5.5735, 3)
    expect(bsDelta(true, 100, 100, 1, 0.05, 0.2)).toBeCloseTo(0.6368, 3)
    expect(bsDelta(false, 100, 100, 1, 0.05, 0.2)).toBeCloseTo(-0.3632, 3)
  })
  it('put-call parity holds', () => {
    const c = bsPrice(true, 63, 70, 0.3, 0.04, 0.45), p = bsPrice(false, 63, 70, 0.3, 0.04, 0.45)
    expect(c - p).toBeCloseTo(63 - 70 * Math.exp(-0.04 * 0.3), 5)
  })
  it('expired options are worth their intrinsic value', () => {
    expect(bsPrice(true, 105, 100, 0, 0.04, 0.3)).toBe(5)
    expect(bsPrice(false, 105, 100, 0, 0.04, 0.3)).toBe(0)
  })
})

describe('implied volatility', () => {
  it('recovers the volatility that made the price', () => {
    for (const [isCall, S, K, T, v] of [[true, 63, 72, 31 / 365, 0.47], [false, 150, 130, 45 / 365, 0.33], [true, 50, 50, 0.1, 0.9]] as const) {
      const price = bsPrice(isCall, S, K, T, RISK_FREE, v)
      expect(impliedVol(isCall, price, S, K, T, RISK_FREE)!).toBeCloseTo(v, 4)
    }
  })
  it('gives null when no volatility can produce the price', () => {
    expect(impliedVol(true, 0, 63, 72, 0.1, 0.04)).toBeNull()                 // no price
    expect(impliedVol(true, 2, 80, 72, 0.1, 0.04)).toBeNull()                 // below intrinsic (8)
    expect(impliedVol(true, 1, 63, 72, 0, 0.04)).toBeNull()                   // expired
    expect(impliedVol(true, 1, NaN, 72, 0.1, 0.04)).toBeNull()
  })
})

describe("Rob's NFLX 72 call, Jan 22 2027 (daily bars from the test run)", () => {
  const T = 31 / 365
  it('Dec 22 close: stock 63.20, option 0.89 -> about 47% IV and 0.20 delta', () => {
    const g = legGreeks(true, 0.89, 63.2, 72, T)!
    expect(g.iv).toBeCloseTo(0.472, 2)
    expect(g.absDelta).toBeCloseTo(0.196, 2)
  })
  it('with the stock at 64.88 and the same volatility the delta is about 0.25 (IBKR showed 0.255)', () => {
    const g = legGreeks(true, 0.89, 63.2, 72, T)!
    expect(deltaAt(true, 64.88, 72, 30 / 365, g.iv)).toBeGreaterThan(0.245)
    expect(deltaAt(true, 64.88, 72, 30 / 365, g.iv)).toBeLessThan(0.262)
  })
  it('the contract ticker matches what Massive accepted', () => {
    expect(contractTicker('nflx', '2027-01-22', true, 72)).toBe('O:NFLX270122C00072000')
    expect(contractTicker('SPY', '2026-12-18', false, 612.5)).toBe('O:SPY261218P00612500')
  })
})

describe('dates', () => {
  it('counts calendar days', () => {
    expect(daysBetween('2026-12-22', '2027-01-22')).toBe(31)
    expect(daysBetween('2026-12-22', '2026-12-22')).toBe(0)
    expect(daysBetween('x', '2026-12-22')).toBeNaN()
  })
})

describe('history of closed trades', () => {
  it('splits winners and losers', () => {
    const h = historyStats([100, 120, -400, 80, -250, NaN])
    expect(h.n).toBe(5); expect(h.losers).toBe(2)
    expect(h.avgLoss).toBe(-325); expect(h.avgWin).toBe(100); expect(h.winRate).toBeCloseTo(0.6, 6)
  })
  it('handles no trades', () => {
    expect(historyStats([])).toEqual({ n: 0, losers: 0, avgLoss: null, avgWin: null, winRate: null })
  })
})

describe('single short option', () => {
  const base = { isCall: false, contracts: 2, premium: 1.5, commission: 2, S: 100, K: 95, T: 30 / 365, iv: 0.35, absDelta: 0.2 }
  it('chance of expiring worthless is 1 - |delta| and the full premium is kept', () => {
    const a = shortOptionAnalysis(base)
    expect(a.probWorthless).toBeCloseTo(0.8, 10)
    expect(a.profitIfWorthless).toBe(298)
  })
  it('the model puts a loss on finishing in the money, and the expected value blends both', () => {
    const a = shortOptionAnalysis(base)
    expect(a.resultIfItmModel).toBeLessThan(0)
    expect(a.expectedModel).toBeCloseTo(0.8 * a.profitIfWorthless + 0.2 * a.resultIfItmModel, 1)
  })
  it('history is used only with enough losing trades, and scales with contracts', () => {
    expect(shortOptionAnalysis({ ...base, history: { n: 20, losers: 4, avgLoss: -300, avgWin: 90, winRate: 0.8 } }).expectedHistory).toBeNull()
    const a = shortOptionAnalysis({ ...base, history: { n: 30, losers: 6, avgLoss: -300, avgWin: 90, winRate: 0.8 } })
    expect(a.resultIfItmHistory).toBe(-600)
    expect(a.expectedHistory).toBeCloseTo(0.8 * 298 + 0.2 * -600, 1)
  })
  it('profit now and share of the premium captured', () => {
    const a = shortOptionAnalysis({ ...base, currentClose: 0.6, closeCommissionEstimate: 2 })
    expect(a.plNow).toBe(Math.round(((1.5 - 0.6) * 200 - 2 - 2) * 100) / 100)
    expect(a.captured).toBeCloseTo(0.6, 10)
  })
  it('an option sitting at intrinsic value (no volatility): chance of profit is what delta says, loss is the intrinsic value', () => {
    const a = shortOptionAnalysis({ isCall: false, contracts: 1, premium: 2, commission: 0, S: 90, K: 100, T: 5 / 365, iv: null, absDelta: 1 })
    expect(a.probWorthless).toBe(0)
    expect(a.resultIfItmModel).toBe(-800)      // keeps 2.00, owes 10.00 of intrinsic
    expect(a.expectedModel).toBe(-800)
  })
  it('model chance of finishing ITM is below the 2x-delta touch rule and positive', () => {
    const p = probItmModel(false, 100, 95, 30 / 365, RISK_FREE, 0.35)
    expect(p).toBeGreaterThan(0.05); expect(p).toBeLessThan(0.4)
  })
})

describe('credit spread', () => {
  const base = { contracts: 1, shortPremium: 2.5, longPremium: 1.2, shortStrike: 95, longStrike: 90, commission: 2, absDeltaShort: 0.3, absDeltaLong: 0.12 }
  it('credit, width, max profit and max loss', () => {
    const a = creditSpreadAnalysis(base)
    expect(a.credit).toBe(1.3); expect(a.width).toBe(5)
    expect(a.maxProfit).toBe(128); expect(a.maxLoss).toBe(-372)
  })
  it('probabilities add to one: full credit, in between, maximum loss', () => {
    const a = creditSpreadAnalysis(base)
    expect(a.pFull).toBeCloseTo(0.7, 10); expect(a.pMax).toBeCloseTo(0.12, 10); expect(a.pMid).toBeCloseTo(0.18, 10)
    expect(a.pFull + a.pMid + a.pMax).toBeCloseTo(1, 10)
  })
  it('expected profit combines the three outcomes (middle valued at the halfway point)', () => {
    const a = creditSpreadAnalysis(base)
    expect(a.midResult).toBe(-122)
    expect(a.expected).toBeCloseTo(0.7 * 128 + 0.18 * -122 + 0.12 * -372, 1)
  })
  it('put spread when the short strike is above the long, call spread when below', () => {
    expect(spreadIsCall(95, 90)).toBe(false); expect(spreadIsCall(95, 100)).toBe(true)
    expect(creditSpreadAnalysis(base).isCall).toBe(false)
  })
  it('profit now and the share of the credit already captured', () => {
    const a = creditSpreadAnalysis({ ...base, shortClose: 1.5, longClose: 0.7 })
    expect(a.captured).toBeCloseTo((1.3 - 0.8) / 1.3, 10)
    expect(a.plNow).toBe(48)   // (1.30 credit - 0.80 to close) x 100 = 50, less the 2 commission
  })
  it('a long delta bigger than the short one cannot push the probabilities past 100%', () => {
    const a = creditSpreadAnalysis({ ...base, absDeltaShort: 0.1, absDeltaLong: 0.5 })
    expect(a.pFull + a.pMid + a.pMax).toBeCloseTo(1, 10)
    expect(a.pMid).toBeGreaterThanOrEqual(0)
  })
})
