import { describe, it, expect } from 'vitest'
import { buyWriteAnalysis, BUY_WRITE_MOVES } from './buy-write'
import * as Calc from './calc'

// 2 contracts: stock $50.00, sell the 49 call (slightly in the money) for $2.60, $5.00 commission on each leg, 30 days
const itm = { contracts: 2, stockPrice: 50, strike: 49, premium: 2.6, stockCommission: 5, optionCommission: 5, daysToExpiry: 30 }
// at the money: stock $50, 50 call for $1.50, no commissions, 28 days
const atm = { contracts: 1, stockPrice: 50, strike: 50, premium: 1.5, stockCommission: 0, optionCommission: 0, daysToExpiry: 28 }

describe('buyWriteAnalysis', () => {
  it('is exported through calc, which is what the browser loads', () => { expect(Calc.buyWriteAnalysis).toBe(buyWriteAnalysis) })

  it('both legs together: cost, premium, cash needed and break-even (in the money)', () => {
    const a = buyWriteAnalysis(itm)
    expect(a.ready).toBe(true)
    expect(a.shares).toBe(200)
    expect(a.stockCost).toBeCloseTo(10000, 6)
    expect(a.grossPremium).toBeCloseTo(520, 6)
    expect(a.commissions).toBe(10)
    expect(a.netDebit).toBeCloseTo(9490, 6)          // 10,000 - 520 + 10
    expect(a.breakeven).toBeCloseTo(47.45, 6)        // 9,490 / 200
    expect(a.downsideProtection).toBeCloseTo((50 - 47.45) / 50, 6)
  })

  it('in the money: intrinsic and time value per share', () => {
    const a = buyWriteAnalysis(itm)
    expect(a.inTheMoney).toBe(true)
    expect(a.intrinsic).toBeCloseTo(1, 6)            // 50 - 49
    expect(a.timeValue).toBeCloseTo(1.6, 6)          // 2.60 - 1.00
    expect(a.strikeVsPrice).toBeCloseTo(-0.02, 6)
  })

  it('at the money: no intrinsic value, all of the premium is time value', () => {
    const a = buyWriteAnalysis(atm)
    expect(a.inTheMoney).toBe(false)
    expect(a.intrinsic).toBe(0)
    expect(a.timeValue).toBeCloseTo(1.5, 6)
  })

  it('return if called away: shares sold at the strike (the best case)', () => {
    const a = buyWriteAnalysis(itm)
    expect(a.profitIfCalled).toBeCloseTo(9800 - 9490, 6)     // 49 x 200 - net debit = 310
    expect(a.returnIfCalled).toBeCloseTo(310 / 9490, 8)
    expect(a.annualizedIfCalled).toBeCloseTo((310 / 9490) * (365 / 30), 8)
    const b = buyWriteAnalysis(atm)
    expect(b.profitIfCalled).toBeCloseTo(150, 6)             // 5,000 - 4,850
    expect(b.returnIfCalled).toBeCloseTo(150 / 4850, 8)
  })

  it('return if the call expires worthless: the premium kept, less both commissions, on the cash put up', () => {
    const a = buyWriteAnalysis(itm)
    expect(a.profitIfWorthless).toBeCloseTo(510, 6)          // 520 - 10
    expect(a.returnIfWorthless).toBeCloseTo(510 / 9490, 8)
    expect(a.annualizedIfWorthless).toBeCloseTo((510 / 9490) * (365 / 30), 8)
  })

  it('scenario table: below the strike you keep the stock, above it you are called away', () => {
    const a = buyWriteAnalysis(atm)
    expect(a.scenarios.map((s) => s.move)).toEqual(BUY_WRITE_MOVES)
    const down = a.scenarios.find((s) => s.move === -0.1)!
    expect(down.stockAtExpiry).toBeCloseTo(45, 6)
    expect(down.called).toBe(false)
    expect(down.profit).toBeCloseTo(4500 - 4850, 6)          // -350
    const flat = a.scenarios.find((s) => s.move === 0)!
    expect(flat.called).toBe(false)                          // at the strike exactly: the call expires, no assignment
    expect(flat.profit).toBeCloseTo(150, 6)
    const up = a.scenarios.find((s) => s.move === 0.1)!
    expect(up.called).toBe(true)
    expect(up.profit).toBeCloseTo(150, 6)                    // capped at the strike
    expect(up.annualized).toBeCloseTo((150 / 4850) * (365 / 28), 8)
  })

  it('in the money and flat, you are still called away', () => {
    const flat = buyWriteAnalysis(itm).scenarios.find((s) => s.move === 0)!
    expect(flat.called).toBe(true)
    expect(flat.profit).toBeCloseTo(310, 6)
  })

  it('a strike under the net cost per share is a loss even if called away', () => {
    const a = buyWriteAnalysis({ contracts: 1, stockPrice: 50, strike: 44, premium: 5.2, stockCommission: 0, optionCommission: 0, daysToExpiry: 30 })
    expect(a.profitIfCalled).toBeCloseTo(4400 - 4480, 6)
    expect(a.lockedInLoss).toBe(true)
    expect(buyWriteAnalysis(itm).lockedInLoss).toBe(false)
  })

  it('not ready until contracts, stock price, strike and premium are all entered; text-box strings work', () => {
    expect(buyWriteAnalysis({ ...atm, premium: '' }).ready).toBe(false)
    expect(buyWriteAnalysis({ ...atm, contracts: 0 }).ready).toBe(false)
    expect(buyWriteAnalysis({ ...atm, stockPrice: 'abc' }).ready).toBe(false)
    const s = buyWriteAnalysis({ contracts: '1', stockPrice: '50', strike: '50', premium: '1.5', stockCommission: '', optionCommission: '', daysToExpiry: 28 })
    expect(s.ready).toBe(true)
    expect(s.netDebit).toBeCloseTo(4850, 6)
  })

  it('no annualized figures without a number of days to expiry', () => {
    const a = buyWriteAnalysis({ ...atm, daysToExpiry: null })
    expect(a.annualizedIfCalled).toBeNull()
    expect(a.annualizedIfWorthless).toBeNull()
    expect(a.scenarios.every((s) => s.annualized === null)).toBe(true)
    expect(buyWriteAnalysis({ ...atm, daysToExpiry: 0 }).daysToExpiry).toBeNull()
  })
})
