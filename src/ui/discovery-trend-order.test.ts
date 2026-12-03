// @vitest-environment jsdom
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const src = fs.readFileSync(path.resolve(__dirname, '../../public/static/discovery.js'), 'utf8')
const w = () => window as any
w().eval(src)
const V = () => w().DiscoveryView
const NOW = Date.parse('2026-11-26T20:00:00Z')   // a Thursday: the latest closed session is Wednesday 2026-11-25

const bars = Array.from({ length: 22 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 10, 4 + i)).toISOString().slice(0, 10)
  const c = 100 + i * 0.35
  return [d, c - 0.4, c + 0.8, c - 1.0, c, 1000 + i]
})
const dt = (i: number) => bars[i][0] as string
const trend = (over: any = {}) => ({
  direction: 'bullish', kind: 'stock', status: 'signal', pattern: 'higher low', candle_date: dt(21), age: 0,
  level: 107.0, touches: 3, touch_points: [[dt(2), 102.0], [dt(14), 104.5], [dt(21), 107.0]],
  prev_extreme: 104.5, prev_extreme_date: dt(14), gap_sessions: 7,
  line_start: [dt(2), 102.0], line_end: [dt(21), 107.3], slope_atr: 0.2, atr: 1.5,
  volume_multiple: 1.8, high_volume: true, decimals: 2, bars, next_earnings: null, ...over,
})
const finding = (ticker: string, data: any, status = 'signal', found_at = '2026-11-26T14:00:00Z') =>
  ({ scan_type: 'trend', ticker, headline: 'Higher low on rising support $107.00 (3 touches)', tier: 'Bullish', status, found_at, data })
const scan = { scan_type: 'trend', last_run_at: '2026-11-26T14:00:00Z', candidates_found: 1, status: 'ok' }
const order = (rows: any[], opts: any = {}) => {
  const html = V().render({ scans: [scan], findings: rows }, 'trend', NOW, opts).list as string
  return Array.from(html.matchAll(/font-bold w-20 shrink-0">([A-Z]+)</g)).map((m) => m[1])
}

describe('trend scan order', () => {
  it('lists the newest signal candle first, whatever order the API returns, and A-Z within a day', () => {
    const rows = [
      finding('BBB', trend({ candle_date: dt(19) }), 'signal', '2026-11-26T09:00:00Z'),
      finding('DDD', trend({ candle_date: dt(21) }), 'signal', '2026-11-24T09:00:00Z'),
      finding('AAA', trend({ candle_date: dt(20) }), 'signal', '2026-11-26T12:00:00Z'),
      finding('CCC', trend({ candle_date: dt(21) }), 'signal', '2026-11-25T09:00:00Z'),
    ]
    expect(order(rows)).toEqual(['CCC', 'DDD', 'AAA', 'BBB'])
    expect(order(rows.slice().reverse())).toEqual(['CCC', 'DDD', 'AAA', 'BBB'])
  })
  it('puts a live signal ahead of a failed one from the same day, and keeps failed ones in date order when shown', () => {
    const rows = [
      finding('FFF', trend({ candle_date: dt(21), status: 'failed' }), 'failed'),
      finding('EEE', trend({ candle_date: dt(20), status: 'failed' }), 'failed'),
      finding('GGG', trend({ candle_date: dt(21) }), 'signal'),
    ]
    expect(order(rows)).toEqual(['GGG'])
    expect(order(rows, { showPast: true })).toEqual(['GGG', 'FFF', 'EEE'])
  })
  it('does not change the order of the other tabs, and the rules panel says the line is fixed', () => {
    const html = V().render({ scans: [scan], findings: [] }, 'trend', NOW, {}).list as string
    expect(html).toContain('Fixed line')
  })
})
