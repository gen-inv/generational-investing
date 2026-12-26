import { Hono } from 'hono'
import { annotateNotes, pruneCandidates } from './lib/notes-retention'
import { researchAccessMiddleware, safeEqual, isValidTicker, MAX_USER_NOTES } from './lib/research-auth'

// Auto-prune after every ingest. Leave false until you have reviewed a few 'Prune old notes' previews on the site.
const AUTO_PRUNE = false

type Bindings = {
  RESEARCH_DB: D1Database
  RESEARCH_INGEST_TOKEN: string
  JWT_SECRET?: string
}

const researchApp = new Hono<{ Bindings: Bindings }>()

// --- Auth: separate, static bearer token for the SER8 research machine ---
// NOT the same as the main site's user-login JWT auth (authMiddleware in index.tsx).
async function researchAuthMiddleware(c: any, next: any) {
  const authHeader = c.req.header('Authorization')
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: 'Unauthorized' }, 401)
  }
  const token = authHeader.substring(7)
  if (!c.env.RESEARCH_INGEST_TOKEN || !safeEqual(token, c.env.RESEARCH_INGEST_TOKEN)) {
    return c.json({ error: 'Invalid token' }, 401)
  }
  await next()
}

// --- Helper: find or create a company by ticker symbol, return its id ---
async function getOrCreateCompanyId(db: D1Database, ticker: string, companyName?: string, sector?: string, industry?: string): Promise<number> {
  const symbol = ticker.toUpperCase()
  const existing = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()
  if (existing) {
    await db.prepare(`
      UPDATE companies SET name = COALESCE(?, name), sector = COALESCE(?, sector),
        industry = COALESCE(?, industry), last_updated = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(companyName || null, sector || null, industry || null, existing.id).run()
    return existing.id as number
  }
  const result = await db.prepare(`
    INSERT INTO companies (symbol, name, sector, industry) VALUES (?, ?, ?, ?)
  `).bind(symbol, companyName || null, sector || null, industry || null).run()
  return result.meta.last_row_id as number
}

// --- Retention helper: returns the notes it deleted (or would delete when dryRun) ---
async function pruneCompanyNotes(db: D1Database, companyId: number, dryRun: boolean) {
  const rows = await db.prepare('SELECT id, doc_type, filing_date, created_at FROM research_notes WHERE company_id = ?').bind(companyId).all()
  const all = rows.results as any[]
  const ids = pruneCandidates(all)
  const idSet = new Set(ids)
  const doomed = all.filter(r => idSet.has(r.id))
  if (!dryRun) {
    for (let i = 0; i < ids.length; i += 50) {
      const chunk = ids.slice(i, i + 50)
      await db.prepare('DELETE FROM research_notes WHERE company_id = ? AND id IN (' + chunk.map(() => '?').join(',') + ')').bind(companyId, ...chunk).run()
    }
  }
  return doomed
}
// --- POST /api/research/ingest ---
// Phase 1: core singleton data per ticker (Quick-5, Valuation, Scoresheet, Anti-Fragile, FGR).
// Phase 2 (later): inversions, events, guru_holdings, peer_comparisons, research_notes.
researchApp.post('/ingest', researchAuthMiddleware, async (c) => {
  const body = await c.req.json()
  if (!body.ticker) {
    return c.json({ error: 'ticker is required' }, 400)
  }
  const db = c.env.RESEARCH_DB
  const warnings: string[] = []

  try {
    const companyId = await getOrCreateCompanyId(db, body.ticker, body.company_name, body.sector, body.industry)

    // --- Quick-5 ---
    if (body.quick_five) {
      const q = body.quick_five
      const existing = await db.prepare('SELECT id FROM quick_five_results WHERE company_id = ?').bind(companyId).first()
      const params = [
        q.status, q.disqualification_reason || null, q.debt_fcf_years ?? null, q.debt_fcf_status || null,
        q.roic_avg ?? null, q.roic_slope ?? null, q.fcf_pct_earnings ?? null,
        q.china_hq ? 1 : 0, q.possible_bank ? 1 : 0,
        q.understand_easily_notes || null, q.understand_destroyers_notes || null,
        q.overall_pass ? 1 : 0,
      ]
      if (existing) {
        await db.prepare(`
          UPDATE quick_five_results SET status=?, disqualification_reason=?, debt_fcf_years=?, debt_fcf_status=?,
            roic_avg=?, roic_slope=?, fcf_pct_earnings=?, china_hq=?, possible_bank=?,
            understand_easily_notes=?, understand_destroyers_notes=?, overall_pass=?, assessed_date=CURRENT_TIMESTAMP
          WHERE company_id=?
        `).bind(...params, companyId).run()
      } else {
        await db.prepare(`
          INSERT INTO quick_five_results (company_id, status, disqualification_reason, debt_fcf_years, debt_fcf_status,
            roic_avg, roic_slope, fcf_pct_earnings, china_hq, possible_bank,
            understand_easily_notes, understand_destroyers_notes, overall_pass)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(companyId, ...params).run()
      }
    }

    // --- Quick-5 override (append-only log, not upserted) ---
    if (body.quick_five_override) {
      const o = body.quick_five_override
      await db.prepare(`
        INSERT INTO quick_five_overrides (company_id, reason, original_disqualification_reason)
        VALUES (?, ?, ?)
      `).bind(companyId, o.reason, o.original_disqualification_reason || null).run()
    }

    // --- Valuation ---
    if (body.valuation) {
      const v = body.valuation
      const existing = await db.prepare('SELECT id FROM valuations WHERE company_id = ?').bind(companyId).first()
      const params = [
        v.growth_classification || null, v.fgr_used ?? null, v.owner_earnings_price ?? null,
        v.dfe_sticker ?? null, v.dfe_buy_price ?? null, v.payback_time_price ?? null, v.avg_fcf_ratio ?? null,
        v.weight_dfe ?? null, v.weight_owner_earnings ?? null, v.weight_payback ?? null,
        v.blended_sticker ?? null, v.blended_buy_price ?? null, v.rop_wheel_ceiling ?? null,
        v.current_price ?? null, v.on_sale ? 1 : 0, v.exit_pe_used ?? null,
        v.exit_pe_override_applied ? 1 : 0, v.exit_pe_override_justification || null, v.notes || null,
      ]
      if (existing) {
        await db.prepare(`
          UPDATE valuations SET growth_classification=?, fgr_used=?, owner_earnings_price=?, dfe_sticker=?,
            dfe_buy_price=?, payback_time_price=?, avg_fcf_ratio=?, weight_dfe=?, weight_owner_earnings=?,
            weight_payback=?, blended_sticker=?, blended_buy_price=?, rop_wheel_ceiling=?, current_price=?,
            on_sale=?, exit_pe_used=?, exit_pe_override_applied=?, exit_pe_override_justification=?, notes=?,
            valuation_date=CURRENT_TIMESTAMP
          WHERE company_id=?
        `).bind(...params, companyId).run()
      } else {
        await db.prepare(`
          INSERT INTO valuations (company_id, growth_classification, fgr_used, owner_earnings_price, dfe_sticker,
            dfe_buy_price, payback_time_price, avg_fcf_ratio, weight_dfe, weight_owner_earnings, weight_payback,
            blended_sticker, blended_buy_price, rop_wheel_ceiling, current_price, on_sale, exit_pe_used,
            exit_pe_override_applied, exit_pe_override_justification, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(companyId, ...params).run()
      }
    }

    // --- Scoresheet ---
    if (body.scoresheet) {
      const s = body.scoresheet
      const existing = await db.prepare('SELECT id FROM scoresheet WHERE company_id = ?').bind(companyId).first()
      const params = [
        s.understanding_score ?? null, s.moat_score ?? null, s.management_score ?? null, s.options_liquidity_score ?? null,
        s.total_pct ?? null, s.grade || null, s.fit_rating ?? null, s.confidence_company ?? null, s.confidence_industry ?? null,
        s.values_alignment ?? null, s.moat_strength ?? null, s.moat_type ?? null, s.pricing_power ?? null,
        s.ceo_candor ?? null, s.insider_activity ?? null, s.fcf_deployment ?? null, s.buyback_timing ?? null,
        s.big_four_score ?? null, s.conservative_financing_score ?? null, s.roic_score ?? null,
        s.guru_activity_score ?? null, s.capital_intensity_score ?? null,
      ]
      if (existing) {
        await db.prepare(`
          UPDATE scoresheet SET understanding_score=?, moat_score=?, management_score=?, options_liquidity_score=?,
            total_pct=?, grade=?, fit_rating=?, confidence_company=?, confidence_industry=?, values_alignment=?,
            moat_strength=?, moat_type=?, pricing_power=?, ceo_candor=?, insider_activity=?, fcf_deployment=?,
            buyback_timing=?, big_four_score=?, conservative_financing_score=?, roic_score=?, guru_activity_score=?,
            capital_intensity_score=?, assessment_date=CURRENT_TIMESTAMP
          WHERE company_id=?
        `).bind(...params, companyId).run()
      } else {
        await db.prepare(`
          INSERT INTO scoresheet (company_id, understanding_score, moat_score, management_score, options_liquidity_score,
            total_pct, grade, fit_rating, confidence_company, confidence_industry, values_alignment, moat_strength,
            moat_type, pricing_power, ceo_candor, insider_activity, fcf_deployment, buyback_timing, big_four_score,
            conservative_financing_score, roic_score, guru_activity_score, capital_intensity_score)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(companyId, ...params).run()
      }
    }

    // --- Anti-Fragile ---
    if (body.anti_fragile) {
      const a = body.anti_fragile
      const existing = await db.prepare('SELECT id FROM anti_fragile_scores WHERE company_id = ?').bind(companyId).first()
      const params = [
        a.roic_score ?? null, a.fgr_score ?? null, a.net_debt_fcf_score ?? null, a.inflation_resilience_score ?? null,
        a.recession_resilience_score ?? null, a.purchase_frequency_score ?? null, a.discretionary_essential_score ?? null,
        a.geopolitical_risk_score ?? null, a.total_score ?? null,
      ]
      if (existing) {
        await db.prepare(`
          UPDATE anti_fragile_scores SET roic_score=?, fgr_score=?, net_debt_fcf_score=?, inflation_resilience_score=?,
            recession_resilience_score=?, purchase_frequency_score=?, discretionary_essential_score=?,
            geopolitical_risk_score=?, total_score=?, assessment_date=CURRENT_TIMESTAMP
          WHERE company_id=?
        `).bind(...params, companyId).run()
      } else {
        await db.prepare(`
          INSERT INTO anti_fragile_scores (company_id, roic_score, fgr_score, net_debt_fcf_score,
            inflation_resilience_score, recession_resilience_score, purchase_frequency_score,
            discretionary_essential_score, geopolitical_risk_score, total_score)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(companyId, ...params).run()
      }
    }

    // --- FGR Triangulation ---
    if (body.fgr_triangulation) {
      const f = body.fgr_triangulation
      const existing = await db.prepare('SELECT id FROM fgr_triangulation WHERE company_id = ?').bind(companyId).first()
      const params = [
        f.historical_cagr ?? null, f.management_guidance ?? null, f.segment_reasoning ?? null, f.blended_fgr,
        f.weighting_rationale || null, f.analyst_commentary ?? null, f.analyst_sources || null,
        f.gap_pct_points ?? null, f.reconciliation_notes || null,
      ]
      if (existing) {
        await db.prepare(`
          UPDATE fgr_triangulation SET historical_cagr=?, management_guidance=?, segment_reasoning=?, blended_fgr=?,
            weighting_rationale=?, analyst_commentary=?, analyst_sources=?, gap_pct_points=?, reconciliation_notes=?,
            assessed_date=CURRENT_TIMESTAMP
          WHERE company_id=?
        `).bind(...params, companyId).run()
      } else {
        await db.prepare(`
          INSERT INTO fgr_triangulation (company_id, historical_cagr, management_guidance, segment_reasoning,
            blended_fgr, weighting_rationale, analyst_commentary, analyst_sources, gap_pct_points, reconciliation_notes)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(companyId, ...params).run()
      }
    }

    // --- Inversions: fully replaced each pass (delete existing, insert fresh set) ---
    if (body.inversions && Array.isArray(body.inversions)) {
      await db.prepare('DELETE FROM inversions WHERE company_id = ?').bind(companyId).run()
      for (const inv of body.inversions) {
        await db.prepare(`
          INSERT INTO inversions (company_id, category, reason_to_own, bear_case, rebuttal, rebuttal_strength)
          VALUES (?, ?, ?, ?, ?, ?)
        `).bind(companyId, inv.category, inv.reason_to_own, inv.bear_case, inv.rebuttal, inv.rebuttal_strength || null).run()
      }
    }

    // --- Events: matched by company_id + description, preserves joint_determination if already set ---
    if (body.events && Array.isArray(body.events)) {
      for (const ev of body.events) {
        if (!ev.event_key) {
          warnings.push(`Event "${ev.description?.slice(0, 60)}..." has no event_key -- skipped. Every event needs a stable key for tracking.`)
          continue
        }
        const existing = await db.prepare(
          'SELECT id, joint_determination FROM events WHERE company_id = ? AND event_key = ?'
        ).bind(companyId, ev.event_key).first()

        let eventId: number
        if (existing) {
          await db.prepare(`
            UPDATE events SET description=?, price_impact_pct=?, management_acknowledged=?, management_response=?,
              agent_recoverable_assessment=?, status=?, source_urls=?
            WHERE id=?
          `).bind(
            ev.description, ev.price_impact_pct ?? null, ev.management_acknowledged ? 1 : 0, ev.management_response || null,
            ev.agent_recoverable_assessment || null, ev.status || 'open', ev.source_urls || null, existing.id
          ).run()
          // joint_determination intentionally untouched here -- Rob-only, never auto-overwritten
          eventId = existing.id as number
        } else {
          const result = await db.prepare(`
            INSERT INTO events (company_id, event_key, description, price_impact_pct, management_acknowledged,
              management_response, agent_recoverable_assessment, status, source_urls)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).bind(
            companyId, ev.event_key, ev.description, ev.price_impact_pct ?? null, ev.management_acknowledged ? 1 : 0,
            ev.management_response || null, ev.agent_recoverable_assessment || null, ev.status || 'open',
            ev.source_urls || null
          ).run()
          eventId = result.meta.last_row_id as number
        }

        // Always append a snapshot to event_history, including the CURRENT joint_determination
        // (carried forward from the existing row, not from the incoming payload -- this is
        // Rob's own call and must survive every automated update untouched)
        const currentJointDetermination = existing?.joint_determination || null
        await db.prepare(`
          INSERT INTO event_history (company_id, event_key, description, price_impact_pct,
            management_acknowledged, management_response, agent_recoverable_assessment,
            joint_determination, status, source_urls)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          companyId, ev.event_key, ev.description, ev.price_impact_pct ?? null,
          ev.management_acknowledged ? 1 : 0, ev.management_response || null,
          ev.agent_recoverable_assessment || null, currentJointDetermination,
          ev.status || 'open', ev.source_urls || null
        ).run()
      }
    }

    // --- Guru holdings: fully replaced each pass (delete existing, insert fresh set) ---
    if (body.guru_holdings && Array.isArray(body.guru_holdings)) {
      await db.prepare('DELETE FROM guru_holdings WHERE company_id = ?').bind(companyId).run()
      for (const g of body.guru_holdings) {
        await db.prepare(`
          INSERT INTO guru_holdings (company_id, guru_name, filing_date, shares, value, implied_price,
            pct_of_portfolio, activity)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          companyId, g.guru_name, g.filing_date || null, g.shares ?? null, g.value ?? null,
          g.implied_price ?? null, g.pct_of_portfolio ?? null, g.activity || null
        ).run()
      }
    }

    // --- Peer comparisons: fully replaced each pass (delete existing, insert fresh set) ---
    if (body.peer_comparisons && Array.isArray(body.peer_comparisons)) {
      await db.prepare('DELETE FROM peer_comparisons WHERE company_id = ?').bind(companyId).run()
      for (const p of body.peer_comparisons) {
        await db.prepare(`
          INSERT INTO peer_comparisons (company_id, peer_ticker, fiscal_year, revenue, operating_income,
            operating_margin, avg_fcf_3yr, net_debt_to_fcf_3yr, avg_roic_5yr, employees, revenue_per_employee, data_gaps)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          companyId, p.peer_ticker, p.fiscal_year || null, p.revenue ?? null, p.operating_income ?? null,
          p.operating_margin ?? null, p.avg_fcf_3yr ?? null, p.net_debt_to_fcf_3yr ?? null,
          p.avg_roic_5yr ?? null, p.employees ?? null, p.revenue_per_employee ?? null,
          p.data_gaps ? JSON.stringify(p.data_gaps) : null
        ).run()
      }
    }

    // --- Research notes: upsert on (company_id, doc_type, filing_date), explicit FTS sync ---
    // (D1's remote API can't run trigger-based sync -- see migrations_research/0002 comment)
    if (body.research_notes && Array.isArray(body.research_notes)) {
      for (const n of body.research_notes) {
        const existing = await db.prepare(
          'SELECT id FROM research_notes WHERE company_id = ? AND doc_type = ? AND filing_date = ?'
        ).bind(companyId, n.doc_type, n.filing_date || '').first()

        let noteId: number
        if (existing) {
          await db.prepare(`
            UPDATE research_notes SET source_url=?, content=?, abstract=?, updated_at=CURRENT_TIMESTAMP
            WHERE id=?
          `).bind(n.source_url || null, n.content, n.abstract || null, existing.id).run()
          noteId = existing.id as number
        } else {
          const result = await db.prepare(`
            INSERT INTO research_notes (company_id, doc_type, filing_date, source_url, content, abstract)
            VALUES (?, ?, ?, ?, ?, ?)
          `).bind(companyId, n.doc_type, n.filing_date || '', n.source_url || null, n.content, n.abstract || null).run()
          noteId = result.meta.last_row_id as number
        }

      }
    }
    
    if (AUTO_PRUNE && body.research_notes && Array.isArray(body.research_notes)) {
      try { await pruneCompanyNotes(db, companyId, false) } catch (e) { console.error('auto-prune failed:', e) }
    }

    return c.json({ success: true, ticker: body.ticker.toUpperCase(), company_id: companyId, ...(warnings.length ? { warnings } : {}) })
  } catch (err: any) {
    console.error('Research ingest error:', err)
    return c.json({ error: 'Internal error during ingest', detail: String(err) }, 500)
  }
})

// --- GET /api/research/findings — list everything, for a dashboard/table view ---
researchApp.get('/findings', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const results = await db.prepare(`
    SELECT c.symbol, c.name, c.sector, c.industry, c.last_updated as last_researched_date,
           qf.status as quick_five_status, qf.overall_pass,
           v.blended_buy_price, v.blended_sticker, v.current_price, v.on_sale,
           s.total_pct as scoresheet_pct, s.grade as scoresheet_grade,
           af.total_score as anti_fragile_total
    FROM companies c
    LEFT JOIN quick_five_results qf ON qf.company_id = c.id
    LEFT JOIN valuations v ON v.company_id = c.id
    LEFT JOIN scoresheet s ON s.company_id = c.id
    LEFT JOIN anti_fragile_scores af ON af.company_id = c.id
    ORDER BY c.symbol ASC
  `).all()
  return c.json({ findings: results.results })
})

