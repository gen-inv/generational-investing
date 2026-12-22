/* Buy-Write: buy the shares and sell a call against them in one step, analysed before anything is saved.
 * Same look as the other trade windows (ModalKit); light-blue header. The maths is Calc.buyWriteAnalysis (src/lib/buy-write.ts).
 * Save records the stock purchase and the covered call together (POST /api/stocks/buy-write). */

async function showBuyWriteForm() {
  const K = ModalKit
  const S = 'BUY_WRITE'
  let companies, accounts
  try {
    companies = await fetchCompaniesWithResearch()
    const accountsResponse = await api.get('/api/accounts')
    accounts = accountsResponse.data.accounts || accountsResponse.data
    if (companies.length === 0) { alert('Please add companies first before creating a buy-write.'); showSection('companies'); return }
    if (accounts.length === 0) { alert('Please create an account first before creating a buy-write.'); showSection('accounts'); return }
  } catch (error) {
    console.error('Error in showBuyWriteForm:', error)
    alert('Error loading form: ' + (error.message || 'Please try again'))
    return
  }

  const T = K.theme(S)
  const inputCls = `w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none transition text-sm ${T.input}`
  const select = (name, label, optionsHtml, extra) => `
    <div>
      <label class="block text-gray-700 font-semibold mb-1 text-sm">${K.esc(label)} *</label>
      <select name="${name}" ${extra || ''} class="${inputCls}" required>${optionsHtml}</select>
    </div>`
  const pad = n => String(n).padStart(2, '0')
  const nowLocal = new Date()
  const today = `${nowLocal.getFullYear()}-${pad(nowLocal.getMonth() + 1)}-${pad(nowLocal.getDate())}`

  const m = K.open({
    id: 'buy-write-modal',
    strategy: S,
    icon: 'fa-link',
    title: 'Add Buy-Write',
    subtitle: 'Buy the shares and sell a call against them - analyse first, then save',
    body: `
      <form id="buyWriteForm">
        <div class="bg-gradient-to-br from-gray-50 to-gray-100 p-3 rounded-lg border border-gray-300 mb-4">
          <h4 class="text-sm font-bold text-gray-800 mb-3">Basic Information</h4>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              ${select('company_id', 'Company', `<option value="">Select company...</option>` + companies.map((c, i) => (c.kind === 'etf' && (i === 0 || companies[i - 1].kind !== 'etf') ? '<option value="" disabled>----ETFs----</option>' : '') +
                `<option value="${c.id}" data-buy-price="${c.buy_price || ''}">${K.esc(c.ticker)} - ${K.esc(c.company_name)}</option>`).join(''))}
              <div id="bw-buy-price-info" class="mt-1 text-xs hidden"><span class="text-gray-600">Target Buy Price: </span><span class="font-semibold text-brand-gold" id="bw-target-buy-price"></span></div>
            </div>
            ${select('account_id', 'Account', `<option value="">Select account...</option>` + accounts.map(a => `<option value="${a.id}">${K.esc(K.accountLabel(a.account_name, a.account_type))}</option>`).join(''))}
            ${K.field({ strategy: S, label: 'Trade Date', name: 'trade_date', type: 'date', value: today, required: true })}
          </div>
        </div>

        <div class="${T.panel} p-3 rounded-lg border mb-4">
          <h4 class="text-sm font-bold ${T.panelTitle} mb-3">1. Buy the shares</h4>
          ${K.grid(3,
            K.field({ strategy: S, label: 'Contracts', name: 'quantity', type: 'number', min: 1, step: 1, value: 1, required: true, hint: '1 contract = 100 shares' }) +
            K.field({ strategy: S, label: 'Stock Price per Share', name: 'stock_price', type: 'number', step: '0.001', min: '0.001', required: true }) +
            K.field({ strategy: S, label: 'Stock Commission', name: 'stock_commission', type: 'number', step: '0.01', min: 0, value: 0, hint: 'Cost to buy the shares' }), 0)}
        </div>

        <div class="${T.panel} p-3 rounded-lg border mb-4">
          <h4 class="text-sm font-bold ${T.panelTitle} mb-3">2. Sell the call</h4>
          ${K.grid(4,
            K.field({ strategy: S, label: 'Strike Price', name: 'strike_price', type: 'number', step: '0.001', min: '0.001', required: true, hint: 'At the money or slightly in the money' }) +
            K.field({ strategy: S, label: 'Premium Per Share', name: 'premium', type: 'number', step: '0.001', min: '0.001', required: true }) +
            K.field({ strategy: S, label: 'Expiration Date', name: 'expiration_date', type: 'date', required: true }) +
            K.field({ strategy: S, label: 'Option Commission', name: 'option_commission', type: 'number', step: '0.01', min: 0, value: 0, hint: 'Cost to sell the call' }), 0)}
        </div>

        ${K.analysisPanel('bw-analysis', S, 'Live Analysis (both legs together)')}
        <div class="mb-4">${K.field({ strategy: S, label: 'Notes', name: 'notes', type: 'textarea', placeholder: 'Optional notes' })}</div>
        ${K.buttons({ strategy: S, submitLabel: 'Save Buy-Write', submitIcon: 'fa-save' })}
      </form>`
  })

  const form = m.qs('#buyWriteForm')
  const panel = m.qs('#bw-analysis')
  let targetBuyPrice = 0
  const val = name => form.elements[name].value
  const num = name => parseFloat(val(name))

  function scenarioTable(a) {
    const cell = (v, cls) => `<td class="px-2 py-1 text-right ${cls || ''}">${K.esc(v)}</td>`
    const tone = n => (n == null ? '' : n >= 0 ? 'text-green-700' : 'text-red-700')
    return `
      <div class="mt-3" data-mk="scenarios">
        <h5 class="text-xs font-bold text-gray-700 mb-1">If the stock moves by expiration</h5>
        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead><tr class="text-gray-600">
              <th class="px-2 py-1 text-left font-semibold">Stock change</th>
              ${a.scenarios.map(s => `<th class="px-2 py-1 text-right font-semibold">${s.move > 0 ? '+' : ''}${Math.round(s.move * 100)}%</th>`).join('')}
            </tr></thead>
            <tbody>
              <tr class="border-t border-gray-200"><td class="px-2 py-1 text-left text-gray-700">Stock at expiry</td>${a.scenarios.map(s => cell(K.fmt.money(s.stockAtExpiry))).join('')}</tr>
              <tr class="border-t border-gray-200"><td class="px-2 py-1 text-left text-gray-700">Call</td>${a.scenarios.map(s => cell(s.called ? 'Called away' : 'Expires', 'text-gray-600')).join('')}</tr>
              <tr class="border-t border-gray-200"><td class="px-2 py-1 text-left text-gray-700">Profit / loss</td>${a.scenarios.map(s => cell(K.fmt.money(s.profit, { plus: true }), 'font-semibold ' + tone(s.profit))).join('')}</tr>
              <tr class="border-t border-gray-200"><td class="px-2 py-1 text-left text-gray-700">Return</td>${a.scenarios.map(s => cell(K.fmt.pct(s.ret), tone(s.ret))).join('')}</tr>
              <tr class="border-t border-gray-200"><td class="px-2 py-1 text-left text-gray-700">Annualized</td>${a.scenarios.map(s => cell(K.fmt.pct(s.annualized, 1), tone(s.annualized))).join('')}</tr>
            </tbody>
          </table>
        </div>
        <p class="text-xs text-gray-500 mt-1">Stock and call outcomes at expiration, on the cash needed to open both legs. Gains are capped at the strike.</p>
      </div>`
  }

  function update() {
    const dte = Calc.daysBetween(val('trade_date'), val('expiration_date'))
    const a = Calc.buyWriteAnalysis({
      contracts: val('quantity'), stockPrice: val('stock_price'), strike: val('strike_price'), premium: val('premium'),
      stockCommission: val('stock_commission'), optionCommission: val('option_commission'), daysToExpiry: dte
    })
    if (!a.ready) { K.renderAnalysis(panel, [], [], 'Enter contracts, stock price, strike and premium to see the analysis'); return }
    const ann = r => (r == null ? '' : `${K.fmt.pct(r, 1)} annualized`)
    const price = num('stock_price')
    const warnings = []
    if (a.lockedInLoss) warnings.push(`Even if the shares are called away at the strike, this trade loses ${K.fmt.money(Math.abs(a.profitIfCalled))}: the strike is below your net cost of ${K.fmt.money(a.breakeven)} per share.`)
    if (a.inTheMoney) warnings.push('In-the-money call: it can be assigned before expiry, especially just before an ex-dividend date. Check the ex-dividend date before you place the trade.')
    if (dte !== null && dte <= 0 && val('expiration_date')) warnings.push('The call expires on or before the trade date.')
    if (targetBuyPrice > 0 && price > targetBuyPrice) warnings.push(`The stock price ${K.fmt.money(price)} is above your research target buy price of ${K.fmt.money(targetBuyPrice)}.`)

    const strikeNote = a.strikeVsPrice == null ? '' : a.strikeVsPrice === 0 ? 'at the money' : `${K.fmt.pct(Math.abs(a.strikeVsPrice), 1)} ${a.strikeVsPrice < 0 ? 'in the money' : 'out of the money'}`
    K.renderAnalysis(panel, [
      { label: 'Shares', value: String(a.shares), sub: `${a.contracts} contract${a.contracts === 1 ? '' : 's'}` },
      { label: 'Stock cost', value: K.fmt.money(a.stockCost) },
      { label: 'Call premium received', value: K.fmt.money(a.grossPremium, { plus: true }), tone: 'good' },
      { label: 'Commissions (both legs)', value: K.fmt.money(a.commissions) },
      { label: 'Cash required (net debit)', value: K.fmt.money(a.netDebit), tone: 'bad', total: true },
      { label: 'Return if called away', value: K.fmt.pct(a.returnIfCalled), sub: `${K.fmt.money(a.profitIfCalled, { plus: true })} ${ann(a.annualizedIfCalled)}`.trim(), tone: a.profitIfCalled >= 0 ? 'good' : 'bad' },
      { label: 'Return if Call Expires Worthless', value: K.fmt.pct(a.returnIfWorthless), sub: `${K.fmt.money(a.profitIfWorthless, { plus: true })} ${ann(a.annualizedIfWorthless)}`.trim(), tone: a.profitIfWorthless >= 0 ? 'good' : 'bad' },
      { label: 'Break-even price', value: K.fmt.money(a.breakeven) + ' / share', sub: 'also your cost basis if the call expires' },
      { label: 'Downside protection', value: K.fmt.pct(a.downsideProtection), sub: 'stock can fall this far before you lose money' },
      { label: 'Call strike', value: K.fmt.money(num('strike_price')), sub: strikeNote },
      { label: 'Intrinsic value', value: K.fmt.money(a.intrinsic) + ' / share' },
      { label: 'Time value', value: K.fmt.money(a.timeValue) + ' / share', sub: 'the part of the premium you are paid for waiting', tone: a.timeValue > 0 ? 'good' : 'bad' },
      { label: 'Days to expiry', value: a.daysToExpiry == null ? '-' : String(a.daysToExpiry) }
    ], warnings)
    panel.insertAdjacentHTML('beforeend', scenarioTable(a))
  }

  form.addEventListener('input', update)
  form.addEventListener('change', update)
  m.qs('[name="company_id"]').addEventListener('change', e => {
    const buyPrice = e.target.options[e.target.selectedIndex].dataset.buyPrice
    const info = m.qs('#bw-buy-price-info')
    if (buyPrice && buyPrice !== 'null') {
      targetBuyPrice = parseFloat(buyPrice) || 0
      info.classList.remove('hidden')
      m.qs('#bw-target-buy-price').textContent = '$' + targetBuyPrice.toFixed(2)
    } else { targetBuyPrice = 0; info.classList.add('hidden') }
    update()
  })
  m.qs('[data-mk="cancel"]').addEventListener('click', m.close)
  update()

  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const company = companies.find(c => c.id === parseInt(val('company_id')))
    if (!company) { alert('Please select a company'); return }
    const dte = Calc.daysBetween(val('trade_date'), val('expiration_date'))
    if (dte !== null && dte < 0) { alert('The call cannot expire before the trade date'); return }
    const data = {
      company_id: company.id,
      account_id: parseInt(val('account_id')),
      quantity: parseInt(val('quantity')),
      stock_price: parseFloat(val('stock_price')),
      stock_commission: parseFloat(val('stock_commission')) || 0,
      strike_price: parseFloat(val('strike_price')),
      premium: parseFloat(val('premium')),
      option_commission: parseFloat(val('option_commission')) || 0,
      expiration_date: val('expiration_date'),
      trade_date: val('trade_date'),
      notes: val('notes') || null
    }
    try {
      await api.post('/api/stocks/buy-write', data)
      m.el.remove()
      if (typeof loadStocks === 'function') loadStocks()
      if (typeof loadOptions === 'function') loadOptions()
      if (typeof loadDashboard === 'function') loadDashboard()
      alert('Buy-write recorded: shares bought and covered call sold.')
    } catch (error) {
      alert(error.response?.data?.error || 'Failed to record buy-write')
    }
  })
}
