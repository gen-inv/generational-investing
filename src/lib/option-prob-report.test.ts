import { describe, it, expect } from 'vitest'
import { targetFromRow, pickSnapshot, computeSnapshot, parsePx, storeSnapshots, listSnapshotTargets, buildOptionProbReport, historyGroup } from './option-prob-report'
import { bsPrice, legGreeks } from './option-prob'

const TODAY = '2026-12-23'

// a tiny stand-in for D1: answers by what the SQL text contains
function fakeDb(data: { open?: any[]; snaps?: any[]; closed?: any[]; companies?: any[]; divs?: any[]; holdings?: any[]; stickers?: any[]; sells?: any[]; failOn?: string }) {
  const writes: { sql: string; args: any[] }[] = []
  const answer = (sql: string, args: any[]) => {
    if (data.failOn && sql.includes(data.failOn)) throw new Error('no such table')
    if (sql.includes('FROM option_snapshots')) return data.snaps || []
    if (sql.includes('is_open = 0')) return data.closed || []
    if (sql.includes('FROM companies')) return data.companies || []
    if (sql.includes('dividend_repository')) return data.divs || []
    if (sql.includes('FROM stock_transactions')) return data.sells || []
    if (sql.includes('FROM stock_holdings')) return data.holdings || []
    if (sql.includes('FROM valuations')) return data.stickers || []
    if (sql.includes('FROM option_trades') && sql.includes('WHERE id = ?')) return (data.open || []).filter((r) => r.id === args[0])
    if (sql.includes('FROM option_trades')) return data.open || []
    return []
  }
  return {
    writes,
    prepare(sql: string) {
      return { bind(...args: any[]) {
        return {
          all: async () => ({ results: answer(sql, args) }),
          first: async () => answer(sql, args)[0] || null,
          run: async () => { writes.push({ sql, args }); return { meta: {} } },
        }
      } }
    },
  }
}

const put = (o: any = {}) => ({ id: 1, user_id: 1, ticker: 'abc', strategy_type: 'SELLING_PUT', strike_price: 95, premium: 1.5, quantity: 2, expiration_date: '2027-01-22', commission: 2, account_name: 'Questrade', ...o })
const cc = (o: any = {}) => ({ id: 2, user_id: 1, ticker: 'NFLX', strategy_type: 'COVERED_CALL', strike_price: 72, premium: 1.1, quantity: 3, expiration_date: '2027-01-22', commission: 3, ...o })
const spreadRow = (o: any = {}) => ({ id: 3, user_id: 1, ticker: 'XYZ', strategy_type: 'CREDIT_SPREAD', strike_price: 95, strike_price_2: 90, premium: 2.5, premium_2: 1.2, quantity: 1, expiration_date: '2027-01-22', commission: 2, ...o })
const snap = (o: any = {}) => ({ option_trade_id: 1, snap_date: '2026-12-22', stock_close: 100, short_close: 1.2, long_close: null, short_iv: 0.35, short_delta: 0.2, long_iv: null, long_delta: null, error: null, ...o })

describe('targetFromRow', () => {
  it('short put, covered call and the two kinds of credit spread', () => {
    expect(targetFromRow(put())!.legs).toEqual([{ role: 'short', isCall: false, strike: 95, contract: 'O:ABC270122P00095000' }])
    expect(targetFromRow(cc())!.legs[0]).toMatchObject({ isCall: true, contract: 'O:NFLX270122C00072000' })
    const ps = targetFromRow(spreadRow())!
    expect(ps.legs.map((l) => [l.role, l.isCall, l.strike])).toEqual([['short', false, 95], ['long', false, 90]])
    const cs = targetFromRow(spreadRow({ strike_price: 100, strike_price_2: 105 }))!
    expect(cs.legs.map((l) => [l.role, l.isCall])).toEqual([['short', true], ['long', true]])
  })
  it('older spread rows keep the strikes in short_strike / long_strike', () => {
    const t = targetFromRow(spreadRow({ strike_price: 95, strike_price_2: null, long_strike: 90 }))!
    expect(t.legs[1].strike).toBe(90)
  })
  it('skips what it does not cover or cannot read', () => {
    expect(targetFromRow(put({ strategy_type: 'IRON_CONDOR' }))).toBeNull()
    expect(targetFromRow(put({ strategy_type: 'LONG_CALL' }))).toBeNull()
    expect(targetFromRow(put({ expiration_date: 'soon' }))).toBeNull()
    expect(targetFromRow(put({ quantity: 0 }))).toBeNull()
    expect(targetFromRow(spreadRow({ strike_price_2: null, long_strike: null }))).toBeNull()
    expect(targetFromRow(spreadRow({ premium_2: null }))).toBeNull()
    expect(targetFromRow(null)).toBeNull()
  })
})