// --- GET /queue — login or ingest token required; lists what's currently pending/in_progress ---
researchApp.get('/queue', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
    const results = await db.prepare(`
    SELECT id, ticker, update_type, user_notes, status, attempts, requested_at, claimed_at,
           awaiting_reply_kind, awaiting_reply_question, awaiting_reply_response, awaiting_reply_sent_at
    FROM pending_research
    WHERE status IN ('pending', 'in_progress', 'failed', 'awaiting_reply')
    ORDER BY requested_at ASC
  `).all()
  // A pending Run-next press (if any) so the page can show it. The table arrives with migration 0015; before that, no request.
  let run_request: any = null
  try {
    run_request = await db.prepare(`
      SELECT expires_at FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1
    `).first()
  } catch (e) {
    run_request = null
  }
  return c.json({ queue: results.results, run_request })
})


// --- GET /queue/next — SER8-only, atomically claims the oldest pending ticker ---
researchApp.get('/queue/next', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  // One research run at a time. A run is current from the moment it is claimed until it is complete,
  // INCLUDING while it waits for Rob's answer (awaiting_reply). Nothing new is handed out meanwhile.
  const current: any = await db.prepare(`
    SELECT id, ticker, status FROM pending_research
    WHERE status IN ('in_progress', 'awaiting_reply')
    ORDER BY CASE status WHEN 'awaiting_reply' THEN 0 ELSE 1 END, requested_at ASC
    LIMIT 1
  `).first()
  if (current) {
    return c.json({ ticker: null, blocked: true, message: `${current.ticker} is ${current.status}; one run at a time, so nothing new is handed out.` })
  }

  // A run whose question Rob has answered resumes before any other pending run; otherwise oldest first.
  const next = await db.prepare(`
    SELECT id, ticker, update_type, user_notes, attempts,
           awaiting_reply_kind, awaiting_reply_question, awaiting_reply_response
    FROM pending_research
    WHERE status = 'pending'
    ORDER BY CASE WHEN awaiting_reply_response IS NOT NULL AND awaiting_reply_response <> '' THEN 0 ELSE 1 END, requested_at ASC
    LIMIT 1
  `).first()

  if (!next) {
    return c.json({ ticker: null, message: 'No pending research requests.' })
  }

  const claim = await db.prepare(`
    UPDATE pending_research SET status = 'in_progress', claimed_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending'
  `).bind(next.id).run()

  if (claim.meta.changes === 0) {
    return c.json({ ticker: null, message: 'Next item was claimed by another process just now -- try again.' })
  }

  return c.json({
    pending_id: next.id, ticker: next.ticker, update_type: next.update_type,
    user_notes: next.user_notes, attempts: next.attempts,
    awaiting_reply_kind: next.awaiting_reply_kind,
    awaiting_reply_question: next.awaiting_reply_question,
    awaiting_reply_response: next.awaiting_reply_response
  })
})

