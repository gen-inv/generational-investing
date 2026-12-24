import { Hono } from 'hono'
import { authMiddleware } from '../lib/auth'
import { safeEqual } from '../lib/refresh-company-data'
import { buildOptionProbReport, listSnapshotTargets, storeSnapshots, parsePx } from '../lib/option-prob-report'
import type { Bindings } from '../types'

export const routes = new Hono<{ Bindings: Bindings }>()

// ============================================================================
// OPTIONS PROBABILITY: chance each open short option / credit spread finishes profitable, and what that is worth
// ============================================================================

const todayUtc = () => new Date().toISOString().slice(0, 10)

// The nightly GitHub Action ("Price open options") uses the same Bearer secret as the other cron routes.
const cronAuth = (c: any): boolean => {
  const given = (c.req.header('Authorization') || '').replace(/^Bearer\s+/i, '')
  return !!(c.env as any).COMPANY_REFRESH_SECRET && safeEqual(given, (c.env as any).COMPANY_REFRESH_SECRET)
}

// what to price tonight: every open trade this report covers, with the Massive contract ticker of each leg
routes.get('/api/cron/option-snapshots/positions', async (c) => {
  if (!cronAuth(c)) return c.json({ error: 'Unauthorized' }, 401)
  return c.json(await listSnapshotTargets((c.env as any).DB, todayUtc()))
})

// the Action posts raw daily closes; the site works out volatility and delta and saves one row per trade per day
routes.post('/api/cron/option-snapshots', async (c) => {
  if (!cronAuth(c)) return c.json({ error: 'Unauthorized' }, 401)
  let body: any
  try { body = await c.req.json() } catch (e) { return c.json({ error: 'Invalid JSON' }, 400) }
  return c.json(await storeSnapshots((c.env as any).DB, Array.isArray(body && body.items) ? body.items : [], todayUtc()))
})

// ?px=12:64.88,15:101.2 re-works those trades with the stock at that price (the "price now" boxes); nothing is saved
routes.get('/api/reports/options-probability', authMiddleware, async (c) => {
  const userId = c.get('userId')
  try {
    return c.json(await buildOptionProbReport({ db: c.env.DB, researchDb: (c.env as any).RESEARCH_DB || null, userId, today: todayUtc(), px: parsePx(c.req.query('px')) }))
  } catch (error: any) {
    console.error('Options probability report failed:', error)
    return c.json({ error: 'Failed to build the options probability report', details: error && error.message }, 500)
  }
})