describe('listSnapshotTargets', () => {
  it('lists each covered trade with its contract tickers and the distinct stocks', async () => {
    const out = await listSnapshotTargets(fakeDb({ open: [put(), spreadRow(), put({ id: 9, strategy_type: 'IRON_CONDOR' })] }), TODAY)
    expect(out.positions.map((p) => p.id)).toEqual([1, 3])
    expect(out.positions[1].legs.map((l: any) => l.contract)).toEqual(['O:XYZ270122P00095000', 'O:XYZ270122P00090000'])
    expect(out.tickers).toEqual(['ABC', 'XYZ'])
    expect(out.today).toBe(TODAY)
  })
})

describe('pickSnapshot and computeSnapshot', () => {
  const stock = [{ d: '2026-12-22', c: 63.2 }, { d: '2026-12-21', c: 63.0 }]
  it('uses the latest day on which the stock and every leg have a close', () => {
    const p: any = pickSnapshot(stock, [{ d: '2026-12-22', c: 0.89 }, { d: '2026-12-18', c: 0.84 }], null, TODAY)
    expect(p).toEqual({ date: '2026-12-22', S: 63.2, shortClose: 0.89, longClose: null })
    const q: any = pickSnapshot(stock, [{ d: '2026-12-22', c: 0.89 }], [{ d: '2026-12-21', c: 0.3 }], TODAY)
    expect(q.error).toMatch(/no day/)
    const r: any = pickSnapshot(stock, [{ d: '2026-12-21', c: 0.9 }, { d: '2026-12-22', c: 0.89 }], [{ d: '2026-12-21', c: 0.3 }], TODAY)
    expect(r.date).toBe('2026-12-21'); expect(r.longClose).toBe(0.3)
  })
  it('refuses prices that are too old', () => {
    const p: any = pickSnapshot([{ d: '2026-12-01', c: 60 }], [{ d: '2026-12-01', c: 1 }], null, TODAY)
    expect(p.error).toMatch(/22 days old/)
  })
  it("Rob's NFLX 72 call: about 47% volatility and 0.20 delta, 31 days left", () => {
    const t = targetFromRow(cc())!
    const c: any = computeSnapshot(t, { date: '2026-12-22', S: 63.2, shortClose: 0.89, longClose: null })
    expect(c.short_iv).toBeCloseTo(0.472, 2); expect(c.short_delta).toBeCloseTo(0.196, 2); expect(c.dte).toBe(31); expect(c.long_delta).toBeNull()
  })
  it('a deep in-the-money leg sitting at intrinsic value gets delta 1 and no volatility; an out-of-the-money one with no solution is an error', () => {
    const t = targetFromRow(put({ strike_price: 100 }))!
    const itm: any = computeSnapshot(t, { date: '2026-12-22', S: 90, shortClose: 9.5, longClose: null })
    expect(itm.short_delta).toBe(1); expect(itm.short_iv).toBeNull()
    const otm: any = computeSnapshot(t, { date: '2026-12-22', S: 110, shortClose: 0, longClose: null })
    expect(otm.error).toMatch(/volatility/)
  })
  it('an expired trade has nothing to price', () => {
    const c: any = computeSnapshot(targetFromRow(put({ expiration_date: '2026-12-22' }))!, { date: '2026-12-22', S: 100, shortClose: 1, longClose: null })
    expect(c.error).toMatch(/expired/)
  })
  it('spreads get both legs', () => {
    const t = targetFromRow(spreadRow())!
    const shortC = bsPrice(false, 100, 95, 30 / 365, 0.04, 0.3), longC = bsPrice(false, 100, 90, 30 / 365, 0.04, 0.3)
    const c: any = computeSnapshot(t, { date: '2026-12-23', S: 100, shortClose: shortC, longClose: longC })
    expect(c.short_iv).toBeCloseTo(0.3, 3); expect(c.long_iv).toBeCloseTo(0.3, 3)
    expect(c.short_delta).toBeGreaterThan(c.long_delta)
  })
})