// --- POST /update/:ticker -- enqueues a re-research request for an existing ticker.
// Needs a site login (the website) or the SER8 ingest token. Locked down 2026-10-20: it used to be
// public, which let anyone queue research text for the research agent to read. ---
researchApp.post('/update/:ticker', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const symbol = c.req.param('ticker').toUpperCase()
  if (!isValidTicker(symbol)) {
    return c.json({ error: 'Invalid ticker symbol' }, 400)
  }
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object') {
    return c.json({ error: 'Request body must be JSON' }, 400)
  }

  const validTypes = ['quarterly', 'annual', 'info']
  if (!validTypes.includes(body.update_type)) {
    return c.json({ error: `update_type must be one of: ${validTypes.join(', ')}` }, 400)
  }
  if (body.update_type === 'info' && !body.user_notes) {
    return c.json({ error: 'user_notes is required for an info update' }, 400)
  }
  if (body.user_notes != null && (typeof body.user_notes !== 'string' || body.user_notes.length > MAX_USER_NOTES)) {
    return c.json({ error: `user_notes must be text of at most ${MAX_USER_NOTES} characters` }, 400)
  }

  // 'annual' means "full research run regardless of what exists" -- so a ticker with
  // zero prior research is a perfectly valid target (e.g. something added to the roster
  // before this feature existed). Only quarterly/info genuinely require prior research
  // to refine, so only they need this check.
  if (body.update_type !== 'annual') {
    const company = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()
    if (!company) {
      return c.json({ error: 'No existing research found for this ticker -- use Annual Update for a first-time research run' }, 404)
    }
  }

  // Duplicate guard (2026-12-26): a run that is waiting for Rob's answer is still an active request.
  const alreadyQueued = await db.prepare(
    "SELECT id, status FROM pending_research WHERE ticker = ? AND status IN ('pending', 'in_progress', 'awaiting_reply')"
  ).bind(symbol).first() as any
  if (alreadyQueued) {
    return c.json({ error: `${symbol} already has an active research request (status: ${alreadyQueued.status === 'awaiting_reply' ? 'waiting for your reply' : 'pending/in_progress'})` }, 409)
  }

  const result = await db.prepare(`
    INSERT INTO pending_research (ticker, update_type, user_notes)
    VALUES (?, ?, ?)
  `).bind(symbol, body.update_type, body.user_notes || null).run()

  return c.json({ success: true, ticker: symbol, update_type: body.update_type, pending_id: result.meta.last_row_id }, 201)
})


