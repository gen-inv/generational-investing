// Live "what am I getting into" numbers for a buy-write: buy the shares and sell a call against them at the same time
// (the way a Wheel is run in a registered account, where short puts are not allowed). Pure functions, no database.
// Used by the Add Buy-Write window (public/static/modal-buy-write.js, through calc.js).

export interface BuyWriteInput {
  contracts: number | string       // 1 contract = 100 shares
  stockPrice: number | string      // per share
  strike: number | string          // of the call sold
  premium: number | string         // per share, credit received
  stockCommission?: number | string | null
  optionCommission?: number | string | null
  daysToExpiry: number | null      // null / <= 0 when the dates are not both set
}

const M = 100
const num = (v: unknown): number => { const n = parseFloat(String(v ?? '')); return Number.isFinite(n) ? n : 0 }

// Stock price at expiry for each scenario column, as a change from today's price.
export const BUY_WRITE_MOVES = [-0.2, -0.1, -0.05, 0, 0.05, 0.1]

export function buyWriteAnalysis(a: BuyWriteInput) {
  const contracts = Math.trunc(num(a.contracts))
  const shares = Math.max(0, contracts) * M
  const price = num(a.stockPrice)
  const strike = num(a.strike)
  const premium = num(a.premium)
  const stockCommission = num(a.stockCommission)
  const optionCommission = num(a.optionCommission)
  const commissions = stockCommission + optionCommission
  const dte = a.daysToExpiry && a.daysToExpiry > 0 ? a.daysToExpiry : null
  const ready = shares > 0 && price > 0 && strike > 0 && premium > 0

  const stockCost = price * shares
  const grossPremium = premium * shares
  const netDebit = stockCost - grossPremium + commissions            // cash needed to open both legs
  const breakeven = shares > 0 ? netDebit / shares : 0              // also the cost basis per share if the call expires and you keep the shares
  const annualize = (r: number | null) => (r !== null && dte ? r * (365 / dte) : null)
  const ratio = (profit: number) => (netDebit > 0 ? profit / netDebit : null)

  const intrinsic = Math.max(0, price - strike)                      // per share; 0 for an at- or out-of-the-money call
  const timeValue = premium - intrinsic                              // per share; what the call pays you for waiting
  const profitIfCalled = strike * shares - netDebit                 // shares called away at the strike
  const profitIfWorthless = grossPremium - commissions              // premium kept with the stock still worth today's price
  const returnIfCalled = ratio(profitIfCalled)
  const returnIfWorthless = ratio(profitIfWorthless)

  const scenarios = BUY_WRITE_MOVES.map((move) => {
    const stockAtExpiry = price * (1 + move)
    const called = stockAtExpiry > strike
    const value = (called ? strike : stockAtExpiry) * shares
    const profit = value - netDebit
    const ret = ratio(profit)
    return { move, stockAtExpiry, called, profit, ret, annualized: annualize(ret) }
  })

  return {
    ready, shares, contracts, daysToExpiry: dte,
    stockCost, grossPremium, commissions, netDebit, breakeven,
    intrinsic, timeValue,
    profitIfCalled, returnIfCalled, annualizedIfCalled: annualize(returnIfCalled),
    profitIfWorthless, returnIfWorthless, annualizedIfWorthless: annualize(returnIfWorthless),
    downsideProtection: price > 0 ? (price - breakeven) / price : null,   // how far the stock can fall before you lose money
    strikeVsPrice: price > 0 ? (strike - price) / price : null,           // negative = in the money
    inTheMoney: strike < price,
    lockedInLoss: ready && profitIfCalled < 0,                            // even if called away at the strike, you lose money
    scenarios,
  }
}