describe('parsePx', () => {
  it('reads id:price pairs and ignores junk', () => {
    expect(parsePx('12:64.88,15:101.2')).toEqual({ 12: 64.88, 15: 101.2 })
    expect(parsePx('x:1,3:-5,4:0,5:abc,,6:7')).toEqual({ 6: 7 })
    expect(parsePx(undefined)).toEqual({})
  })
})

describe('storeSnapshots', () => {
  const bars = (d: string, c: number) => [{ d, c }]
  it('works out the numbers and saves one row', async () => {
    const db = fakeDb({ open: [cc()] })
    const out = await storeSnapshots(db, [{ id: 2, stock: bars('2026-12-22', 63.2), short: bars('2026-12-22', 0.89) }], TODAY)
    expect(out).toMatchObject({ stored: 1, errors: 0 })
    const w = db.writes.find((x) => x.sql.includes('INSERT INTO option_snapshots'))!
    expect(w.args[0]).toBe(2); expect(w.args[1]).toBe('2026-12-22'); expect(w.args[3]).toBe('NFLX')
    expect(w.args[7]).toBeCloseTo(0.472, 2)      // short_iv
    expect(w.args[8]).toBeCloseTo(0.196, 2)      // short_delta
  })
  it('saves an error row (never overwriting a good one) when a leg has no prices', async () => {
    const db = fakeDb({ open: [spreadRow()] })
    const out = await storeSnapshots(db, [{ id: 3, stock: bars('2026-12-22', 100), short: bars('2026-12-22', 2), long: [] }], TODAY)
    expect(out.stored).toBe(0); expect(out.errors).toBe(1)
    const w = db.writes.find((x) => x.sql.includes('INSERT INTO option_snapshots'))!
    expect(w.sql).toMatch(/DO NOTHING/); expect(w.args[1]).toBe(TODAY); expect(String(w.args[4])).toMatch(/no day/)
  })
  it('passes on an error the Action itself reports, and rejects trades that are not open or not covered', async () => {
    const db = fakeDb({ open: [put()] })
    const out = await storeSnapshots(db, [{ id: 1, error: 'Massive answered HTTP 500 for ABC' }, { id: 999 }, { id: 'zz' }, null], TODAY)
    expect(out.errors).toBe(4)
    expect(db.writes.some((x) => x.args.includes('Massive answered HTTP 500 for ABC'))).toBe(true)
    expect(out.failed.map((f) => f.error)).toContain('not an open trade this report covers')
  })
  it('ignores junk bars', async () => {
    const db = fakeDb({ open: [put()] })
    const out = await storeSnapshots(db, [{ id: 1, stock: [{ d: 'x', c: 1 }, { d: '2026-12-22', c: 'a' }, { d: '2026-12-22', c: 100 }], short: [{ d: '2026-12-22', c: 1.2 }, { d: '2026-12-22', c: -1 }] }], TODAY)
    expect(out.stored).toBe(1)
  })
})