// --- POST /queue/:id/report-failure — SER8-only, records a failed run and decides
// whether to auto-retry (reset to pending) or give up (mark failed) ---
const MAX_ATTEMPTS = 3

researchApp.post('/queue/:id/report-failure', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')

  const row = await db.prepare('SELECT id, ticker, status, attempts FROM pending_research WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'Queue entry not found' }, 404)
  }
  if (row.status === 'failed') {
    // Already terminal -- don't keep incrementing attempts past the cap if this
    // gets called again (e.g. accidentally, or by a future bug). Report the existing
    // state rather than mutating it further.
    return c.json({
      ticker: row.ticker, attempts: row.attempts, max_attempts: MAX_ATTEMPTS,
      status: 'failed', will_retry: false, note: 'Already marked failed -- no change made.',
    })
  }
  if (row.status === 'completed' || row.status === 'disqualified') {
    // The run actually succeeded and already pushed real results (e.g. a subagent
    // delivery hang AFTER the real work finished and was pushed -- found via SFM/ACN,
    // 2026-08-21) before the orchestrator's own subprocess got killed for exceeding
    // its timeout. Don't overwrite a genuinely successful outcome with a failure.
    return c.json({
      ticker: row.ticker, attempts: row.attempts, max_attempts: MAX_ATTEMPTS,
      status: row.status, will_retry: false,
      note: `Already ${row.status} -- the research actually completed successfully before this report arrived. No change made.`,
    })
  }

    const body = await c.req.json().catch(() => ({}))
  if (body.infrastructure === true) {
    // Doesn't count against the retry cap -- a pure infrastructure failure (network,
    // provider auth, billing) reflects nothing wrong with the research itself. Reset
    // to pending unconditionally, attempts unchanged. Added 2026-09-15 after NFLX hit
    // a genuine multi-provider outage and burned a real attempt for something that
    // had nothing to do with the research work.
    await db.prepare(`
      UPDATE pending_research SET status = 'pending', claimed_at = NULL WHERE id = ?
    `).bind(id).run()
    return c.json({
      ticker: row.ticker, attempts: row.attempts, max_attempts: MAX_ATTEMPTS,
      status: 'pending', will_retry: true, infrastructure: true,
    })
  }

  const newAttempts = (row.attempts as number) + 1
  const willRetry = newAttempts < MAX_ATTEMPTS;

  await db.prepare(`
    UPDATE pending_research
    SET attempts = ?, status = ?, claimed_at = ${willRetry ? 'NULL' : 'claimed_at'}
    WHERE id = ?
  `).bind(newAttempts, willRetry ? 'pending' : 'failed', id).run()

  return c.json({
    ticker: row.ticker,
    attempts: newAttempts,
    max_attempts: MAX_ATTEMPTS,
    status: willRetry ? 'pending' : 'failed',
    will_retry: willRetry,
  })
})

// --- POST /queue/:id/mark-complete — SER8-only. Kendry calls this explicitly at
// genuine completion (full funnel finished + pushed, or a disqualification accepted
// with no override pending) -- NOT inferred from a process exit code, since a clean
// exit can also mean "paused, waiting on Rob" (see AGENTS.md unattended-run rules),
// which must stay in_progress, not get closed out as done. ---
researchApp.post('/queue/:id/mark-complete', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')
  const body = await c.req.json().catch(() => ({}))
  const finalStatus = body.status === 'disqualified' ? 'disqualified' : 'completed'

  const row = await db.prepare('SELECT id, ticker, status FROM pending_research WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'Queue entry not found' }, 404)
  }
  if (row.status !== 'pending' && row.status !== 'in_progress') {
    return c.json({
      ticker: row.ticker, status: row.status,
      note: `Already ${row.status} -- no change made.`,
    })
  }

  await db.prepare(`
    UPDATE pending_research SET status = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?
  `).bind(finalStatus, id).run()

  return c.json({ success: true, ticker: row.ticker, status: finalStatus })
})

// --- POST /queue/:id/retry — resets a queue entry to pending with a fresh attempt
// budget. Needs a site login or the ingest token (locked down 2026-10-20). ---
researchApp.post('/queue/:id/retry', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')

  const row = await db.prepare('SELECT id, ticker FROM pending_research WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'Queue entry not found' }, 404)
  }

  // Only one active request per ticker: retrying a cancelled or failed row while another is active would collide.
  const otherActive = await db.prepare(
    "SELECT id, status FROM pending_research WHERE ticker = ? AND id != ? AND status IN ('pending', 'in_progress', 'awaiting_reply')"
  ).bind(row.ticker, id).first() as any
  if (otherActive) {
    return c.json({ error: `${row.ticker} already has an active research request (id ${otherActive.id}, ${otherActive.status}); cancel that one first` }, 409)
  }

  await db.prepare(`
    UPDATE pending_research SET status = 'pending', attempts = 0, claimed_at = NULL
    WHERE id = ?
  `).bind(id).run()

  return c.json({ success: true, ticker: row.ticker, status: 'pending' })
})

// --- POST /queue/:id/cancel — marks a queue entry cancelled. Needs a site login or the ingest token (locked down 2026-10-20). ---
researchApp.post('/queue/:id/cancel', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')

  const row = await db.prepare('SELECT id, ticker FROM pending_research WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'Queue entry not found' }, 404)
  }

  await db.prepare(`UPDATE pending_research SET status = 'cancelled' WHERE id = ?`).bind(id).run()

  return c.json({ success: true, ticker: row.ticker, status: 'cancelled' })
})

// --- POST /queue/:id/move-up and /move-down: reorder a PENDING run. Needs a site login or the ingest token. ---
// The queue is handed out oldest requested_at first, so moving a run means handing the existing timestamps back out in the new order.
// Equal timestamps (several runs added in the same second) are nudged apart by one second so the order is always strict.
// Runs that already hold Rob's answer resume before everything else and cannot be moved; running and waiting runs are never touched.
async function moveQueueRow(c: any, direction: 'up' | 'down') {
  const db = c.env.RESEARCH_DB
  const id = Number(c.req.param('id'))
  const rows = ((await db.prepare(`
    SELECT id, ticker, requested_at FROM pending_research
    WHERE status = 'pending' AND (awaiting_reply_response IS NULL OR awaiting_reply_response = '')
    ORDER BY requested_at ASC, id ASC
  `).all()).results || []) as any[]
  const i = rows.findIndex((r) => Number(r.id) === id)
  if (i < 0) {
    return c.json({ error: 'Only a pending run without a recorded answer can be moved' }, 409)
  }
  const j = direction === 'up' ? i - 1 : i + 1
  if (j < 0 || j >= rows.length) {
    return c.json({ success: true, moved: false, ticker: rows[i].ticker, position: i + 1 })
  }
  const order = rows.slice()
  const held = order[i]
  order[i] = order[j]
  order[j] = held

  const parse = (s: any) => Date.parse(String(s).replace(' ', 'T') + 'Z')
  const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
  const stamps: string[] = []
  let prev = -Infinity
  for (const r of rows) {
    let t = parse(r.requested_at)
    if (!Number.isFinite(t)) t = Number.isFinite(prev) ? prev + 1000 : Date.now()
    if (t <= prev) t = prev + 1000
    prev = t
    stamps.push(fmt(t))
  }
  const statements: any[] = []
  order.forEach((r, k) => {
    if (r.requested_at !== stamps[k]) {
      statements.push(db.prepare(`UPDATE pending_research SET requested_at = ? WHERE id = ? AND status = 'pending'`).bind(stamps[k], r.id))
    }
  })
  if (statements.length) await db.batch(statements)
  return c.json({ success: true, moved: true, ticker: rows[i].ticker, position: j + 1 })
}

