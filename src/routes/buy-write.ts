import { Hono } from 'hono'
import { authMiddleware } from '../lib/auth'
import type { Bindings } from '../types'

export const routes = new Hono<{ Bindings: Bindings }>()

// ============================================================================
// BUY-WRITE: buy the shares and sell a covered call against them in one step.
// Both are recorded together or not at all (one D1 batch), using the same rows the separate
// "Add Stock Trade" and "Sell Covered Call" screens write.
// ============================================================================

const DATE = /^\d{4}-\d{2}-\d{2}$/

routes.post('/api/stocks/buy-write', authMiddleware, async (c) => {
  try {
    const userId = c.get('userId')
    const data: any = await c.req.json().catch(() => null)
    const { DB } = c.env
    if (!data) return c.json({ error: 'Invalid request' }, 400)

    const contracts = Number(data.quantity)
    const stockPrice = Number(data.stock_price)
    const strike = Number(data.strike_price)
    const premium = Number(data.premium)
    const stockCommission = data.stock_commission === undefined || data.stock_commission === null || data.stock_commission === '' ? 0 : Number(data.stock_commission)
    const optionCommission = data.option_commission === undefined || data.option_commission === null || data.option_commission === '' ? 0 : Number(data.option_commission)

    if (!data.company_id) return c.json({ error: 'Company is required' }, 400)
    if (!data.account_id) return c.json({ error: 'Account is required' }, 400)
    if (!Number.isInteger(contracts) || contracts < 1) return c.json({ error: 'Contracts must be a whole number of at least 1' }, 400)
    if (!(stockPrice > 0)) return c.json({ error: 'Stock price must be more than zero' }, 400)
    if (!(strike > 0)) return c.json({ error: 'Strike price must be more than zero' }, 400)
    if (!(premium > 0)) return c.json({ error: 'Premium must be more than zero' }, 400)
    if (!Number.isFinite(stockCommission) || stockCommission < 0 || !Number.isFinite(optionCommission) || optionCommission < 0) {
      return c.json({ error: 'Commission must be zero or more' }, 400)
    }
    if (!DATE.test(String(data.trade_date || '')) || !DATE.test(String(data.expiration_date || ''))) {
      return c.json({ error: 'Trade date and expiration date are required' }, 400)
    }
    if (String(data.expiration_date) < String(data.trade_date)) {
      return c.json({ error: 'The call cannot expire before the trade date' }, 400)
    }

    const company = await DB.prepare(`SELECT id, ticker FROM companies WHERE id = ? AND user_id = ?`).bind(data.company_id, userId).first() as any
    if (!company) return c.json({ error: 'Company not found' }, 404)
    const account = await DB.prepare(`SELECT id, account_type FROM accounts WHERE id = ? AND user_id = ?`).bind(data.account_id, userId).first() as any
    if (!account) return c.json({ error: 'Account not found' }, 404)

    const shares = contracts * 100
    const note = data.notes ? `Buy-write. ${String(data.notes)}` : 'Buy-write'
    const holding = await DB.prepare(`
      SELECT id, total_shares, average_price FROM stock_holdings
      WHERE user_id = ? AND ticker = ? AND account_id = ? AND is_open = 1
    `).bind(userId, company.ticker, account.id).first() as any

    const stmts: any[] = []
    if (holding) {
      // Add to the open position: weighted average price, same as a plain stock BUY
      const newShares = Number(holding.total_shares) + shares
      const newAvg = (Number(holding.total_shares) * Number(holding.average_price) + shares * stockPrice) / newShares
      stmts.push(DB.prepare(`UPDATE stock_holdings SET total_shares = ?, average_price = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
        .bind(newShares, newAvg, holding.id))
    } else {
      stmts.push(DB.prepare(`
        INSERT INTO stock_holdings (user_id, company_id, ticker, account_id, total_shares, average_price, is_open, opened_date, strategy_type)
        VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'WHEEL')
      `).bind(userId, company.id, company.ticker, account.id, shares, stockPrice, data.trade_date))
    }
    stmts.push(DB.prepare(`
      INSERT INTO stock_transactions (user_id, holding_id, transaction_type, shares, price_per_share, transaction_date, commission, notes)
      SELECT ?, id, 'BUY', ?, ?, ?, ?, ? FROM stock_holdings WHERE user_id = ? AND ticker = ? AND account_id = ? AND is_open = 1
    `).bind(userId, shares, stockPrice, data.trade_date, stockCommission, note, userId, company.ticker, account.id))
    stmts.push(DB.prepare(`
      INSERT INTO option_trades (
        user_id, company_id, ticker, strategy_type, strike_price, premium, quantity,
        expiration_date, account_type, account_id, trade_date, is_open, commission, notes
      ) VALUES (?, ?, ?, 'COVERED_CALL', ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).bind(userId, company.id, company.ticker, strike, premium, contracts, data.expiration_date, account.account_type, account.id, data.trade_date, optionCommission, note))

    const results = await DB.batch(stmts)
    const txRes = results[1]
    const optRes = results[2]
    const holdingRow = await DB.prepare(`
      SELECT id FROM stock_holdings WHERE user_id = ? AND ticker = ? AND account_id = ? AND is_open = 1
    `).bind(userId, company.ticker, account.id).first() as any

    return c.json({
      holding_id: holdingRow ? holdingRow.id : null,
      transaction_id: txRes.meta.last_row_id,
      option_trade_id: optRes.meta.last_row_id,
      message: 'Buy-write recorded successfully'
    }, 201)
  } catch (error) {
    console.error('Buy-write error:', error)
    return c.json({ error: 'Failed to record buy-write' }, 500)
  }
})
