// Reports > Options probability: for each open short put, covered call, credit spread and iron condor, the chance it finishes profitable and what that is worth.
// Delta and volatility are worked out nightly from the last daily closes (not live). "Price now" re-works one trade at a price you type.
// Everything from the server is escaped before it touches the page.
(function (root) {
  var state = { data: null, px: {}, sortKey: 'dte', sortDir: 1, busy: false, account: '', type: '' }
  var TYPES = [['PUT', 'Short puts'], ['CC', 'Covered calls'], ['SPREAD', 'Credit spreads'], ['CONDOR', 'Iron condors']]

  // the page's logged-in client (app.js 'api'), the same one the other screens use
  function http() { return typeof api !== 'undefined' ? api : root.api }

  function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }
  function money(n) {
    if (n === null || n === undefined || !isFinite(n)) return '-'
    var v = Math.round(Number(n))
    return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US')
  }
  function pct(p, d) { return p === null || p === undefined ? '-' : (Number(p) * 100).toFixed(d === undefined ? 0 : d) + '%' }
  function tone(n) { return n === null || n === undefined ? '' : n > 0 ? 'text-green-700' : n < 0 ? 'text-red-700' : '' }

  // chance of profit: green at 80% and up, light green 65-80, amber 50-65, red below 50
  var LEVELS = {
    strong: { bg: '#16a34a', fg: '#ffffff' }, good: { bg: '#bbf7d0', fg: '#14532d' },
    fair: { bg: '#fde68a', fg: '#78350f' }, weak: { bg: '#dc2626', fg: '#ffffff' }, none: { bg: '#e5e7eb', fg: '#4b5563' }
  }
  function levelFor(p) { return p === null || p === undefined ? 'none' : p >= 0.8 ? 'strong' : p >= 0.65 ? 'good' : p >= 0.5 ? 'fair' : 'weak' }
  function chip(p) {
    var k = levelFor(p), c = LEVELS[k]
    return '<span data-level="' + k + '" style="background:' + c.bg + ';color:' + c.fg + ';padding:2px 8px;border-radius:9999px;font-size:13px;font-weight:700;white-space:nowrap">' + escapeHtml(pct(p)) + '</span>'
  }
  var FLAG_COLORS = { warn: '#fde68a|#78350f', good: '#bbf7d0|#14532d', info: '#e0f2fe|#075985' }
  function flagChip(f) {
    var c = (FLAG_COLORS[f.level] || FLAG_COLORS.info).split('|')
    return '<span data-flag="' + escapeHtml(f.key) + '" title="' + escapeHtml(f.text) + '" style="display:inline-block;background:' + c[0] + ';color:' + c[1] + ';padding:1px 7px;border-radius:9999px;font-size:11px;font-weight:600;margin:1px 3px 1px 0;white-space:nowrap">' + escapeHtml(FLAG_LABELS[f.key] || f.key) + '</span>'
  }
  var FLAG_LABELS = { expired: 'expired', dte21: '21 days', itm: 'in the money', assign: 'called away', assignloss: 'assign at a loss', failing: 'failing', shares: 'share count', profit50: '50% reached', earnings: 'earnings', exdiv: 'ex-dividend', stale: 'old prices' }

  function strikes(p) { if (p.strikesText) return escapeHtml(p.strikesText); return p.spread ? escapeHtml(p.shortStrike) + ' / ' + escapeHtml(p.longStrike) : escapeHtml(p.shortStrike) + (p.coveredBasis ? ' (' + (p.intent === 'WHEEL' ? 'Wheel' : 'Stockpiling') + ', cost ' + escapeHtml(Number(p.coveredBasis).toFixed(2)) + (p.intent !== 'WHEEL' && p.sticker ? ', target ' + escapeHtml(Number(p.sticker).toFixed(2)) : '') + ')' : '') }

  // the filters work on the rows already on the page (no new request): which account, which kind of trade
  var NO_ACCOUNT = '(no account)'
  function kindOf(p) { return p.condor ? 'CONDOR' : p.spread ? 'SPREAD' : p.strategy === 'COVERED_CALL' ? 'CC' : 'PUT' }
  function accountOf(p) { return p.account || NO_ACCOUNT }
  function accountsIn(rows) { var seen = {}; rows.forEach(function (p) { seen[accountOf(p)] = true }); return Object.keys(seen).sort() }
  function filterRows(rows) {
    return rows.filter(function (p) { return (!state.account || accountOf(p) === state.account) && (!state.type || kindOf(p) === state.type) })
  }
  // the same totals the server works out, for the rows left after filtering
  function summaryFor(rows) {
    var priced = rows.filter(function (p) { return p.priced })
    var sum = function (f) { return Math.round(priced.reduce(function (t, p) { return t + (Number(f(p)) || 0) }, 0) * 100) / 100 }
    return {
      total: rows.length, priced: priced.length, maxProfitTotal: sum(function (p) { return p.maxProfit }), expectedModelTotal: sum(function (p) { return p.expectedModel }),
      expectedHistoryTotal: sum(function (p) { return p.expectedHistory }), expectedHistoryCount: priced.filter(function (p) { return p.expectedHistory !== null && p.expectedHistory !== undefined }).length,
      plNowTotal: sum(function (p) { return p.plNow }),
      avgProbProfit: priced.length ? Math.round((priced.reduce(function (t, p) { return t + p.probProfit }, 0) / priced.length) * 1000) / 10 : null,
      flagged: rows.filter(function (p) { return p.flags.some(function (f) { return f.level === 'warn' }) }).length
    }
  }
  function filterHtml(d) {
    if (!d.positions.length) return ''
    var accounts = accountsIn(d.positions)
    if (state.account && accounts.indexOf(state.account) < 0) state.account = ''
    function opt(v, label, cur) { return '<option value="' + escapeHtml(v) + '"' + (v === cur ? ' selected' : '') + '>' + escapeHtml(label) + '</option>' }
    state.accountList = accounts   // the account drop-down carries a position number, never the account name itself
    var acc = '<select data-filter="account" class="border rounded px-2 py-1 text-sm">' + opt('', 'All accounts', state.account) + accounts.map(function (a, i) { return opt(String(i + 1), a, state.account === a ? String(i + 1) : '') }).join('') + '</select>'
    var typ = '<select data-filter="type" class="border rounded px-2 py-1 text-sm">' + opt('', 'All trade types', state.type) + TYPES.map(function (t) { return opt(t[0], t[1], state.type) }).join('') + '</select>'
    var shown = filterRows(d.positions).length
    var active = state.account || state.type
    return '<div class="flex flex-wrap items-center gap-3 mb-4 text-sm" data-filters><span class="text-gray-500">Show</span>' + acc + typ +
      '<span class="text-gray-500" data-filter-count>' + (active ? escapeHtml(shown) + ' of ' + escapeHtml(d.positions.length) + ' positions' : escapeHtml(d.positions.length) + ' positions') + '</span>' +
      (active ? '<button type="button" data-filter-reset class="text-blue-700 underline">Show all</button>' : '') + '</div>'
  }

  function summaryHtml(d) {
    var s = d.summary
    function card(title, big, sub) { return '<div class="bg-white rounded-lg shadow p-4"><div class="text-xs uppercase text-gray-500">' + escapeHtml(title) + '</div><div class="text-2xl font-bold mt-1">' + big + '</div><div class="text-xs text-gray-500 mt-1">' + sub + '</div></div>' }
    var hist = s.expectedHistoryCount ? card('Expected, your history', '<span class="' + tone(s.expectedHistoryTotal) + '">' + escapeHtml(money(s.expectedHistoryTotal)) + '</span>', 'on ' + escapeHtml(s.expectedHistoryCount) + ' trades with enough closed history')
      : card('Expected, your history', '<span class="text-gray-400">not enough yet</span>', 'needs 5 losing trades of the same kind')
    return '<div class="grid grid-cols-1 md:grid-cols-5 gap-4 mb-4">' +
      card('Open positions priced', escapeHtml(s.priced) + ' <span class="text-base text-gray-500">of ' + escapeHtml(s.total) + '</span>', s.flagged ? escapeHtml(s.flagged) + ' with a warning' : 'none with a warning') +
      card('Average chance of profit', s.avgProbProfit === null ? '-' : escapeHtml(s.avgProbProfit) + '%', 'simple average, 1 minus delta') +
      card('Profit if all go well', '<span class="text-green-700">' + escapeHtml(money(s.maxProfitTotal)) + '</span>', 'premium kept, after commission') +
      card('Expected, model', '<span class="' + tone(s.expectedModelTotal) + '">' + escapeHtml(money(s.expectedModelTotal)) + '</span>', 'chance x profit, less the model loss') +
      hist + '</div>'
  }

  var COLS = [
    ['ticker', 'Position'], ['dte', 'Expires'], ['stock', 'Stock'], ['absDelta', 'Delta'], ['probProfit', 'Chance of profit'], ['maxProfit', 'Keep if it works'],
    ['worstCase', 'If it goes wrong'], ['expectedModel', 'Expected (model)'], ['expectedHistory', 'Expected (your history)'], ['plNow', 'P/L now'], ['flags', 'Watch'], ['px', 'Price now']
  ]
  function sortRows(rows) {
    var k = state.sortKey, dir = state.sortDir
    return rows.slice().sort(function (a, b) {
      var x = k === 'flags' ? a.flags.length : a[k], y = k === 'flags' ? b.flags.length : b[k]
      if (x === null || x === undefined) x = Infinity
      if (y === null || y === undefined) y = Infinity
      if (typeof x === 'string' && typeof y === 'string') return x < y ? -dir : x > y ? dir : 0
      return (x - y) * dir
    })
  }
  function pxCell(p) {
    var v = state.px[p.id]
    return '<div class="flex gap-1 items-center"><input type="number" step="0.01" min="0" data-px-input="' + escapeHtml(p.id) + '" value="' + (v === undefined ? '' : escapeHtml(v)) + '" placeholder="' + escapeHtml(p.stock !== undefined ? p.stock : '') + '" class="border rounded px-1 py-0.5 w-20 text-sm" />' +
      '<button type="button" data-px-go="' + escapeHtml(p.id) + '" class="px-2 py-0.5 text-xs bg-brand-teal text-white rounded">Go</button>' +
      (v === undefined ? '' : '<button type="button" data-px-clear="' + escapeHtml(p.id) + '" class="px-1 text-xs text-gray-500" title="Back to the last close">&times;</button>') + '</div>'
  }
  function rowHtml(p) {
    var head = '<td class="px-3 py-2"><b>' + escapeHtml(p.ticker) + '</b> <span class="text-xs text-gray-500">' + escapeHtml(p.kind) + '</span><div class="text-xs text-gray-500">' + strikes(p) + ' x ' + escapeHtml(p.contracts) + (p.account ? ' &middot; ' + escapeHtml(p.account) : '') + '</div></td>'
    var exp = '<td class="px-3 py-2 whitespace-nowrap">' + escapeHtml(p.expiration) + '<div class="text-xs text-gray-500">' + escapeHtml(p.dte) + ' days</div></td>'
    if (!p.priced) {
      return '<tr data-row="' + escapeHtml(p.id) + '" data-priced="no" class="border-b">' + head + exp + '<td class="px-3 py-2 text-sm text-gray-600" colspan="9">' + escapeHtml(p.error) + (p.flags.length ? '<div>' + p.flags.map(flagChip).join('') + '</div>' : '') + '</td></tr>'
    }
    var stock = '<td class="px-3 py-2 whitespace-nowrap">' + escapeHtml(Number(p.stock).toFixed(2)) + '<div class="text-xs ' + (p.source === 'price-now' ? 'text-blue-700 font-semibold' : 'text-gray-500') + '">' + (p.source === 'price-now' ? 'price now' : 'close ' + escapeHtml(p.snapDate)) + '</div></td>'
    var delta = '<td class="px-3 py-2">' + escapeHtml(Number(p.absDelta).toFixed(2)) + '<div class="text-xs text-gray-500">' + (p.iv === null || p.iv === undefined ? 'IV n/a' : 'IV ' + escapeHtml((p.iv * 100).toFixed(0)) + '%') + '</div></td>'
    var prob = '<td class="px-3 py-2">' + chip(p.probProfit) + (p.spread ? '<div class="text-xs text-gray-500 mt-1" data-spread-odds>between ' + escapeHtml(pct(p.probBetween)) + ' &middot; max loss ' + escapeHtml(pct(p.probMax)) + '</div>' : '') +
      (p.calledAway ? '<div class="text-xs text-gray-500 mt-1" data-cc-odds>called away ' + escapeHtml(pct(p.probAssigned)) + ' &middot; keep shares ' + escapeHtml(pct(p.probKeep)) + '</div>' : '') + '</td>'
    var keep = '<td class="px-3 py-2 text-green-700">' + escapeHtml(money(p.maxProfit)) + '</td>'
    var wrong = '<td class="px-3 py-2 ' + (p.calledAway ? (p.assignmentWins ? 'text-green-700' : p.worstCase > 0 ? 'text-amber-700' : 'text-red-700') : p.worstCase > 0 ? 'text-green-700' : 'text-red-700') + '" data-wrong>' + escapeHtml(money(p.worstCase)) + '<div class="text-xs text-gray-500">' + (p.spread ? 'max loss' : p.calledAway ? escapeHtml(p.calledNote || (p.assignmentWins ? 'if called away (a win)' : 'if called away (a loss)')) : 'average if ITM') + '</div></td>'
    var em = '<td class="px-3 py-2 font-semibold ' + tone(p.expectedModel) + '">' + escapeHtml(money(p.expectedModel)) + '</td>'
    var eh = '<td class="px-3 py-2 font-semibold ' + tone(p.expectedHistory) + '" data-expected-history>' + (p.expectedHistory === null || p.expectedHistory === undefined
      ? '<span class="text-gray-400 font-normal text-xs">' + (p.spread ? 'thin history' : p.calledAway ? 'n/a: outcomes are exact' : 'needs ' + Math.max(0, 5 - (p.history.losers || 0)) + ' more losers') + '</span>' : escapeHtml(money(p.expectedHistory))) + '</td>'
    var pl = '<td class="px-3 py-2 ' + tone(p.plNow) + '">' + escapeHtml(money(p.plNow)) + (p.plEstimated ? ' <span class="text-xs text-blue-700">est.</span>' : '') + '<div class="text-xs text-gray-500">' + (p.captured === null || p.captured === undefined ? '' : escapeHtml(Math.round(p.captured * 100)) + '% captured') + '</div></td>'
    var fl = '<td class="px-3 py-2">' + (p.flags.length ? p.flags.map(flagChip).join('') : '<span class="text-gray-400">-</span>') + '</td>'
    return '<tr data-row="' + escapeHtml(p.id) + '" data-priced="yes" class="border-b hover:bg-gray-50">' + head + exp + stock + delta + prob + keep + wrong + em + eh + pl + fl + '<td class="px-3 py-2">' + pxCell(p) + '</td></tr>'
  }
  function tableHtml(d) {
    var head = COLS.map(function (c) {
      if (c[0] === 'px') return '<th class="px-3 py-2 text-left whitespace-nowrap">' + escapeHtml(c[1]) + '</th>'
      return '<th class="px-3 py-2 text-left cursor-pointer select-none whitespace-nowrap" data-sort="' + c[0] + '">' + escapeHtml(c[1]) + (state.sortKey === c[0] ? (state.sortDir === 1 ? ' &#9650;' : ' &#9660;') : '') + '</th>'
    }).join('')
    if (!d.positions.length) return '<div class="bg-white rounded-lg shadow p-6 text-center text-gray-500 mb-4">' + (d.filtered ? 'No positions match this filter.' : 'No open short puts, covered calls, credit spreads or iron condors.') + '</div>'
    return '<div class="bg-white rounded-lg shadow overflow-x-auto mb-4"><table class="w-full text-sm"><thead><tr class="bg-gray-100">' + head + '</tr></thead><tbody>' + sortRows(d.positions).map(rowHtml).join('') + '</tbody></table></div>'
  }
  function historyHtml(d) {
    var names = { PUT: 'Short puts', CC: 'Covered calls', SPREAD: 'Credit spreads' }
    var cells = ['PUT', 'CC', 'SPREAD'].map(function (k) {
      var h = d.history && d.history[k]
      if (!h || !h.n) return '<div data-history="' + k + '"><div class="font-semibold">' + names[k] + '</div><div class="text-gray-500">no closed trades yet</div></div>'
      return '<div data-history="' + k + '"><div class="font-semibold">' + names[k] + '</div><div>' + escapeHtml(h.n) + ' closed, ' + escapeHtml(pct(h.winRate)) + ' won</div>' +
        '<div class="text-gray-600">average win ' + escapeHtml(money(h.avgWin)) + ', average loss ' + escapeHtml(money(h.avgLoss)) + ' (' + escapeHtml(h.losers) + ' losers' + (h.losers >= 5 ? '' : ', under 5 so not used') + ')</div></div>'
    }).join('')
    return '<div class="bg-white rounded-lg shadow p-4 mb-4"><h3 class="font-bold mb-3">Your closed trades (per contract)</h3><div class="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">' + cells + '</div></div>'
  }
  function notesHtml(d) {
    var w = (d.warnings || []).map(function (x) { return '<li>' + escapeHtml(x) + '</li>' }).join('')
    var sk = d.skipped && d.skipped.length ? '<p class="text-sm mb-3 text-gray-600">Not covered here yet: ' + d.skipped.map(function (s) { return escapeHtml(s.ticker + ' ' + String(s.strategy).replace(/_/g, ' ').toLowerCase()) }).join(', ') + '.</p>' : ''
    return (w ? '<div class="bg-amber-50 border border-amber-300 rounded p-3 mb-4 text-sm"><b>Some data could not be read:</b><ul class="list-disc ml-5">' + w + '</ul></div>' : '') + sk +
      '<div class="text-xs text-gray-500 space-y-1 mb-6">' +
      '<p><b>Chance of profit</b> is 1 minus the short option\'s delta: the chance it expires worthless. The chance the stock <i>touches</i> the strike on the way is roughly double that, so a trade can be under pressure and still finish profitable. For a credit spread the three odds are: full credit (1 minus the short delta), max loss (the long leg\'s delta) and in between, which is valued at the halfway point. An <b>iron condor</b> is read as its put spread plus its call spread: full profit is 1 minus both short deltas (the stock can only finish past one side), and a loss on one side still keeps the other side\'s credit. Max loss is on the wider side.</p>' +
      '<p><b>Delta and volatility are not live.</b> The nightly job takes the last daily close of each option and its stock and solves for the volatility that fits (the free data plan has no greeks). Type a stock price in <b>Price now</b> and the trade is re-worked at that price with the same volatility; its P/L is then an estimate.</p>' +
      '<p><b>Expected (model)</b> = chance of profit x premium kept, plus the rest x the average loss the model gives when the stock finishes beyond the strike. <b>Expected (your history)</b> swaps in your own average losing trade of that kind, once you have at least 5 losers. Your closed losses are mostly trades you bought back, so they understate what an assignment through a big drop would cost.</p>' +
      '<p><b>Covered calls</b> are judged by what the holding is for. On a <b>Wheel</b> holding, being called away is the goal: above your cost (the premium-adjusted cost of the open holding, same account first: dividends, option premiums and the result of shares already sold are folded in, as on Reports > Positions) it is a win and the row shows 100% chance of profit, split into called away and keep shares; below your cost it shows the loss assignment locks in. On a <b>Stockpiling</b> holding being called away is only acceptable at a strike within 5% of the stock\'s target (sticker) price; otherwise the chance of profit is the chance it expires, and the row is flagged <b>failing</b> once it is in the money or at 0.35 delta or more. P/L now is the option leg only, and what the shares do while you hold them is not counted. Without a matching holding the call is judged on its own, like a put. Weekend and holiday gaps mean prices can be a few days old; trades with earnings or an ex-dividend date before expiry are flagged.</p></div>'
  }

  function render(d) {
    state.data = d
    var el = root.document && root.document.getElementById('options-probability-content')
    state.account = state.account && accountsIn(d.positions).indexOf(state.account) >= 0 ? state.account : ''
    var rows = filterRows(d.positions)
    var asOf = d.snapshotDate ? 'prices as of the ' + escapeHtml(d.snapshotDate) + ' close' : 'no prices yet'
    var clear = Object.keys(state.px).length ? '<button type="button" data-px-reset class="text-sm text-blue-700 underline">Back to last close</button>' : ''
    var html = '<div class="flex flex-wrap items-center justify-between mb-4 gap-3"><div><h2 class="text-2xl font-bold text-brand-teal">Options probability</h2><div class="text-sm text-gray-500">Chance each open short option or credit spread finishes profitable, and what that is worth; ' + asOf + '</div></div>' + clear + '</div>' +
      filterHtml(d) + summaryHtml({ summary: summaryFor(rows) }) + tableHtml(Object.assign({}, d, { positions: rows, filtered: rows.length !== d.positions.length })) + historyHtml(d) + notesHtml(d)
    if (el) { el.innerHTML = html; bind(el) }
    return html
  }
  // one click / Enter listener on the container (the rows are rebuilt on every render, so nothing is attached to them)
  function bind(el) {
    if (el._opBound) return
    el._opBound = true
    el.addEventListener('click', function (ev) {
      var t = ev.target && ev.target.closest ? ev.target.closest('[data-px-go],[data-px-clear],[data-px-reset],[data-sort],[data-filter-reset]') : null
      if (!t) return
      if (t.hasAttribute('data-filter-reset')) { state.account = ''; state.type = ''; if (state.data) render(state.data) }
      else if (t.hasAttribute('data-px-go')) applyPrice(Number(t.getAttribute('data-px-go')))
      else if (t.hasAttribute('data-px-clear')) clearPrice(Number(t.getAttribute('data-px-clear')))
      else if (t.hasAttribute('data-px-reset')) clearAll()
      else sort(t.getAttribute('data-sort'))
    })
    el.addEventListener('change', function (ev) {
      var t = ev.target
      if (!t || !t.getAttribute || !t.getAttribute('data-filter')) return
      if (t.getAttribute('data-filter') === 'account') state.account = t.value ? (state.accountList || [])[Number(t.value) - 1] || '' : ''
      else state.type = t.value
      if (state.data) render(state.data)
    })
    el.addEventListener('keydown', function (ev) {
      var t = ev.target
      if (ev.key === 'Enter' && t && t.hasAttribute && t.hasAttribute('data-px-input')) applyPrice(Number(t.getAttribute('data-px-input')))
    })
  }

  function query() {
    var parts = Object.keys(state.px).map(function (id) { return id + ':' + state.px[id] })
    return parts.length ? '?px=' + encodeURIComponent(parts.join(',')) : ''
  }
  async function load() {
    var el = root.document && root.document.getElementById('options-probability-content')
    if (el && !state.data) el.innerHTML = '<div class="text-gray-500 p-4">Loading options probability...</div>'
    try {
      var res = await http().get('/api/reports/options-probability' + query())
      state.data = res.data
      render(state.data)
    } catch (e) {
      if (el) el.innerHTML = '<div class="bg-red-50 border border-red-300 rounded p-4 text-sm">The options probability report could not be loaded: ' + escapeHtml((e && e.response && e.response.data && e.response.data.error) || (e && e.message) || 'unknown error') + '</div>'
    }
  }

  function applyPrice(id) {
    var input = root.document && root.document.querySelector('[data-px-input="' + id + '"]')
    var v = input ? Number(input.value) : NaN
    if (!isFinite(v) || v <= 0) { if (input) input.focus(); return load() }
    state.px[id] = v
    return load()
  }
  function clearPrice(id) { delete state.px[id]; return load() }
  function clearAll() { state.px = {}; return load() }
  function sort(key) { if (state.sortKey === key) state.sortDir = -state.sortDir; else { state.sortKey = key; state.sortDir = 1 } if (state.data) render(state.data) }

  root.OptionsProbability = { render: render, escapeHtml: escapeHtml, levelFor: levelFor, _state: state }
  root.loadOptionsProbability = load
  root.opApplyPrice = applyPrice
  root.opClearPrice = clearPrice
  root.opClearAll = clearAll
  root.opSort = sort
  root.opSetFilter = function (which, value) { state[which === 'account' ? 'account' : 'type'] = value || ''; if (state.data) render(state.data) }
})(typeof window !== 'undefined' ? window : this)