researchApp.post('/queue/:id/move-up', researchAccessMiddleware, (c) => moveQueueRow(c, 'up'))
researchApp.post('/queue/:id/move-down', researchAccessMiddleware, (c) => moveQueueRow(c, 'down'))

// --- Run next. The site records a run-now request (valid 10 minutes); the SER8 poller sees it within a minute and runs the
// queue part of the orchestrator once (record any answer Rob sent, then claim the next run). The SER8 can never be reached from here, so a flag it polls for is the only way. ---
researchApp.post('/queue/run-now', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  // Only a run that is actually running blocks the button. A run waiting for Rob's answer does NOT: his answer arrives by Telegram and
  // is only recorded when the SER8 next looks, so Run next is how he says "I have answered, pick it up and continue".
  const running: any = await db.prepare(`SELECT ticker FROM pending_research WHERE status = 'in_progress' ORDER BY requested_at ASC LIMIT 1`).first()
  if (running) {
    return c.json({ error: `${running.ticker} is running`, blocked: true }, 409)
  }
  const waiting: any = await db.prepare(`SELECT ticker FROM pending_research WHERE status = 'awaiting_reply' ORDER BY requested_at ASC LIMIT 1`).first()
  const pending: any = await db.prepare(`SELECT COUNT(*) AS n FROM pending_research WHERE status = 'pending'`).first()
  if (!waiting && (!pending || !pending.n)) {
    return c.json({ error: 'Nothing is pending', blocked: true }, 409)
  }
  const open: any = await db.prepare(`
    SELECT expires_at FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1
  `).first()
  if (open) {
    return c.json({ success: true, already: true, expires_at: open.expires_at, waiting: waiting ? waiting.ticker : null })
  }
  await db.prepare(`INSERT INTO run_requests (expires_at) VALUES (datetime('now', '+10 minutes'))`).run()
  const made: any = await db.prepare(`SELECT expires_at FROM run_requests ORDER BY id DESC LIMIT 1`).first()
  return c.json({ success: true, already: false, expires_at: made ? made.expires_at : null, waiting: waiting ? waiting.ticker : null })
})

// --- GET /queue/run-request: SER8 poller, one cheap call a minute. Ingest token only. ---
researchApp.get('/queue/run-request', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const open: any = await db.prepare(`
    SELECT expires_at FROM run_requests WHERE consumed_at IS NULL AND expires_at > datetime('now') ORDER BY id DESC LIMIT 1
  `).first()
  return c.json({ requested: !!open, expires_at: open ? open.expires_at : null })
})

// --- POST /queue/run-request/consume: the poller takes the request once, just before it starts the run. ---
researchApp.post('/queue/run-request/consume', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const r: any = await db.prepare(`UPDATE run_requests SET consumed_at = datetime('now') WHERE consumed_at IS NULL AND expires_at > datetime('now')`).run()
  const n = r && r.meta ? r.meta.changes : 0
  return c.json({ consumed: n > 0 })
})

// --- POST /queue/:id/ask-reply — one consolidated mechanism replacing the three
// separate ask-* endpoints (meaning-clarity, FCF-trend, ad-hoc). Kendry calls this
// after actually sending a question via Telegram. Always stores the real question
// text and a kind tag -- the actual interpretation of what "kind" means is
// AGENTS.md's job, not this endpoint's. SER8-only. ---
researchApp.post('/queue/:id/ask-reply', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')
  const body = await c.req.json().catch(() => ({}))
  const kind = body.kind
  const question = body.question

  if (!['meaning_clarity', 'fcf_trend', 'ad_hoc'].includes(kind)) {
    return c.json({ error: "kind must be 'meaning_clarity', 'fcf_trend', or 'ad_hoc'" }, 400)
  }
  if (!question) {
    return c.json({ error: 'question is required' }, 400)
  }

  const row = await db.prepare('SELECT id, ticker FROM pending_research WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'Queue entry not found' }, 404)
  }

  await db.prepare(`
    UPDATE pending_research
    SET status = 'awaiting_reply', awaiting_reply_kind = ?, awaiting_reply_question = ?,
        awaiting_reply_sent_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(kind, question, id).run()

  return c.json({ success: true, ticker: row.ticker, kind, status: 'awaiting_reply' })
})

// --- POST /queue/:id/record-reply — called by orchestrator.py's own polling, not by
// Kendry directly. Always captures the real reply text -- closes the exact gap found
// via CMG (2026-09-20), where FCF-trend's old separate mechanism detected a reply
// existed but never stored what it actually said, leaving a fresh reclaim with no way
// to know what Rob had answered. ---
researchApp.post('/queue/:id/record-reply', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')
  const body = await c.req.json().catch(() => ({}))
  const response = body.response

  if (!response) {
    return c.json({ error: 'response is required' }, 400)
  }

  const row = await db.prepare('SELECT id, ticker, status FROM pending_research WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'Queue entry not found' }, 404)
  }
  if (row.status !== 'awaiting_reply') {
    return c.json({ error: `Queue entry is not awaiting a reply (status: ${row.status})` }, 409)
  }

  try {
    await db.prepare(`
      UPDATE pending_research SET awaiting_reply_response = ?, status = 'pending' WHERE id = ?
    `).bind(response, id).run()
  } catch (e: any) {
    // Say why instead of a bare 500, so the orchestrator's log shows the real reason (2026-12-26).
    const msg = String(e && e.message ? e.message : e)
    console.error('record-reply failed:', msg)
    const duplicate = /UNIQUE/i.test(msg)
    return c.json({ error: duplicate
      ? `Could not record the reply: another active request for ${row.ticker} already exists. Cancel the duplicate on the Research Queue page.`
      : `Could not record the reply: ${msg}` }, duplicate ? 409 : 500)
  }

  return c.json({ success: true, ticker: row.ticker, status: 'pending' })
})

// --- POST /fcf-trend-events/:id/resolve — Kendry calls this once per candidate period
// after reading and interpreting Rob's raw reply. SER8-only. ---
researchApp.post('/fcf-trend-events/:id/resolve', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const id = c.req.param('id')
  const body = await c.req.json().catch(() => ({}))
  const resolution = body.status  // 'confirmed' or 'rejected'
  const robResponse = body.rob_response
  const excludesPriorTrend = body.excludes_prior_trend ? 1 : 0

  if (!['confirmed', 'rejected'].includes(resolution)) {
    return c.json({ error: "status must be 'confirmed' or 'rejected'" }, 400)
  }

  const row = await db.prepare('SELECT id FROM fcf_trend_events WHERE id = ?').bind(id).first()
  if (!row) {
    return c.json({ error: 'FCF trend event not found' }, 404)
  }

  await db.prepare(`
    UPDATE fcf_trend_events
    SET status = ?, rob_response = ?, excludes_prior_trend = ?, resolved_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).bind(resolution, robResponse ?? null, excludesPriorTrend, id).run()

  return c.json({ success: true, id: Number(id), status: resolution })
})

