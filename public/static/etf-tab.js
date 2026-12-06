// Companies/ETFs screen: the ETFs tab. ETFs live in the same table as companies (kind = 'etf') but never get research,
// so they have their own list here. Everything that comes from the database or from Yahoo is escaped before it touches the page.
(function (root) {
  var MIN_VOLUME = 500000
  var TAB_KEY = 'companiesTab'
  var state = { tab: 'companies', rows: [] }
  try { if (root.localStorage && root.localStorage.getItem(TAB_KEY) === 'etfs') state.tab = 'etfs' } catch (e) { /* storage may be blocked */ }

  function escapeHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    })
  }

  // An index has no share volume: it is exempt from the volume rule
  function isIndexTicker(t) { return /^[\^$]/.test(String(t || '')) }

  function fmtDate(s) {
    var v = String(s || '')
    if (!v) return '-'
    var d = new Date(v.indexOf('T') < 0 ? v.replace(' ', 'T') + 'Z' : v)   // the database stamps UTC without a zone
    return isNaN(d.getTime()) ? '-' : d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
  }

  function statusFor(r) {
    if (isIndexTicker(r.ticker)) return { key: 'index', label: 'Index: no volume check', cls: 'bg-gray-100 text-gray-600' }
    var v = r.avg_volume
    if (v === null || v === undefined || v === '') {
      return r.avg_volume_checked_at
        ? { key: 'unavailable', label: 'Volume unavailable', cls: 'bg-amber-100 text-amber-800' }
        : { key: 'unchecked', label: 'Not checked yet', cls: 'bg-gray-100 text-gray-600' }
    }
    return Number(v) > MIN_VOLUME
      ? { key: 'ok', label: 'OK', cls: 'bg-green-100 text-green-800' }
      : { key: 'low', label: 'Below 500,000: not scanned', cls: 'bg-red-100 text-red-700' }
  }

  function rowsHtml(rows) {
    var list = (rows || []).slice().sort(function (a, b) { return String(a.ticker) < String(b.ticker) ? -1 : String(a.ticker) > String(b.ticker) ? 1 : 0 })
    if (!list.length) return '<tr><td colspan="6" class="text-center py-4 text-gray-500">No ETFs yet. Click "Add ETF" to get started.</td></tr>'
    return list.map(function (r) {
      var st = statusFor(r)
      var vol = r.avg_volume === null || r.avg_volume === undefined || r.avg_volume === '' ? '-' : Number(r.avg_volume).toLocaleString('en-US')
      var name = !r.company_name || r.company_name === r.ticker ? '<span class="text-gray-400">name pending</span>' : escapeHtml(r.company_name)
      return '<tr data-etf-row="' + escapeHtml(r.ticker) + '" class="border-b border-gray-200 hover:bg-gray-50">' +
        '<td class="px-4 py-3 font-semibold">' + escapeHtml(r.ticker) + '</td>' +
        '<td class="px-4 py-3">' + name + '</td>' +
        '<td class="px-4 py-3 text-right">' + vol + '</td>' +
        '<td class="px-4 py-3 text-center text-sm text-gray-600">' + escapeHtml(fmtDate(r.avg_volume_checked_at)) + '</td>' +
        '<td class="px-4 py-3 text-center"><span data-etf-status="' + st.key + '" class="px-2 py-0.5 rounded text-xs ' + st.cls + '">' + escapeHtml(st.label) + '</span></td>' +
        '<td class="px-4 py-3 text-center"><button onclick="deleteCompany(' + Number(r.id) + ')" class="text-red-600 hover:text-red-800" title="Remove ' + escapeHtml(r.ticker) + '"><i class="fas fa-trash"></i></button></td>' +
        '</tr>'
    }).join('')
  }

  function cardHtml(rows) {
    return '<div class="overflow-x-auto"><table class="w-full"><thead><tr class="bg-gray-100 text-left text-sm">' +
      '<th class="px-4 py-3">Ticker</th><th class="px-4 py-3">Name</th><th class="px-4 py-3 text-right">Avg daily volume (3 mo)</th>' +
      '<th class="px-4 py-3 text-center">Checked</th><th class="px-4 py-3 text-center">Status</th><th class="px-4 py-3 text-center">Actions</th>' +
      '</tr></thead><tbody id="etf-table">' + rowsHtml(rows) + '</tbody></table></div>' +
      '<div class="px-4 py-3 text-sm text-gray-600 border-t border-gray-200 space-y-1">' +
      '<p>An ETF can be added only if it is an ETF (or an index) and averages more than 500,000 shares a day over the last 3 months. No research is ever started for an ETF.</p>' +
      '<p>The Reversal and Trend scans cover every ETF here that is above 500,000 or not yet checked. Volume is refreshed nightly, 10 ETFs at a time, and an ETF that falls below 500,000 is flagged in red and skipped by the scans, not removed.</p>' +
      '</div>'
  }

  function section() { return root.document && root.document.getElementById('companies-section') }

  function ensureCard() {
    var sec = section()
    if (!sec) return null
    var card = root.document.getElementById('etf-card')
    if (!card) {
      card = root.document.createElement('div')
      card.id = 'etf-card'
      card.className = 'card hidden'
      sec.appendChild(card)
    }
    return card
  }

  // Shows the Companies or the ETFs side: the other card, the roster filter and the Add button follow the tab.
  function apply() {
    var doc = root.document, sec = section()
    if (!sec) return
    var etf = state.tab === 'etfs'
    var card = ensureCard()
    var stock = Array.prototype.filter.call(sec.children, function (el) { return el.classList.contains('card') && el.id !== 'etf-card' })[0]
    if (stock) stock.classList.toggle('hidden', etf)
    card.classList.toggle('hidden', !etf)
    ;['companies-filter', 'companies-filter-count'].forEach(function (id) {
      var el = doc.getElementById(id)
      if (el) el.classList.toggle('hidden', etf)
    })
    var label = doc.getElementById('companies-add-label')
    if (label) label.textContent = etf ? 'Add ETF' : 'Add Company'
    doc.querySelectorAll('[data-companies-tab]').forEach(function (b) {
      var on = b.getAttribute('data-companies-tab') === state.tab
      b.className = 'px-4 py-2 rounded font-semibold text-sm ' + (on ? 'bg-brand-teal text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')
    })
  }

  function update(rows) {
    state.rows = Array.isArray(rows) ? rows : []
    var card = ensureCard()
    if (card) card.innerHTML = cardHtml(state.rows)
    apply()
  }

  function setTab(tab) {
    state.tab = tab === 'etfs' ? 'etfs' : 'companies'
    try { if (root.localStorage) root.localStorage.setItem(TAB_KEY, state.tab) } catch (e) { /* storage may be blocked */ }
    apply()
  }

  function showForm() {
    var doc = root.document
    var old = doc.getElementById('etf-form-modal')
    if (old) old.remove()
    var modal = doc.createElement('div')
    modal.id = 'etf-form-modal'
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
    modal.innerHTML = '<div class="bg-white rounded-lg p-6 max-w-lg w-full"><h3 class="text-2xl font-bold text-brand-teal mb-4">Add ETF</h3>' +
      '<form id="etfForm"><label class="block text-gray-700 mb-2">Ticker Symbol *</label>' +
      '<input type="text" name="ticker" placeholder="e.g., SPY, XLE, ^SPX" class="w-full px-4 py-2 border border-gray-300 rounded-lg uppercase" required autocomplete="off" maxlength="13">' +
      '<p class="text-sm text-gray-500 mt-1">The ETF is checked with Yahoo first: it must be an ETF (or an index) and average more than 500,000 shares a day over the last 3 months. No research is started for an ETF.</p>' +
      '<div data-etf-error class="text-red-600 text-sm mt-3 min-h-[1.25rem]"></div>' +
      '<div class="flex gap-4 mt-4"><button type="submit" class="btn-primary flex-1" data-etf-save>Add ETF</button>' +
      '<button type="button" class="btn-secondary flex-1" data-etf-cancel>Cancel</button></div></form></div>'
    doc.body.appendChild(modal)
    var form = modal.querySelector('#etfForm'), err = modal.querySelector('[data-etf-error]'), save = modal.querySelector('[data-etf-save]')
    modal.querySelector('[data-etf-cancel]').addEventListener('click', function () { modal.remove() })
    modal.addEventListener('click', function (e) { if (e.target === modal) modal.remove() })
    form.addEventListener('submit', async function (e) {
      e.preventDefault()
      var ticker = String(form.elements.ticker.value || '').trim().toUpperCase()
      err.textContent = ''
      save.disabled = true
      save.textContent = 'Checking...'
      try {
        var http = typeof api !== 'undefined' ? api : root.api
        var res = await http.post('/api/etfs', { ticker: ticker })
        modal.remove()
        if (typeof root.loadCompanies === 'function') root.loadCompanies()
        if (typeof root.showNotification === 'function') root.showNotification((res && res.data && res.data.company_name || ticker) + ' added to your ETFs.', 'success')
      } catch (ex) {
        save.disabled = false
        save.textContent = 'Add ETF'
        err.textContent = (ex && ex.response && ex.response.data && ex.response.data.error) || 'Could not add the ETF.'
      }
    })
  }

  // The Add button: an ETF on the ETFs tab, a company on the Companies tab
  function addForCurrentTab() {
    if (state.tab === 'etfs') showForm()
    else if (typeof root.showCompanyForm === 'function') root.showCompanyForm()
  }

  var apiOut = { MIN_VOLUME: MIN_VOLUME, escapeHtml: escapeHtml, isIndexTicker: isIndexTicker, statusFor: statusFor, rowsHtml: rowsHtml, cardHtml: cardHtml,
    update: update, apply: apply, setTab: setTab, getTab: function () { return state.tab }, showForm: showForm, addForCurrentTab: addForCurrentTab }
  root.EtfTab = apiOut
  root.setCompaniesTab = setTab
  root.addForCurrentTab = addForCurrentTab
  if (typeof module !== 'undefined' && module.exports) module.exports = apiOut
})(typeof window !== 'undefined' ? window : globalThis)