describe('buildOptionProbReport', () => {
  const build = (data: any, px?: any) => buildOptionProbReport({ db: fakeDb(data), researchDb: data.stickers ? fakeDb(data) : undefined, userId: 1, today: TODAY, px })
  const nflxSnap = () => snap({ option_trade_id: 2, stock_close: 63.2, short_close: 0.89, short_iv: 0.472, short_delta: 0.196 })

  it("Rob's NFLX covered call: chance of profit is 1 - delta and the premium is the profit if it expires worthless", async () => {
    const r = await build({ open: [cc()], snaps: [nflxSnap()] })
    const p = r.positions[0]
    expect(p).toMatchObject({ priced: true, kind: 'Covered call', ticker: 'NFLX', dte: 30, source: 'close', stock: 63.2, spread: false })
    expect(p.probProfit).toBeCloseTo(0.804, 3)
    expect(p.maxProfit).toBe(327)               // 1.10 x 100 x 3 less 3 commission
    expect(p.worstCase).toBeLessThan(0)
    expect(p.plNow).toBe(Math.round(((1.1 - 0.89) * 300 - 3) * 100) / 100)
    expect(p.captured).toBeCloseTo((1.1 - 0.89) / 1.1, 6)
    expect(r.snapshotDate).toBe('2026-12-22')
    expect(r.summary).toMatchObject({ total: 1, priced: 1 })
  })
  it('"price now" re-works the trade at that stock price with the saved volatility (IBKR showed 0.255 at 64.88)', async () => {
    const r = await build({ open: [cc()], snaps: [nflxSnap()] }, { 2: 64.88 })
    const p = r.positions[0]
    expect(p.source).toBe('price-now'); expect(p.plEstimated).toBe(true); expect(p.stock).toBe(64.88)
    expect(p.absDelta).toBeGreaterThan(0.245); expect(p.absDelta).toBeLessThan(0.262)
    expect(p.probProfit).toBeLessThan(0.76)
  })
  it('credit spread: three odds that add to one, max profit and max loss from the structure', async () => {
    const r = await build({ open: [spreadRow()], snaps: [snap({ option_trade_id: 3, stock_close: 100, short_close: 2.5, long_close: 1.2, short_iv: 0.3, short_delta: 0.3, long_iv: 0.3, long_delta: 0.12 })] })
    const p = r.positions[0]
    expect(p.kind).toBe('Put credit spread')
    expect(p.probProfit).toBeCloseTo(0.7, 6); expect(p.probMax).toBeCloseTo(0.12, 6); expect(p.probBetween).toBeCloseTo(0.18, 6)
    expect(p.maxProfit).toBe(128); expect(p.worstCase).toBe(-372)
    expect(p.expectedModel).toBeCloseTo(0.7 * 128 + 0.18 * -122 + 0.12 * -372, 1)
    expect(p.expectedHistory).toBeNull()
    expect(p.premium).toBe(1.3)
  })
  it('call credit spread is recognised from the strikes', async () => {
    const r = await build({ open: [spreadRow({ strike_price: 100, strike_price_2: 105 })], snaps: [snap({ option_trade_id: 3, long_close: 0.5, long_iv: 0.3, long_delta: 0.1, short_delta: 0.25 })] })
    expect(r.positions[0].kind).toBe('Call credit spread')
  })
  it('unsupported trades are listed as skipped, unpriced trades say why', async () => {
    const r = await build({ open: [put({ strategy_type: 'IRON_CONDOR', id: 7 }), put({ id: 8 }), put({ id: 9, ticker: 'ZZZ' })], snaps: [{ option_trade_id: 9, snap_date: TODAY, error: 'no day where the stock and every leg all have a closing price' }] })
    expect(r.skipped).toEqual([{ id: 7, ticker: 'abc', strategy: 'IRON_CONDOR' }])
    expect(r.positions.find((p) => p.id === 8)!.error).toMatch(/No prices yet/)
    expect(r.positions.find((p) => p.id === 9)!.error).toMatch(/Could not be priced: no day/)
    expect(r.summary).toMatchObject({ total: 2, priced: 0 })
  })
  it('flags: 21-day mark, in the money, 50% captured, earnings, ex-dividend, old prices, past expiry', async () => {
    const r = await build({
      open: [cc({ expiration_date: '2027-01-08' }), put({ id: 5, ticker: 'EEE', expiration_date: '2027-03-19' }), put({ id: 6, ticker: 'OLD', expiration_date: '2026-12-01' })],
      snaps: [
        snap({ option_trade_id: 2, snap_date: '2026-12-15', stock_close: 73, short_close: 3, short_delta: 0.6, short_iv: 0.3 }),
        snap({ option_trade_id: 5, short_close: 0.5, short_delta: 0.1, stock_close: 110 }),
      ],
      companies: [{ ticker: 'EEE', next_earnings_date: '2027-02-10' }],
      divs: [{ ticker: 'NFLX', ex_date: '2026-12-31', amount: 0.5 }],
    })
    const keys = (id: number) => r.positions.find((p) => p.id === id)!.flags.map((f: any) => f.key)
    expect(keys(2)).toEqual(expect.arrayContaining(['dte21', 'itm', 'exdiv', 'stale']))
    expect(keys(5)).toEqual(expect.arrayContaining(['earnings', 'profit50']))
    expect(keys(6)).toEqual(['expired'])
    expect(r.summary.flagged).toBeGreaterThanOrEqual(2)
  })
  it('your own history is used only with 5 or more losing trades of that kind, and is per contract', async () => {
    const closed = (pl: number, q = 1) => ({ strategy_type: 'SELLING_PUT_WHEEL', profit_loss: pl, quantity: q })
    const few = await build({ open: [put()], snaps: [snap()], closed: [closed(100), closed(-300), closed(-200)] })
    expect(few.positions[0].expectedHistory).toBeNull(); expect(few.history.PUT).toMatchObject({ n: 3, losers: 2 })
    const many = await build({ open: [put()], snaps: [snap()], closed: [closed(100), closed(-200, 2), closed(-300), closed(-100), closed(-100), closed(-200), closed(-100)] })
    const p = many.positions[0]
    expect(many.history.PUT.avgLoss).toBeCloseTo(-(100 + 300 + 100 + 100 + 200 + 100) / 6, 6)
    expect(p.expectedHistory).not.toBeNull()
    expect(many.summary.expectedHistoryCount).toBe(1)
    expect(historyGroup('SELLING_PUT_LONG_TERM')).toBe('PUT'); expect(historyGroup('IRON_CONDOR')).toBeNull()
  })
  describe('covered calls against the cost of the shares', () => {
    const lot = (o: any = {}) => ({ ticker: 'NFLX', account_id: 5, total_shares: 300, average_price: 60, strategy_type: 'WHEEL', ...o })
    const itmSnap = (o: any = {}) => snap({ option_trade_id: 2, stock_close: 74, short_close: 3.1, short_iv: 0.3, short_delta: 0.7, ...o })
    it('strike above your cost: assignment is the win, so the chance of profit is 100% and the outcomes are exact', async () => {
      const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot()] })
      const p = r.positions[0]
      expect(p).toMatchObject({ calledAway: true, coveredBasis: 60, assignmentWins: true, probProfit: 1 })
      expect(p.probAssigned).toBeCloseTo(0.7, 10); expect(p.probKeep).toBeCloseTo(0.3, 10)
      expect(p.maxProfit).toBe(327)                          // keep the shares and the premium: 1.10 x 300 less 3
      expect(p.worstCase).toBe(3927)                         // called away at 72: (72 - 60 + 1.10) x 300 less 3
      expect(p.expectedModel).toBeCloseTo(0.3 * 327 + 0.7 * 3927, 1)
      expect(p.expectedHistory).toBeNull()
      const keys = p.flags.map((f: any) => f.key)
      expect(keys).toContain('assign'); expect(keys).not.toContain('itm'); expect(keys).not.toContain('assignloss')
    })
    it('strike below your cost: the loss that assignment locks in is shown and flagged, and the chance of profit is the chance it expires', async () => {
      const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ average_price: 80 })] })
      const p = r.positions[0]
      expect(p.assignmentWins).toBe(false)
      expect(p.probProfit).toBeCloseTo(0.3, 10)
      expect(p.worstCase).toBe(-2073)                        // (72 - 80 + 1.10) x 300 = -2070, less 3
      expect(p.flags.map((f: any) => f.key)).toEqual(expect.arrayContaining(['assignloss', 'itm']))
    })
    it('uses the holding in the same account, else the weighted average of every open lot of that ticker', async () => {
      const lots = [lot({ account_id: 5, total_shares: 100, average_price: 50 }), lot({ account_id: 6, total_shares: 300, average_price: 70 })]
      const same = await build({ open: [cc({ account_id: 6 })], snaps: [itmSnap()], holdings: lots })
      expect(same.positions[0].coveredBasis).toBe(70)
      const other = await build({ open: [cc({ account_id: 99 })], snaps: [itmSnap()], holdings: lots })
      expect(other.positions[0].coveredBasis).toBe(65)       // (100 x 50 + 300 x 70) / 400
      const none = await build({ open: [cc()], snaps: [itmSnap()], holdings: lots })
      expect(none.positions[0].coveredBasis).toBe(65)
    })
    describe('premium-adjusted cost', () => {
      it('dividends and option premiums on the holding lower the cost used (same rule as Reports > Positions)', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ id: 7, total_shares: 300, average_price: 60, total_adjustments: 900 })] })
        expect(r.positions[0].coveredBasis).toBe(57)            // (60 x 300 - 900) / 300
        expect(r.positions[0].averagePrice).toBe(60)
      })
      it('the result of shares already sold raises the cost after a loss and lowers it after a gain', async () => {
        const sells = (price: number) => [
          { id: 1, holding_id: 7, transaction_type: 'BUY', shares: 100, price_per_share: 50, transaction_date: '2026-01-05', commission: 0 },
          { id: 2, holding_id: 7, transaction_type: 'SELL', shares: 50, price_per_share: price, transaction_date: '2026-02-05', commission: 0 },
        ]
        const h = [lot({ id: 7, total_shares: 50, average_price: 50, total_adjustments: 0 })]
        const loss = await build({ open: [cc({ account_id: 5, quantity: 1 })], snaps: [itmSnap()], holdings: h, sells: sells(40) })
        expect(loss.positions[0].coveredBasis).toBe(60)         // sold 50 at 40: -500 spread over the 50 left
        const gain = await build({ open: [cc({ account_id: 5, quantity: 1 })], snaps: [itmSnap()], holdings: h, sells: sells(60) })
        expect(gain.positions[0].coveredBasis).toBe(40)
      })
      it('lots are weighted by shares after each is adjusted', async () => {
        const lots = [lot({ id: 1, account_id: 5, total_shares: 100, average_price: 50, total_adjustments: 500 }), lot({ id: 2, account_id: 5, total_shares: 300, average_price: 70, total_adjustments: 0 })]
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: lots })
        expect(r.positions[0].coveredBasis).toBe(63.75)         // (100 x 45 + 300 x 70) / 400
      })
      it('still works when the adjustment columns or the transactions cannot be read', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot()], failOn: 'FROM stock_transactions' })
        expect(r.positions[0].coveredBasis).toBe(60)
        expect(r.warnings.join(' ')).toContain('already sold')
      })
    })
    it('warns when fewer shares are on file than the contracts cover', async () => {
      const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ total_shares: 100 })] })
      expect(r.positions[0].flags.map((f: any) => f.key)).toContain('shares')
    })
    describe('Stockpiling holdings: being called away is not the plan', () => {
      const stock = (o: any = {}) => lot({ strategy_type: 'STOCKPILING', ...o })
      const sticker = (v: number) => [{ symbol: 'NFLX', sticker: v }]
      it('a strike far below the target price, in the money: failing, and the chance of profit is only the chance it expires', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [stock()], stickers: sticker(120) })
        const p = r.positions[0]
        expect(p).toMatchObject({ intent: 'STOCKPILING', sticker: 120, assignmentIntended: false, assignmentWins: false })
        expect(p.strikeVsSticker).toBeCloseTo(0.6, 10)
        expect(p.probProfit).toBeCloseTo(0.3, 10)
        expect(p.calledNote).toBe('if called away (below your target)')
        const f = p.flags.find((x: any) => x.key === 'failing')
        expect(f.level).toBe('warn'); expect(f.text).toMatch(/40% below your target of 120\.00/)
        expect(p.flags.map((x: any) => x.key)).not.toContain('assign')
      })
      it('approaching the money counts: delta 0.35 or more is failing even out of the money', async () => {
        const near = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap({ stock_close: 64, short_delta: 0.36 })], holdings: [stock()], stickers: sticker(120) })
        expect(near.positions[0].flags.map((x: any) => x.key)).toContain('failing')
        const far = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap({ stock_close: 55, short_delta: 0.12 })], holdings: [stock()], stickers: sticker(120) })
        expect(far.positions[0].flags.map((x: any) => x.key)).not.toContain('failing')
        expect(far.positions[0].probProfit).toBeCloseTo(0.88, 10)
      })
      it('a strike at or near the target price is fine to be called away at', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [stock()], stickers: sticker(74) })
        const p = r.positions[0]
        expect(p).toMatchObject({ assignmentIntended: true, assignmentWins: true, probProfit: 1, calledNote: 'if called away (a win)' })
        expect(p.flags.map((x: any) => x.key)).toEqual(expect.arrayContaining(['assign'])); expect(p.flags.map((x: any) => x.key)).not.toContain('failing')
      })
      it('no target price on file: assignment is not assumed to be fine, and the flag says why it cannot judge', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [stock()], stickers: [] })
        const p = r.positions[0]
        expect(p.sticker).toBeNull(); expect(p.assignmentIntended).toBe(false); expect(p.probProfit).toBeCloseTo(0.3, 10)
        expect(p.calledNote).toBe('if called away (not the plan)')
        expect(p.flags.find((x: any) => x.key === 'failing').text).toMatch(/no target price on file/)
      })
      it('a missing strategy on the holding is treated as Stockpiling; mixed lots follow the larger share', async () => {
        const none = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ strategy_type: null })], stickers: sticker(120) })
        expect(none.positions[0].intent).toBe('STOCKPILING')
        const mixed = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ total_shares: 100 }), stock({ total_shares: 200 })], stickers: sticker(120) })
        expect(mixed.positions[0].intent).toBe('STOCKPILING')
        const wheelMajority = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ total_shares: 200 }), stock({ total_shares: 100 })], stickers: sticker(120) })
        expect(wheelMajority.positions[0].intent).toBe('WHEEL')
      })
      it('a Wheel call is never marked failing', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot()], stickers: sticker(120) })
        expect(r.positions[0].flags.map((x: any) => x.key)).not.toContain('failing'); expect(r.positions[0].intent).toBe('WHEEL')
      })
      it('a Wheel call with a strike below your cost still warns that assignment locks in a loss', async () => {
        const r = await build({ open: [cc({ account_id: 5 })], snaps: [itmSnap()], holdings: [lot({ average_price: 80 })] })
        expect(r.positions[0].calledNote).toBe('if called away (a loss)'); expect(r.positions[0].flags.map((x: any) => x.key)).toContain('assignloss')
      })
    })
    it('with no holding on file the call is judged on its own, like a put', async () => {
      const r = await build({ open: [cc()], snaps: [itmSnap()], holdings: [lot({ ticker: 'OTHER' })] })
      expect(r.positions[0]).toMatchObject({ calledAway: false, coveredBasis: null })
      expect(r.positions[0].probProfit).toBeCloseTo(0.3, 10)
    })
    it('puts and spreads never look at holdings', async () => {
      const r = await build({ open: [put()], snaps: [snap()], holdings: [lot({ ticker: 'ABC' })] })
      expect(r.positions[0].calledAway).toBe(false)
    })
  })
  it('a query that fails becomes a warning, not a crash', async () => {
    const r = await build({ open: [put()], failOn: 'option_snapshots' })
    expect(r.warnings.join(' ')).toMatch(/nightly price snapshots could not be read/)
    expect(r.positions[0].priced).toBe(false)
  })
  it('no open trades is an empty, valid report', async () => {
    const r = await build({})
    expect(r.positions).toEqual([]); expect(r.summary).toMatchObject({ total: 0, priced: 0, avgProbProfit: null })
  })
  it('the stored volatility and delta agree with the calculation module', async () => {
    const g = legGreeks(true, 0.89, 63.2, 72, 31 / 365)!
    expect(g.absDelta).toBeCloseTo(0.196, 3)
  })
})