// --- GET /:ticker/fcf-trend-events — lets Kendry (or anyone) see the FCF-trend
// events on file for a ticker, including which are still awaiting Rob's confirmation. ---
researchApp.get('/:ticker/fcf-trend-events', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const symbol = c.req.param('ticker').toUpperCase()

  const company = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()
  if (!company) {
    return c.json({ error: 'Company not found' }, 404)
  }

  const results = await db.prepare(`
    SELECT * FROM fcf_trend_events WHERE company_id = ? ORDER BY start_year ASC
  `).bind(company.id).all()

  return c.json({ ticker: symbol, events: results.results })
})

// --- GET /removed-pending: tickers whose research Rob deleted on the website and whose files on the research
// machine still need cleaning. POST /removed/:ticker/purged confirms the cleanup. SER8-only. ---
researchApp.get('/removed-pending', researchAuthMiddleware, async (c) => {
  const rows = await c.env.RESEARCH_DB.prepare(
    'SELECT symbol, removed_at FROM removed_companies WHERE local_purged_at IS NULL AND re_added_at IS NULL ORDER BY removed_at'
  ).all()
  return c.json({ removed: rows.results })
})

researchApp.post('/removed/:ticker/purged', researchAuthMiddleware, async (c) => {
  const symbol = c.req.param('ticker').toUpperCase()
  if (!isValidTicker(symbol)) return c.json({ error: 'Invalid ticker' }, 400)
  await c.env.RESEARCH_DB.prepare('UPDATE removed_companies SET local_purged_at = CURRENT_TIMESTAMP WHERE symbol = ?').bind(symbol).run()
  return c.json({ ok: true, ticker: symbol })
})

// --- GET /api/research/:ticker — full picture for one company ---
// --- AI model switching (profile > AI Model). The SER8 reports which models Kendry can use; a switch asked for here is recorded and the
// SER8 applies it at the start of its next pass (never in the middle of a run). The SER8 also reports which models answered each run, for the
// note at the top of the research Overview. Must stay above GET /:ticker. ---
const MODEL_ID_RX = /^[A-Za-z0-9][A-Za-z0-9._:\/-]{0,120}$/
const cleanModelList = (v: any): string[] => (Array.isArray(v) ? v : []).filter((x) => typeof x === 'string' && MODEL_ID_RX.test(x)).slice(0, 80)
const modelListFromJson = (s: any): string[] => {
  try { return cleanModelList(JSON.parse(String(s || '[]'))) } catch (e) { return [] }
}

async function loadModelState(db: any) {
  let row: any = null
  try {
    row = await db.prepare('SELECT * FROM model_state WHERE id = 1').first()
  } catch (e) {
    row = null
  }
  if (!row) {
    return { reported: false, primary: null, fallbacks: [] as string[], options: [] as string[], reported_at: null, pending: null, last_result: null }
  }
  return {
    reported: !!row.active_primary,
    primary: row.active_primary || null,
    fallbacks: modelListFromJson(row.fallbacks),
    options: modelListFromJson(row.options),
    reported_at: row.reported_at || null,
    pending: row.want_action ? { action: row.want_action, model: row.want_model || null, requested_at: row.want_requested_at || null } : null,
    last_result: row.last_result_at ? { ok: !!row.last_result_ok, message: row.last_result_message || '', at: row.last_result_at } : null,
  }
}

researchApp.get('/model-settings', researchAccessMiddleware, async (c) => {
  return c.json(await loadModelState(c.env.RESEARCH_DB))
})

// Ask for a change: {action:'swap'} (primary <-> first backup), {action:'set', model} (that model becomes the primary), {action:'cancel'}.
researchApp.post('/model-settings', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  let body: any = {}
  try { body = await c.req.json() } catch (e) { body = {} }
  const action = String((body && body.action) || '')
  if (action === 'cancel') {
    await db.prepare('UPDATE model_state SET want_action = NULL, want_model = NULL, want_requested_at = NULL WHERE id = 1').run()
    return c.json({ success: true, pending: null })
  }
  const state = await loadModelState(db)
  if (!state.reported) {
    return c.json({ error: 'The research server has not reported its models yet. It does so on its next pass.' }, 409)
  }
  let model = ''
  if (action === 'swap') {
    if (!state.fallbacks.length) return c.json({ error: 'There is no backup model to swap to.' }, 409)
    model = state.fallbacks[0]
  } else if (action === 'set') {
    model = typeof body.model === 'string' ? body.model : ''
    if (!MODEL_ID_RX.test(model)) return c.json({ error: 'Not a valid model.' }, 400)
    if (model === state.primary) return c.json({ error: model + ' is already the primary.' }, 409)
    if (!state.options.includes(model) && !state.fallbacks.includes(model)) return c.json({ error: model + ' is not one of the available models.' }, 400)
  } else {
    return c.json({ error: 'Unknown action.' }, 400)
  }
  await db.prepare(`UPDATE model_state SET want_action = ?, want_model = ?, want_requested_at = datetime('now') WHERE id = 1`).bind(action, model).run()
  return c.json({ success: true, pending: { action, model } })
})

// SER8 poller and orchestrator: is a change waiting? (ingest token only)
researchApp.get('/model-settings/pending', researchAuthMiddleware, async (c) => {
  const state = await loadModelState(c.env.RESEARCH_DB)
  return c.json({
    pending: !!state.pending,
    action: state.pending ? state.pending.action : null,
    model: state.pending ? state.pending.model : null,
    requested_at: state.pending ? state.pending.requested_at : null,
    reported: state.reported,
  })
})

// SER8: its current primary, backups and the models it can use.
researchApp.post('/model-settings/report', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  let body: any = {}
  try { body = await c.req.json() } catch (e) { body = {} }
  const primary = typeof body.primary === 'string' ? body.primary : ''
  if (!MODEL_ID_RX.test(primary)) return c.json({ error: 'primary is required' }, 400)
  const fallbacks = cleanModelList(body.fallbacks)
  const options = cleanModelList(body.options)
  await db.prepare(`
    INSERT INTO model_state (id, active_primary, fallbacks, options, reported_at) VALUES (1, ?, ?, ?, datetime('now'))
    ON CONFLICT(id) DO UPDATE SET active_primary = excluded.active_primary, fallbacks = excluded.fallbacks, options = excluded.options, reported_at = excluded.reported_at
  `).bind(primary, JSON.stringify(fallbacks), JSON.stringify(options)).run()
  return c.json({ success: true })
})

// SER8: the requested change was applied (ok) or could not be (not ok, with the reason). Clears the request it answered, not a newer one.
researchApp.post('/model-settings/applied', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  let body: any = {}
  try { body = await c.req.json() } catch (e) { body = {} }
  const primary = typeof body.primary === 'string' && MODEL_ID_RX.test(body.primary) ? body.primary : null
  const fallbacks = Array.isArray(body.fallbacks) ? JSON.stringify(cleanModelList(body.fallbacks)) : null
  await db.prepare(`
    UPDATE model_state SET last_result_ok = ?, last_result_message = ?, last_result_at = datetime('now'),
      active_primary = COALESCE(?, active_primary), fallbacks = COALESCE(?, fallbacks)
    WHERE id = 1
  `).bind(body.ok ? 1 : 0, String(body.message || '').slice(0, 500), primary, fallbacks).run()
  if (typeof body.requested_at === 'string') {
    await db.prepare('UPDATE model_state SET want_action = NULL, want_model = NULL, want_requested_at = NULL WHERE id = 1 AND want_requested_at = ?').bind(body.requested_at).run()
  }
  return c.json({ success: true })
})

