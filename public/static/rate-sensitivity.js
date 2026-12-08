// Reports > Rate sensitivity: how exposed each Company Roster stock is to rising interest rates.
// Everything from the server is escaped before it touches the page. Scores: -10 (hurt most by rising rates) to +10 (helped).
(function (root) {
  var state = { data: null, sortKey: 'combined', sortDir: 1, open: {}, busy: false, message: '' }

  var COLORS = {
    high: { bg: '#dc2626', fg: '#ffffff', label: 'High' },
    elevated: { bg: '#f97316', fg: '#ffffff', label: 'Elevated' },
    mild: { bg: '#fde68a', fg: '#78350f', label: 'Mild' },
    low: { bg: '#bbf7d0', fg: '#14532d', label: 'Low / benefit' },
    nodata: { bg: '#e5e7eb', fg: '#4b5563', label: 'No data' }
  }

  // the page's logged-in client (app.js 'api'), the same one the other screens use
  function http() { return typeof api !== 'undefined' ? api : root.api }

  function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }
  function colorFor(key) { return COLORS[key] || COLORS.nodata }
  function score(v) { return v === null || v === undefined ? '-' : (v > 0 ? '+' : '') + Number(v).toFixed(1) }
  function money(n) { return '$' + Math.round(Number(n) || 0).toLocaleString('en-US') }
  function badge(key) { var c = colorFor(key); return '<span data-level="' + escapeHtml(key) + '" style="background:' + c.bg + ';color:' + c.fg + ';padding:2px 8px;border-radius:9999px;font-size:12px;font-weight:600;white-space:nowrap">' + escapeHtml(c.label) + '</span>' }

  function summaryHtml(d) {
    var s = d.summary, c = s.counts
    function card(title, big, sub) { return '<div class="bg-white rounded-lg shadow p-4"><div class="text-xs uppercase text-gray-500">' + escapeHtml(title) + '</div><div class="text-2xl font-bold mt-1">' + big + '</div><div class="text-xs text-gray-500 mt-1">' + sub + '</div></div>' }
    var dist = ['high', 'elevated', 'mild', 'low', 'nodata'].map(function (k) { return '<span style="display:inline-block;margin-right:6px">' + badge(k) + ' <b>' + (c[k] || 0) + '</b></span>' }).join('')
    var putSub = s.putTickersExposed && s.putTickersExposed.length ? 'on high/elevated names: ' + escapeHtml(s.putTickersExposed.join(', ')) : 'none on high/elevated names'
    var earn = s.earningsSoon && s.earningsSoon.length ? escapeHtml(s.earningsSoon.join(', ')) : 'none'
    return '<div class="grid grid-cols-1 md:grid-cols-4 gap-4 mb-4">' +
      card('Portfolio score (by cost)', s.portfolioScore === null ? '-' : escapeHtml(score(s.portfolioScore)) + ' ' + badge(s.portfolioBucket === 'High' ? 'high' : s.portfolioBucket === 'Elevated' ? 'elevated' : s.portfolioBucket === 'Mild' ? 'mild' : 'low'), 'open stock holdings at cost: ' + money(s.holdingsCost)) +
      card('Held in high / elevated', escapeHtml(s.exposedPct) + '%', 'of open holdings at cost') +
      card('Open short puts', money(s.putNotional), putSub) +
      card('Earnings within 14 days', earn, 'high / elevated names only') +
      '</div>' +
      '<div class="mb-4 text-sm">' + dist + '<span class="text-gray-500 ml-2">' + escapeHtml(s.total) + ' roster stocks; rate beta measured for ' + escapeHtml(s.measured) + '</span></div>'
  }

  function heatHtml(d) {
    var groups = {}
    d.rows.forEach(function (r) { (groups[r.sector] = groups[r.sector] || []).push(r) })
    var order = d.sectors.map(function (s) { return s.sector })
    return '<div class="bg-white rounded-lg shadow p-4 mb-4"><h3 class="font-bold mb-3">Heat map by sector</h3><div class="flex flex-wrap gap-4">' + order.map(function (sec) {
      var s = d.sectors.filter(function (x) { return x.sector === sec })[0]
      return '<div data-sector="' + escapeHtml(sec) + '" style="min-width:140px"><div class="text-xs font-semibold text-gray-600 mb-1">' + escapeHtml(sec) + ' <span class="text-gray-400">(avg ' + escapeHtml(score(s.score)) + ')</span></div><div class="flex flex-wrap gap-1">' +
        (groups[sec] || []).map(function (r) {
          var c = colorFor(r.bucket)
          var tip = r.ticker + ': combined ' + score(r.combined) + (r.weightPct ? ', ' + r.weightPct + '% of holdings' : ', not held') + (r.openPuts ? ', ' + r.openPuts + ' open put(s)' : '')
          return '<button type="button" data-tile="' + escapeHtml(r.ticker) + '" onclick="toggleRateRow(\'' + escapeHtml(String(r.ticker).replace(/[^A-Za-z0-9.\-^]/g, '')) + '\')" title="' + escapeHtml(tip) + '" style="background:' + c.bg + ';color:' + c.fg + ';border-radius:6px;padding:6px 8px;min-width:64px;text-align:center;font-size:12px;' + (r.cost > 0 ? 'outline:2px solid #0f766e;' : '') + '"><b>' + escapeHtml(r.ticker) + '</b><br>' + escapeHtml(score(r.combined)) + (r.openPuts ? ' P' : '') + '</button>'
        }).join('') + '</div></div>'
    }).join('') + '</div><div class="text-xs text-gray-500 mt-3">Teal outline = you hold it. P = open short put. Click a tile for the detail.</div></div>'
  }

  var COLS = [
    ['ticker', 'Ticker'], ['sectorScore', 'Sector grade'], ['balanceScore', 'Balance sheet'], ['estMove25', 'Rate beta: est. move on +25 bp'], ['combined', 'Combined'], ['bucket', 'Level'], ['weightPct', 'Weight'], ['flags', 'Position']
  ]
  function sortRows(rows) {
    var k = state.sortKey, dir = state.sortDir
    return rows.slice().sort(function (a, b) {
      var x = a[k], y = b[k]
      if (k === 'bucket') { x = a.combined; y = b.combined }
      if (k === 'flags') { x = a.putNotional; y = b.putNotional }
      if (x === null || x === undefined) x = 999
      if (y === null || y === undefined) y = 999
      if (typeof x === 'string') return x < y ? -dir : x > y ? dir : 0
      return (x - y) * dir
    })
  }
  function flags(r) {
    var f = []
    if (r.openPuts) f.push('puts ' + money(r.putNotional))
    if (r.coveredCall) f.push('covered call')
    if (r.creditSpread) f.push('credit spread')
    if (r.earningsSoon) f.push('earnings ' + r.earnings)
    return f.length ? escapeHtml(f.join(', ')) : '<span class="text-gray-400">-</span>'
  }
  function detailHtml(r) {
    var parts = (r.balanceParts || []).map(function (p) { return '<li>' + escapeHtml(p.label) + ': ' + escapeHtml(p.value) + ' (' + escapeHtml(score(p.score)) + ')</li>' }).join('') || '<li class="text-gray-500">No balance-sheet data on file</li>'
    var beta = r.rateBeta === null
      ? '<li class="text-gray-500">' + (r.betaError ? 'Not measured: ' + escapeHtml(r.betaError) : 'Not measured yet. Use "Measure rate beta".') + '</li>'
      : '<li>Rate beta: ' + escapeHtml(r.rateBeta.toFixed(2)) + '% per +1 point in the 10-year yield (t = ' + escapeHtml(r.tStat === null ? '-' : r.tStat.toFixed(1)) + ', ' + escapeHtml(r.nObs) + ' days)</li><li>Market beta: ' + escapeHtml(r.mktBeta === null ? '-' : r.mktBeta.toFixed(2)) + ', fit R-squared ' + escapeHtml(r.r2 === null ? '-' : r.r2.toFixed(2)) + '</li><li>Measured ' + escapeHtml(String(r.betaChecked || '').slice(0, 10)) + '; score ' + escapeHtml(score(r.betaScore)) + '</li>'
    return '<tr data-detail-for="' + escapeHtml(r.ticker) + '" class="bg-gray-50"><td colspan="8" class="px-4 py-3 text-sm"><div class="grid grid-cols-1 md:grid-cols-3 gap-4">' +
      '<div><div class="font-semibold">Sector grade</div><div>' + escapeHtml(r.sectorBasis) + ': ' + escapeHtml(score(r.sectorScore)) + '</div></div>' +
      '<div><div class="font-semibold">Balance sheet</div><ul class="list-disc ml-5">' + parts + '</ul></div>' +
      '<div><div class="font-semibold">Measured rate beta</div><ul class="list-disc ml-5">' + beta + '</ul></div></div></td></tr>'
  }
  function tableHtml(d) {
    var head = COLS.map(function (c) { return '<th class="px-3 py-2 text-left cursor-pointer select-none" data-sort="' + c[0] + '" onclick="sortRateSensitivity(\'' + c[0] + '\')">' + escapeHtml(c[1]) + (state.sortKey === c[0] ? (state.sortDir === 1 ? ' &#9650;' : ' &#9660;') : '') + '</th>' }).join('')
    var body = sortRows(d.rows).map(function (r) {
      var move = r.estMove25 === null ? '<span class="text-gray-400">not measured</span>' : escapeHtml((r.estMove25 > 0 ? '+' : '') + r.estMove25.toFixed(2)) + '%' + (Math.abs(r.tStat || 0) < 1 ? ' <span class="text-gray-400" title="weak statistical signal">(weak)</span>' : '')
      return '<tr data-row="' + escapeHtml(r.ticker) + '" class="border-b hover:bg-gray-50 cursor-pointer" onclick="toggleRateRow(\'' + escapeHtml(String(r.ticker).replace(/[^A-Za-z0-9.\-^]/g, '')) + '\')">' +
        '<td class="px-3 py-2"><b>' + escapeHtml(r.ticker) + '</b><div class="text-xs text-gray-500">' + escapeHtml(r.name || '') + '</div></td>' +
        '<td class="px-3 py-2">' + escapeHtml(score(r.sectorScore)) + '<div class="text-xs text-gray-500">' + escapeHtml(r.industry || r.sector) + '</div></td>' +
        '<td class="px-3 py-2">' + (r.balanceScore === null ? '<span class="text-gray-400">no data</span>' : escapeHtml(score(r.balanceScore))) + '</td>' +
        '<td class="px-3 py-2">' + move + '</td>' +
        '<td class="px-3 py-2 font-semibold">' + escapeHtml(score(r.combined)) + '</td>' +
        '<td class="px-3 py-2">' + badge(r.bucket) + '</td>' +
        '<td class="px-3 py-2">' + (r.cost > 0 ? escapeHtml(r.weightPct) + '%' : '<span class="text-gray-400">not held</span>') + '</td>' +
        '<td class="px-3 py-2 text-sm">' + flags(r) + '</td></tr>' + (state.open[r.ticker] ? detailHtml(r) : '')
    }).join('')
    return '<div class="bg-white rounded-lg shadow overflow-x-auto mb-4"><table class="w-full text-sm"><thead><tr class="bg-gray-100">' + head + '</tr></thead><tbody>' + body + '</tbody></table></div>'
  }
  function notesHtml(d) {
    var w = (d.warnings || []).map(function (x) { return '<li>' + escapeHtml(x) + '</li>' }).join('')
    return (w ? '<div class="bg-amber-50 border border-amber-300 rounded p-3 mb-4 text-sm"><b>Some data could not be read:</b><ul class="list-disc ml-5">' + w + '</ul></div>' : '') +
      '<div class="text-xs text-gray-500 space-y-1 mb-6">' +
      '<p><b>How to read this.</b> Scores run from -10 (hurt most by rising rates) to +10 (helped). It shows how exposed a stock is; it does not predict a price. Rates are not the only thing that moves a stock on a Fed day.</p>' +
      '<p><b>Sector grade</b> is a fixed judgment by industry (long-duration growth and housing worst, energy and banks best), not a measurement. <b>Balance sheet</b> averages whatever the research data has: debt to free cash flow, debt to equity, P/E as a long-duration proxy, and dividend yield as a bond proxy; it says "no data" when none exist. True interest coverage is not included because interest expense is not yet stored.</p>' +
      '<p><b>Rate beta</b> is measured: one year of daily moves in the stock regressed on the market (SPY) and on daily changes in the 10-year Treasury yield. It uses the 10-year as a stand-in for the policy rate, so treat the "+25 bp" move as an illustration. A weak signal counts for less in the combined score. Combined = weighted average of the three. Levels: High -6 or lower, Elevated -3 to -6, Mild -1 to -3, Low / benefit above.</p>' +
      '<p>Weights and open puts use your open holdings at cost and open option trades, not account balances.</p></div>'
  }

  function render(d) {
    state.data = d
    var el = root.document && root.document.getElementById('rate-sensitivity-content')
    var msg = state.message ? '<div class="mb-3 text-sm text-gray-700" data-rs-message>' + escapeHtml(state.message) + '</div>' : ''
    var unmeasured = d.summary.total - d.summary.measured
    var html = '<div class="flex flex-wrap items-center justify-between mb-4 gap-3"><div><h2 class="text-2xl font-bold text-brand-teal">Rate sensitivity</h2><div class="text-sm text-gray-500">How exposed your Company Roster is to rising interest rates, as of ' + escapeHtml(d.asOf) + '</div></div>' +
      '<button type="button" data-measure onclick="measureRateBeta()" class="btn-primary"' + (state.busy ? ' disabled' : '') + '><i class="fas fa-chart-line mr-2"></i>' + (state.busy ? 'Measuring...' : 'Measure rate beta' + (unmeasured > 0 ? ' (' + unmeasured + ' to go)' : ' (refresh)')) + '</button></div>' + msg +
      summaryHtml(d) + heatHtml(d) + tableHtml(d) + notesHtml(d)
    if (el) el.innerHTML = html
    return html
  }

  async function load() {
    var el = root.document && root.document.getElementById('rate-sensitivity-content')
    if (el && !state.data) el.innerHTML = '<div class="text-gray-500 p-4">Loading rate sensitivity...</div>'
    try {
      var res = await http().get('/api/reports/rate-sensitivity')
      state.data = res.data
      render(state.data)
    } catch (e) {
      if (el) el.innerHTML = '<div class="bg-red-50 border border-red-300 rounded p-4 text-sm">The rate sensitivity report could not be loaded: ' + escapeHtml((e && e.response && e.response.data && e.response.data.error) || (e && e.message) || 'unknown error') + '</div>'
    }
  }

  async function measure() {
    if (state.busy) return
    state.busy = true; state.message = ''
    if (state.data) render(state.data)
    try {
      var res = await http().post('/api/reports/rate-sensitivity/refresh', {})
      var r = res.data || {}
      state.message = 'Measured ' + (r.ok ? r.ok.length : 0) + ' of ' + (r.checked || 0) + ' stocks' + (r.failed && r.failed.length ? '; could not measure ' + r.failed.map(function (f) { return f.ticker + ' (' + f.error + ')' }).join(', ') : '') + (r.remaining ? '. ' + r.remaining + ' still waiting: click again.' : '.')
    } catch (e) {
      state.message = 'Measuring failed: ' + ((e && e.response && e.response.data && e.response.data.error) || (e && e.message) || 'unknown error')
    }
    state.busy = false
    await load()
  }

  function sort(key) { if (state.sortKey === key) state.sortDir = -state.sortDir; else { state.sortKey = key; state.sortDir = 1 } if (state.data) render(state.data) }
  function toggle(t) { state.open[t] = !state.open[t]; if (state.data) render(state.data) }

  root.RateSensitivity = { render: render, escapeHtml: escapeHtml, colorFor: colorFor, _state: state }
  root.loadRateSensitivity = load
  root.measureRateBeta = measure
  root.sortRateSensitivity = sort
  root.toggleRateRow = toggle
})(typeof window !== 'undefined' ? window : this)