describe('iron condors', () => {
  const condor = (o: any = {}) => ({ id: 9, user_id: 1, ticker: 'xrt', strategy_type: 'IRON_CONDOR', strike_price: 89.5, strike_price_2: 91.5, strike_price_3: 81, strike_price_4: 79,
    premium: 0.75, premium_2: 0.44, premium_3: 0.97, premium_4: 0.58, quantity: 10, expiration_date: '2027-01-29', commission: 0, account_name: 'IB', ...o })
  it('four legs in two pairs; call or put comes from the strikes, whichever side is stored first', () => {
    const t = targetFromRow(condor())!
    expect(t.legs.map((l) => [l.role, l.isCall, l.strike])).toEqual([['short', true, 89.5], ['long', true, 91.5], ['short2', false, 81], ['long2', false, 79]])
    expect(t.legs[2].contract).toBe('O:XRT270129P00081000')
    const flipped = targetFromRow(condor({ strike_price: 81, strike_price_2: 79, strike_price_3: 89.5, strike_price_4: 91.5, premium: 0.97, premium_2: 0.58, premium_3: 0.75, premium_4: 0.44 }))!
    expect(flipped.legs.map((l) => l.isCall)).toEqual([false, false, true, true])
  })
  it('skips a condor with a missing leg, two pairs of the same kind, or flat strikes', () => {
    expect(targetFromRow(condor({ strike_price_4: null }))).toBeNull()
    expect(targetFromRow(condor({ premium_3: null }))).toBeNull()
    expect(targetFromRow(condor({ strike_price_3: 100, strike_price_4: 105 }))).toBeNull()
    expect(targetFromRow(condor({ strike_price_2: 89.5 }))).toBeNull()
  })
  it('the nightly list asks for all four contracts', async () => {
    const list = await listSnapshotTargets(fakeDb({ open: [condor()] }), TODAY)
    expect(list.positions[0].legs.map((l: any) => l.role)).toEqual(['short', 'long', 'short2', 'long2'])
  })
  const day = '2026-12-22'
  const bar = (c: number) => [{ d: day, c }]
  const post = () => ({ id: 9, stock: bar(85), short: bar(0.5), long: bar(0.2), short2: bar(0.6), long2: bar(0.3) })
  it('a posted day is stored with the second pair in its own columns', async () => {
    const db = fakeDb({ open: [condor()] })
    const out = await storeSnapshots(db, [post()], TODAY)
    expect(out).toMatchObject({ stored: 1, errors: 0 })
    const w = db.writes.find((x) => x.sql.includes('INSERT INTO option_snapshots (option_trade_id, snap_date, user_id, ticker, stock_close'))!
    expect(w.args.length).toBe(18)
    expect(w.args[12]).toBe(0.6); expect(w.args[13]).toBe(0.3)      // short2_close, long2_close
    expect(w.args[15]).toBeGreaterThan(0); expect(w.args[15]).toBeLessThan(1)   // short2_delta
  })
  it('a condor missing a leg\'s prices gets an error row, not numbers', async () => {
    const db = fakeDb({ open: [condor()] })
    const out = await storeSnapshots(db, [{ ...post(), long2: [] }], TODAY)
    expect(out.errors).toBe(1)
  })
  const condorSnap = (o: any = {}) => ({ option_trade_id: 9, snap_date: day, stock_close: 85, short_close: 0.5, long_close: 0.2, short_iv: 0.3, short_delta: 0.15, long_iv: 0.3, long_delta: 0.1,
    short2_close: 0.6, long2_close: 0.3, short2_iv: 0.3, short2_delta: 0.2, long2_iv: 0.3, long2_delta: 0.12, error: null, ...o })
  it('the report shows one row with both sides, the combined odds and the credit', async () => {
    const r = await buildOptionProbReport({ db: fakeDb({ open: [condor()], snaps: [condorSnap()] }), userId: 1, today: TODAY })
    const p = r.positions[0]
    expect(p).toMatchObject({ priced: true, kind: 'Iron condor', condor: true, spread: true, strikesText: 'put 81/79, call 89.5/91.5', contracts: 10 })
    expect(p.premium).toBe(0.7)
    expect(p.probProfit).toBeCloseTo(0.65, 10)
    expect(p.probProfit + p.probBetween + p.probMax).toBeCloseTo(1, 10)
    expect(p.maxProfit).toBe(700); expect(p.worstCase).toBe(-1300)
    expect(p.plNow).toBe(100)                                // (0.70 - ((0.5 - 0.2) + (0.6 - 0.3))) x 1000 = 100
  })
  it('"price now" re-works all four legs and flags a stock past a short strike', async () => {
    const r = await buildOptionProbReport({ db: fakeDb({ open: [condor()], snaps: [condorSnap()] }), userId: 1, today: TODAY, px: { 9: 95 } })
    const p = r.positions[0]
    expect(p.source).toBe('price-now'); expect(p.probProfit).toBeLessThan(0.65)
    expect(p.flags.map((f: any) => f.key)).toContain('itm')
  })
})