// SER8: which models answered one research run (one log). Safe to send twice.
researchApp.post('/model-settings/run', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  let body: any = {}
  try { body = await c.req.json() } catch (e) { body = {} }
  const ticker = String(body.ticker || '').toUpperCase()
  const logName = String(body.log_name || '').slice(0, 200)
  if (!/^[A-Z0-9.\-]{1,12}$/.test(ticker) || !logName) return c.json({ error: 'ticker and log_name are required' }, 400)
  const pendingId = Number.isInteger(body.pending_id) ? body.pending_id : null
  let recorded = 0
  for (const m of (Array.isArray(body.models) ? body.models : []).slice(0, 20)) {
    const provider = m && typeof m.provider === 'string' ? m.provider : ''
    const model = m && typeof m.model === 'string' ? m.model : ''
    const calls = m && Number.isInteger(m.calls) ? m.calls : 0
    if (!MODEL_ID_RX.test(provider) || !MODEL_ID_RX.test(model) || calls < 1) continue
    const r: any = await db.prepare('INSERT OR IGNORE INTO research_run_models (ticker, pending_id, log_name, provider, model, calls) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(ticker, pendingId, logName, provider, model, calls).run()
    recorded += r && r.meta ? r.meta.changes : 0
  }
  return c.json({ success: true, recorded })
})

// Which models did the latest research round for a ticker use? A round is every run for the same queue request (a run can span several passes
// when Kendry asks a question), so the totals cover all of it.
researchApp.get('/model-settings/for/:ticker', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const ticker = c.req.param('ticker').toUpperCase()
  let last: any = null
  try {
    last = await db.prepare('SELECT pending_id FROM research_run_models WHERE ticker = ? ORDER BY id DESC LIMIT 1').bind(ticker).first()
  } catch (e) {
    last = null
  }
  if (!last) return c.json({ models: [], total_calls: 0, runs: 0, since: null, until: null })
  const rows = await db.prepare(`
    SELECT provider, model, SUM(calls) AS calls FROM research_run_models WHERE ticker = ? AND pending_id IS ?
    GROUP BY provider, model ORDER BY calls DESC, model ASC
  `).bind(ticker, last.pending_id).all()
  const span: any = await db.prepare(`
    SELECT MIN(recorded_at) AS since, MAX(recorded_at) AS until, COUNT(DISTINCT log_name) AS runs FROM research_run_models WHERE ticker = ? AND pending_id IS ?
  `).bind(ticker, last.pending_id).first()
  const models = rows.results as any[]
  return c.json({ models, total_calls: models.reduce((n, m) => n + Number(m.calls || 0), 0), runs: span ? span.runs : 0, since: span ? span.since : null, until: span ? span.until : null })
})

// --- Pitch Deck. The research window asks for a deck; the SER8 claims the request, writes the narrative with the same AI stack as research runs,
// adds the numbers (financials, valuation rebuilt from the valuation tool, price with its date, logo) and posts the finished deck back.
// The browser then builds the PDF from it. Must stay above GET /:ticker. ---
const PITCH_TICKER_RX = /^[A-Z0-9][A-Z0-9.\-]{0,11}$/
const PITCH_MAX_CHARS = 950000

async function pitchStatus(db: any, ticker: string) {
  let row: any = null
  try {
    row = await db.prepare('SELECT status, requested_at, generated_at, error, deck IS NOT NULL AS has_deck FROM pitch_decks WHERE ticker = ?').bind(ticker).first()
  } catch (e) {
    row = null
  }
  if (!row) return { ticker, status: 'none', has_deck: false, requested_at: null, generated_at: null, error: null }
  return { ticker, status: row.status, has_deck: !!row.has_deck, requested_at: row.requested_at || null, generated_at: row.generated_at || null, error: row.error || null }
}

// SER8 poller: is a deck waiting? (ingest token only)
researchApp.get('/pitch-deck/pending', researchAuthMiddleware, async (c) => {
  const row: any = await c.env.RESEARCH_DB.prepare(`SELECT COUNT(*) AS n FROM pitch_decks WHERE status = 'requested'`).first()
  return c.json({ pending: !!(row && row.n > 0), count: row ? row.n : 0 })
})

// SER8 job: take the oldest request. One caller gets each request; a deck claimed long ago whose job never reported back goes back in the queue.
researchApp.post('/pitch-deck/claim', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  await db.prepare(`UPDATE pitch_decks SET status = 'requested' WHERE status = 'generating' AND claimed_at < datetime('now', '-90 minutes')`).run()
  for (let i = 0; i < 3; i++) {
    const row: any = await db.prepare(`SELECT ticker FROM pitch_decks WHERE status = 'requested' ORDER BY requested_at ASC, ticker ASC LIMIT 1`).first()
    if (!row) return c.json({ request: null })
    const r: any = await db.prepare(`UPDATE pitch_decks SET status = 'generating', claimed_at = datetime('now') WHERE ticker = ? AND status = 'requested'`).bind(row.ticker).run()
    if (r && r.meta && r.meta.changes === 1) return c.json({ request: { ticker: row.ticker } })
  }
  return c.json({ request: null })
})

// SER8 job: the finished deck, or why it could not be built. A failed rebuild keeps the previous deck.
researchApp.post('/pitch-deck/:ticker/result', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const ticker = c.req.param('ticker').toUpperCase()
  if (!PITCH_TICKER_RX.test(ticker)) return c.json({ error: 'Not a valid ticker.' }, 400)
  let body: any = {}
  try { body = await c.req.json() } catch (e) { body = {} }
  const row: any = await db.prepare('SELECT status FROM pitch_decks WHERE ticker = ?').bind(ticker).first()
  if (!row) return c.json({ error: 'No pitch deck was requested for ' + ticker + '.' }, 404)
  if (body && body.status === 'ready') {
    const deck = body.deck
    if (!deck || typeof deck !== 'object' || !deck.narrative || typeof deck.narrative !== 'object' || !deck.bundle || typeof deck.bundle !== 'object') {
      return c.json({ error: 'The deck needs a narrative and a bundle.' }, 400)
    }
    const text = JSON.stringify(deck)
    if (text.length > PITCH_MAX_CHARS) return c.json({ error: 'The deck is too large.' }, 413)
    await db.prepare(`UPDATE pitch_decks SET status = 'ready', deck = ?, generated_at = datetime('now'), error = NULL WHERE ticker = ?`).bind(text, ticker).run()
    return c.json({ success: true })
  }
  if (body && body.status === 'failed') {
    await db.prepare(`UPDATE pitch_decks SET status = 'failed', error = ? WHERE ticker = ?`).bind(String(body.error || 'The pitch deck could not be built.').slice(0, 500), ticker).run()
    return c.json({ success: true })
  }
  return c.json({ error: 'status must be ready or failed.' }, 400)
})

// Research window: ask for a deck (or a rebuild). A request already waiting or running is left alone.
researchApp.post('/pitch-deck/:ticker/request', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const ticker = c.req.param('ticker').toUpperCase()
  if (!PITCH_TICKER_RX.test(ticker)) return c.json({ error: 'Not a valid ticker.' }, 400)
  const cur = await pitchStatus(db, ticker)
  if (cur.status === 'requested' || cur.status === 'generating') return c.json(cur)
  await db.prepare(`
    INSERT INTO pitch_decks (ticker, status, requested_at) VALUES (?, 'requested', datetime('now'))
    ON CONFLICT(ticker) DO UPDATE SET status = 'requested', requested_at = datetime('now'), claimed_at = NULL, error = NULL
  `).bind(ticker).run()
  return c.json(await pitchStatus(db, ticker))
})

// Research window: the finished deck, for building the PDF.
researchApp.get('/pitch-deck/:ticker/data', researchAccessMiddleware, async (c) => {
  const ticker = c.req.param('ticker').toUpperCase()
  const row: any = await c.env.RESEARCH_DB.prepare('SELECT deck, generated_at FROM pitch_decks WHERE ticker = ?').bind(ticker).first()
  if (!row || !row.deck) return c.json({ error: 'No pitch deck has been built for ' + ticker + ' yet.' }, 404)
  let deck: any = null
  try { deck = JSON.parse(row.deck) } catch (e) { deck = null }
  if (!deck) return c.json({ error: 'The stored deck could not be read. Rebuild it.' }, 500)
  return c.json({ ticker, generated_at: row.generated_at, deck })
})

// Research window: where is it? none | requested | generating | ready | failed (a rebuild keeps the old deck: has_deck stays true).
researchApp.get('/pitch-deck/:ticker', researchAccessMiddleware, async (c) => {
  const ticker = c.req.param('ticker').toUpperCase()
  if (!PITCH_TICKER_RX.test(ticker)) return c.json({ error: 'Not a valid ticker.' }, 400)
  return c.json(await pitchStatus(c.env.RESEARCH_DB, ticker))
})

researchApp.get('/:ticker', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const symbol = c.req.param('ticker').toUpperCase()

  const company = await db.prepare('SELECT * FROM companies WHERE symbol = ?').bind(symbol).first()
  if (!company) {
    return c.json({ error: 'Company not found' }, 404)
  }
  const companyId = company.id

const [quickFive, valuation, scoresheet, antiFragile, fgr, inversions, events, eventHistory, guruHoldings, peerComparisons, researchNotes] = await Promise.all([
    db.prepare('SELECT * FROM quick_five_results WHERE company_id = ?').bind(companyId).first(),
    db.prepare('SELECT * FROM valuations WHERE company_id = ?').bind(companyId).first(),
    db.prepare('SELECT * FROM scoresheet WHERE company_id = ?').bind(companyId).first(),
    db.prepare('SELECT * FROM anti_fragile_scores WHERE company_id = ?').bind(companyId).first(),
    db.prepare('SELECT * FROM fgr_triangulation WHERE company_id = ?').bind(companyId).first(),
    db.prepare('SELECT * FROM inversions WHERE company_id = ?').bind(companyId).all(),
    db.prepare('SELECT * FROM events WHERE company_id = ?').bind(companyId).all(),
    db.prepare('SELECT * FROM event_history WHERE company_id = ? ORDER BY snapshot_date DESC').bind(companyId).all(),
    db.prepare('SELECT * FROM guru_holdings WHERE company_id = ? ORDER BY computed_date DESC').bind(companyId).all(),
    db.prepare('SELECT * FROM peer_comparisons WHERE company_id = ? ORDER BY computed_date DESC').bind(companyId).all(),
    db.prepare('SELECT id, doc_type, filing_date, source_url, abstract, created_at, updated_at FROM research_notes WHERE company_id = ?').bind(companyId).all(),
  ])

  return c.json({
    company, quick_five: quickFive, valuation, scoresheet, anti_fragile: antiFragile, fgr_triangulation: fgr,
    inversions: inversions.results, events: events.results, event_history: eventHistory.results,
    guru_holdings: guruHoldings.results, peer_comparisons: peerComparisons.results, research_notes: annotateNotes(researchNotes.results as any[]).sort((a, b) => b.sort_date.localeCompare(a.sort_date) || b.id - a.id),
  })
})

// --- GET /:ticker/notes/:id — full content of a single research note ---
researchApp.get('/:ticker/notes/:id', researchAccessMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const symbol = c.req.param('ticker').toUpperCase()
  const noteId = c.req.param('id')

  const company = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()
  if (!company) {
    return c.json({ error: 'Company not found' }, 404)
  }

  // Scoped to company_id, not just note id -- prevents fetching another company's note
  // by guessing an id, even though ids aren't secret, this keeps the API honest about
  // what belongs to what.
  const note = await db.prepare(
    'SELECT * FROM research_notes WHERE id = ? AND company_id = ?'
  ).bind(noteId, company.id).first()

  if (!note) {
    return c.json({ error: 'Note not found for this company' }, 404)
  }

  return c.json({ note })
})

// --- Prune old notes (preview or run). Site login required: index.tsx puts authMiddleware in front
// of this route (fails closed here too if that middleware is ever removed). ---
// Dry run unless the body says {"dry_run": false}.
researchApp.post('/:ticker/notes/prune', async (c) => {
  if (!(c as any).get('userId')) return c.json({ error: 'Unauthorized' }, 401)
  const db = c.env.RESEARCH_DB
  const symbol = c.req.param('ticker').toUpperCase()
  const company = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()
  if (!company) return c.json({ error: 'Company not found' }, 404)
  let body: any = {}
  try { body = await c.req.json() } catch (e) {}
  const dry = body.dry_run !== false
  const doomed = await pruneCompanyNotes(db, company.id as number, dry)
  return c.json({
    dry_run: dry,
    count: doomed.length,
    notes: doomed.map((r: any) => ({ id: r.id, doc_type: r.doc_type, filing_date: r.filing_date })),
  })
})
// --- POST /:ticker/fcf-trend-events — Kendry calls this once, with all candidate
// periods found for this ticker in one request. Creates the audit-trail rows and
// starts the patient wait (same shape as meaning-clarity, single round-trip instead
// of four sequential questions). SER8-only. ---
researchApp.post('/:ticker/fcf-trend-events', researchAuthMiddleware, async (c) => {
  const db = c.env.RESEARCH_DB
  const symbol = c.req.param('ticker').toUpperCase()
  try {
    const body: any = await c.req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return c.json({ error: 'Request body must be JSON' }, 400)
    }

    const company: any = await db.prepare('SELECT id FROM companies WHERE symbol = ?').bind(symbol).first()
    if (!company) {
      return c.json({ error: 'Company not found' }, 404)
    }

    const events = body.events
    if (!Array.isArray(events) || events.length === 0) {
      return c.json({ error: 'events must be a non-empty array' }, 400)
    }

    // The text columns take text. Kendry may send a list or an object (e.g. affected_metrics as ["OCF", "NetIncome"]):
    // store it as JSON text instead of letting the database refuse it. Years can arrive as 2022, "2022" or "2022.0".
    const text = (v: any): string | null => (v === undefined || v === null ? null : typeof v === 'string' ? v : JSON.stringify(v))
    const year = (v: any): string | null => { const n = parseInt(String(v), 10); return Number.isFinite(n) ? String(n) : null }
    const num = (v: any): number | null => { if (v === undefined || v === null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null }

    // Everything is validated first and saved in one batch: a bad event leaves nothing half-written.
    const rows: any[][] = []
    for (const [i, ev] of events.entries()) {
      if (!ev || typeof ev !== 'object') {
        return c.json({ error: `Event ${i + 1} must be an object` }, 400)
      }
      const start = year(ev.start_year), end = year(ev.end_year)
      if (!start || !end || !ev.direction || !ev.flag_level) {
        return c.json({ error: `Event ${i + 1} needs start_year, end_year, direction, flag_level` }, 400)
      }
      if (!['depressed', 'elevated'].includes(ev.direction)) {
        return c.json({ error: `Invalid direction "${ev.direction}" -- must be 'depressed' or 'elevated'` }, 400)
      }
      if (parseInt(start) > parseInt(end)) {
        return c.json({ error: `start_year (${start}) cannot be after end_year (${end})` }, 400)
      }
      rows.push([company.id, start, end, ev.direction, num(ev.deviation_pct), text(ev.flag_level), text(ev.kendry_findings), text(ev.affected_metrics)])
    }

    const insert = `
      INSERT INTO fcf_trend_events (company_id, start_year, end_year, direction, deviation_pct, flag_level, kendry_findings, affected_metrics)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
    const results: any[] = await db.batch(rows.map((r) => db.prepare(insert).bind(...r)))
    const createdIds = results.map((r: any) => r.meta.last_row_id as number)

    return c.json({ success: true, ticker: symbol, event_ids: createdIds })
  } catch (error: any) {
    console.error('fcf-trend-events insert failed:', error)
    return c.json({ error: 'Could not save the FCF trend events: ' + String((error && error.message) || error).slice(0, 300) }, 500)
  }
})

export default researchApp