// Global state
let token = localStorage.getItem('token') || null
let currentUser = null
let accountsList = []

// Chart instances for cleanup
let portfolioValueChart = null
let accountDistributionChart = null
let monthlyPLChart = null

// API Base URL
const API_BASE = window.location.origin

// Research API: this site's own /api/research routes. They need the login token, which the
// interceptor and researchFetch below add.
const RESEARCH_API_BASE = API_BASE

// Axios instance with auth header
const api = axios.create({
    baseURL: API_BASE
})

api.interceptors.request.use(config => {
    if (token) {
        config.headers.Authorization = `Bearer ${token}`
    }
    return config
})

// Research calls made with plain axios get the login token too (only for this site's /api/research routes).
axios.interceptors.request.use(config => {
    if (token && typeof config.url === 'string' && config.url.startsWith(`${RESEARCH_API_BASE}/api/research/`)) {
        config.headers.Authorization = `Bearer ${token}`
    }
    return config
})

// fetch() to a research route, with the login token
function researchFetch(path, options = {}) {
    return fetch(`${RESEARCH_API_BASE}/api/research${path}`, { ...options, headers: { ...(options.headers || {}), Authorization: `Bearer ${token}` } })
}

// A 401 on any signed-in call means the saved token is no longer valid (expired, or issued before tokens were signed): sign out.
api.interceptors.response.use(response => response, error => {
    const url = (error.config && error.config.url) || ''
    if (error.response && error.response.status === 401 && token && !url.includes('/api/auth/')) {
        logout()
    }
    return Promise.reject(error)
})

// Research findings cache
let researchFindingsCache = null
let researchFindingsCacheTime = null
const RESEARCH_CACHE_TTL = 5 * 60 * 1000 // 5 minutes

// Fetch research findings from API
async function fetchResearchFindings() {
    // Return cached data if still fresh
    if (researchFindingsCache && researchFindingsCacheTime && 
        (Date.now() - researchFindingsCacheTime < RESEARCH_CACHE_TTL)) {
        return researchFindingsCache
    }
    
    try {
        const response = await axios.get(`${RESEARCH_API_BASE}/api/research/findings`)
        const findings = response.data.findings || []
        
        // Create lookup map by ticker for easy access
        const findingsMap = {}
        findings.forEach(finding => {
            findingsMap[finding.symbol] = finding
        })
        
        researchFindingsCache = findingsMap
        researchFindingsCacheTime = Date.now()
        
        return findingsMap
    } catch (error) {
        console.error('Error fetching research findings:', error)
        return {}
    }
}

// Auto-trigger dividend fetch on Monday mornings
async function checkAndTriggerWeeklyDividendFetch() {
    try {
        const now = new Date()
        const dayOfWeek = now.getDay() // 0 = Sunday, 1 = Monday, etc.
        
        // Only run on Mondays (1)
        if (dayOfWeek !== 1) {
            return
        }
        
        // Check if we've already run today
        const lastFetchDate = localStorage.getItem('lastDividendAutoFetch')
        const today = now.toISOString().split('T')[0] // YYYY-MM-DD
        
        if (lastFetchDate === today) {
            console.log('[AUTO-FETCH] Already ran dividend fetch today')
            return
        }
        
        console.log('[AUTO-FETCH] Monday detected - triggering weekly dividend fetch')
        
        // Trigger the fetch in the background (202 response expected)
        api.post('/api/dividend-repository/fetch')
            .then(response => {
                if (response.status === 202 || response.status === 200) {
                    console.log('[AUTO-FETCH] Dividend fetch started successfully:', response.data)
                    localStorage.setItem('lastDividendAutoFetch', today)
                    // Optional: show subtle notification
                    // showNotification('Weekly dividend fetch started in background', 'info')
                } else {
                    console.warn('[AUTO-FETCH] Unexpected response status:', response.status)
                }
            })
            .catch(error => {
                console.error('[AUTO-FETCH] Failed to trigger dividend fetch:', error)
            })
        
    } catch (error) {
        console.error('[AUTO-FETCH] Error in auto-trigger check:', error)
    }
}

// Notification function for user feedback
function showNotification(message, type = 'success') {
    const notification = document.createElement('div')
    notification.className = `fixed top-4 right-4 px-6 py-4 rounded-lg shadow-lg z-50 transform transition-all duration-300 ${
        type === 'success' ? 'bg-green-500 text-white' : 
        type === 'error' ? 'bg-red-500 text-white' : 
        'bg-blue-500 text-white'
    }`
    notification.innerHTML = `
        <div class="flex items-center gap-3">
            <i class="fas ${type === 'success' ? 'fa-check-circle' : type === 'error' ? 'fa-exclamation-circle' : 'fa-info-circle'}"></i>
            <span>${message}</span>
        </div>
    `
    document.body.appendChild(notification)
    
    // Animate in
    setTimeout(() => notification.style.transform = 'translateY(0)', 10)
    
    // Remove after 3 seconds
    setTimeout(() => {
        notification.style.transform = 'translateX(400px)'
        setTimeout(() => notification.remove(), 300)
    }, 3000)
}

// Initialize app
document.addEventListener('DOMContentLoaded', async () => {
    if (token) {
        showMainApp()
        await loadAccountsList()
        loadDashboard()
    }
    
    // Initialize Daily Trade calculations
    initializeDailyTradeCalculations()
    
    // Check for research query parameter
    checkResearchQueryParameter()
})

// Check for ?research=SYMBOL query parameter from research site
function checkResearchQueryParameter() {
    const urlParams = new URLSearchParams(window.location.search)
    const researchSymbol = urlParams.get('research')
    
    if (researchSymbol) {
        console.log(`[RESEARCH] Deep link detected for symbol: ${researchSymbol}`)
        
        // Wait for user to be logged in
        if (token) {
            // Open research modal immediately
            setTimeout(() => {
                openResearchModal(researchSymbol)
            }, 500)
        } else {
            // Store symbol and open after login
            localStorage.setItem('pendingResearchSymbol', researchSymbol)
        }
        
        // Clean up URL without refreshing page
        const cleanUrl = window.location.pathname
        window.history.replaceState({}, document.title, cleanUrl)
    }
    
    // Check if there's a pending research symbol after login
    const pendingSymbol = localStorage.getItem('pendingResearchSymbol')
    if (pendingSymbol && token) {
        localStorage.removeItem('pendingResearchSymbol')
        setTimeout(() => {
            openResearchModal(pendingSymbol)
        }, 500)
    }
}

// ============================================================================
// AUTH FUNCTIONS
// ============================================================================

function showLogin() {
    document.getElementById('login-form').classList.remove('hidden')
    document.getElementById('register-form').classList.add('hidden')
}

function showRegister() {
    document.getElementById('login-form').classList.add('hidden')
    document.getElementById('register-form').classList.remove('hidden')
}

document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault()
    const formData = new FormData(e.target)
    const data = {
        email: formData.get('email'),
        password: formData.get('password')
    }
    
    try {
        const response = await axios.post('/api/auth/login', data)
        token = response.data.token
        currentUser = response.data.user
        localStorage.setItem('token', token)
        showMainApp()
        await loadAccountsList()
        loadDashboard()
    } catch (error) {
        alert(error.response?.data?.error || 'Login failed')
    }
})

document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault()
    const formData = new FormData(e.target)
    const data = {
        name: formData.get('name'),
        email: formData.get('email'),
        password: formData.get('password')
    }
    
    try {
        const response = await axios.post('/api/auth/register', data)
        token = response.data.token
        currentUser = response.data.user
        localStorage.setItem('token', token)
        showMainApp()
        await loadAccountsList()
        loadDashboard()
    } catch (error) {
        alert(error.response?.data?.error || 'Registration failed')
    }
})

function logout() {
    token = null
    currentUser = null
    localStorage.removeItem('token')
    if (typeof MenuSettings !== 'undefined') MenuSettings.reset()
    document.getElementById('auth-screen').classList.remove('hidden')
    document.getElementById('main-app').classList.add('hidden')
    showLogin()
}

// ============================================================================
// USER PROFILE FUNCTIONS
// ============================================================================

async function loadUserProfile() {
    try {
        const response = await api.get('/api/user/profile')
        currentUser = response.data
        
        // Update UI with user info
        const nameDisplay = document.getElementById('user-name-display')
        const emailDisplay = document.getElementById('user-email-display')
        
        if (nameDisplay) {
            nameDisplay.textContent = currentUser.name || currentUser.email
        }
        if (emailDisplay) {
            emailDisplay.textContent = currentUser.email
        }
    } catch (error) {
        console.error('Failed to load user profile:', error)
    }
}

function toggleUserMenu() {
    const dropdown = document.getElementById('user-dropdown')
    dropdown.classList.toggle('hidden')
    
    // Close dropdown when clicking outside
    if (!dropdown.classList.contains('hidden')) {
        setTimeout(() => {
            document.addEventListener('click', function closeDropdown(e) {
                const container = document.getElementById('user-menu-container')
                if (!container.contains(e.target)) {
                    dropdown.classList.add('hidden')
                    document.removeEventListener('click', closeDropdown)
                }
            })
        }, 10)
    }
}

function showProfileModal() {
    // Close user dropdown
    document.getElementById('user-dropdown').classList.add('hidden')
    
    const modal = document.createElement('div')
    modal.id = 'profile-modal'
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50'
    modal.innerHTML = `
        <div class="bg-white rounded-lg shadow-xl w-full max-w-md p-6">
            <div class="flex justify-between items-center mb-4">
                <h2 class="text-2xl font-bold text-brand-teal">
                    <i class="fas fa-user-edit mr-2"></i>Edit Profile
                </h2>
                <button onclick="document.getElementById('profile-modal').remove()" class="text-gray-500 hover:text-gray-700">
                    <i class="fas fa-times text-xl"></i>
                </button>
            </div>
            
            <form id="profileForm" class="space-y-4">
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">Name</label>
                    <input type="text" name="name" value="${currentUser.name}" required
                        class="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-teal focus:border-transparent">
                </div>
                
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">Email</label>
                    <input type="email" name="email" value="${currentUser.email}" required
                        class="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-teal focus:border-transparent">
                </div>
                
                <div class="flex gap-3 pt-4">
                    <button type="submit" class="flex-1 bg-brand-teal text-white px-4 py-2 rounded-lg hover:bg-opacity-90 transition-colors">
                        <i class="fas fa-save mr-2"></i>Save Changes
                    </button>
                    <button type="button" onclick="document.getElementById('profile-modal').remove()"
                        class="flex-1 bg-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-400 transition-colors">
                        Cancel
                    </button>
                </div>
            </form>
        </div>
    `
    
    document.body.appendChild(modal)
    
    // Handle form submission
    document.getElementById('profileForm').addEventListener('submit', async (e) => {
        e.preventDefault()
        const formData = new FormData(e.target)
        const data = {
            name: formData.get('name'),
            email: formData.get('email')
        }
        
        try {
            const response = await api.put('/api/user/profile', data)
            currentUser = response.data
            
            // Update UI
            await loadUserProfile()
            
            // Show success message
            alert('Profile updated successfully!')
            
            document.getElementById('profile-modal').remove()
        } catch (error) {
            alert(error.response?.data?.error || 'Failed to update profile')
        }
    })
}

function showPasswordModal() {
    // Close user dropdown
    document.getElementById('user-dropdown').classList.add('hidden')
    
    const modal = document.createElement('div')
    modal.id = 'password-modal'
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50'
    modal.innerHTML = `
        <div class="bg-white rounded-lg shadow-xl w-full max-w-md p-6">
            <div class="flex justify-between items-center mb-4">
                <h2 class="text-2xl font-bold text-brand-teal">
                    <i class="fas fa-key mr-2"></i>Change Password
                </h2>
                <button onclick="document.getElementById('password-modal').remove()" class="text-gray-500 hover:text-gray-700">
                    <i class="fas fa-times text-xl"></i>
                </button>
            </div>
            
            <form id="passwordForm" class="space-y-4">
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">Current Password</label>
                    <input type="password" name="current_password" required
                        class="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-teal focus:border-transparent">
                </div>
                
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">New Password</label>
                    <input type="password" name="new_password" required minlength="6"
                        class="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-teal focus:border-transparent">
                    <p class="text-xs text-gray-500 mt-1">Minimum 6 characters</p>
                </div>
                
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">Confirm New Password</label>
                    <input type="password" name="confirm_password" required minlength="6"
                        class="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-brand-teal focus:border-transparent">
                </div>
                
                <div class="flex gap-3 pt-4">
                    <button type="submit" class="flex-1 bg-brand-teal text-white px-4 py-2 rounded-lg hover:bg-opacity-90 transition-colors">
                        <i class="fas fa-check mr-2"></i>Update Password
                    </button>
                    <button type="button" onclick="document.getElementById('password-modal').remove()"
                        class="flex-1 bg-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-400 transition-colors">
                        Cancel
                    </button>
                </div>
            </form>
        </div>
    `
    
    document.body.appendChild(modal)
    
    // Handle form submission
    document.getElementById('passwordForm').addEventListener('submit', async (e) => {
        e.preventDefault()
        const formData = new FormData(e.target)
        const data = {
            current_password: formData.get('current_password'),
            new_password: formData.get('new_password'),
            confirm_password: formData.get('confirm_password')
        }
        
        // Validate passwords match
        if (data.new_password !== data.confirm_password) {
            alert('New passwords do not match')
            return
        }
        
        try {
            await api.put('/api/user/password', {
                current_password: data.current_password,
                new_password: data.new_password
            })
            
            // Show success message
            alert('Password updated successfully!')
            
            document.getElementById('password-modal').remove()
        } catch (error) {
            alert(error.response?.data?.error || 'Failed to update password')
        }
    })
}

function showMainApp() {
    document.getElementById('auth-screen').classList.add('hidden')
    document.getElementById('main-app').classList.remove('hidden')
    
    // Load user profile on app start (non-blocking)
    loadUserProfile().catch(err => {
        console.error('Failed to load user profile:', err)
        // Don't block login if profile load fails
    })

    // Menu choices (Profile > Menu Settings), non-blocking
    if (typeof MenuSettings !== 'undefined') MenuSettings.load()
}

// ============================================================================
// NAVIGATION FUNCTIONS
// ============================================================================

function showSection(sectionName) {
    // A switched-off area (Menu Settings) falls back to the dashboard
    if (typeof MenuSettings !== 'undefined') sectionName = MenuSettings.guard(sectionName)

    // Hide all sections
    document.querySelectorAll('.section').forEach(section => {
        section.classList.add('hidden')
    })
    
    // Hide all daily-trade tab contents (ensure tabs are reset when switching away)
    document.querySelectorAll('.daily-trade-tab-content').forEach(content => {
        content.classList.add('hidden')
    })
    
    // Hide all utility tab contents (ensure utility tabs are reset when switching away)
    document.querySelectorAll('.utility-content').forEach(content => {
        content.classList.add('hidden')
    })
    
    // Hide all report tab contents (ensure report tabs are reset when switching away)
    document.querySelectorAll('.report-tab-content').forEach(content => {
        content.classList.add('hidden')
    })
    
    // Remove active class from all nav links
    document.querySelectorAll('.nav-link').forEach(link => {
        link.classList.remove('active')
    })
    
    // Show selected section
    document.getElementById(`${sectionName}-section`).classList.remove('hidden')
    
    // Add active class to selected nav link
    const activeLink = document.querySelector(`[data-section="${sectionName}"]`)
    if (activeLink) {
        activeLink.classList.add('active')
    }
    
    // Load section data
    switch(sectionName) {
        case 'dashboard':
            loadDashboard()
            break
        case 'companies':
            loadCompanies()
            break
        case 'accounts':
            loadAccounts()
            break
        case 'stocks':
            loadStocks()
            break
        case 'options':
            loadOptions()
            break
        case 'reports':
            // Load Portfolio Overview by default
            showReportTab('overview')
            loadPortfolioOverview()
            break
        case 'daily-trade':
            // Load config first, then show default tab (Performance)
            loadDailyTradeConfig().then(() => {
                showDailyTradeTab('performance')
                // Check for monthly expiration alert on initial load
                checkMonthlyExpirationAlert()
            }).catch(err => {
                console.error('Failed to load Daily Trade config:', err)
                // Still show the tab even if config fails
                showDailyTradeTab('performance')
            })
            break
        case 'utilities':
            // Clear the file input when utilities page loads
            const fileInput = document.getElementById('option-tax-file')
            if (fileInput) {
                fileInput.value = ''
            }
            // Hide any status messages
            const statusDiv = document.getElementById('option-tax-status')
            if (statusDiv) {
                statusDiv.classList.add('hidden')
            }
            // Show the default tab (option-tax)
            showUtilityTab('option-tax')
            break
    }
}

// ============================================================================
// DAILY TRADE (0DTE) FUNCTIONS
// ============================================================================

// Check if today is the Thursday before the 3rd Friday (monthly expiration)
function isThursdayBeforeMonthlyExpiration() {
    const today = new Date()
    const dayOfWeek = today.getDay() // 0 = Sunday, 4 = Thursday
    
    // Only check on Thursdays
    if (dayOfWeek !== 4) {
        return false
    }
    
    // Get the current month and year
    const year = today.getFullYear()
    const month = today.getMonth()
    
    // Find the third Friday of the current month
    // Start with the first day of the month
    const firstDay = new Date(year, month, 1)
    
    // Find the first Friday (day 5)
    let firstFriday = 1
    while (new Date(year, month, firstFriday).getDay() !== 5) {
        firstFriday++
    }
    
    // Third Friday is 14 days after first Friday
    const thirdFriday = firstFriday + 14
    const thirdFridayDate = new Date(year, month, thirdFriday)
    
    // Thursday before third Friday
    const thursdayBefore = new Date(thirdFridayDate)
    thursdayBefore.setDate(thirdFridayDate.getDate() - 1)
    
    // Check if today is that Thursday
    return today.getDate() === thursdayBefore.getDate() &&
           today.getMonth() === thursdayBefore.getMonth() &&
           today.getFullYear() === thursdayBefore.getFullYear()
}

function checkMonthlyExpirationAlert() {
    const alertElement = document.getElementById('dt-monthly-expiration-alert')
    const alertElementPerf = document.getElementById('dt-monthly-expiration-alert-perf')
    
    const shouldShow = isThursdayBeforeMonthlyExpiration()
    
    if (alertElement) {
        if (shouldShow) {
            alertElement.classList.remove('hidden')
        } else {
            alertElement.classList.add('hidden')
        }
    }
    
    if (alertElementPerf) {
        if (shouldShow) {
            alertElementPerf.classList.remove('hidden')
        } else {
            alertElementPerf.classList.add('hidden')
        }
    }
}

function showDailyTradeTab(tabName) {
    // Hide all tab contents
    document.querySelectorAll('.daily-trade-tab-content').forEach(content => {
        content.classList.add('hidden')
    })
    
    // Remove active class from all tab buttons
    document.querySelectorAll('.daily-trade-tab').forEach(tab => {
        tab.classList.remove('active', 'text-orange-600', 'border-b-2', 'border-orange-600')
        tab.classList.add('text-gray-600')
    })
    
    // Show selected tab content
    document.getElementById(`dt-${tabName}-tab`).classList.remove('hidden')
    
    // Add active class to selected tab button
    const activeTab = document.querySelector(`[data-tab="${tabName}"]`)
    if (activeTab) {
        activeTab.classList.add('active', 'text-orange-600', 'border-b-2', 'border-orange-600')
        activeTab.classList.remove('text-gray-600')
    }
    
    // Update rolling window labels when showing performance tab
    if (tabName === 'performance') {
        // Check for monthly expiration warning
        checkMonthlyExpirationAlert()
        updateRollingWindowLabels()
        // Load performance stats (default to 'rolling' to match the "Last X Trades" button as default active state)
        loadPerformanceStats(currentPerformancePeriod || 'rolling')
        // Load recent trades and day of week statistics
        loadRecentTrades()
        loadDayOfWeekStats()
    }
    
    // Special handling for Today's Trading tab
    if (tabName === 'today') {
        // Check for monthly expiration warning
        checkMonthlyExpirationAlert()
        
        // Always set entry date and time to current date/time when tab is opened
        const now = new Date()
        const year = now.getFullYear()
        const month = String(now.getMonth() + 1).padStart(2, '0')
        const day = String(now.getDate()).padStart(2, '0')
        const hours = String(now.getHours()).padStart(2, '0')
        const minutes = String(now.getMinutes()).padStart(2, '0')
        
        const entryDateInput = document.getElementById('dt-entry-date')
        if (entryDateInput) {
            entryDateInput.value = `${year}-${month}-${day}`
        }
        
        const entryTimeInput = document.getElementById('dt-entry-time')
        if (entryTimeInput) {
            entryTimeInput.value = `${hours}:${minutes}`
        }
        
        // Load configuration to set default contracts value
        loadDailyTradeConfig().then(() => {
            // After config loads, set default contracts if not already set
            const contractsInput = document.getElementById('dt-contracts')
            const defaultContracts = parseInt(document.getElementById('dt-default-contracts')?.value || 1)
            if (contractsInput && contractsInput.value === '1') {
                contractsInput.value = defaultContracts
            }
        })
        
        // Initialize calculations
        initializeDailyTradeCalculations()
        
        // Load today's data
        loadActiveTrades()
        loadClosedPositionsToday()
        loadTodayJournal()
    }
}

// Update Performance tab labels with configured rolling window value
function updateRollingWindowLabels() {
    // Get rolling window value from cached configuration
    let rollingWindow = 50 // Default
    
    if (dailyTradeConfigCache && dailyTradeConfigCache.rolling_profit_window) {
        rollingWindow = parseInt(dailyTradeConfigCache.rolling_profit_window)
    } else {
        // Fallback: try to read from DOM if cache not available
        const rollingWindowInput = document.getElementById('dt-rolling-profit-window')
        if (rollingWindowInput && rollingWindowInput.value) {
            rollingWindow = parseInt(rollingWindowInput.value)
        }
    }
    
    // Update filter button text
    const filterButton = document.getElementById('dt-filter-rolling')
    if (filterButton) {
        filterButton.textContent = `Last ${rollingWindow} Trades`
    }
    
    // Update chart title
    const chartTitle = document.getElementById('dt-chart-title')
    if (chartTitle) {
        chartTitle.textContent = `P/L Trend (Last ${rollingWindow} Trades)`
    }
}

// Initialize Daily Trade spread calculations
function initializeDailyTradeCalculations() {
    // Note: Date and time are now set in showDailyTradeTab() before this function is called
    
    // Add listener to strike width to update displays
    const strikeWidthInput = document.getElementById('dt-strike-width')
    if (strikeWidthInput) {
        strikeWidthInput.addEventListener('input', updateStrikeWidthDisplays)
    }
    
    // Add listener to SPX price for recalculation
    const spxPriceInput = document.getElementById('dt-spx-price')
    if (spxPriceInput) {
        spxPriceInput.addEventListener('input', () => {
            updateCallSpreadCalculations()
            updatePutSpreadCalculations()
        })
    }
    
    // Get input elements
    const callShortStrike = document.getElementById('call-short-strike')
    const callTotalCredit = document.getElementById('call-total-credit')
    const putShortStrike = document.getElementById('put-short-strike')
    const putTotalCredit = document.getElementById('put-total-credit')
    
    const callCommission = document.getElementById('call-commission')
    const putCommission = document.getElementById('put-commission')
    const enableCallSpread = document.getElementById('enable-call-spread')
    const enablePutSpread = document.getElementById('enable-put-spread')
    const contractsInput = document.getElementById('dt-contracts')
    
    // Add event listeners for real-time calculations
    if (callShortStrike) callShortStrike.addEventListener('input', () => {
        updateCallSpreadCalculations()
        updateTradeSummary()
    })
    if (callTotalCredit) callTotalCredit.addEventListener('input', () => {
        updateCallSpreadCalculations()
        updateTradeSummary()
    })
    if (putShortStrike) putShortStrike.addEventListener('input', () => {
        updatePutSpreadCalculations()
        updateTradeSummary()
    })
    if (putTotalCredit) putTotalCredit.addEventListener('input', () => {
        updatePutSpreadCalculations()
        updateTradeSummary()
    })
    
    // Add event listeners for commission and contract updates
    if (callCommission) callCommission.addEventListener('input', updateTradeSummary)
    if (putCommission) putCommission.addEventListener('input', updateTradeSummary)
    if (enableCallSpread) enableCallSpread.addEventListener('change', () => {
        updateCallSpreadCalculations()
        updatePutSpreadCalculations()
        updateTradeSummary()
    })
    if (enablePutSpread) enablePutSpread.addEventListener('change', () => {
        updateCallSpreadCalculations()
        updatePutSpreadCalculations()
        updateTradeSummary()
    })
    if (contractsInput) contractsInput.addEventListener('input', () => {
        updateCallSpreadCalculations()
        updatePutSpreadCalculations()
        updateTradeSummary()
    })
    
    // Initial calculation
    updateCallSpreadCalculations()
    updatePutSpreadCalculations()
    updateTradeSummary()
}

// Update strike width displays from configuration
function updateStrikeWidthDisplays() {
    const strikeWidthInput = document.getElementById('dt-strike-width')
    const strikeWidth = strikeWidthInput ? parseInt(strikeWidthInput.value) : 5
    
    // Update the ($X wide) displays in spread titles - show strike width value, not multiplied
    const callSpreadWidthDisplay = document.getElementById('call-spread-width-display')
    const putSpreadWidthDisplay = document.getElementById('put-spread-width-display')
    
    if (callSpreadWidthDisplay) {
        callSpreadWidthDisplay.textContent = `($${strikeWidth} wide)`
    }
    
    if (putSpreadWidthDisplay) {
        putSpreadWidthDisplay.textContent = `($${strikeWidth} wide)`
    }
    
    // Trigger recalculation with new strike width
    updateCallSpreadCalculations()
    updatePutSpreadCalculations()
    updateTradeSummary()
}

// Update contracts hint based on position sizing configuration
function updateContractsHint(config) {
    const hintElement = document.getElementById('dt-contracts-hint')
    if (!hintElement) return
    
    // Check the Quick Entry toggle state
    const toggle = document.getElementById('dt-profit-sizing-toggle')
    const isToggleOn = toggle && toggle.checked
    
    if (!isToggleOn) {
        // Toggle is OFF - always show "Manual Entry"
        hintElement.innerHTML = 'Manual Entry'
        hintElement.className = 'text-xs text-gray-500 mt-1 block'
        return
    }
    
    // Toggle is ON - check position sizing config
    if (config.enable_position_sizing) {
        const sizingType = config.position_sizing_type || 'profit'
        
        if (sizingType === 'profit') {
            // Will be updated by calculateProfitBasedContracts with actual values
            const rollingWindow = config.rolling_profit_window || 50
            hintElement.innerHTML = `Profit-based: Loading... (last ${rollingWindow})`
            hintElement.className = 'text-xs text-orange-600 font-semibold mt-1 block'
        } else if (sizingType === 'account') {
            // Will be updated by calculateAccountBasedContracts with actual values
            const maxLossPct = config.account_max_loss_percent || 4.00
            hintElement.innerHTML = `Account-based: Loading... (${maxLossPct}% max loss)`
            hintElement.className = 'text-xs text-purple-600 font-semibold mt-1 block'
        }
    } else {
        // Config has auto-sizing disabled, fall back to manual
        hintElement.innerHTML = 'Manual Entry'
        hintElement.className = 'text-xs text-gray-500 mt-1 block'
    }
}

// Adjust contracts with +/- buttons
function adjustContracts(delta) {
    const contractsInput = document.getElementById('dt-contracts')
    if (contractsInput) {
        const currentValue = parseInt(contractsInput.value) || 1
        const newValue = Math.max(1, currentValue + delta)
        contractsInput.value = newValue
    }
}

// Update Call Spread calculations
function updateCallSpreadCalculations() {
    // Get strike width from configuration
    const strikeWidthInput = document.getElementById('dt-strike-width')
    const strikeWidth = strikeWidthInput ? parseInt(strikeWidthInput.value) : 5
    
    // Get SPX price (manual override or default)
    const spxPriceInput = document.getElementById('dt-spx-price')
    const spxPrice = spxPriceInput && spxPriceInput.value ? parseFloat(spxPriceInput.value) : 4856.20
    
    const shortStrike = parseFloat(document.getElementById('call-short-strike')?.value || 0)
    const premium = parseFloat(document.getElementById('call-total-credit')?.value || 0)
    
    // Get contracts
    const contracts = parseInt(document.getElementById('dt-contracts')?.value || 1)
    
    // Calculate Total Dollars At Work: spread width × 100 × contracts
    const dollarsAtWork = strikeWidth * 100 * contracts
    
    // Calculate Total Credit: premium × 100 × contracts
    const totalCredit = premium * 100 * contracts
    
    // Calculate distance from SPX
    const distancePoints = (shortStrike - spxPrice).toFixed(2)
    const distancePercent = ((distancePoints / spxPrice) * 100).toFixed(2)
    
    // Update display
    const dollarsAtWorkEl = document.getElementById('call-dollars-at-work')
    const totalCreditEl = document.getElementById('call-total-credit-display')
    const distanceEl = document.getElementById('call-distance')
    
    if (dollarsAtWorkEl) {
        dollarsAtWorkEl.textContent = `$${dollarsAtWork.toFixed(2)}`
    }
    
    if (totalCreditEl) {
        totalCreditEl.textContent = `$${totalCredit.toFixed(2)}`
    }
    
    if (distanceEl) {
        const sign = distancePoints >= 0 ? '+' : ''
        distanceEl.textContent = `${sign}${distancePoints} pts (${distancePercent}%)`
        // Color code based on distance
        if (Math.abs(distancePoints) < 20) {
            distanceEl.className = 'font-semibold text-red-600'
        } else if (Math.abs(distancePoints) < 40) {
            distanceEl.className = 'font-semibold text-yellow-600'
        } else {
            distanceEl.className = 'font-semibold text-green-600'
        }
    }
}

// Update Put Spread calculations
function updatePutSpreadCalculations() {
    // Get strike width from configuration
    const strikeWidthInput = document.getElementById('dt-strike-width')
    const strikeWidth = strikeWidthInput ? parseInt(strikeWidthInput.value) : 5
    
    // Get SPX price (manual override or default)
    const spxPriceInput = document.getElementById('dt-spx-price')
    const spxPrice = spxPriceInput && spxPriceInput.value ? parseFloat(spxPriceInput.value) : 4856.20
    
    const shortStrike = parseFloat(document.getElementById('put-short-strike')?.value || 0)
    const premium = parseFloat(document.getElementById('put-total-credit')?.value || 0)
    
    // Get contracts
    const contracts = parseInt(document.getElementById('dt-contracts')?.value || 1)
    
    // Calculate Total Dollars At Work: spread width × 100 × contracts
    const dollarsAtWork = strikeWidth * 100 * contracts
    
    // Calculate Total Credit: premium × 100 × contracts
    const totalCredit = premium * 100 * contracts
    
    // Calculate distance from SPX
    const distancePoints = (shortStrike - spxPrice).toFixed(2)
    const distancePercent = ((distancePoints / spxPrice) * 100).toFixed(2)
    
    // Update display
    const dollarsAtWorkEl = document.getElementById('put-dollars-at-work')
    const totalCreditEl = document.getElementById('put-total-credit-display')
    const distanceEl = document.getElementById('put-distance')
    
    if (dollarsAtWorkEl) {
        dollarsAtWorkEl.textContent = `$${dollarsAtWork.toFixed(2)}`
    }
    
    if (totalCreditEl) {
        totalCreditEl.textContent = `$${totalCredit.toFixed(2)}`
    }
    
    if (distanceEl) {
        const sign = distancePoints >= 0 ? '+' : ''
        distanceEl.textContent = `${sign}${distancePoints} pts (${distancePercent}%)`
        // Color code based on distance
        if (Math.abs(distancePoints) < 20) {
            distanceEl.className = 'font-semibold text-red-600'
        } else if (Math.abs(distancePoints) < 40) {
            distanceEl.className = 'font-semibold text-yellow-600'
        } else {
            distanceEl.className = 'font-semibold text-green-600'
        }
    }
}

// Update Trade Summary (all summary calculations)
function updateTradeSummary() {
    const callEnabled = document.getElementById('enable-call-spread')?.checked
    const putEnabled = document.getElementById('enable-put-spread')?.checked
    
    const callCredit = callEnabled ? (parseFloat(document.getElementById('call-total-credit')?.value) || 0) : 0
    const putCredit = putEnabled ? (parseFloat(document.getElementById('put-total-credit')?.value) || 0) : 0
    const callCommission = callEnabled ? (parseFloat(document.getElementById('call-commission')?.value) || 0) : 0
    const putCommission = putEnabled ? (parseFloat(document.getElementById('put-commission')?.value) || 0) : 0
    
    const contracts = parseInt(document.getElementById('dt-contracts')?.value || 1)
    const strikeWidthInput = document.getElementById('dt-strike-width')
    const strikeWidth = strikeWidthInput ? parseInt(strikeWidthInput.value) : 5
    
    // Total Premium Credit (per contract)
    const totalCredit = callCredit + putCredit
    
    // Total Commission
    const totalCommission = callCommission + putCommission
    
    // Max Risk calculation
    // For Iron Condor: (Spread Width × Contracts) - (TOTAL Premium × Contracts)
    // For single spread: (Spread Width × Contracts) - (Premium × Contracts)
    const spreadWidth = strikeWidth * 100 // e.g., 5 pts = $500
    
    let maxRisk = 0
    if (callEnabled && putEnabled) {
        // Iron Condor: Max dollars at work on one side, minus TOTAL premium collected
        maxRisk = (spreadWidth * contracts) - (totalCredit * 100 * contracts)
    } else if (callEnabled) {
        // Call spread only
        maxRisk = (spreadWidth * contracts) - (callCredit * 100 * contracts)
    } else if (putEnabled) {
        // Put spread only
        maxRisk = (spreadWidth * contracts) - (putCredit * 100 * contracts)
    }
    
    // Net Credit = (Total Credit * 100 * Contracts) - Total Commission
    const netCredit = (totalCredit * 100 * contracts) - totalCommission
    
    // Update displays
    const totalCreditEl = document.getElementById('dt-total-credit')
    const maxRiskEl = document.getElementById('dt-max-risk')
    const commissionEl = document.getElementById('dt-total-commission')
    const netCreditEl = document.getElementById('dt-net-credit')
    
    if (totalCreditEl) {
        totalCreditEl.textContent = `$${totalCredit.toFixed(2)}`
    }
    
    if (maxRiskEl) {
        maxRiskEl.textContent = `$${maxRisk.toFixed(2)}`
    }
    
    if (commissionEl) {
        commissionEl.textContent = `$${totalCommission.toFixed(2)}`
    }
    
    if (netCreditEl) {
        netCreditEl.textContent = `$${netCredit.toFixed(2)}`
    }
}

// ============================================================================
// DAILY TRADE CONFIGURATION FUNCTIONS
// ============================================================================

// Open configuration modal
function openDailyTradeConfig() {
    const modal = document.getElementById('dt-config-modal')
    if (modal) {
        modal.classList.remove('hidden')
        // Load config when opening modal
        loadDailyTradeConfig()
    }
}

// Close configuration modal
function closeDailyTradeConfig() {
    const modal = document.getElementById('dt-config-modal')
    if (modal) {
        modal.classList.add('hidden')
        // Update displays after closing
        updateStrikeWidthDisplays()
        updateRollingWindowLabels()
    }
}

// Global config cache
let dailyTradeConfigCache = null

// Load Daily Trade configuration
async function loadDailyTradeConfig() {
    try {
        // Ensure accounts are loaded first
        if (!accountsList || accountsList.length === 0) {
            console.log('Loading accounts list...')
            await loadAccountsList()
            console.log('Accounts loaded:', accountsList)
        } else {
            console.log('Using cached accounts:', accountsList)
        }
        
        // Check if user has any accounts
        if (!accountsList || accountsList.length === 0) {
            alert('⚠️ No accounts found!\n\nPlease create at least one account before configuring Daily Trades.\n\nGo to the Accounts section to create your first account.')
            closeDailyTradeConfig()
            return
        }
        
        const response = await api.get('/api/daily-trade/config')
        const config = response.data
        
        // Cache the config
        dailyTradeConfigCache = config
        
        console.log('Config received:', config)
        
        // Check if config modal is visible before populating form fields
        const configModal = document.getElementById('dt-config-modal')
        const isModalVisible = configModal && !configModal.classList.contains('hidden')
        
        if (isModalVisible) {
            // Populate form fields only if modal is open
            const setFieldValue = (id, value) => {
                const element = document.getElementById(id)
                if (element) {
                    element.value = value
                } else {
                    console.warn(`Element not found: ${id}`)
                }
            }
            
            setFieldValue('dt-max-contract-limit', config.max_contract_limit || 25)
            setFieldValue('dt-rolling-profit-window', config.rolling_profit_window || 50)
            setFieldValue('dt-target-premium-min', config.target_premium_min || 10.00)
            setFieldValue('dt-target-premium-max', config.target_premium_max || 15.00)
            setFieldValue('dt-guideline-delta', config.guideline_delta || -0.10)
            setFieldValue('dt-strike-width', config.strike_width || 5)
            setFieldValue('dt-default-contracts', config.default_contracts || 1)
            setFieldValue('dt-profit-target-percent', config.profit_target_percent || 50)
            setFieldValue('dt-atm-proximity-limit', config.atm_proximity_limit || 30)
            setFieldValue('dt-time-exit', config.time_exit ? config.time_exit.substring(0, 5) : '14:00')
            
            // New position sizing fields
            const enablePositionSizing = document.getElementById('dt-enable-position-sizing')
            if (enablePositionSizing) {
                enablePositionSizing.checked = config.enable_position_sizing || false
                // Initialize UI state
                if (typeof togglePositionSizing === 'function') {
                    togglePositionSizing()
                }
            }
            
            // Position sizing type
            const sizingType = config.position_sizing_type || 'profit'
            const profitRadio = document.querySelector('input[name="dt-position-sizing-type"][value="profit"]')
            const accountRadio = document.querySelector('input[name="dt-position-sizing-type"][value="account"]')
            if (sizingType === 'profit' && profitRadio) {
                profitRadio.checked = true
            } else if (sizingType === 'account' && accountRadio) {
                accountRadio.checked = true
            }
            
            // Initialize sizing type UI
            if (typeof toggleSizingType === 'function') {
                toggleSizingType()
            }
            
            // Load account select
            const accountSelect = document.getElementById('dt-default-account')
            if (accountSelect) {
                console.log('Populating account select. Accounts available:', accountsList ? accountsList.length : 0)
                accountSelect.innerHTML = '<option value="">Select account...</option>'
                if (accountsList && accountsList.length > 0) {
                    const accountOptions = accountsList.map(acc => {
                        console.log('Adding account:', acc.id, acc.account_name)
                        return `<option value="${acc.id}" ${acc.id === config.default_account_id ? 'selected' : ''}>${acc.account_name}</option>`
                    }).join('')
                    accountSelect.innerHTML += accountOptions
                    console.log('Account select populated with', accountsList.length, 'accounts')
                } else {
                    console.warn('No accounts available to populate dropdown')
                }
            }
        } else {
            console.log('Config modal not visible, skipping form population')
        }
        
        // Set the Quick Entry toggle based on config
        const quickEntryToggle = document.getElementById('dt-profit-sizing-toggle')
        if (quickEntryToggle && config.enable_position_sizing) {
            quickEntryToggle.checked = true
            // Trigger the toggle to update UI and calculate contracts
            toggleAutoPositionSizing()
        }
        
        // Always update these labels/displays (they exist outside the modal)
        updateRollingWindowLabels()
        updateStrikeWidthDisplays()
        updateContractsHint(config)
        
        console.log('Daily Trade config loaded successfully', config)
    } catch (error) {
        console.error('Error loading Daily Trade config:', error)
        
        // Provide more specific error message
        if (error.response && error.response.status === 401) {
            alert('❌ Authentication failed. Please log in again.')
        } else if (error.message && error.message.includes('accounts')) {
            alert('❌ Failed to load accounts.\n\nPlease ensure you have created at least one account before configuring Daily Trades.')
        } else {
            alert('❌ Failed to load Daily Trade configuration.\n\nPlease try refreshing the page. If the problem persists, check the browser console for details.')
        }
        closeDailyTradeConfig()
    }
}

// Save Daily Trade configuration
async function saveDailyTradeConfig() {
    try {
        const accountValue = document.getElementById('dt-default-account').value
        const config = {
            max_contract_limit: parseInt(document.getElementById('dt-max-contract-limit').value),
            rolling_profit_window: parseInt(document.getElementById('dt-rolling-profit-window').value),
            enable_position_sizing: document.getElementById('dt-enable-position-sizing').checked,
            position_sizing_type: document.querySelector('input[name="dt-position-sizing-type"]:checked').value,
            account_max_loss_percent: parseFloat(document.getElementById('dt-account-max-loss-percent').value),
            target_premium_min: parseFloat(document.getElementById('dt-target-premium-min').value),
            target_premium_max: parseFloat(document.getElementById('dt-target-premium-max').value),
            guideline_delta: parseFloat(document.getElementById('dt-guideline-delta').value),
            strike_width: parseInt(document.getElementById('dt-strike-width').value),
            default_contracts: parseInt(document.getElementById('dt-default-contracts').value),
            profit_target_percent: parseInt(document.getElementById('dt-profit-target-percent').value),
            atm_proximity_limit: parseInt(document.getElementById('dt-atm-proximity-limit').value),
            time_exit: document.getElementById('dt-time-exit').value + ':00',
            default_account_id: accountValue ? parseInt(accountValue) : null
        }
        
        console.log('Saving Daily Trade config:', config)
        
        const response = await api.post('/api/daily-trade/config', config)
        
        console.log('Save response:', response.data)
        
        if (response.data.success) {
            alert('✅ Configuration saved successfully!')
            // Update rolling window labels
            updateRollingWindowLabels()
            // Update contracts hint
            updateContractsHint(config)
            // Close modal
            closeDailyTradeConfig()
        } else {
            alert('Failed to save configuration')
        }
    } catch (error) {
        console.error('Error saving Daily Trade config:', error)
        alert('❌ Failed to save configuration. Please try again.')
    }
}

// Reset Daily Trade configuration to defaults
async function resetDailyTradeConfig() {
    if (!confirm('Are you sure you want to reset all configuration to default values?')) {
        return
    }
    
    try {
        const response = await api.post('/api/daily-trade/config/reset')
        
        if (response.data.success) {
            // Reload the configuration
            await loadDailyTradeConfig()
            alert('✅ Configuration reset to defaults successfully!')
        } else {
            alert('Failed to reset configuration')
        }
    } catch (error) {
        console.error('Error resetting Daily Trade config:', error)
        alert('❌ Failed to reset configuration. Please try again.')
    }
}

// Toggle position sizing master switch
function togglePositionSizing() {
    const isEnabled = document.getElementById('dt-enable-position-sizing').checked
    const sizingConfig = document.getElementById('dt-sizing-config')
    
    if (isEnabled) {
        sizingConfig.classList.remove('hidden')
        // Initialize the sizing type display
        toggleSizingType()
    } else {
        sizingConfig.classList.add('hidden')
    }
}

// Toggle between profit-based and account-based sizing
function toggleSizingType() {
    const selectedType = document.querySelector('input[name="dt-position-sizing-type"]:checked')?.value
    const profitConfig = document.getElementById('dt-profit-sizing-config')
    const accountConfig = document.getElementById('dt-account-sizing-config')
    
    if (selectedType === 'profit') {
        profitConfig.classList.remove('hidden')
        accountConfig.classList.add('hidden')
    } else if (selectedType === 'account') {
        profitConfig.classList.add('hidden')
        accountConfig.classList.remove('hidden')
    }
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

async function loadAccountsList() {
    try {
        console.log('Fetching accounts from API...')
        const response = await api.get('/api/accounts')
        console.log('API response:', response.data)
        accountsList = response.data.accounts || []
        console.log('Accounts list set to:', accountsList)
    } catch (error) {
        console.error('Failed to load accounts list:', error)
        accountsList = []
    }
}

// ============================================================================
// DASHBOARD FUNCTIONS
// ============================================================================

async function loadDashboard() {
    try {
        // Auto-trigger weekly dividend fetch on Monday mornings
        checkAndTriggerWeeklyDividendFetch()
        
        // Load account totals with currency conversion
        const totalsRes = await api.get('/api/dashboard/totals')
        const totals = totalsRes.data
        
        document.getElementById('total-cad').textContent = formatCurrency(totals.total_cad, 'CAD')
        document.getElementById('total-usd').textContent = formatCurrency(totals.total_usd, 'USD')
        document.getElementById('total-cash-cad').textContent = formatCurrency(totals.total_cash_cad, 'CAD')
        document.getElementById('total-cash-usd').textContent = formatCurrency(totals.total_cash_usd, 'USD')
        
        // Display exchange rate
        if (totals.exchange_rate) {
            const rateText = `1 USD = ${totals.exchange_rate.usd_to_cad.toFixed(4)} CAD`
            const sourceText = totals.exchange_rate.source || 'Bank of Canada'
            const sourceColor = totals.exchange_rate.is_default ? 'text-orange-600' : 'text-gray-500'
            document.getElementById('exchange-rate-display').innerHTML = `
                ${rateText}
                <span class="${sourceColor} text-sm ml-2">(${sourceText})</span>
            `
        }
        
        // Load YTD account performance
        const ytdRes = await api.get('/api/dashboard/ytd-performance')
        const ytdData = ytdRes.data
        
        const ytdTable = document.getElementById('ytd-performance-table')
        ytdTable.innerHTML = ''
        
        if (ytdData.accounts.length === 0) {
            ytdTable.innerHTML = '<tr><td colspan="6" class="text-center py-4 text-gray-500">No account data available</td></tr>'
        } else {
            ytdData.accounts.forEach(account => {
                const plClass = account.ytd_pl >= 0 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'
                ytdTable.innerHTML += `
                    <tr class="border-b border-gray-200 hover:bg-gray-50">
                        <td class="px-4 py-3 font-semibold">${account.account_name}</td>
                        <td class="px-4 py-3">${account.account_type}</td>
                        <td class="px-4 py-3 text-right">${formatCurrency(account.current_value, account.currency)}</td>
                        <td class="px-4 py-3 text-right ${plClass}">
                            ${formatCurrency(account.ytd_pl, account.currency)}
                        </td>
                        <td class="px-4 py-3 text-right ${account.ytd_rorc >= 0 ? 'text-green-600' : 'text-red-600'}">
                            ${account.ytd_rorc.toFixed(2)}%
                        </td>
                        <td class="px-4 py-3 text-right ${account.arorc >= 0 ? 'text-green-600' : 'text-red-600'}">
                            ${account.arorc.toFixed(2)}%
                        </td>
                    </tr>
                `
            })
            
            // Add totals row
            const totalPLClass = ytdData.totals.ytd_pl >= 0 ? 'text-green-600 font-bold' : 'text-red-600 font-bold'
            ytdTable.innerHTML += `
                <tr class="border-t-2 border-gray-300 bg-gray-50">
                    <td class="px-4 py-3 font-bold" colspan="2">Total Portfolio (USD)</td>
                    <td class="px-4 py-3 text-right font-bold">${formatCurrency(ytdData.totals.current_value, 'USD')}</td>
                    <td class="px-4 py-3 text-right ${totalPLClass}">
                        ${formatCurrency(ytdData.totals.ytd_pl, 'CAD')}
                    </td>
                    <td class="px-4 py-3 text-right ${ytdData.totals.ytd_rorc >= 0 ? 'text-green-600' : 'text-red-600'}">
                        ${ytdData.totals.ytd_rorc.toFixed(2)}%
                    </td>
                    <td class="px-4 py-3 text-right ${ytdData.totals.arorc >= 0 ? 'text-green-600' : 'text-red-600'}">
                        ${ytdData.totals.arorc.toFixed(2)}%
                    </td>
                </tr>
            `
        }
    } catch (error) {
        console.error('Error loading dashboard:', error)
    }
}

// ============================================================================
// COMPANY FUNCTIONS
// ============================================================================

// Sorting state (load from localStorage if available)
let companiesSortColumn = localStorage.getItem('companiesSortColumn') || 'ticker'
let companiesSortDirection = localStorage.getItem('companiesSortDirection') || 'asc'

// Roster filter: all | scored | wonderful (remembered between visits)
let companiesFilter = localStorage.getItem('companiesFilter') || 'all'
if (!['all', 'scored', 'wonderful'].includes(companiesFilter)) companiesFilter = 'all'

function setCompaniesFilter(value) {
    companiesFilter = ['all', 'scored', 'wonderful'].includes(value) ? value : 'all'
    localStorage.setItem('companiesFilter', companiesFilter)
    loadCompanies()
}

function updateSortIndicators() {
    // Reset all sort indicators
    const sortableColumns = ['ticker', 'company_name', 'research_score', 'anti_fragile_score']
    sortableColumns.forEach(col => {
        const indicator = document.getElementById(`sort-${col}`)
        if (indicator) {
            indicator.innerHTML = '<i class="fas fa-sort"></i>'
            indicator.className = 'text-xs text-gray-400'
        }
    })
    
    // Update active sort indicator
    const activeIndicator = document.getElementById(`sort-${companiesSortColumn}`)
    if (activeIndicator) {
        const icon = companiesSortDirection === 'asc' ? 'fa-sort-up' : 'fa-sort-down'
        activeIndicator.innerHTML = `<i class="fas ${icon}"></i>`
        activeIndicator.className = 'text-xs text-brand-teal'
    }
}

function sortCompanies(column) {
    // Toggle direction if clicking same column, otherwise default to ascending
    if (companiesSortColumn === column) {
        companiesSortDirection = companiesSortDirection === 'asc' ? 'desc' : 'asc'
    } else {
        companiesSortColumn = column
        companiesSortDirection = 'asc'
    }
    
    // Save sort preference to localStorage
    localStorage.setItem('companiesSortColumn', companiesSortColumn)
    localStorage.setItem('companiesSortDirection', companiesSortDirection)
    
    updateSortIndicators()
    loadCompanies()
}

async function loadCompanies() {
    try {
        const allRows = await fetchCompaniesWithResearch()
        let companies = (allRows || []).filter(c => c.kind !== 'etf')
        if (window.EtfTab) window.EtfTab.update((allRows || []).filter(c => c.kind === 'etf'))
        showRefreshNote(companies)
        
        const table = document.getElementById('companies-table')
        table.innerHTML = ''
        
        if (!companies || companies.length === 0) {
            table.innerHTML = '<tr><td colspan="10" class="text-center py-4 text-gray-500">No companies found. Click "Add Company" to get started.</td></tr>'
            return
        }
        
        // Filter (All / Scored / Wonderful)
        const totalCompanies = companies.length
        companies = filterCompaniesByResearch(companies, companiesFilter)
        const filterSelect = document.getElementById('companies-filter')
        if (filterSelect) filterSelect.value = companiesFilter
        const filterCount = document.getElementById('companies-filter-count')
        if (filterCount) filterCount.textContent = companies.length === totalCompanies ? `${totalCompanies} companies` : `${companies.length} of ${totalCompanies}`
        if (companies.length === 0) {
            updateSortIndicators()
            table.innerHTML = '<tr><td colspan="10" class="text-center py-4 text-gray-500">No companies match this filter.</td></tr>'
            return
        }

        // Sort companies
        companies.sort((a, b) => {
            let aVal, bVal
            
            switch(companiesSortColumn) {
                case 'ticker':
                    aVal = (a.ticker || '').toLowerCase()
                    bVal = (b.ticker || '').toLowerCase()
                    break
                case 'company_name':
                    aVal = (a.company_name || '').toLowerCase()
                    bVal = (b.company_name || '').toLowerCase()
                    break
                case 'research_score':
                    aVal = a.research_score || 0
                    bVal = b.research_score || 0
                    break
                case 'anti_fragile_score':
                    aVal = a.anti_fragile_score || 0
                    bVal = b.anti_fragile_score || 0
                    break
                case 'buy_price':
                    aVal = a.buy_price || 0
                    bVal = b.buy_price || 0
                    break
                case 'sticker_price':
                    aVal = a.sticker_price || 0
                    bVal = b.sticker_price || 0
                    break
                case 'last_researched':
                    aVal = a.last_researched || ''
                    bVal = b.last_researched || ''
                    break
                default:
                    return 0
            }
            
            if (aVal < bVal) return companiesSortDirection === 'asc' ? -1 : 1
            if (aVal > bVal) return companiesSortDirection === 'asc' ? 1 : -1
            return 0
        })
        
        // Update sort indicators after loading
        updateSortIndicators()
        
        companies.forEach(company => {
            // Check if company data is still loading (missing key fields)
            const isLoading = !company.company_name || company.company_name === company.ticker
            
            // Format prices
            const buyPriceDisplay = company.buy_price 
                ? `$${company.buy_price.toFixed(2)}` 
                : '-'
            const stickerPriceDisplay = company.sticker_price 
                ? `$${company.sticker_price.toFixed(2)}` 
                : '-'
            
            // Format date
            const lastResearchedDisplay = company.last_researched
                ? new Date(company.last_researched).toLocaleDateString('en-US', { 
                    year: 'numeric', 
                    month: 'short', 
                    day: 'numeric' 
                })
                : '-'
            
            // Format research score
            const researchScoreDisplay = formatResearchScore(company)
            
            // Format anti-fragile score (out of 32)
            const antiFragileDisplay = formatAntiFragile(company)
            
            table.innerHTML += `
                <tr class="border-b border-gray-200 hover:bg-gray-50 ${isLoading ? 'animate-pulse' : ''}">
                    <td class="px-4 py-3 font-semibold">
                        <button onclick="showCompanyView(${company.id})" class="text-brand-teal hover:text-brand-gold underline">
                            ${company.ticker}
                        </button>
                    </td>
                    <td class="px-4 py-3">
                        ${isLoading ? '<i class="fas fa-spinner fa-spin mr-2 text-gray-400"></i><span class="text-gray-400">Fetching data...</span>' : wonderfulStarHtml(company) + company.company_name}
                    </td>
                    <td class="px-4 py-3">${company.industry || '-'}</td>
                    <td class="px-4 py-3 text-center text-sm">${earningsCellHtml(company)}</td>
                    <td class="px-4 py-3 text-center">${researchScoreDisplay}</td>
                    <td class="px-4 py-3 text-center">${antiFragileDisplay}</td>
                    <td class="px-4 py-3 text-center">${peRangeCellHtml(company)}</td>
                    <td class="px-4 py-3 text-right">${buyPriceDisplay}</td>
                    <td class="px-4 py-3 text-right">${stickerPriceDisplay}</td>
                    <td class="px-4 py-3 text-center text-sm text-gray-600">${lastResearchedDisplay}</td>
                    <td class="px-4 py-3 text-center">
                        <button onclick="deleteCompany(${company.id})" class="text-red-600 hover:text-red-800">
                            <i class="fas fa-trash"></i>
                        </button>
                    </td>
                </tr>
            `
        })
    } catch (error) {
        console.error('Error loading companies:', error)
        showNotification('Failed to load companies', 'error')
    }
}

function showCompanyForm() {
    const title = 'Add Company'
    
    // Add form: ticker only; all company data is fetched in the background
    const formFields = `
        <div class="space-y-4">
            <div>
                <label class="block text-gray-700 mb-2">Ticker Symbol *</label>
                <input type="text" name="ticker" placeholder="e.g., AAPL, MSFT, GOOGL" 
                       class="w-full px-4 py-2 border border-gray-300 rounded-lg uppercase" required>
                <p class="text-sm text-gray-500 mt-1">All company data, research scores, and valuation will be fetched automatically in the background</p>
            </div>
        </div>
    `
    
    // Create modal
    const modal = document.createElement('div')
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
    modal.innerHTML = `
        <div class="bg-white rounded-lg p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <h3 class="text-2xl font-bold text-brand-teal mb-6">${title}</h3>
            <form id="companyForm">
                ${formFields}
                <div class="flex gap-4 mt-6">
                    <button type="submit" class="btn-primary flex-1" id="saveBtn">
                        <span class="btn-text">Save</span>
                        <span class="btn-loading hidden">Fetching data...</span>
                    </button>
                    <button type="button" onclick="this.closest('.fixed').remove()" class="btn-secondary flex-1">Cancel</button>
                </div>
            </form>
        </div>
    `
    
    document.body.appendChild(modal)
    
    // Handle form submission
    document.getElementById('companyForm').addEventListener('submit', async (e) => {
        e.preventDefault()
        const formData = new FormData(e.target)
        const saveBtn = document.getElementById('saveBtn')
        const btnText = saveBtn.querySelector('.btn-text')
        const btnLoading = saveBtn.querySelector('.btn-loading')
        
        // Show loading state
        saveBtn.disabled = true
        btnText.classList.add('hidden')
        btnLoading.classList.remove('hidden')
        
        const data = {
            ticker: formData.get('ticker')?.toUpperCase(),
            buy_price: formData.get('buy_price') || null
        }
        
        try {
            // For new companies, show optimistic UI
            modal.remove()
            
            // Add a temporary "loading" row immediately
            const companiesTable = document.getElementById('companies-table')
            const loadingRow = document.createElement('tr')
            loadingRow.id = 'loading-company-row'
            loadingRow.className = 'border-t hover:bg-gray-50 transition-colors animate-pulse'
            loadingRow.innerHTML = `
                <td class="px-6 py-4 text-sm font-medium text-blue-600">
                    ${data.ticker}
                </td>
                <td class="px-6 py-4 text-sm text-gray-500">
                    <i class="fas fa-spinner fa-spin mr-2"></i>Fetching data...
                </td>
                <td class="px-6 py-4 text-sm text-gray-500">...</td>
                <td class="px-6 py-4 text-sm text-gray-500">...</td>
                <td class="px-6 py-4 text-center"></td>
                <td class="px-6 py-4 text-center text-sm text-gray-500">-</td>
                <td class="px-6 py-4 text-center text-sm text-gray-500">-</td>
                <td class="px-6 py-4 text-sm">
                    <span class="text-gray-400">Processing...</span>
                </td>
            `
            companiesTable.appendChild(loadingRow)
            
            // Fetch from backend
            const response = await api.post('/api/companies', data)
            
            // Remove loading row and reload with actual data
            loadingRow.remove()
            loadCompanies()
            
            // Show success notification
            showNotification(`${response.data.company_name || data.ticker} added successfully!`, 'success')
        } catch (error) {
            // Remove loading row if it exists
            const loadingRow = document.getElementById('loading-company-row')
            if (loadingRow) loadingRow.remove()

            // Rob's account only: this ticker was researched before and its research deleted. The message lists what was
            // kept; add it only if he says so, and research starts again.
            const info = error.response && error.response.data
            if (info && info.code === 'previously_researched') {
                if (confirm(`${info.error}\n\nAdd it to your roster and research it again?`)) {
                    try {
                        const retry = await api.post('/api/companies', { ticker: info.ticker, confirm_re_research: true })
                        loadCompanies()
                        showNotification(`${retry.data.company_name || info.ticker} added; research will start again.`, 'success')
                    } catch (retryError) {
                        alert((retryError.response && retryError.response.data && retryError.response.data.error) || 'Operation failed')
                    }
                }
                return
            }

            alert(error.response?.data?.error || 'Operation failed')
            // Restore button state
            saveBtn.disabled = false
            btnText.classList.remove('hidden')
            btnLoading.classList.add('hidden')
        }
    })
    
}

async function deleteCompany(id) {
    if (!confirm('Are you sure you want to delete this company?')) return

    // Rob's account only: offer to delete ALL research on this ticker too (other accounts' rosters are never touched).
    let purgeQuery = ''
    try {
        const st = await api.get(`/api/companies/${id}/research-status`)
        if (st.data && st.data.can_purge && confirm(`Also permanently delete ALL research on ${st.data.ticker}?\n\nIts Quick-5 result and scores are remembered, and you will be warned if you add it again later.`)) {
            purgeQuery = '?purge_research=1'
        }
    } catch (statusError) {
        console.warn('Could not check research status:', statusError.message)
    }

    try {
        await api.delete(`/api/companies/${id}${purgeQuery}`)
        loadCompanies()
    } catch (error) {
        alert((error.response && error.response.data && error.response.data.error) || 'Delete failed')
    }
}

// Show detailed company view with earnings date fetch option
async function showCompanyView(companyId) {
    try {
        const response = await api.get(`/api/companies/${companyId}`)
        let company = response.data.company
        try {
            // Same merge the Company Roster uses, so the popup shows the same scores as the list
            company = mergeResearchIntoCompanies([company], await fetchResearchFindings())[0]
        } catch (mergeError) {
            console.warn('Could not merge research data into the company popup:', mergeError.message)
        }
        
        // Check if company exists on research site
        let hasResearchData = false
        try {
            const researchResponse = await axios.get(`${RESEARCH_API_BASE}/api/research/${encodeURIComponent(company.ticker)}`, {
                validateStatus: function (status) {
                    // Accept 404 as valid status (company doesn't exist yet)
                    return (status >= 200 && status < 300) || status === 404
                }
            })
            
            // Only set to true if status is 200 and company data exists
            hasResearchData = researchResponse.status === 200 && researchResponse.data && researchResponse.data.company
        } catch (error) {
            // Unexpected error (not a 404)
            console.warn('Error checking research data:', error.message)
            hasResearchData = false
        }
        
        const modal = document.createElement('div')
        modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50'
        modal.innerHTML = `
            <div class="bg-white rounded-lg p-8 max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto">
                <div class="flex justify-between items-start mb-6">
                    <div>
                        <h2 class="text-2xl font-bold text-brand-teal">${company.ticker}</h2>
                        <p class="text-gray-600">${company.company_name}</p>
                    </div>
                    <button onclick="this.closest('.fixed').remove()" class="text-gray-400 hover:text-gray-600">
                        <i class="fas fa-times text-xl"></i>
                    </button>
                </div>
                
                <div class="grid grid-cols-2 gap-4 mb-6">
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Exchange</p>
                        <p class="font-semibold">${company.exchange || '-'}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Market Cap</p>
                        <p class="font-semibold">${company.market_cap ? '$' + (company.market_cap / 1e9).toFixed(2) + 'B' : '-'}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Sector</p>
                        <p class="font-semibold">${company.sector || '-'}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Industry</p>
                        <p class="font-semibold">${company.industry || '-'}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Research Score</p>
                        <p class="font-semibold">${formatResearchScore(company)}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Anti-Fragile Score</p>
                        <p class="font-semibold">${formatAntiFragile(company)}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Wonderful Company</p>
                        <p class="font-semibold">${company.is_wonderful ? wonderfulBadgeHtml(company) : 'No'}</p>
                    </div>
                    <div>
                        <p class="text-sm text-gray-500 mb-1">Next Earnings Date</p>
                        <p class="font-semibold" id="earningsDate">${company.next_earnings_date || '-'}</p>
                    </div>
                </div>
                
                <div class="border-t pt-4 space-y-3">
                    ${hasResearchData ? `
                        <button onclick="openResearchModal('${company.ticker}'); this.closest('.fixed').remove()" class="w-full bg-teal-600 hover:bg-teal-700 text-white px-6 py-3 rounded-lg flex items-center justify-center gap-2 font-semibold text-lg shadow-md">
                            <i class="fas fa-chart-line"></i>
                            View Research
                        </button>
                        <div class="flex gap-2">
                            <button onclick="fetchEarningsDate(${companyId})" class="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm flex items-center justify-center gap-2">
                                <i class="fas fa-calendar-alt"></i>
                                <span class="btn-text">Fetch Earnings Date</span>
                                <span class="btn-loading hidden">Fetching...</span>
                            </button>
                            <button onclick="openUpdateResearchModal('${company.ticker}')" class="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm flex items-center justify-center gap-2">
                                <i class="fas fa-sync-alt"></i>
                                Update Research
                            </button>
                        </div>
                    ` : `
                        <button onclick="performResearch('${company.ticker}')" class="w-full bg-amber-600 hover:bg-amber-700 text-white px-6 py-3 rounded-lg flex items-center justify-center gap-2 font-semibold text-lg shadow-md" id="perform-research-btn">
                            <i class="fas fa-search"></i>
                            <span class="btn-text">Perform Research</span>
                            <span class="btn-loading hidden"><i class="fas fa-spinner fa-spin"></i> Researching...</span>
                        </button>
                        <div class="flex gap-2">
                            <button onclick="fetchEarningsDate(${companyId})" class="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 px-3 py-2 rounded text-sm flex items-center justify-center gap-2">
                                <i class="fas fa-calendar-alt"></i>
                                <span class="btn-text">Fetch Earnings Date</span>
                                <span class="btn-loading hidden">Fetching...</span>
                            </button>
                        </div>
                    `}
                </div>
            </div>
        `
        
        document.body.appendChild(modal)
    } catch (error) {
        console.error('Error loading company details:', error)
        alert('Failed to load company details')
    }
}

// Fetch earnings date from FinanceBird
async function fetchEarningsDate(companyId) {
    const earningsDateElement = document.getElementById('earningsDate')
    const fetchBtn = event.target.closest('button')
    const btnText = fetchBtn.querySelector('.btn-text')
    const btnLoading = fetchBtn.querySelector('.btn-loading')
    
    // Show loading state
    fetchBtn.disabled = true
    btnText.classList.add('hidden')
    btnLoading.classList.remove('hidden')
    
    try {
        const response = await api.post(`/api/companies/${companyId}/fetch-earnings`)
        
        if (response.data.next_earnings_date) {
            // Show earnings date with ESTIMATED badge if applicable
            const estimatedBadge = response.data.is_estimated ? 
                ' <span class="text-xs bg-yellow-100 text-yellow-800 px-2 py-1 rounded">ESTIMATED</span>' : ''
            earningsDateElement.innerHTML = response.data.next_earnings_date + estimatedBadge
            earningsDateElement.classList.add('text-brand-teal', 'font-bold')
        } else {
            earningsDateElement.textContent = 'Not available'
        }
        
        // Show success message
        const message = response.data.message || 'Earnings date updated'
        const messageDiv = document.createElement('div')
        messageDiv.className = 'mt-2 p-2 bg-green-100 text-green-700 rounded text-sm'
        messageDiv.textContent = message
        fetchBtn.parentElement.appendChild(messageDiv)
        
        setTimeout(() => messageDiv.remove(), 9000)
        
        // Reload companies to reflect updated data
        loadCompanies()
    } catch (error) {
        console.error('Error fetching earnings date:', error)
        alert(error.response?.data?.error || 'Failed to fetch earnings date')
    } finally {
        // Restore button state
        fetchBtn.disabled = false
        btnText.classList.remove('hidden')
        btnLoading.classList.add('hidden')
    }
}

// ============================================================================
// ACCOUNT FUNCTIONS
// ============================================================================

async function loadAccounts() {
    try {
        const response = await api.get('/api/accounts')
        const accounts = response.data.accounts || []
        
        // Group accounts by type
        const grouped = {
            'Cash': [],
            'TFSA': [],
            'RRSP': [],
            'LIRA': []
        }
        
        accounts.forEach(acc => {
            if (grouped[acc.account_type]) {
                grouped[acc.account_type].push(acc)
            }
        })
        
        const container = document.getElementById('accounts-grid')
        container.innerHTML = ''
        
        Object.entries(grouped).forEach(([type, accts]) => {
            const section = document.createElement('div')
            section.className = 'mb-6'
            
            section.innerHTML = `
                <h3 class="text-xl font-semibold mb-3 text-brand-gold">${type} Accounts</h3>
                ${accts.length === 0 ? `
                    <p class="text-gray-400 italic">No ${type} accounts yet</p>
                ` : `
                    <div class="grid gap-4">
                        ${accts.map(acc => `
                            <div class="card">
                                <div class="flex justify-between items-start">
                                    <div class="flex-1">
                                        <h4 class="text-lg font-semibold mb-2">${acc.account_name}</h4>
                                        <div class="grid grid-cols-2 gap-4 text-sm">
                                            <div>
                                                <span class="text-gray-400">Total Balance:</span>
                                                <span class="ml-2 font-semibold">${acc.default_currency === 'CAD' ? formatCurrency(acc.balance_cad, 'CAD') : formatCurrency(acc.balance_usd, 'USD')}</span>
                                            </div>
                                            <div>
                                                <span class="text-gray-400">Cash Balance:</span>
                                                <span class="ml-2 font-semibold">${acc.default_currency === 'CAD' ? formatCurrency(acc.cash_balance_cad, 'CAD') : formatCurrency(acc.cash_balance_usd, 'USD')}</span>
                                            </div>
                                        </div>
                                        <div class="text-xs text-gray-400 mt-2">
                                            Currency: ${acc.default_currency} | Last updated: ${new Date(acc.updated_at).toLocaleDateString()}
                                        </div>
                                    </div>
                                    <div class="ml-4 flex space-x-2">
                                        <button onclick="showUpdateBalanceForm(${acc.id})" class="text-green-400 hover:text-green-300" title="Update Balance">
                                            <i class="fas fa-dollar-sign"></i>
                                        </button>
                                        <button onclick="showEditAccountForm(${acc.id})" class="text-blue-400 hover:text-blue-300" title="Edit Account">
                                            <i class="fas fa-edit"></i>
                                        </button>
                                        <button onclick="deleteAccount(${acc.id})" class="text-red-400 hover:text-red-300" title="Delete">
                                            <i class="fas fa-trash"></i>
                                        </button>
                                    </div>
                                </div>
                            </div>
                        `).join('')}
                    </div>
                `}
            `
            container.appendChild(section)
        })
    } catch (error) {
        console.error('Failed to load accounts:', error)
    }
}

function showAccountForm() {
    const modal = document.createElement('div')
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
    modal.id = 'account-modal'
    
    modal.innerHTML = `
        <div class="bg-white rounded-lg p-6 max-w-2xl w-full">
            <h3 class="text-2xl font-bold text-brand-teal mb-6">Add New Account</h3>
            <form id="accountForm">
                <div class="mb-4">
                    <label class="block text-gray-700 mb-2">Account Name *</label>
                    <input type="text" name="account_name" placeholder="e.g., RRSP - Questrade" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                    <small class="text-gray-400">Choose a descriptive name to identify this account</small>
                </div>
                
                <div class="mb-4">
                    <label class="block text-gray-700 mb-2">Account Type *</label>
                    <select name="account_type" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <option value="">Select account type...</option>
                        <option value="Cash">Cash</option>
                        <option value="TFSA">TFSA</option>
                        <option value="RRSP">RRSP</option>
                        <option value="LIRA">LIRA</option>
                    </select>
                </div>
                
                <div class="mb-4">
                    <label class="block text-gray-700 mb-2">Default Currency *</label>
                    <select name="default_currency" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <option value="">Select currency...</option>
                        <option value="CAD">CAD (Canadian Dollar)</option>
                        <option value="USD">USD (US Dollar)</option>
                    </select>
                    <small class="text-gray-400">The currency used to track this account's balance</small>
                </div>
                
                <div class="mb-4" id="balance-field">
                    <label class="block text-gray-700 mb-2">Initial Balance *</label>
                    <input type="number" step="0.01" name="balance" value="0" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                </div>
                
                <div class="mb-4">
                    <label class="block text-gray-700 mb-2">Cash Balance *</label>
                    <input type="number" step="0.01" name="cash_balance" value="0" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                    <small class="text-gray-400">Available cash for trading (in default currency)</small>
                </div>
                
                <div class="flex gap-4 mt-6">
                    <button type="submit" class="btn-primary flex-1">Save Account</button>
                    <button type="button" onclick="document.getElementById('account-modal').remove()" class="btn-secondary flex-1">Cancel</button>
                </div>
            </form>
        </div>
    `
    
    document.body.appendChild(modal)
    
    document.getElementById('accountForm').addEventListener('submit', async (e) => {
        e.preventDefault()
        console.log('Form submitted!')
        const formData = new FormData(e.target)
        const defaultCurrency = formData.get('default_currency')
        const balance = parseFloat(formData.get('balance')) || 0
        const cashBalance = parseFloat(formData.get('cash_balance')) || 0
        
        const data = {
            account_name: formData.get('account_name'),
            account_type: formData.get('account_type'),
            default_currency: defaultCurrency,
            balance_cad: defaultCurrency === 'CAD' ? balance : 0,
            balance_usd: defaultCurrency === 'USD' ? balance : 0,
            cash_balance_cad: defaultCurrency === 'CAD' ? cashBalance : 0,
            cash_balance_usd: defaultCurrency === 'USD' ? cashBalance : 0
        }
        
        console.log('Account data to send:', data)
        
        try {
            console.log('Sending POST request...')
            console.log('Request URL:', `${api.defaults.baseURL}/api/accounts`)
            console.log('Request headers:', api.defaults.headers)
            const response = await api.post('/api/accounts', data, { timeout: 30000 })
            console.log('Response received!')
            console.log('Account created successfully:', response.data)
            console.log('Closing modal...')
            
            // Remove modal
            const modalElement = document.getElementById('account-modal')
            if (modalElement) {
                modalElement.remove()
                console.log('Modal removed successfully')
            } else {
                console.log('Modal element not found!')
            }
            
            // Refresh accounts list
            console.log('Refreshing accounts list...')
            await loadAccountsList()
            loadAccounts()
            console.log('Accounts refreshed')
        } catch (error) {
            console.error('Error creating account:', error)
            console.error('Error details:', {
                message: error.message,
                code: error.code,
                response: error.response,
                status: error.response?.status,
                data: error.response?.data
            })
            
            // Show error message
            const errorMessage = error.response?.data?.error || error.message || 'Failed to create account'
            alert(`Error: ${errorMessage}`)
            
            // Don't remove modal on error so user can fix and retry
        }
    })
}

async function showEditAccountForm(accountId) {
    try {
        const response = await api.get(`/api/accounts/${accountId}`)
        const account = response.data.account
        
        const modal = document.createElement('div')
        modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
        modal.id = 'account-modal'
        
        modal.innerHTML = `
            <div class="bg-white rounded-lg p-6 max-w-2xl w-full">
                <h3 class="text-2xl font-bold text-brand-teal mb-6">Edit Account</h3>
                <form id="editAccountForm">
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Account Name *</label>
                        <input type="text" name="account_name" value="${account.account_name}" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Account Type *</label>
                        <select name="account_type" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                            <option value="Cash" ${account.account_type === 'Cash' ? 'selected' : ''}>Cash</option>
                            <option value="TFSA" ${account.account_type === 'TFSA' ? 'selected' : ''}>TFSA</option>
                            <option value="RRSP" ${account.account_type === 'RRSP' ? 'selected' : ''}>RRSP</option>
                            <option value="LIRA" ${account.account_type === 'LIRA' ? 'selected' : ''}>LIRA</option>
                        </select>
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Default Currency *</label>
                        <select name="default_currency" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required disabled>
                            <option value="CAD" ${account.default_currency === 'CAD' ? 'selected' : ''}>CAD (Canadian Dollar)</option>
                            <option value="USD" ${account.default_currency === 'USD' ? 'selected' : ''}>USD (US Dollar)</option>
                        </select>
                        <small class="text-gray-400">Default currency cannot be changed after account creation</small>
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Total Balance (${account.default_currency})</label>
                        <input type="number" step="0.01" name="balance" value="${account.default_currency === 'CAD' ? account.balance_cad : account.balance_usd}" class="w-full px-4 py-2 border border-gray-300 rounded-lg">
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Cash Balance (${account.default_currency})</label>
                        <input type="number" step="0.01" name="cash_balance" value="${account.default_currency === 'CAD' ? account.cash_balance_cad : account.cash_balance_usd}" class="w-full px-4 py-2 border border-gray-300 rounded-lg">
                    </div>
                    
                    <div class="flex gap-4 mt-6">
                        <button type="submit" class="btn-primary flex-1">Update Account</button>
                        <button type="button" onclick="document.getElementById('account-modal').remove()" class="btn-secondary flex-1">Cancel</button>
                    </div>
                </form>
            </div>
        `
        
        document.body.appendChild(modal)
        
        document.getElementById('editAccountForm').addEventListener('submit', async (e) => {
            e.preventDefault()
            const formData = new FormData(e.target)
            const balance = parseFloat(formData.get('balance')) || 0
            const cashBalance = parseFloat(formData.get('cash_balance')) || 0
            
            const data = {
                account_name: formData.get('account_name'),
                account_type: formData.get('account_type'),
                balance_cad: account.default_currency === 'CAD' ? balance : 0,
                balance_usd: account.default_currency === 'USD' ? balance : 0,
                cash_balance_cad: account.default_currency === 'CAD' ? cashBalance : 0,
                cash_balance_usd: account.default_currency === 'USD' ? cashBalance : 0
            }
            
            try {
                await api.put(`/api/accounts/${accountId}`, data)
                modal.remove()
                await loadAccountsList()
                loadAccounts()
            } catch (error) {
                alert(error.response?.data?.error || 'Failed to update account')
            }
        })
    } catch (error) {
        console.error('Failed to load account:', error)
        alert('Failed to load account')
    }
}

async function showUpdateBalanceForm(accountId) {
    try {
        // Check if balance can be updated this month
        const checkResponse = await api.get(`/api/accounts/${accountId}/can-update`)
        const updateCheck = checkResponse.data
        
        const response = await api.get(`/api/accounts/${accountId}`)
        const account = response.data.account
        
        const currentBalance = account.default_currency === 'CAD' ? account.balance_cad : account.balance_usd
        const currentCash = account.default_currency === 'CAD' ? account.cash_balance_cad : account.cash_balance_usd
        const lastUpdated = new Date(account.updated_at).toLocaleString()
        
        // If already updated this month, show information-only modal
        if (!updateCheck.canUpdate) {
            const modal = document.createElement('div')
            modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
            modal.id = 'balance-modal'
            
            modal.innerHTML = `
                <div class="bg-white rounded-lg p-6 max-w-md w-full">
                    <div class="flex items-center mb-6">
                        <div class="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mr-4">
                            <i class="fas fa-check text-green-600 text-xl"></i>
                        </div>
                        <div>
                            <h3 class="text-2xl font-bold text-brand-teal">Balance Updated</h3>
                            <p class="text-sm text-gray-600">Monthly update complete</p>
                        </div>
                    </div>
                    
                    <div class="mb-6 p-4 bg-blue-50 border border-blue-200 rounded-lg">
                        <div class="flex items-start">
                            <i class="fas fa-info-circle text-blue-600 mt-1 mr-3"></i>
                            <div>
                                <p class="font-semibold text-blue-900 mb-1">Monthly Update Already Completed</p>
                                <p class="text-sm text-blue-800">
                                    This account's balance was updated on <strong>${new Date(updateCheck.lastUpdate).toLocaleDateString()}</strong>.
                                    You can update account balances once per month to maintain accurate historical tracking.
                                </p>
                            </div>
                        </div>
                    </div>
                    
                    <div class="mb-6 p-4 bg-gray-100 rounded-lg">
                        <h4 class="font-semibold text-gray-700 mb-3">${account.account_name}</h4>
                        <div class="space-y-2 text-sm">
                            <div class="flex justify-between">
                                <span class="text-gray-600">Account Type:</span>
                                <span class="font-semibold text-gray-900">${account.account_type}</span>
                            </div>
                            <div class="flex justify-between">
                                <span class="text-gray-600">Currency:</span>
                                <span class="font-semibold text-gray-900">${account.default_currency}</span>
                            </div>
                            <div class="flex justify-between">
                                <span class="text-gray-600">Update Period:</span>
                                <span class="font-semibold text-gray-900">${updateCheck.month}/${updateCheck.year}</span>
                            </div>
                            <div class="flex justify-between">
                                <span class="text-gray-600">Last Updated:</span>
                                <span class="font-semibold text-gray-900">${lastUpdated}</span>
                            </div>
                        </div>
                    </div>
                    
                    <div class="mb-6 p-4 bg-gray-50 rounded-lg border border-gray-200">
                        <h5 class="font-semibold text-gray-700 mb-2">Current Balances</h5>
                        <div class="space-y-2">
                            <div class="flex justify-between items-center">
                                <span class="text-gray-600">Total Balance:</span>
                                <span class="text-xl font-bold text-brand-teal">${formatCurrency(currentBalance, account.default_currency)}</span>
                            </div>
                            <div class="flex justify-between items-center">
                                <span class="text-gray-600">Cash Balance:</span>
                                <span class="text-lg font-semibold text-gray-700">${formatCurrency(currentCash, account.default_currency)}</span>
                            </div>
                        </div>
                    </div>
                    
                    <div class="text-center text-sm text-gray-600 mb-4">
                        <i class="fas fa-calendar-alt mr-2"></i>
                        Next update available: <strong>${updateCheck.month === 12 ? '1' : updateCheck.month + 1}/${updateCheck.month === 12 ? updateCheck.year + 1 : updateCheck.year}</strong>
                    </div>
                    
                    <button onclick="document.getElementById('balance-modal').remove()" class="btn-primary w-full">
                        <i class="fas fa-check mr-2"></i>Got It
                    </button>
                </div>
            `
            
            document.body.appendChild(modal)
            return
        }
        
        // If can update, show the update form
        const modal = document.createElement('div')
        modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
        modal.id = 'balance-modal'
        
        modal.innerHTML = `
            <div class="bg-white rounded-lg p-6 max-w-md w-full">
                <h3 class="text-2xl font-bold text-brand-teal mb-6">Update Balance</h3>
                
                <div class="mb-4 p-4 bg-gray-100 rounded-lg">
                    <h4 class="font-semibold text-gray-700 mb-2">${account.account_name}</h4>
                    <div class="text-sm text-gray-600">
                        <p>Account Type: <span class="font-semibold">${account.account_type}</span></p>
                        <p>Currency: <span class="font-semibold">${account.default_currency}</span></p>
                        <p>Last Updated: <span class="font-semibold">${lastUpdated}</span></p>
                        <p>Update Period: <span class="font-semibold">${updateCheck.month}/${updateCheck.year}</span></p>
                    </div>
                </div>
                
                <form id="updateBalanceForm">
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Total Balance (${account.default_currency}) *</label>
                        <input type="number" step="0.01" name="balance" value="${currentBalance}" 
                               class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <small class="text-gray-400">Current: ${formatCurrency(currentBalance, account.default_currency)}</small>
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Cash Balance (${account.default_currency}) *</label>
                        <input type="number" step="0.01" name="cash_balance" value="${currentCash}" 
                               class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <small class="text-gray-400">Current: ${formatCurrency(currentCash, account.default_currency)}</small>
                    </div>
                    
                    <div class="flex gap-4 mt-6">
                        <button type="submit" class="btn-primary flex-1">Update Balance</button>
                        <button type="button" onclick="document.getElementById('balance-modal').remove()" class="btn-secondary flex-1">Cancel</button>
                    </div>
                </form>
            </div>
        `
        
        document.body.appendChild(modal)
        
        document.getElementById('updateBalanceForm').addEventListener('submit', async (e) => {
            e.preventDefault()
            const formData = new FormData(e.target)
            const balance = parseFloat(formData.get('balance')) || 0
            const cashBalance = parseFloat(formData.get('cash_balance')) || 0
            
            const data = {
                balance: balance,
                cash_balance: cashBalance
            }
            
            try {
                const result = await api.put(`/api/accounts/${accountId}/balance`, data)
                modal.remove()
                
                // Show success message
                alert(`Balance updated successfully!\nHistory saved for ${result.data.month}/${result.data.year}`)
                
                await loadAccountsList()
                loadAccounts()
                loadDashboard()
            } catch (error) {
                alert(error.response?.data?.error || 'Failed to update balance')
            }
        })
    } catch (error) {
        console.error('Failed to load account:', error)
        alert('Failed to load account')
    }
}

async function deleteAccount(accountId) {
    if (!confirm('Are you sure you want to delete this account? This cannot be undone.')) {
        return
    }
    
    try {
        await api.delete(`/api/accounts/${accountId}`)
        await loadAccountsList()
        loadAccounts()
    } catch (error) {
        console.error('Failed to delete account:', error)
        const errorMsg = error.response?.data?.error || 'Failed to delete account'
        alert(errorMsg)
    }
}

// ============================================================================
// STOCK TRADE FUNCTIONS
// ============================================================================

// Current filter state for stocks
let currentStockAccountFilter = 'all'

async function loadStocks() {
    try {
        const response = await api.get('/api/stocks?open=true')
        const stocks = response.data
        
        // Generate account tabs
        await generateStockAccountTabs(stocks)
        
        // Filter stocks based on current account filter
        const filteredStocks = currentStockAccountFilter === 'all' 
            ? stocks 
            : stocks.filter(stock => stock.account_id === currentStockAccountFilter)
        
        const table = document.getElementById('stocks-table')
        table.innerHTML = ''
        
        if (filteredStocks.length === 0) {
            table.innerHTML = '<tr><td colspan="7" class="text-center py-4 text-gray-500">No open stock trades found</td></tr>'
            return
        }
        
        filteredStocks.forEach(stock => {
            const avgPrice = stock.avg_price || stock.price
            const costBasis = stock.cost_basis || stock.price
            const accountName = stock.account_name || 'N/A'
            
            // Determine row color and indicators based on both CC and dividend status
            let rowClass = 'border-b border-gray-200 hover:bg-gray-50'
            let indicators = ''
            
            // Covered Call indicator
            if (stock.cc_status === 'urgent') {
                // Red highlight for covered calls expiring within 14 days
                rowClass = 'border-b border-gray-200 bg-red-50 hover:bg-red-100'
                indicators += `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-red-600 text-white mr-1" title="Covered call expires in ${stock.days_until_cc_expiration} days">CC</span>`
            } else if (stock.cc_status === 'active') {
                // Orange highlight for covered calls expiring beyond 14 days
                rowClass = 'border-b border-gray-200 bg-orange-50 hover:bg-orange-100'
                indicators += `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-orange-600 text-white mr-1" title="Covered call expires in ${stock.days_until_cc_expiration} days">CC</span>`
            }
            
            // Missing Dividends indicator (purple/blue badge)
            if (stock.has_missing_dividends) {
                indicators += `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-blue-600 text-white mr-1" title="${stock.missing_dividend_count} missing dividend(s) to record">DIV</span>`
                
                // If no CC status, set row to light blue background
                if (!stock.cc_status) {
                    rowClass = 'border-b border-gray-200 bg-blue-50 hover:bg-blue-100'
                }
            }
            
            // Strategy indicator badges
            let strategyBadge = ''
            if (stock.strategy_type === 'WHEEL') {
                strategyBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-purple-600 text-white ml-1" title="Wheel Strategy"><i class="fas fa-dharmachakra"></i></span>`
            } else if (stock.strategy_type === 'DIVIDEND_ETFS') {
                strategyBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-green-600 text-white ml-1" title="Dividend ETFs"><i class="fas fa-money-bill-wave"></i></span>`
            }
            
            table.innerHTML += `
                <tr class="${rowClass}">
                    <td class="px-4 py-3">${accountName}</td>
                    <td class="px-4 py-3 font-semibold text-brand-teal">${indicators}${stock.ticker}${strategyBadge}</td>
                    <td class="px-4 py-3">${stock.trade_date}</td>
                    <td class="px-4 py-3 text-right">${stock.quantity}</td>
                    <td class="px-4 py-3 text-right">$${parseFloat(avgPrice).toFixed(3)}</td>
                    <td class="px-4 py-3 text-right">$${parseFloat(costBasis).toFixed(3)}</td>
                    <td class="px-4 py-3 text-center">
                        <button onclick="manageStock(${stock.id})" class="text-brand-teal hover:text-brand-gold mr-2 font-semibold" title="Manage Trade">
                            <i class="fas fa-cog mr-1"></i>Manage
                        </button>
                        <button onclick="deleteStock(${stock.id})" class="text-red-600 hover:text-red-800 font-semibold" title="Delete Trade">
                            <i class="fas fa-trash mr-1"></i>Delete
                        </button>
                    </td>
                </tr>
            `
        })
    } catch (error) {
        console.error('Error loading stocks:', error)
    }
}

// Generate account tabs for stock trades
async function generateStockAccountTabs(stocks) {
    const tabsContainer = document.getElementById('stock-account-tabs')
    if (!tabsContainer) return
    
    // Get unique accounts from stocks
    const accountMap = new Map()
    stocks.forEach(stock => {
        if (stock.account_id && stock.account_name) {
            accountMap.set(stock.account_id, stock.account_name)
        }
    })
    
    // Build tabs HTML
    let tabsHTML = ''
    
    // All Trades tab
    const allActive = currentStockAccountFilter === 'all' ? 'bg-brand-teal text-white' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
    tabsHTML += `
        <button onclick="filterStocksByAccount('all')" 
                class="px-4 py-2 rounded-lg font-medium transition-colors ${allActive}">
            All Trades (${stocks.length})
        </button>
    `
    
    // Individual account tabs
    accountMap.forEach((accountName, accountId) => {
        const accountStocks = stocks.filter(s => s.account_id === accountId)
        const isActive = currentStockAccountFilter === accountId ? 'bg-brand-teal text-white' : 'bg-gray-200 text-gray-700 hover:bg-gray-300'
        tabsHTML += `
            <button onclick="filterStocksByAccount(${accountId})" 
                    class="px-4 py-2 rounded-lg font-medium transition-colors ${isActive}">
                ${accountName} (${accountStocks.length})
            </button>
        `
    })
    
    tabsContainer.innerHTML = tabsHTML
}

// Filter stocks by account
function filterStocksByAccount(accountId) {
    currentStockAccountFilter = accountId
    loadStocks()
}

// New Stock Trade Form Functions

// showStockForm now lives in /static/modal-stock.js (shared ModalKit look + live analysis)

// closeStock now lives in /static/modal-stock-close.js (shared ModalKit look + live analysis)

// Close stock details modal and refresh stock trades view
function closeStockDetailsModal() {
    const modal = document.getElementById('stock-details-modal')
    if (modal) modal.remove()
    
    // Refresh stock trades view to update CC/DIV badges
    const stocksSection = document.getElementById('stocks-section')
    if (stocksSection && !stocksSection.classList.contains('hidden')) {
        loadStocks()
    }
}

async function showStockDetails(id) {
    try {
        const response = await api.get('/api/stocks')
        const stock = response.data.find(s => s.id === id)
        
        if (!stock) {
            alert('Stock not found')
            return
        }
        
        // Fetch company to get buy_price
        const companies = await fetchCompaniesWithResearch()
        const company = companies.find(c => c.id === stock.company_id)
        const buyPrice = company?.buy_price
        
        // Fetch dividend history, covered call history, purchase history, and cost basis adjustments for this position
        const dividendHistoryPromise = api.get(`/api/stocks/${id}/dividends`).catch(() => ({ data: [] }))
        const missingDividendsPromise = api.get(`/api/stocks/${id}/missing-dividends`).catch(() => ({ data: [] }))
        const coveredCallHistoryPromise = api.get(`/api/stocks/${id}/covered-calls`).catch(() => ({ data: [] }))
        const purchaseHistoryPromise = api.get(`/api/stocks/${id}/purchase-history`).catch(() => ({ data: [] }))
        const costBasisAdjustmentsPromise = api.get(`/api/stocks/${id}/cost-basis-adjustments`).catch(() => ({ data: [] }))
        
        const [dividendHistory, missingDividendsResponse, coveredCallHistory, purchaseHistory, costBasisAdjustments] = await Promise.all([
            dividendHistoryPromise,
            missingDividendsPromise,
            coveredCallHistoryPromise,
            purchaseHistoryPromise,
            costBasisAdjustmentsPromise
        ])
        
        const dividends = dividendHistory.data || []
        const missingDividends = missingDividendsResponse.data || []
        const coveredCalls = coveredCallHistory.data || []
        const purchaseHistoryData = purchaseHistory.data || []
        const costBasisAdjustmentsData = costBasisAdjustments.data || []
        
        console.log('=== DIVIDEND DEBUG ===')
        console.log('Stock ID:', id)
        console.log('Stock ticker:', stock.ticker)
        console.log('Recorded dividends count:', dividends.length)
        console.log('Missing dividends response:', missingDividendsResponse)
        console.log('Missing dividends count:', missingDividends.length)
        console.log('Missing dividends data:', missingDividends)
        console.log('========================')
        
        // Calculate cost basis dynamically from ALL cost basis adjustments
        const avgPrice = stock.avg_price || stock.price
        // Premiums and dividends collected, plus the result of shares already sold: a loss on those sales raises the cost
        // basis of the shares left, a gain lowers it (same rule as the server, lib/cost-basis.ts).
        const premiumsAndDividends = costBasisAdjustmentsData.reduce((sum, adj) => sum + adj.amount, 0)
        const saleResult = Number(stock.realized_pl) || 0
        const totalAdjustments = premiumsAndDividends + saleResult
        const costBasis = stock.quantity > 0 ? avgPrice - (totalAdjustments / stock.quantity) : avgPrice
        const adjustments = totalAdjustments
        const signedMoney = (n) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toFixed(2)}`
        
        const modal = document.createElement('div')
        modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
        modal.id = 'stock-details-modal'
        modal.innerHTML = `
            <div class="bg-white rounded-lg p-0 max-w-6xl w-full max-h-[90vh] overflow-hidden flex flex-col">
                <!-- Header -->
                <div class="flex justify-between items-center p-6 border-b border-gray-200 bg-gradient-to-r from-teal-700 to-teal-800">
                    <h3 class="text-2xl font-bold text-white">
                        <i class="fas fa-chart-line mr-2"></i>${stock.ticker} - Stock Trade Details
                    </h3>
                    <button onclick="closeStockDetailsModal()" class="text-white hover:text-teal-200">
                        <i class="fas fa-times text-2xl"></i>
                    </button>
                </div>
                
                <!-- Content: Sidebar + Main -->
                <div class="flex flex-1 overflow-hidden">
                    <!-- Left Sidebar - Actions -->
                    <div class="w-64 bg-gray-50 p-4 border-r border-gray-200 overflow-y-auto">
                        <h4 class="text-sm font-semibold text-gray-700 mb-3 uppercase tracking-wide">Actions</h4>
                        <div class="space-y-2">
                            <button onclick="addStockToPosition(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-brand-teal hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-plus-circle mr-2 text-green-600 group-hover:text-white"></i>
                                <span class="font-medium">Add to Position</span>
                            </button>
                            
                            <button onclick="editStockTrade(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-brand-teal hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-edit mr-2 text-blue-600 group-hover:text-white"></i>
                                <span class="font-medium">Edit Trade</span>
                            </button>
                            
                            <button onclick="sellStockFromPosition(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-brand-teal hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-minus-circle mr-2 text-orange-600 group-hover:text-white"></i>
                                <span class="font-medium">Sell from Position</span>
                            </button>
                            
                            <button onclick="recordDividend(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-brand-teal hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-dollar-sign mr-2 text-brand-gold group-hover:text-white"></i>
                                <span class="font-medium">Record Dividend</span>
                            </button>
                            
                            <button onclick="initiateCoveredCall(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-brand-teal hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-file-contract mr-2 text-purple-600 group-hover:text-white"></i>
                                <span class="font-medium">Covered Call</span>
                            </button>
                            
                            <hr class="my-3 border-gray-300">
                            
                            <button onclick="closeStockPosition(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-red-600 hover:text-white rounded-lg border border-red-300 transition-colors group">
                                <i class="fas fa-times-circle mr-2 text-red-600 group-hover:text-white"></i>
                                <span class="font-medium">Close Position</span>
                            </button>
                        </div>
                    </div>
                    
                    <!-- Main Content Area -->
                    <div class="flex-1 p-6 overflow-y-auto">
                        <!-- Position Summary (Compressed) -->
                        <div class="mb-4 text-white rounded-lg p-4 shadow-md" style="background: linear-gradient(to right, #004F59, #00636F);">
                            <div class="flex items-center justify-between">
                                <div>
                                    <h4 class="text-lg font-semibold mb-1">${stock.ticker} - ${stock.company_name || stock.ticker}</h4>
                                    ${stock.strategy_type ? `<p class="text-sm opacity-90 font-medium">${stock.strategy_type === 'WHEEL' ? '🎯 Wheel Strategy' : stock.strategy_type === 'STOCKPILING' ? 'Stockpiling Strategy' : stock.strategy_type === 'DIVIDEND_ETFS' ? '💰 Dividend ETFs' : stock.strategy_type}</p>` : ''}
                                    <p class="text-sm opacity-90 ${stock.strategy_type ? 'mt-1' : ''}">${stock.account_name || 'N/A'} • Opened ${stock.trade_date}</p>
                                    ${buyPrice ? `<p class="text-sm opacity-90 mt-1">🎯 Target Buy Price: <span class="font-semibold">$${parseFloat(buyPrice).toFixed(2)}</span></p>` : ''}
                                </div>
                                <div class="text-right">
                                    <p class="text-3xl font-bold">${stock.quantity}</p>
                                    <p class="text-xs opacity-90">shares</p>
                                </div>
                            </div>
                            <div class="grid grid-cols-3 gap-4 mt-4 pt-4 border-t border-white/20">
                                <div>
                                    <p class="text-xs opacity-75">Avg Price</p>
                                    <p class="text-lg font-semibold">$${avgPrice.toFixed(2)}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">Cost Basis/Share</p>
                                    <p class="text-lg font-bold text-yellow-300">$${costBasis.toFixed(2)}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">CB Adjustments</p>
                                    <p class="text-lg font-semibold">${adjustments > 0 ? '-' : ''}$${Math.abs(adjustments).toFixed(2)}</p>
                                    ${saleResult !== 0 ? `<p class="text-xs opacity-75 mt-1">Premiums/dividends ${signedMoney(-premiumsAndDividends)} &middot; Shares sold ${signedMoney(-saleResult)}</p>` : ''}
                                </div>
                            </div>
                            ${stock.notes ? `
                                <div class="mt-3 pt-3 border-t border-white/20">
                                    <p class="text-xs opacity-75"><i class="fas fa-sticky-note mr-1"></i>Notes</p>
                                    <p class="text-sm mt-1">${stock.notes}</p>
                                </div>
                            ` : ''}
                        </div>
                        
                        <!-- Share Ownership History -->
                        <div class="mb-6">
                            <h4 class="text-lg font-semibold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-chart-pie text-indigo-600 mr-2"></i>
                                Share Ownership History
                            </h4>
                            ${purchaseHistoryData.length > 0 ? `
                                <div class="overflow-x-auto bg-gradient-to-br from-indigo-50 to-indigo-100 rounded-xl border-2 border-indigo-300 p-4">
                                    <table class="w-full text-sm">
                                        <thead class="bg-indigo-200 border-b-2 border-indigo-400">
                                            <tr>
                                                <th class="px-4 py-3 text-left text-indigo-800 font-semibold">Date</th>
                                                <th class="px-4 py-3 text-left text-indigo-800 font-semibold">Type</th>
                                                <th class="px-4 py-3 text-right text-indigo-800 font-semibold">Shares</th>
                                                <th class="px-4 py-3 text-right text-indigo-800 font-semibold">Price</th>
                                                <th class="px-4 py-3 text-right text-indigo-800 font-semibold">Total</th>
                                                <th class="px-4 py-3 text-right text-indigo-800 font-semibold">Realized P/L</th>
                                                <th class="px-4 py-3 text-center text-indigo-800 font-semibold">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody class="divide-y divide-indigo-200">
                                            ${purchaseHistoryData.map(trade => {
                                                const total = trade.quantity * trade.price
                                                const typeColor = trade.trade_type === 'BUY' ? 'text-green-700' : 'text-red-700'
                                                const typeBg = trade.trade_type === 'BUY' ? 'bg-green-100' : 'bg-red-100'
                                                const statusColor = trade.is_open ? 'text-blue-700 bg-blue-100' : 'text-gray-600 bg-gray-100'
                                                const statusText = trade.is_open ? 'Open' : 'Closed'
                                                return `
                                                    <tr class="hover:bg-indigo-100">
                                                        <td class="px-4 py-3 text-gray-700">${trade.trade_date}</td>
                                                        <td class="px-4 py-3">
                                                            <span class="px-2 py-1 rounded ${typeBg} ${typeColor} font-semibold text-xs">
                                                                ${trade.trade_type}
                                                            </span>
                                                        </td>
                                                        <td class="px-4 py-3 text-right font-semibold text-gray-800">${trade.quantity}</td>
                                                        <td class="px-4 py-3 text-right text-gray-700">$${trade.price.toFixed(2)}</td>
                                                        <td class="px-4 py-3 text-right font-semibold text-gray-800">$${total.toFixed(2)}</td>
                                                        <td class="px-4 py-3 text-right font-semibold ${trade.realized_pl === undefined || trade.realized_pl === null ? 'text-gray-400' : (trade.realized_pl >= 0 ? 'text-green-700' : 'text-red-700')}" title="${trade.realized_pl !== undefined && trade.realized_pl !== null ? 'vs. avg cost $' + Number(trade.avg_cost).toFixed(3) + ', ' + trade.shares_remaining + ' shares remaining' : ''}">
                                                            ${trade.realized_pl !== undefined && trade.realized_pl !== null ? '$' + Number(trade.realized_pl).toFixed(2) : '-'}
                                                        </td>
                                                        <td class="px-4 py-3 text-center">
                                                            <span class="px-2 py-1 rounded ${statusColor} text-xs font-medium">
                                                                ${statusText}
                                                            </span>
                                                            ${trade.trade_type === 'SELL' && !trade.option_trade_id ? `<button onclick="editStockSell(${stock.id}, ${trade.id})" class="ml-2 text-indigo-700 hover:text-indigo-900" title="Edit this sale"><i class="fas fa-pen"></i></button>` : ''}
                                                        </td>
                                                    </tr>
                                                `
                                            }).join('')}
                                        </tbody>
                                    </table>
                                    <div class="mt-4 pt-4 border-t-2 border-indigo-300 flex justify-between items-center">
                                        <p class="text-sm text-indigo-700 font-medium">
                                            <i class="fas fa-info-circle mr-1"></i>
                                            Showing all purchases/sales for ${stock.ticker} in ${stock.account_name || 'this account'}
                                        </p>
                                        <p class="text-sm text-indigo-700 font-semibold">
                                            Total Transactions: ${purchaseHistoryData.length}
                                        </p>
                                    </div>
                                </div>
                            ` : `
                                <div class="text-center py-8 text-gray-500 bg-gray-50 rounded-lg border-2 border-gray-200">
                                    <i class="fas fa-inbox text-3xl mb-2"></i>
                                    <p>No purchase history recorded yet</p>
                                </div>
                            `}
                        </div>
                        
                        <!-- Covered Call History -->
                        <div class="mb-6">
                            <h4 class="text-lg font-semibold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-file-contract text-purple-600 mr-2"></i>
                                Covered Call History
                            </h4>
                            ${coveredCalls.length > 0 ? `
                                <div class="overflow-x-auto">
                                    <table class="w-full text-sm">
                                        <thead class="bg-gray-100">
                                            <tr>
                                                <th class="px-4 py-2 text-left">Trade Date</th>
                                                <th class="px-4 py-2 text-center">Strike</th>
                                                <th class="px-4 py-2 text-left">Expiration</th>
                                                <th class="px-4 py-2 text-right">Credit Received</th>
                                                <th class="px-4 py-2 text-center">Contracts</th>
                                                <th class="px-4 py-2 text-right">Closed P/L</th>
                                                <th class="px-4 py-2 text-center">Status</th>
                                                <th class="px-4 py-2 text-center">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody class="divide-y divide-gray-200">
                                            ${coveredCalls.map(cc => {
                                                // Calculate days until expiration
                                                const expDate = new Date(cc.expiration_date)
                                                const today = new Date()
                                                const daysUntil = Math.ceil((expDate - today) / (1000 * 60 * 60 * 24))
                                                
                                                // Determine expiration warning color
                                                let expirationClass = ''
                                                let expirationWarning = ''
                                                if (cc.is_open && daysUntil <= 14) {
                                                    expirationClass = 'text-red-600 font-semibold'
                                                    expirationWarning = ` <i class="fas fa-exclamation-triangle text-red-600" title="Expires in ${daysUntil} days"></i>`
                                                } else if (cc.is_open && daysUntil <= 30) {
                                                    expirationClass = 'text-orange-600 font-semibold'
                                                    expirationWarning = ` <i class="fas fa-clock text-orange-600" title="Expires in ${daysUntil} days"></i>`
                                                }
                                                
                                                // Format closed P/L
                                                let closedPL = '-'
                                                let plClass = ''
                                                if (!cc.is_open && cc.profit_loss !== null && cc.profit_loss !== undefined) {
                                                    closedPL = '$' + cc.profit_loss.toFixed(2)
                                                    plClass = cc.profit_loss >= 0 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'
                                                }
                                                
                                                return `
                                                <tr class="hover:bg-gray-50">
                                                    <td class="px-4 py-2">${cc.trade_date}</td>
                                                    <td class="px-4 py-2 text-center font-semibold">$${cc.strike_price.toFixed(3)}</td>
                                                    <td class="px-4 py-2 ${expirationClass}">${cc.expiration_date}${expirationWarning}</td>
                                                    <td class="px-4 py-2 text-right font-semibold text-green-600">$${cc.premium.toFixed(3)}</td>
                                                    <td class="px-4 py-2 text-center">${cc.quantity}</td>
                                                    <td class="px-4 py-2 text-right ${plClass}">${closedPL}</td>
                                                    <td class="px-4 py-2 text-center">
                                                        <span class="px-2 py-1 rounded text-xs ${cc.is_open ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-800'}">
                                                            ${cc.is_open ? 'Open' : 'Closed'}
                                                        </span>
                                                    </td>
                                                    <td class="px-4 py-2 text-center">
                                                        ${cc.is_open ? `
                                                            <button onclick="editCoveredCall(${cc.id})" class="text-blue-600 hover:text-blue-800 mr-2" title="Edit">
                                                                <i class="fas fa-edit"></i>
                                                            </button>
                                                            <button onclick="closeCoveredCall(${cc.id}, ${id})" class="text-green-600 hover:text-green-800 mr-2" title="Close">
                                                                <i class="fas fa-check-circle"></i>
                                                            </button>
                                                            <button onclick="viewCoveredCallDetails(${cc.id})" class="text-brand-teal hover:text-brand-gold" title="View Details">
                                                                <i class="fas fa-eye"></i>
                                                            </button>
                                                        ` : `
                                                            <button onclick="viewCoveredCallDetails(${cc.id})" class="text-brand-teal hover:text-brand-gold" title="View Details">
                                                                <i class="fas fa-eye"></i>
                                                            </button>
                                                        `}
                                                    </td>
                                                </tr>
                                            `}).join('')}
                                        </tbody>
                                    </table>
                                </div>
                            ` : `
                                <div class="text-center py-8 text-gray-500 bg-gray-50 rounded-lg">
                                    <i class="fas fa-inbox text-3xl mb-2"></i>
                                    <p>No covered calls recorded yet</p>
                                    <button onclick="initiateCoveredCall(${id})" class="mt-3 text-brand-teal hover:underline">
                                        <i class="fas fa-plus mr-1"></i>Initiate Covered Call
                                    </button>
                                </div>
                            `}
                        </div>
                        
                        <!-- Dividend History -->
                        <div class="mb-6">
                            <h4 class="text-lg font-semibold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-dollar-sign text-brand-gold mr-2"></i>
                                Dividend History
                            </h4>
                            
                            <!-- Missing Dividends from Repository -->
                            ${missingDividends.length > 0 ? `
                                <div class="mb-4 bg-amber-50 border-2 border-amber-300 rounded-lg p-4">
                                    <div class="flex items-center justify-between mb-3">
                                        <h5 class="text-md font-semibold text-amber-900 flex items-center">
                                            <i class="fas fa-exclamation-triangle text-amber-600 mr-2"></i>
                                            Missing Dividends from Repository
                                        </h5>
                                        <span class="text-xs bg-amber-200 text-amber-900 px-2 py-1 rounded font-semibold">
                                            ${missingDividends.length} found
                                        </span>
                                    </div>
                                    <p class="text-sm text-amber-800 mb-3">
                                        The following dividends were found in the dividend repository but not recorded for this position. 
                                        Click ADD to record them automatically.
                                    </p>
                                    <div class="overflow-x-auto">
                                        <table class="w-full text-sm bg-white rounded border border-amber-200">
                                            <thead class="bg-amber-100">
                                                <tr>
                                                    <th class="px-4 py-2 text-left">Ex-Date</th>
                                                    <th class="px-4 py-2 text-left">Pay Date</th>
                                                    <th class="px-4 py-2 text-right">Per Share</th>
                                                    <th class="px-4 py-2 text-center">Shares</th>
                                                    <th class="px-4 py-2 text-right">Total Amount</th>
                                                    <th class="px-4 py-2 text-left">Frequency</th>
                                                    <th class="px-4 py-2 text-center">Actions</th>
                                                </tr>
                                            </thead>
                                            <tbody class="divide-y divide-amber-100">
                                                ${missingDividends.map(div => {
                                                    const frequencyText = div.frequency === 52 ? 'Weekly' : 
                                                                         div.frequency === 12 ? 'Monthly' : 
                                                                         div.frequency === 4 ? 'Quarterly' : 
                                                                         div.frequency === 2 ? 'Semi-Annual' : 
                                                                         div.frequency === 1 ? 'Annual' : 
                                                                         div.frequency ? `${div.frequency}/year` : 'Unknown'
                                                    return `
                                                        <tr class="hover:bg-amber-50" id="missing-div-${div.id}">
                                                            <td class="px-4 py-2 font-semibold">${div.ex_date}</td>
                                                            <td class="px-4 py-2">${div.pay_date || 'N/A'}</td>
                                                            <td class="px-4 py-2 text-right">$${div.amount_per_share.toFixed(4)}</td>
                                                            <td class="px-4 py-2 text-center font-semibold">${div.shares_held}</td>
                                                            <td class="px-4 py-2 text-right font-semibold text-green-700">$${div.total_amount.toFixed(4)}</td>
                                                            <td class="px-4 py-2 text-gray-600">${frequencyText}</td>
                                                            <td class="px-4 py-2 text-center">
                                                                <button 
                                                                    onclick="addMissingDividend(${id}, ${JSON.stringify(div).replace(/"/g, '&quot;')})" 
                                                                    class="px-3 py-1 bg-green-600 text-white rounded hover:bg-green-700 text-xs font-semibold mr-1"
                                                                    title="Add this dividend">
                                                                    <i class="fas fa-plus mr-1"></i>ADD
                                                                </button>
                                                                <button 
                                                                    onclick="editMissingDividend(${id}, ${JSON.stringify(div).replace(/"/g, '&quot;')})" 
                                                                    class="px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 text-xs font-semibold"
                                                                    title="Edit before adding">
                                                                    <i class="fas fa-edit mr-1"></i>EDIT
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    `
                                                }).join('')}
                                            </tbody>
                                        </table>
                                    </div>
                                    ${missingDividends.some(d => d.withholding_note) ? `
                                        <p class="text-xs text-amber-700 mt-3 flex items-start">
                                            <i class="fas fa-info-circle mr-1 mt-0.5"></i>
                                            <span>Amounts for CASH and TFSA accounts are shown after 20% withholding tax deduction.</span>
                                        </p>
                                    ` : ''}
                                </div>
                            ` : ''}
                            
                            <!-- Recorded Dividends -->
                            ${dividends.length > 0 ? `
                                <div class="overflow-x-auto">
                                    <table class="w-full text-sm">
                                        <thead class="bg-gray-100">
                                            <tr>
                                                <th class="px-4 py-2 text-left">Date</th>
                                                <th class="px-4 py-2 text-right">Amount</th>
                                                <th class="px-4 py-2 text-right">Per Share</th>
                                                <th class="px-4 py-2 text-center">Shares</th>
                                                <th class="px-4 py-2 text-left">Notes</th>
                                            </tr>
                                        </thead>
                                        <tbody class="divide-y divide-gray-200">
                                            ${dividends.map(div => `
                                                <tr class="hover:bg-gray-50">
                                                    <td class="px-4 py-2">${div.adjustment_date}</td>
                                                    <td class="px-4 py-2 text-right font-semibold text-green-600">$${div.amount.toFixed(4)}</td>
                                                    <td class="px-4 py-2 text-right">${div.amount_per_share != null ? '$' + div.amount_per_share.toFixed(4) : '-'}</td>
                                                    <td class="px-4 py-2 text-center">${div.shares_held != null ? div.shares_held : '-'}</td>
                                                    <td class="px-4 py-2 text-gray-600">${div.notes || '-'}</td>
                                                </tr>
                                            `).join('')}
                                        </tbody>
                                    </table>
                                </div>
                            ` : `
                                ${missingDividends.length === 0 ? `
                                    <div class="text-center py-8 text-gray-500 bg-gray-50 rounded-lg">
                                        <i class="fas fa-inbox text-3xl mb-2"></i>
                                        <p>No dividend payments recorded yet</p>
                                        <button onclick="recordDividend(${id})" class="mt-3 text-brand-teal hover:underline">
                                            <i class="fas fa-plus mr-1"></i>Record Dividend
                                        </button>
                                    </div>
                                ` : ''}
                            `}
                        </div>
                        
                        <!-- Assignment History -->
                        ${(() => {
                            // Filter to show only SELLING_PUT adjustments
                            const assignmentAdjustments = costBasisAdjustmentsData.filter(adj => adj.adjustment_type === 'SELLING_PUT')
                            if (assignmentAdjustments.length === 0) return ''
                            
                            return `
                                <div class="mb-6">
                                    <h4 class="text-lg font-semibold text-gray-800 mb-4 flex items-center">
                                        <i class="fas fa-exchange-alt text-amber-600 mr-2"></i>
                                        Assignment History
                                    </h4>
                                    <div class="overflow-x-auto bg-gradient-to-br from-amber-50 to-amber-100 rounded-xl border-2 border-amber-300 p-4">
                                        <table class="w-full text-sm">
                                            <thead class="bg-amber-200 border-b-2 border-amber-400">
                                                <tr>
                                                    <th class="px-4 py-3 text-left text-amber-800 font-semibold">Assignment Date</th>
                                                    <th class="px-4 py-3 text-right text-amber-800 font-semibold">Premium Credit</th>
                                                    <th class="px-4 py-3 text-left text-amber-800 font-semibold">Details</th>
                                                </tr>
                                            </thead>
                                            <tbody class="divide-y divide-amber-200">
                                                ${assignmentAdjustments.map(adj => `
                                                    <tr class="hover:bg-amber-100">
                                                        <td class="px-4 py-3 text-gray-700">${adj.adjustment_date}</td>
                                                        <td class="px-4 py-3 text-right font-semibold text-green-700">$${adj.amount.toFixed(2)}</td>
                                                        <td class="px-4 py-3 text-gray-600">${adj.notes || '-'}</td>
                                                    </tr>
                                                `).join('')}
                                            </tbody>
                                        </table>
                                        <div class="mt-4 pt-4 border-t-2 border-amber-300 flex justify-between items-center">
                                            <p class="text-sm text-amber-800 font-medium">
                                                <i class="fas fa-info-circle mr-1"></i>
                                                Premium collected from assigned short puts reduces your cost basis
                                            </p>
                                            <p class="text-sm text-amber-800 font-semibold">
                                                Total: $${assignmentAdjustments.reduce((sum, adj) => sum + adj.amount, 0).toFixed(2)}
                                            </p>
                                        </div>
                                    </div>
                                </div>
                            `
                        })()}
                    </div>
                </div>
            </div>
        `
        
        document.body.appendChild(modal)
        
        // Close modal when clicking the backdrop (not the content)
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                closeStockDetailsModal()
            }
        })
    } catch (error) {
        console.error('Error loading stock details:', error)
        alert('Failed to load stock details')
    }
}

// ============================================================================
// MISSING DIVIDEND FUNCTIONS
// ============================================================================

// Add a missing dividend immediately
// Refresh dividend sections in the Position Management modal without closing it
async function refreshDividendSections(holdingId) {
    try {
        // Fetch fresh data
        const stockResponse = await api.get('/api/stocks')
        const stock = stockResponse.data.find(s => s.id === holdingId)
        
        if (!stock) return
        
        const [dividendHistory, missingDividendsResponse] = await Promise.all([
            api.get(`/api/stocks/${holdingId}/dividends`).catch(() => ({ data: [] })),
            api.get(`/api/stocks/${holdingId}/missing-dividends`).catch(() => ({ data: [] }))
        ])
        
        const dividends = dividendHistory.data || []
        const missingDividends = missingDividendsResponse.data || []
        
        // Find the dividend history container
        const modal = document.getElementById('stock-details-modal')
        if (!modal) return
        
        // Find and replace the dividend sections
        const mainContent = modal.querySelector('.overflow-y-auto.p-6')
        if (!mainContent) return
        
        // Build the new dividend history HTML
        const newDividendHTML = `
            <div class="mb-6">
                <h4 class="text-lg font-semibold text-gray-800 mb-4 flex items-center">
                    <i class="fas fa-dollar-sign text-brand-gold mr-2"></i>
                    Dividend History
                </h4>
                
                <!-- Missing Dividends from Repository -->
                ${missingDividends.length > 0 ? `
                    <div class="mb-4 bg-amber-50 border-2 border-amber-300 rounded-lg p-4">
                        <div class="flex items-center justify-between mb-3">
                            <h5 class="text-md font-semibold text-amber-900 flex items-center">
                                <i class="fas fa-exclamation-triangle text-amber-600 mr-2"></i>
                                Missing Dividends from Repository
                            </h5>
                            <span class="text-xs bg-amber-200 text-amber-900 px-2 py-1 rounded font-semibold">
                                ${missingDividends.length} found
                            </span>
                        </div>
                        <p class="text-sm text-amber-800 mb-3">
                            The following dividends were found in the dividend repository but not recorded for this position. 
                            Click ADD to record them automatically.
                        </p>
                        <div class="overflow-x-auto">
                            <table class="w-full text-sm bg-white rounded border border-amber-200">
                                <thead class="bg-amber-100">
                                    <tr>
                                        <th class="px-4 py-2 text-left">Ex-Date</th>
                                        <th class="px-4 py-2 text-left">Pay Date</th>
                                        <th class="px-4 py-2 text-right">Per Share</th>
                                        <th class="px-4 py-2 text-center">Shares</th>
                                        <th class="px-4 py-2 text-right">Total Amount</th>
                                        <th class="px-4 py-2 text-left">Frequency</th>
                                        <th class="px-4 py-2 text-center">Actions</th>
                                    </tr>
                                </thead>
                                <tbody class="divide-y divide-amber-100">
                                    ${missingDividends.map(div => {
                                        const frequencyText = div.frequency === 52 ? 'Weekly' : 
                                                             div.frequency === 12 ? 'Monthly' : 
                                                             div.frequency === 4 ? 'Quarterly' : 
                                                             div.frequency === 2 ? 'Semi-Annual' : 
                                                             div.frequency === 1 ? 'Annual' : 
                                                             div.frequency ? `${div.frequency}/year` : 'Unknown'
                                        return `
                                            <tr class="hover:bg-amber-50" id="missing-div-${div.id}">
                                                <td class="px-4 py-2 font-semibold">${div.ex_date}</td>
                                                <td class="px-4 py-2">${div.pay_date || 'N/A'}</td>
                                                <td class="px-4 py-2 text-right">$${div.amount_per_share.toFixed(4)}</td>
                                                <td class="px-4 py-2 text-center font-semibold">${div.shares_held}</td>
                                                <td class="px-4 py-2 text-right font-semibold text-green-700">$${div.total_amount.toFixed(4)}</td>
                                                <td class="px-4 py-2 text-gray-600">${frequencyText}</td>
                                                <td class="px-4 py-2 text-center">
                                                    <button 
                                                        onclick="addMissingDividend(${holdingId}, ${JSON.stringify(div).replace(/"/g, '&quot;')})" 
                                                        class="px-3 py-1 bg-green-600 text-white rounded hover:bg-green-700 text-xs font-semibold mr-1"
                                                        title="Add this dividend">
                                                        <i class="fas fa-plus mr-1"></i>ADD
                                                    </button>
                                                    <button 
                                                        onclick="editMissingDividend(${holdingId}, ${JSON.stringify(div).replace(/"/g, '&quot;')})" 
                                                        class="px-3 py-1 bg-blue-600 text-white rounded hover:bg-blue-700 text-xs font-semibold"
                                                        title="Edit before adding">
                                                        <i class="fas fa-edit mr-1"></i>EDIT
                                                    </button>
                                                </td>
                                            </tr>
                                        `
                                    }).join('')}
                                </tbody>
                            </table>
                        </div>
                        ${missingDividends.some(d => d.withholding_note) ? `
                            <p class="text-xs text-amber-700 mt-3 flex items-start">
                                <i class="fas fa-info-circle mr-1 mt-0.5"></i>
                                <span>Amounts for CASH and TFSA accounts are shown after 20% withholding tax deduction.</span>
                            </p>
                        ` : ''}
                    </div>
                ` : ''}
                
                <!-- Recorded Dividends -->
                ${dividends.length > 0 ? `
                    <div class="overflow-x-auto">
                        <table class="w-full text-sm">
                            <thead class="bg-gray-100">
                                <tr>
                                    <th class="px-4 py-2 text-left">Date</th>
                                    <th class="px-4 py-2 text-right">Amount</th>
                                    <th class="px-4 py-2 text-right">Per Share</th>
                                    <th class="px-4 py-2 text-center">Shares</th>
                                    <th class="px-4 py-2 text-left">Notes</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-200">
                                ${dividends.map(div => `
                                    <tr class="hover:bg-gray-50">
                                        <td class="px-4 py-2">${div.adjustment_date}</td>
                                        <td class="px-4 py-2 text-right font-semibold text-green-600">$${div.amount.toFixed(4)}</td>
                                        <td class="px-4 py-2 text-right">${div.amount_per_share != null ? '$' + div.amount_per_share.toFixed(4) : '-'}</td>
                                        <td class="px-4 py-2 text-center">${div.shares_held != null ? div.shares_held : '-'}</td>
                                        <td class="px-4 py-2 text-gray-600">${div.notes || '-'}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                ` : `
                    ${missingDividends.length === 0 ? `
                        <div class="text-center py-8 text-gray-500 bg-gray-50 rounded-lg">
                            <i class="fas fa-inbox text-3xl mb-2"></i>
                            <p>No dividend payments recorded yet</p>
                            <button onclick="recordDividend(${holdingId})" class="mt-3 text-brand-teal hover:underline">
                                <i class="fas fa-plus mr-1"></i>Record Dividend
                            </button>
                        </div>
                    ` : ''}
                `}
            </div>
        `
        
        // Find the existing dividend history section and replace it
        const existingDividendSection = mainContent.querySelector('.mb-6:has(h4 .fa-dollar-sign)')
        if (existingDividendSection) {
            const tempDiv = document.createElement('div')
            tempDiv.innerHTML = newDividendHTML
            existingDividendSection.replaceWith(tempDiv.firstElementChild)
        }
        
    } catch (error) {
        console.error('Error refreshing dividend sections:', error)
    }
}

async function addMissingDividend(holdingId, dividend) {
    try {
        const confirmed = confirm(
            `Add dividend for ${dividend.ticker}?\n\n` +
            `Ex-Date: ${dividend.ex_date}\n` +
            `Pay Date: ${dividend.pay_date || 'N/A'}\n` +
            `Shares: ${dividend.shares_held}\n` +
            `Amount: $${dividend.total_amount.toFixed(4)}${dividend.withholding_note}`
        )
        
        if (!confirmed) return
        
        const payload = {
            dividend_repo_id: dividend.id,
            ex_date: dividend.ex_date,
            pay_date: dividend.pay_date,
            total_amount: dividend.total_amount,
            withholding_note: dividend.withholding_note
        }
        
        await api.post(`/api/stocks/${holdingId}/add-missing-dividend`, payload)
        
        showNotification('Dividend added successfully!', 'success')
        
        // Flash the row green before refreshing
        const row = document.getElementById(`missing-div-${dividend.id}`)
        if (row) {
            row.style.backgroundColor = '#d4edda'
        }
        
        // Refresh just the dividend sections without closing the modal
        setTimeout(() => {
            refreshDividendSections(holdingId)
        }, 500)
    } catch (error) {
        console.error('Error adding missing dividend:', error)
        showNotification(error.response?.data?.error || 'Failed to add dividend', 'error')
    }
}

// Edit a missing dividend before adding
async function editMissingDividend(holdingId, dividend) {
    // Close the stock details modal
    const detailsModal = document.getElementById('stock-details-modal')
    if (detailsModal) detailsModal.remove()
    
    // Create edit modal
    const modal = document.createElement('div')
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
    modal.id = 'edit-missing-dividend-modal'
    modal.innerHTML = `
        <div class="bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <div class="sticky top-0 bg-gradient-to-r from-blue-600 to-blue-700 border-b border-blue-800 px-6 py-4 flex justify-between items-center">
                <h3 class="text-2xl font-bold text-white">
                    <i class="fas fa-edit mr-2"></i>Edit Dividend Before Adding
                </h3>
                <button onclick="this.closest('.fixed').remove(); showStockDetails(${holdingId})" class="text-white hover:text-blue-200">
                    <i class="fas fa-times text-2xl"></i>
                </button>
            </div>
            
            <div class="p-6 space-y-4">
                <!-- Ticker (read-only) -->
                <div class="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <h4 class="font-semibold text-blue-900 mb-2">Stock Information</h4>
                    <div class="grid grid-cols-2 gap-3 text-sm">
                        <div>
                            <span class="text-gray-600">Ticker:</span>
                            <span class="font-semibold text-gray-900 ml-2">${dividend.ticker}</span>
                        </div>
                        <div>
                            <span class="text-gray-600">Shares Held:</span>
                            <span class="font-semibold text-gray-900 ml-2">${dividend.shares_held}</span>
                        </div>
                        <div>
                            <span class="text-gray-600">Per Share:</span>
                            <span class="font-semibold text-gray-900 ml-2">$${dividend.amount_per_share.toFixed(4)}</span>
                        </div>
                        <div>
                            <span class="text-gray-600">Account:</span>
                            <span class="font-semibold text-gray-900 ml-2">${dividend.account_type}</span>
                        </div>
                    </div>
                </div>
                
                <!-- Ex-Date -->
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">
                        Ex-Dividend Date <span class="text-red-500">*</span>
                    </label>
                    <input type="date" id="edit-missing-ex-date" value="${dividend.ex_date}" 
                           class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
                    <p class="text-xs text-gray-500 mt-1">Date when stock trades without dividend</p>
                </div>
                
                <!-- Pay Date -->
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">Pay Date</label>
                    <input type="date" id="edit-missing-pay-date" value="${dividend.pay_date || ''}" 
                           class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
                    <p class="text-xs text-gray-500 mt-1">Date when dividend is paid (optional)</p>
                </div>
                
                <!-- Total Amount -->
                <div>
                    <label class="block text-sm font-semibold text-gray-700 mb-2">
                        Total Amount <span class="text-red-500">*</span>
                    </label>
                    <input type="number" id="edit-missing-total-amount" value="${dividend.total_amount.toFixed(4)}" step="0.0001" 
                           class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600" />
                    <p class="text-xs text-gray-500 mt-1">
                        Calculated: ${dividend.shares_held} shares × $${dividend.amount_per_share.toFixed(4)}${dividend.withholding_note ? dividend.withholding_note : ''}
                    </p>
                </div>
                
                <!-- Buttons -->
                <div class="flex gap-3 justify-end pt-4 border-t">
                    <button onclick="this.closest('.fixed').remove(); showStockDetails(${holdingId})" 
                            class="px-6 py-2 bg-gray-300 text-gray-700 rounded-lg font-semibold hover:bg-gray-400">
                        <i class="fas fa-times mr-2"></i>Cancel
                    </button>
                    <button onclick="saveEditedMissingDividend(${holdingId}, ${dividend.id}, '${dividend.withholding_note}')" 
                            class="px-6 py-2 bg-blue-600 text-white rounded-lg font-semibold hover:bg-blue-700">
                        <i class="fas fa-save mr-2"></i>Save & Add
                    </button>
                </div>
            </div>
        </div>
    `
    
    document.body.appendChild(modal)
}

// Save edited missing dividend
async function saveEditedMissingDividend(holdingId, dividendId, withholdingNote) {
    try {
        const exDate = document.getElementById('edit-missing-ex-date').value
        const payDate = document.getElementById('edit-missing-pay-date').value
        const totalAmount = parseFloat(document.getElementById('edit-missing-total-amount').value)
        
        if (!exDate || !totalAmount) {
            showNotification('Ex-date and total amount are required', 'error')
            return
        }
        
        const payload = {
            dividend_repo_id: dividendId,
            ex_date: exDate,
            pay_date: payDate || null,
            total_amount: totalAmount,
            withholding_note: withholdingNote
        }
        
        await api.post(`/api/stocks/${holdingId}/add-missing-dividend`, payload)
        
        showNotification('Dividend added successfully!', 'success')
        
        // Close edit modal
        const modal = document.getElementById('edit-missing-dividend-modal')
        if (modal) modal.remove()
        
        // Refresh dividend sections without closing the main modal
        refreshDividendSections(holdingId)
    } catch (error) {
        console.error('Error saving edited dividend:', error)
        showNotification(error.response?.data?.error || 'Failed to add dividend', 'error')
    }
}

// ============================================================================
// STOCK TRADE ACTION FUNCTIONS
// ============================================================================

// addStockToPosition and sellStockFromPosition now live in /static/modal-position.js (shared ModalKit look + live analysis)

// Record dividend payment
async function recordDividend(stockId) {
    try {
        const response = await api.get('/api/stocks')
        const stock = response.data.find(s => s.id === stockId)
        
        if (!stock) {
            alert('Stock not found')
            return
        }
        
        // Close the details modal
        const detailsModal = document.getElementById('stock-details-modal')
        if (detailsModal) detailsModal.remove()
        
        // Show dividend form
        const modal = document.createElement('div')
        modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
        modal.id = 'dividend-modal'
        modal.innerHTML = `
            <div class="bg-white rounded-lg p-6 max-w-md w-full">
                <h3 class="text-2xl font-bold text-brand-teal mb-6">
                    <i class="fas fa-dollar-sign mr-2"></i>Record Dividend - ${stock.ticker}
                </h3>
                
                <div class="mb-4 p-4 bg-gray-100 rounded-lg">
                    <p class="text-sm text-gray-600">Position: <span class="font-semibold">${stock.quantity} shares</span></p>
                    <p class="text-sm text-gray-600">Account: <span class="font-semibold">${stock.account_name}</span></p>
                </div>
                
                <form id="dividendForm">
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Dividend Amount (Total) *</label>
                        <input type="number" step="0.0001" name="amount" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required>
                        <small class="text-gray-500">Total dividend received (4 decimal places)</small>
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Payment Date *</label>
                        <input type="date" name="payment_date" class="w-full px-4 py-2 border border-gray-300 rounded-lg" required value="${new Date().toISOString().split('T')[0]}">
                    </div>
                    
                    <div class="mb-4">
                        <label class="block text-gray-700 mb-2">Notes</label>
                        <textarea name="notes" class="w-full px-4 py-2 border border-gray-300 rounded-lg" rows="2" placeholder="Optional notes"></textarea>
                    </div>
                    
                    <div class="flex gap-4">
                        <button type="submit" class="btn-primary flex-1">
                            <i class="fas fa-save mr-2"></i>Save Dividend
                        </button>
                        <button type="button" onclick="this.closest('.fixed').remove(); showStockDetails(${stockId})" class="btn-secondary flex-1">Cancel</button>
                    </div>
                </form>
            </div>
        `
        
        document.body.appendChild(modal)
        
        document.getElementById('dividendForm').addEventListener('submit', async (e) => {
            e.preventDefault()
            const formData = new FormData(e.target)
            
            try {
                await api.post(`/api/stocks/${stockId}/dividends`, {
                    amount: parseFloat(formData.get('amount')),
                    payment_date: formData.get('payment_date'),
                    notes: formData.get('notes') || null
                })
                
                modal.remove()
                alert('Dividend recorded successfully!')
                
                // Reload the details view to show updated history
                showStockDetails(stockId)
                loadStocks()
                loadDashboard()
            } catch (error) {
                console.error('Error recording dividend:', error)
                alert(error.response?.data?.error || 'Failed to record dividend')
            }
        })
    } catch (error) {
        console.error('Error:', error)
        alert('Failed to load stock information')
    }
}

// Initiate covered call
// initiateCoveredCall now lives in /static/modal-covered-call.js (shared ModalKit look + live analysis)

// Edit stock trade
async function editStockTrade(stockId) {
    // Close the details modal
    const modal = document.getElementById('stock-details-modal')
    if (modal) modal.remove()
    
    // Call existing editStock function
    editStock(stockId)
}

// Close position
async function closeStockPosition(stockId) {
    // Close the details modal
    const modal = document.getElementById('stock-details-modal')
    if (modal) modal.remove()
    
    // Call existing closeStock function
    closeStock(stockId)
}

// viewCoveredCallDetails and editCoveredCall now live in /static/modal-cc-manage.js (shared ModalKit look + live analysis)

// Close covered call
// closeCoveredCall now lives in /static/modal-close.js (shared ModalKit look + live analysis)

// ============================================================================
// OPTION TRADE FUNCTIONS
// ============================================================================

// Strategy filter state
let currentStrategyFilter = 'SELLING_PUT'
let includeClosedOptions = false

// Strategy type mappings
// One strategy registry for the whole app: ModalKit.STRATEGIES (modal-kit.js loads before this file).
const STRATEGY_TYPES = Object.keys(ModalKit.STRATEGIES).map(value => ({ value, label: ModalKit.STRATEGIES[value].label }))

// Helper function to get strategy configuration
function getStrategyConfig(strategyType) {
    const st = ModalKit.STRATEGIES[strategyType]
    return st ? { legs: st.legs.length, isPremiumCredit: st.credit } : { legs: 1, isPremiumCredit: true }
}

function toggleClosedOptions() {
    includeClosedOptions = document.getElementById('include-closed-options').checked
    loadOptions()
}

// List-view display for multi-leg trades: short strike(s) and NET premium per share.
function optionListStrike(option, digits) {
    const f = (v) => parseFloat(v).toFixed(digits)
    if (option.strategy_type === 'CREDIT_SPREAD' || option.strategy_type === 'DEBIT_SPREAD') {
        return '$' + f(option.short_strike != null ? option.short_strike : option.strike_price)
    }
    if (option.strategy_type === 'IRON_CONDOR') {
        return '$' + f(option.short_put_strike) + ' / $' + f(option.short_call_strike)
    }
    return '$' + f(option.strike_price)
}
function optionListPremium(option, digits) {
    const n = (v) => parseFloat(v) || 0
    let p = n(option.premium)
    if (option.strategy_type === 'CREDIT_SPREAD' || option.strategy_type === 'DEBIT_SPREAD') {
        p = n(option.short_premium != null ? option.short_premium : option.premium) - n(option.long_premium)
    } else if (option.strategy_type === 'IRON_CONDOR') {
        p = (n(option.short_call_premium) - n(option.long_call_premium)) + (n(option.short_put_premium) - n(option.long_put_premium))
    }
    return '$' + p.toFixed(digits)
}

async function loadOptions() {
    try {
        // Fetch based on toggle state
        const endpoint = includeClosedOptions ? '/api/options' : '/api/options?open=true'
        const response = await api.get(endpoint)
        const allOptions = response.data
        
        // Count options by strategy
        const strategyCounts = {}
        STRATEGY_TYPES.forEach(st => {
            strategyCounts[st.value] = allOptions.filter(o => o.strategy_type === st.value).length
        })
        
        // Render tabs
        const tabsContainer = document.getElementById('strategy-tabs')
        tabsContainer.innerHTML = STRATEGY_TYPES.map(st => {
            const count = strategyCounts[st.value]
            const isActive = currentStrategyFilter === st.value
            const countDisplay = count > 0 ? ` (${count})` : ''
            
            // Active tab: bold border, teal background, white text
            // Inactive tab: gray border, white background, gray text
            const activeClasses = isActive 
                ? 'bg-gradient-to-r from-teal-600 to-teal-700 text-white border-teal-700 border-2 shadow-lg transform scale-105' 
                : 'bg-white text-gray-700 border-gray-300 border hover:border-teal-500 hover:bg-teal-50'
            
            return `
                <button 
                    onclick="filterByStrategy('${st.value}')"
                    class="px-4 py-2 rounded-lg font-semibold transition-all duration-200 ${activeClasses}"
                >
                    ${st.label}${countDisplay}
                </button>
            `
        }).join('')
        
        // Filter options by selected strategy
        const filteredOptions = allOptions
            .filter(o => o.strategy_type === currentStrategyFilter)
            .sort((a, b) => {
                // Sort by expiration date ascending (earliest first)
                const dateA = new Date(a.expiration_date)
                const dateB = new Date(b.expiration_date)
                return dateA - dateB
            })
        
        // Render table
        const table = document.getElementById('options-table')
        table.innerHTML = ''
        
        // Update table header based on strategy
        const tableHeader = table.closest('table').querySelector('thead tr')
        const isCoveredCallTab = currentStrategyFilter === 'COVERED_CALL'
        
        // For covered calls, need to add Account column before Actions
        if (isCoveredCallTab) {
            // Check if Account column already exists
            const existingAccountHeader = tableHeader.querySelector('th:nth-last-child(2)')
            if (existingAccountHeader.textContent !== 'Account') {
                // Insert Account column before Actions
                const actionsHeader = tableHeader.querySelector('th:last-child')
                const accountHeader = document.createElement('th')
                accountHeader.className = 'px-4 py-3 text-center'
                accountHeader.textContent = 'Account'
                tableHeader.insertBefore(accountHeader, actionsHeader)
            }
        } else {
            // Remove Account column if it exists
            const headers = tableHeader.querySelectorAll('th')
            if (headers.length > 9) {
                const accountHeader = tableHeader.querySelector('th:nth-last-child(2)')
                if (accountHeader.textContent === 'Account') {
                    accountHeader.remove()
                }
            }
        }
        
        // Set Actions header text
        const lastHeaderCell = tableHeader.querySelector('th:last-child')
        lastHeaderCell.textContent = 'Actions'

        // Column labels for multi-leg tabs
        const isSpreadTab = currentStrategyFilter === 'CREDIT_SPREAD' || currentStrategyFilter === 'DEBIT_SPREAD'
        const isCondorTab = currentStrategyFilter === 'IRON_CONDOR'
        const hdrCells = tableHeader.querySelectorAll('th')
        if (hdrCells.length > 4) {
            hdrCells[3].textContent = isSpreadTab ? 'Short Strike' : (isCondorTab ? 'Short Strikes (Put / Call)' : 'Strike')
            hdrCells[4].textContent = (isSpreadTab || isCondorTab) ? (currentStrategyFilter === 'DEBIT_SPREAD' ? 'Net Cost' : 'Net Proceeds') : 'Premium'
        }
        
        if (filteredOptions.length === 0) {
            const strategyName = STRATEGY_TYPES.find(st => st.value === currentStrategyFilter)?.label || 'this strategy'
            const colspanCount = isCoveredCallTab ? 10 : 9
            table.innerHTML = `<tr><td colspan="${colspanCount}" class="text-center py-4 text-gray-500">No open option trades found for ${strategyName}</td></tr>`
            return
        }
        
        filteredOptions.forEach(option => {
            const strategyLabel = STRATEGY_TYPES.find(st => st.value === option.strategy_type)?.label || option.strategy_type.replace(/_/g, ' ')
            const accountDisplay = option.account_name ? `${option.account_name} (${option.account_type_name || option.account_type})` : (option.account_type || 'N/A')
            
            table.innerHTML += `
                <tr class="border-b border-gray-200 hover:bg-gray-50">
                    <td class="px-4 py-3">${option.trade_date}</td>
                    <td class="px-4 py-3 font-semibold text-brand-teal">${option.ticker}</td>
                    <td class="px-4 py-3">${strategyLabel}</td>
                    <td class="px-4 py-3 text-right">${optionListStrike(option, 3)}</td>
                    <td class="px-4 py-3 text-right">${optionListPremium(option, 3)}</td>
                    <td class="px-4 py-3 text-center font-semibold">${option.quantity}</td>
                    <td class="px-4 py-3">${option.expiration_date}</td>
                    <td class="px-4 py-3 text-center">
                        <span class="px-2 py-1 rounded ${option.is_open ? 'bg-blue-100 text-blue-800' : 'bg-gray-100 text-gray-800'}">
                            ${option.is_open ? 'Open' : 'Closed'}
                        </span>
                    </td>
                    ${option.strategy_type === 'COVERED_CALL' ? 
                        `<td class="px-4 py-3 text-center">
                            <span class="text-gray-700 font-medium">${accountDisplay}</span>
                        </td>
                        <td class="px-4 py-3 text-center">
                            <button onclick="deleteOption(${option.id})" class="text-red-600 hover:text-red-800 font-semibold" title="Delete Covered Call">
                                <i class="fas fa-trash mr-1"></i>Delete
                            </button>
                        </td>` :
                        `<td class="px-4 py-3 text-center">
                            <button onclick="manageOption(${option.id})" class="text-brand-teal hover:text-brand-gold mr-2 font-semibold" title="Manage Trade">
                                <i class="fas fa-cog mr-1"></i>Manage
                            </button>
                            <button onclick="deleteOption(${option.id})" class="text-red-600 hover:text-red-800 font-semibold" title="Delete Trade">
                                <i class="fas fa-trash mr-1"></i>Delete
                            </button>
                        </td>`
                    }
                </tr>
            `
        })
    } catch (error) {
        console.error('Error loading options:', error)
    }
}

function filterByStrategy(strategy) {
    currentStrategyFilter = strategy
    loadOptions()
}

// showOptionForm now lives in /static/modal-option.js (shared ModalKit look + live analysis)

async function editOption(id) {
    showOptionForm(id)
}

async function manageOption(id) {
    showOptionDetails(id)
}

async function deleteOption(id) {
    if (!confirm('Are you sure you want to delete this option trade?')) return
    
    try {
        await api.delete(`/api/options/${id}`)
        loadOptions()
        loadDashboard()
    } catch (error) {
        alert('Delete failed')
    }
}

// assignStockPosition now lives in /static/modal-assign.js (shared ModalKit look + live analysis)

async function showOptionDetails(id) {
    try {
        // Fetch all options and find the one we need
        const response = await api.get('/api/options')
        const option = response.data.find(o => o.id === id)
        
        if (!option) {
            alert('Option trade not found')
            return
        }
        
        // Fetch accounts to get account name
        const accountsResponse = await api.get('/api/accounts')
        const accounts = accountsResponse.data.accounts || accountsResponse.data
        
        // Find account name - try account_id first, then fall back to account_type matching
        let accountDisplay = option.account_type || 'N/A'
        if (option.account_id) {
            const account = accounts.find(a => a.id === option.account_id)
            if (account) {
                accountDisplay = `${account.account_name} (${account.account_type})`
            }
        } else if (option.account_type) {
            // Try to match by account_type if account_id doesn't exist
            const account = accounts.find(a => a.account_type === option.account_type)
            if (account) {
                accountDisplay = `${account.account_name} (${account.account_type})`
            }
        }
        
        const strategyConfig = getStrategyConfig(option.strategy_type)
        const strategyLabel = STRATEGY_TYPES.find(st => st.value === option.strategy_type)?.label || option.strategy_type.replace(/_/g, ' ')
        
        // Calculate DTE
        const expirationDate = new Date(option.expiration_date)
        const tradeDate = new Date(option.trade_date)
        const today = new Date()
        const dte = Math.ceil((expirationDate - today) / (1000 * 60 * 60 * 24))
        const originalDTE = Math.ceil((expirationDate - tradeDate) / (1000 * 60 * 60 * 24))
        
        const modal = document.createElement('div')
        modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
        modal.id = 'option-details-modal'
        modal.innerHTML = `
            <div class="bg-white rounded-lg p-0 max-w-6xl w-full max-h-[90vh] overflow-hidden flex flex-col">
                <!-- Header -->
                <div class="flex justify-between items-center p-6 border-b border-gray-200 bg-gradient-to-r from-purple-600 to-purple-700">
                    <h3 class="text-2xl font-bold text-white">
                        <i class="fas fa-layer-group mr-2"></i>${option.ticker} - Option Trade Details
                    </h3>
                    <button onclick="this.closest('.fixed').remove()" class="text-white hover:text-purple-200">
                        <i class="fas fa-times text-2xl"></i>
                    </button>
                </div>
                
                <!-- Content: Sidebar + Main -->
                <div class="flex flex-1 overflow-hidden">
                    <!-- Left Sidebar - Actions -->
                    <div class="w-64 bg-gray-50 p-4 border-r border-gray-200 overflow-y-auto">
                        <h4 class="text-sm font-semibold text-gray-700 mb-3 uppercase tracking-wide">Actions</h4>
                        <div class="space-y-2">
                            <button onclick="editOption(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-purple-600 hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-edit mr-2 text-blue-600 group-hover:text-white"></i>
                                <span class="font-medium">Edit Trade</span>
                            </button>
                            
                            ${option.is_open ? `
                            <button onclick="addToOptionPosition(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-teal-600 hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-plus-circle mr-2 text-teal-600 group-hover:text-white"></i>
                                <span class="font-medium">Add To Position</span>
                            </button>
                            
                            <button onclick="reduceFromOptionPosition(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-orange-600 hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-minus-circle mr-2 text-orange-600 group-hover:text-white"></i>
                                <span class="font-medium">Reduce From Position</span>
                            </button>
                            
                            ${(option.strategy_type === 'SELLING_PUT' || option.strategy_type === 'SELLING_PUT_WHEEL' || option.strategy_type === 'SELLING_PUT_LONG_TERM') ? `
                            <button onclick="assignStockPosition(${id})" class="w-full text-left px-4 py-3 bg-white hover:bg-amber-600 hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-exchange-alt mr-2 text-amber-600 group-hover:text-white"></i>
                                <span class="font-medium">Assign Stock Position</span>
                            </button>
                            ` : ''}
                            
                            <button onclick="closeOption(${id}); document.getElementById('option-details-modal').remove();" class="w-full text-left px-4 py-3 bg-white hover:bg-green-600 hover:text-white rounded-lg border border-gray-200 transition-colors group">
                                <i class="fas fa-check-circle mr-2 text-green-600 group-hover:text-white"></i>
                                <span class="font-medium">Close Position</span>
                            </button>
                            ` : ''}
                        </div>
                    </div>
                    
                    <!-- Main Content Area -->
                    <div class="flex-1 p-6 overflow-y-auto">
                        <!-- Position Summary -->
                        <div class="mb-6 text-white rounded-lg p-5 shadow-md" style="background: linear-gradient(to right, #7c3aed, #9333ea);">
                            <div class="flex items-center justify-between mb-4">
                                <div>
                                    <h4 class="text-2xl font-bold mb-1">${option.ticker}</h4>
                                    <p class="text-sm opacity-90 font-medium">${strategyLabel}</p>
                                    <p class="text-sm opacity-90 mt-1">${accountDisplay} • Opened ${option.trade_date}</p>
                                </div>
                                <div class="text-right">
                                    <span class="px-4 py-2 rounded-full ${option.is_open ? 'bg-green-500' : 'bg-gray-500'} text-white font-semibold text-sm">
                                        ${option.is_open ? 'OPEN' : 'CLOSED'}
                                    </span>
                                </div>
                            </div>
                            
                            <div class="grid grid-cols-2 md:grid-cols-4 gap-4 pt-4 border-t border-white/20">
                                <div>
                                    <p class="text-xs opacity-75">Trade Date</p>
                                    <p class="text-lg font-semibold">${option.trade_date}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">Contracts</p>
                                    <p class="text-xl font-bold">${option.quantity}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">Expiration</p>
                                    <p class="text-lg font-semibold">${option.expiration_date}</p>
                                    <p class="text-xs opacity-90 mt-0.5">${dte > 0 ? dte + ' DTE' : dte === 0 ? 'Expires today' : 'Expired ' + Math.abs(dte) + ' days ago'}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">Original DTE</p>
                                    <p class="text-lg font-semibold">${originalDTE} days</p>
                                </div>
                            </div>
                            
                            <div class="grid grid-cols-2 md:grid-cols-3 gap-4 mt-4 pt-4 border-t border-white/20">
                                <div>
                                    <p class="text-xs opacity-75">Account</p>
                                    <p class="text-lg font-semibold">${accountDisplay}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">Open Commission</p>
                                    <p class="text-lg font-semibold">$${parseFloat(option.commission || 0).toFixed(2)}</p>
                                </div>
                                <div>
                                    <p class="text-xs opacity-75">Profit/Loss</p>
                                    <p class="text-xl font-bold ${option.profit_loss >= 0 ? 'text-green-300' : 'text-red-300'}">
                                        ${option.profit_loss !== null && option.profit_loss !== undefined ? 
                                            (option.profit_loss >= 0 ? '+' : '') + '$' + parseFloat(option.profit_loss).toFixed(2) : 
                                            'Not closed'}
                                    </p>
                                </div>
                            </div>
                            
                            ${option.close_date ? `
                                <div class="mt-4 pt-4 border-t border-white/20">
                                    <div class="grid grid-cols-2 gap-4">
                                        <div>
                                            <p class="text-xs opacity-75">Close Date</p>
                                            <p class="text-sm font-semibold">${option.close_date}</p>
                                        </div>
                                        ${option.close_commission !== null && option.close_commission !== undefined ? `
                                        <div>
                                            <p class="text-xs opacity-75">Close Commission</p>
                                            <p class="text-sm font-semibold">$${parseFloat(option.close_commission).toFixed(2)}</p>
                                        </div>
                                        ` : ''}
                                    </div>
                                </div>
                            ` : ''}
                            
                            ${option.notes ? `
                                <div class="mt-4 pt-4 border-t border-white/20">
                                    <p class="text-xs opacity-75"><i class="fas fa-sticky-note mr-1"></i>Notes</p>
                                    <p class="text-sm mt-1">${option.notes}</p>
                                </div>
                            ` : ''}
                        </div>
                        
                        <!-- Leg Details -->
                        <div class="mb-6">
                            <h4 class="text-lg font-semibold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-list mr-2 text-purple-600"></i>
                                Position Details
                            </h4>
                            ${renderLegDetails(option, strategyConfig)}
                        </div>
                    </div>
                </div>
            </div>
        `
        
        document.body.appendChild(modal)
        
    } catch (error) {
        console.error('Error loading option details:', error)
        alert('Failed to load option details')
    }
}

function renderLegDetails(option, strategyConfig) {
    if (strategyConfig.legs === 1) {
        // Single leg
        return `
            <div class="bg-white border border-gray-200 rounded-lg p-4">
                <div class="grid grid-cols-2 gap-4">
                    <div>
                        <span class="text-sm text-gray-600">Strike Price</span>
                        <div class="text-xl font-bold text-gray-900">$${parseFloat(option.strike_price).toFixed(3)}</div>
                    </div>
                    <div>
                        <span class="text-sm text-gray-600">Premium per Share</span>
                        <div class="text-xl font-bold ${strategyConfig.isPremiumCredit ? 'text-green-600' : 'text-red-600'}">
                            ${strategyConfig.isPremiumCredit ? '+' : '-'}$${parseFloat(option.premium).toFixed(3)}
                        </div>
                    </div>
                    <div>
                        <span class="text-sm text-gray-600">${strategyConfig.isPremiumCredit ? 'Total proceeds' : 'Total cost'}</span>
                        <div class="text-lg font-semibold ${strategyConfig.isPremiumCredit ? 'text-green-600' : 'text-red-600'}">
                            ${strategyConfig.isPremiumCredit ? '+' : '-'}$${(parseFloat(option.premium) * option.quantity * 100).toFixed(2)}
                        </div>
                    </div>
                    ${option.close_price !== null && option.close_price !== undefined ? `
                    <div>
                        <span class="text-sm text-gray-600">Close Price</span>
                        <div class="text-lg font-semibold text-gray-900">$${parseFloat(option.close_price).toFixed(2)}</div>
                    </div>
                    ` : ''}
                </div>
            </div>
        `
    } else if (strategyConfig.legs === 2) {
        // Two legs
        return `
            <div class="space-y-3">
                <div class="bg-red-50 border border-red-200 rounded-lg p-4">
                    <h5 class="font-semibold text-red-900 mb-3 flex items-center">
                        <i class="fas fa-arrow-down mr-2"></i>
                        Short Leg
                    </h5>
                    <div class="grid grid-cols-3 gap-3 text-sm">
                        <div>
                            <span class="text-gray-600">Strike</span>
                            <div class="font-bold text-gray-900 text-lg">$${parseFloat(option.short_strike).toFixed(3)}</div>
                        </div>
                        <div>
                            <span class="text-gray-600">Premium</span>
                            <div class="font-bold text-green-600 text-lg">+$${parseFloat(option.short_premium).toFixed(3)}</div>
                        </div>
                        <div>
                            <span class="text-gray-600">Total</span>
                            <div class="font-semibold text-green-600">+$${(parseFloat(option.short_premium) * option.quantity * 100).toFixed(2)}</div>
                        </div>
                    </div>
                </div>
                
                <div class="bg-green-50 border border-green-200 rounded-lg p-4">
                    <h5 class="font-semibold text-green-900 mb-3 flex items-center">
                        <i class="fas fa-arrow-up mr-2"></i>
                        Long Leg
                    </h5>
                    <div class="grid grid-cols-3 gap-3 text-sm">
                        <div>
                            <span class="text-gray-600">Strike</span>
                            <div class="font-bold text-gray-900 text-lg">$${parseFloat(option.long_strike).toFixed(3)}</div>
                        </div>
                        <div>
                            <span class="text-gray-600">Premium</span>
                            <div class="font-bold text-red-600 text-lg">-$${parseFloat(option.long_premium).toFixed(3)}</div>
                        </div>
                        <div>
                            <span class="text-gray-600">Total</span>
                            <div class="font-semibold text-red-600">-$${(parseFloat(option.long_premium) * option.quantity * 100).toFixed(2)}</div>
                        </div>
                    </div>
                </div>
                
                <div class="bg-purple-50 border border-purple-200 rounded-lg p-4">
                    <div class="flex justify-between items-center">
                        <span class="font-semibold text-gray-700">Net Credit:</span>
                        <span class="text-xl font-bold text-purple-600">
                            +$${((parseFloat(option.short_premium) - parseFloat(option.long_premium)) * option.quantity * 100 - (parseFloat(option.commission) || 0)).toFixed(2)}
                        </span>
                    </div>
                </div>
            </div>
        `
    } else if (strategyConfig.legs === 4) {
        // Iron Condor
        const netCredit = ((parseFloat(option.short_call_premium) - parseFloat(option.long_call_premium)) +
                          (parseFloat(option.short_put_premium) - parseFloat(option.long_put_premium))) * option.quantity * 100 - (parseFloat(option.commission) || 0)
        
        return `
            <div class="space-y-3">
                <!-- Call Spread -->
                <div class="bg-red-50 border border-red-200 rounded-lg p-4">
                    <h5 class="font-semibold text-red-900 mb-3 flex items-center">
                        <i class="fas fa-phone mr-2"></i>
                        Call Spread
                    </h5>
                    <div class="grid grid-cols-2 gap-4">
                        <div>
                            <p class="text-xs text-gray-600 mb-1">Short Call</p>
                            <div class="text-sm font-semibold">Strike: $${parseFloat(option.short_call_strike).toFixed(2)}</div>
                            <div class="text-sm text-green-600">Premium: +$${parseFloat(option.short_call_premium).toFixed(2)}</div>
                        </div>
                        <div>
                            <p class="text-xs text-gray-600 mb-1">Long Call</p>
                            <div class="text-sm font-semibold">Strike: $${parseFloat(option.long_call_strike).toFixed(2)}</div>
                            <div class="text-sm text-red-600">Premium: -$${parseFloat(option.long_call_premium).toFixed(2)}</div>
                        </div>
                    </div>
                </div>
                
                <!-- Put Spread -->
                <div class="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <h5 class="font-semibold text-blue-900 mb-3 flex items-center">
                        <i class="fas fa-hand-paper mr-2"></i>
                        Put Spread
                    </h5>
                    <div class="grid grid-cols-2 gap-4">
                        <div>
                            <p class="text-xs text-gray-600 mb-1">Short Put</p>
                            <div class="text-sm font-semibold">Strike: $${parseFloat(option.short_put_strike).toFixed(2)}</div>
                            <div class="text-sm text-green-600">Premium: +$${parseFloat(option.short_put_premium).toFixed(2)}</div>
                        </div>
                        <div>
                            <p class="text-xs text-gray-600 mb-1">Long Put</p>
                            <div class="text-sm font-semibold">Strike: $${parseFloat(option.long_put_strike).toFixed(2)}</div>
                            <div class="text-sm text-red-600">Premium: -$${parseFloat(option.long_put_premium).toFixed(2)}</div>
                        </div>
                    </div>
                </div>
                
                <!-- Net Credit -->
                <div class="bg-purple-50 border border-purple-200 rounded-lg p-4">
                    <div class="flex justify-between items-center">
                        <span class="font-semibold text-gray-700">Total Net Credit:</span>
                        <span class="text-xl font-bold text-purple-600">
                            +$${netCredit.toFixed(2)}
                        </span>
                    </div>
                </div>
            </div>
        `
    }
    
    return '<p class="text-gray-500">No leg details available</p>'
}

// closeOption now lives in /static/modal-close.js

// addToOptionPosition and reduceFromOptionPosition now live in /static/modal-position.js (shared ModalKit look + live analysis)

// (renderCloseLegFields, updateCloseAnalysis, calculateOptionPL removed: the close modal uses Calc.optionPLBreakdown)


// ============================================================================
// REPORT FUNCTIONS
// ============================================================================

async function loadReport() {
    const year = document.getElementById('report-year').value
    const month = document.getElementById('report-month').value
    
    try {
        let url = '/api/reports/pl'
        const params = []
        if (year) params.push(`year=${year}`)
        if (month) params.push(`month=${month}`)
        if (params.length > 0) url += '?' + params.join('&')
        
        const response = await api.get(url)
        const data = response.data
        
        const resultsDiv = document.getElementById('report-results')
        resultsDiv.innerHTML = `
            <div class="card">
                <h3 class="text-xl font-bold text-brand-teal mb-4">Stock Trades P/L</h3>
                <div class="space-y-2">
                    ${data.stocks.length === 0 ? '<p class="text-gray-500">No data</p>' : ''}
                    ${data.stocks.map(item => `
                        <div class="flex justify-between border-b border-gray-200 pb-2">
                            <span>${item.year}-${item.month} (${item.account_type})</span>
                            <span class="${item.total >= 0 ? 'text-green-600' : 'text-red-600'} font-semibold">
                                ${formatCurrency(item.total, 'USD')}
                            </span>
                        </div>
                    `).join('')}
                </div>
            </div>
            
            <div class="card">
                <h3 class="text-xl font-bold text-brand-teal mb-4">Option Trades P/L</h3>
                <div class="space-y-2">
                    ${data.options.length === 0 ? '<p class="text-gray-500">No data</p>' : ''}
                    ${data.options.map(item => {
                        const strategyLabel = STRATEGY_TYPES.find(st => st.value === item.strategy_type)?.label || item.strategy_type.replace(/_/g, ' ')
                        return `
                        <div class="flex justify-between border-b border-gray-200 pb-2">
                            <div>
                                <div>${item.year}-${item.month} (${item.account_type})</div>
                                <div class="text-sm text-gray-500">${strategyLabel}</div>
                            </div>
                            <div class="text-right">
                                <div class="text-green-600 font-semibold">${formatCurrency(item.total_premium, 'USD')}</div>
                                ${item.realized_pl ? `<div class="text-sm ${item.realized_pl >= 0 ? 'text-green-600' : 'text-red-600'}">${formatCurrency(item.realized_pl, 'USD')}</div>` : ''}
                            </div>
                        </div>
                        `
                    }).join('')}
                </div>
            </div>
        `
    } catch (error) {
        console.error('Error loading report:', error)
    }
}

async function exportData(type) {
    const year = document.getElementById('report-year').value
    
    let url = `/api/reports/export?type=${type}`
    if (year) url += `&year=${year}`
    
    window.open(url, '_blank')
}

// ============================================================================
// CLOSED TRADES FUNCTIONS
// ============================================================================

async function loadClosedTrades() {
    try {
        const tradeType = document.getElementById('closed-trade-type').value
        
        // Load closed stock trades
        if ((tradeType === 'all' || tradeType === 'stocks') && !(typeof MenuSettings !== 'undefined' && MenuSettings.isHidden('stocks'))) {
            // One row per SELL: partial sells (position still open) and full closes
            const stocksResponse = await api.get('/api/stocks/closed-trades')
            const closedStocks = stocksResponse.data

            const stocksTable = document.getElementById('closed-stocks-table')
            const stocksContainer = document.getElementById('closed-stocks-container')

            if (closedStocks.length === 0) {
                stocksContainer.style.display = 'none'
            } else {
                stocksContainer.style.display = 'block'
                stocksTable.innerHTML = closedStocks.map(stock => {
                    const plClass = stock.profit_loss >= 0 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'
                    const partialBadge = stock.is_partial
                        ? `<span class="ml-2 px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800" title="${stock.shares_remaining} shares still held">Partial</span>`
                        : ''
                    const warningIcon = stock.warning
                        ? `<i class="fas fa-exclamation-triangle text-amber-500 ml-2" title="${String(stock.warning).replace(/"/g, '&quot;')}"></i>`
                        : ''
                    // Re-open only makes sense for the sell that closed the position
                    const reopenButton = (!stock.is_partial && !stock.holding_is_open)
                        ? `<button onclick="reopenStock(${stock.id})" class="text-green-600 hover:text-green-800" title="Re-open Trade">
                                    <i class="fas fa-undo"></i>
                                </button>`
                        : ''
                    return `
                        <tr class="border-b border-gray-200 hover:bg-gray-50">
                            <td class="px-4 py-3">${stock.opened_date || '-'}</td>
                            <td class="px-4 py-3 font-semibold text-brand-teal">${stock.ticker}${partialBadge}${warningIcon}</td>
                            <td class="px-4 py-3">${stock.closed_date || '-'}</td>
                            <td class="px-4 py-3 text-right">${stock.total_shares}</td>
                            <td class="px-4 py-3 text-right">$${parseFloat(stock.average_price).toFixed(3)}</td>
                            <td class="px-4 py-3 text-right">${stock.sell_price !== null && stock.sell_price !== undefined ? '$' + parseFloat(stock.sell_price).toFixed(3) : '-'}</td>
                            <td class="px-4 py-3">${stock.account_name || stock.account_type || 'N/A'}</td>
                            <td class="px-4 py-3 text-right ${plClass}">
                                ${stock.profit_loss !== null && stock.profit_loss !== undefined ? '$' + parseFloat(stock.profit_loss).toFixed(2) : '-'}
                            </td>
                            <td class="px-4 py-3 text-center">
                                <button onclick="editClosedStock(${stock.id})" class="text-blue-600 hover:text-blue-800 mr-2" title="Edit">
                                    <i class="fas fa-edit"></i>
                                </button>
                                ${reopenButton}
                            </td>
                        </tr>
                    `
                }).join('')
            }
        } else {
            document.getElementById('closed-stocks-container').style.display = 'none'
        }
        
        // Load closed option trades
        if ((tradeType === 'all' || tradeType === 'options') && !(typeof MenuSettings !== 'undefined' && MenuSettings.isHidden('options'))) {
            const optionsResponse = await api.get('/api/options?closed=true')
            const closedOptions = optionsResponse.data
            
            const optionsTable = document.getElementById('closed-options-table')
            const optionsContainer = document.getElementById('closed-options-container')
            
            if (closedOptions.length === 0) {
                optionsContainer.style.display = 'none'
            } else {
                optionsContainer.style.display = 'block'
                optionsTable.innerHTML = closedOptions.map(option => {
                    const plClass = option.profit_loss >= 0 ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'
                    const strategyLabel = STRATEGY_TYPES.find(st => st.value === option.strategy_type)?.label || option.strategy_type.replace(/_/g, ' ')
                    return `
                        <tr class="border-b border-gray-200 hover:bg-gray-50">
                            <td class="px-4 py-3">${option.close_date || '-'}</td>
                            <td class="px-4 py-3 font-semibold text-brand-teal">${option.ticker}</td>
                            <td class="px-4 py-3">${strategyLabel}</td>
                            <td class="px-4 py-3 text-right">${optionListStrike(option, 2)}</td>
                            <td class="px-4 py-3 text-right">${optionListPremium(option, 2)}</td>
                            <td class="px-4 py-3">${option.expiration_date}</td>
                            <td class="px-4 py-3">${option.account_type || 'N/A'}</td>
                            <td class="px-4 py-3 text-right ${plClass}">
                                ${option.profit_loss !== null && option.profit_loss !== undefined ? '$' + parseFloat(option.profit_loss).toFixed(2) : '-'}
                            </td>
                            <td class="px-4 py-3 text-center">
                                <button onclick="editClosedOption(${option.id})" class="text-blue-600 hover:text-blue-800 mr-2" title="Edit">
                                    <i class="fas fa-edit"></i>
                                </button>
                                <button onclick="reopenOption(${option.id})" class="text-green-600 hover:text-green-800" title="Re-open Trade">
                                    <i class="fas fa-undo"></i>
                                </button>
                            </td>
                        </tr>
                    `
                }).join('')
            }
        } else {
            document.getElementById('closed-options-container').style.display = 'none'
        }
        
    } catch (error) {
        console.error('Error loading closed trades:', error)
        alert('Failed to load closed trades')
    }
}

function editClosedStock(id) {
    showStockForm(id)
}

function editClosedOption(id) {
    showOptionForm(id)
}

async function reopenStock(id) {
    if (!confirm('Re-open this stock trade? This will discard close date, close price, and P/L.')) return
    
    try {
        await api.put(`/api/stocks/${id}/reopen`)
        loadClosedTrades()
        alert('Stock trade re-opened successfully!')
    } catch (error) {
        alert(error.response?.data?.error || 'Failed to re-open trade')
    }
}

async function reopenOption(id) {
    if (!confirm('Re-open this option trade? This will discard close date, close price, and P/L.')) return
    
    try {
        await api.put(`/api/options/${id}/reopen`)
        loadClosedTrades()
        alert('Option trade re-opened successfully!')
    } catch (error) {
        alert(error.response?.data?.error || 'Failed to re-open trade')
    }
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

function formatCurrency(value, currency = 'USD') {
    if (!value) return currency === 'USD' ? '$0.00' : 'C$0.00'
    const prefix = currency === 'USD' ? '$' : 'C$'
    return prefix + parseFloat(value).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}


async function editStock(id) {
    showStockForm(id)
}

async function manageStock(id) {
    showStockDetails(id)
}

async function deleteStock(id) {
    if (!confirm('Are you sure you want to delete this stock trade?')) return
    
    try {
        await api.delete(`/api/stocks/${id}`)
        loadStocks()
        loadDashboard()
        alert('Stock trade deleted successfully!')
    } catch (error) {
        alert(error.response?.data?.error || 'Delete failed')
    }
}

// ============================================================================
// DAILY TRADE PROFIT-BASED SIZING AND PERFORMANCE
// ============================================================================

// Global variable to store current performance stats
let dailyTradePerformanceStats = null
let currentPerformancePeriod = 'rolling' // Default to rolling window (Last X Trades)

// Toggle profit-based position sizing
function toggleAutoPositionSizing() {
    const toggle = document.getElementById('dt-profit-sizing-toggle')
    const contractsInput = document.getElementById('dt-contracts')
    const hint = document.getElementById('dt-contracts-hint')
    const minusBtn = document.getElementById('dt-contracts-minus')
    const plusBtn = document.getElementById('dt-contracts-plus')
    
    if (toggle.checked) {
        // Auto-Position Sizing is ON
        // Check configuration to determine sizing method
        if (dailyTradeConfigCache && dailyTradeConfigCache.enable_position_sizing) {
            const sizingType = dailyTradeConfigCache.position_sizing_type || 'profit'
            
            if (sizingType === 'profit') {
                // Profit-based sizing
                calculateProfitBasedContracts()
            } else if (sizingType === 'account') {
                // Account-based sizing
                calculateAccountBasedContracts()
            }
        } else {
            // Config doesn't have position sizing enabled, fall back to manual
            toggle.checked = false
            hint.innerHTML = 'Manual Entry (Position sizing not enabled in config)'
            hint.className = 'text-xs text-red-500 mt-1 block'
            return
        }
        
        // Disable manual controls
        contractsInput.disabled = true
        if (minusBtn) minusBtn.disabled = true
        if (plusBtn) plusBtn.disabled = true
        contractsInput.classList.add('bg-gray-100', 'cursor-not-allowed')
    } else {
        // Manual Entry
        const defaultContracts = parseInt(document.getElementById('dt-default-contracts')?.value || 1)
        contractsInput.value = defaultContracts
        contractsInput.disabled = false
        if (minusBtn) minusBtn.disabled = false
        if (plusBtn) plusBtn.disabled = false
        contractsInput.classList.remove('bg-gray-100', 'cursor-not-allowed')
        hint.innerHTML = 'Manual Entry'
        hint.className = 'text-xs text-gray-500 mt-1 block'
        updateTradeSummary() // Recalculate with manual value
    }
}

// Calculate profit-based contracts
async function calculateProfitBasedContracts() {
    const hint = document.getElementById('dt-contracts-hint')
    
    try {
        // Get configuration values from cached config (not DOM, as modal may not be open)
        if (!dailyTradeConfigCache) {
            throw new Error('Configuration not loaded')
        }
        
        const rollingWindow = parseInt(dailyTradeConfigCache.rolling_profit_window || 50)
        const maxContractLimit = parseInt(dailyTradeConfigCache.max_contract_limit || 25)
        const strikeWidth = parseInt(dailyTradeConfigCache.strike_width || 5)
        
        console.log('Profit-based sizing configuration:', { rollingWindow, maxContractLimit, strikeWidth })
        
        // Get stats for the rolling window period using the "Last X Trades" filter
        const response = await api.get(`/api/daily-trades/stats?period=rolling&limit=${rollingWindow}`)
        const stats = response.data
        
        console.log('API response stats:', stats)
        console.log('Raw net_pl value:', stats.net_pl, 'Type:', typeof stats.net_pl)
        
        // Calculate contracts based on net P/L and strike width
        // Formula: Profit ÷ (Strike Width × 100) = Contracts (truncated, not rounded)
        const netPL = parseFloat(stats.net_pl) || 0
        let calculatedContracts = 1 // Default minimum
        
        console.log('Parsed net_pl:', netPL)
        
        if (netPL > 0) {
            // Calculate contracts: profit / (strikeWidth * 100)
            const rawContracts = netPL / (strikeWidth * 100)
            console.log('Raw contracts before truncation:', rawContracts)
            // Truncate (not round) and apply limits
            calculatedContracts = Math.max(1, Math.min(Math.floor(rawContracts), maxContractLimit))
            console.log('Final contracts after truncation and limits:', calculatedContracts)
        } else {
            console.log('Net P/L is not positive, using minimum 1 contract')
        }
        
        // Update the contracts input
        const contractsInput = document.getElementById('dt-contracts')
        if (contractsInput) {
            contractsInput.value = calculatedContracts
            updateTradeSummary() // Recalculate risk with new contract count
        }
        
        // Update hint with profit info
        if (hint) {
            const profitSign = netPL >= 0 ? '+' : ''
            hint.innerHTML = `Profit-based: ${profitSign}${formatCurrency(netPL)} (last ${rollingWindow}) = ${calculatedContracts} contracts`
            hint.classList.remove('text-gray-500')
            hint.classList.add('text-orange-600', 'font-semibold')
        }
        
        console.log(`✅ Profit-based sizing complete: Net P/L=${netPL}, Window=${rollingWindow}, Strike Width=${strikeWidth}, Raw=${netPL / (strikeWidth * 100)}, Calculated contracts=${calculatedContracts} (truncated, not rounded)`)
    } catch (error) {
        console.error('❌ Error calculating profit-based contracts:', error)
        console.error('Error details:', error.message, error.stack)
        // Fallback to minimum
        document.getElementById('dt-contracts').value = 1
        
        // Update hint with error state
        if (hint) {
            hint.innerHTML = `Profit-based: Error loading data = 1 contract`
            hint.classList.remove('text-gray-500')
            hint.classList.add('text-orange-600', 'font-semibold')
        }
    }
}

// Calculate account-based contracts
async function calculateAccountBasedContracts() {
    const hint = document.getElementById('dt-contracts-hint')
    
    try {
        // Get configuration values from cached config (not DOM, as modal may not be open)
        if (!dailyTradeConfigCache) {
            throw new Error('Configuration not loaded')
        }
        
        const maxLossPct = parseFloat(dailyTradeConfigCache.account_max_loss_percent || 4.00)
        const maxContractLimit = parseInt(dailyTradeConfigCache.max_contract_limit || 25)
        const strikeWidth = parseInt(dailyTradeConfigCache.strike_width || 5)
        const defaultAccountId = parseInt(dailyTradeConfigCache.default_account_id)
        
        if (!defaultAccountId) {
            throw new Error('No default account selected in configuration')
        }
        
        console.log('Account-based sizing configuration:', { maxLossPct, maxContractLimit, strikeWidth, defaultAccountId })
        
        // Get the account balance
        const accountResponse = await api.get(`/api/accounts/${defaultAccountId}`)
        const accountData = accountResponse.data.account // API returns { account: {...} }
        
        if (!accountData) {
            throw new Error('Account data not found')
        }
        
        // Calculate total balance based on default currency
        let accountBalance = 0
        if (accountData.default_currency === 'USD') {
            accountBalance = parseFloat(accountData.balance_usd) || 0
        } else {
            accountBalance = parseFloat(accountData.balance_cad) || 0
        }
        
        console.log('Account data:', accountData, 'Balance:', accountBalance, 'Currency:', accountData.default_currency)
        
        // Calculate maximum loss amount: (maxLossPct / 100) * accountBalance
        const maxLossAmount = (maxLossPct / 100) * accountBalance
        
        // Calculate contracts based on max loss and strike width
        // Formula: Max Loss Amount ÷ (Strike Width × 100) = Contracts (truncated)
        let calculatedContracts = 1 // Default minimum
        
        if (accountBalance > 0 && maxLossAmount > 0) {
            const rawContracts = maxLossAmount / (strikeWidth * 100)
            console.log('Raw contracts before truncation:', rawContracts)
            // Truncate (not round) and apply limits
            calculatedContracts = Math.max(1, Math.min(Math.floor(rawContracts), maxContractLimit))
            console.log('Final contracts after truncation and limits:', calculatedContracts)
        } else {
            console.log('Account balance or max loss is not positive, using minimum 1 contract')
        }
        
        // Update the contracts input
        const contractsInput = document.getElementById('dt-contracts')
        if (contractsInput) {
            contractsInput.value = calculatedContracts
            updateTradeSummary() // Recalculate risk with new contract count
        }
        
        // Update hint with account info
        if (hint) {
            hint.innerHTML = `Account-based: ${maxLossPct}% of ${formatCurrency(accountBalance)} = ${calculatedContracts} contracts`
            hint.classList.remove('text-gray-500')
            hint.classList.add('text-purple-600', 'font-semibold')
        }
        
        console.log(`✅ Account-based sizing complete: Balance=${accountBalance}, Max Loss %=${maxLossPct}, Max Loss $=${maxLossAmount}, Strike Width=${strikeWidth}, Calculated contracts=${calculatedContracts} (truncated)`)
    } catch (error) {
        console.error('❌ Error calculating account-based contracts:', error)
        console.error('Error details:', error.message, error.stack)
        // Fallback to minimum
        document.getElementById('dt-contracts').value = 1
        
        // Update hint with error state
        if (hint) {
            hint.innerHTML = `Account-based: Error loading data = 1 contract`
            hint.classList.remove('text-gray-500')
            hint.classList.add('text-purple-600', 'font-semibold')
        }
    }
}

// Load performance stats for a specific period
async function loadPerformanceStats(period) {
    try {
        currentPerformancePeriod = period
        
        // Update button styles
        const allButtons = ['dt-filter-rolling', 'dt-filter-year', 'dt-filter-all']
        const activeButton = `dt-filter-${period}`
        
        allButtons.forEach(btnId => {
            const btn = document.getElementById(btnId)
            if (btn) {
                if (btnId === activeButton) {
                    btn.className = 'px-4 py-2 bg-orange-600 text-white rounded-lg font-semibold'
                } else {
                    btn.className = 'px-4 py-2 bg-gray-200 text-gray-700 rounded-lg font-semibold hover:bg-gray-300'
                }
            }
        })
        
        // Build API query params
        let queryParams = `period=${period}`
        if (period === 'rolling') {
            // Get rolling window from cached config
            let rollingWindow = 50 // Default
            if (dailyTradeConfigCache && dailyTradeConfigCache.rolling_profit_window) {
                rollingWindow = parseInt(dailyTradeConfigCache.rolling_profit_window)
            } else {
                // Fallback: try to read from DOM if cache not available
                const rollingWindowInput = document.getElementById('dt-rolling-profit-window')
                if (rollingWindowInput && rollingWindowInput.value) {
                    rollingWindow = parseInt(rollingWindowInput.value)
                }
            }
            queryParams += `&limit=${rollingWindow}`
        }
        
        // Fetch stats from API
        const response = await api.get(`/api/daily-trades/stats?${queryParams}`)
        const stats = response.data
        dailyTradePerformanceStats = stats
        
        // Update UI
        document.getElementById('dt-perf-total-trades').textContent = stats.total_trades || 0
        document.getElementById('dt-perf-win-rate').textContent = stats.total_trades > 0 ? `${stats.win_rate}%` : '-'
        document.getElementById('dt-perf-avg-win').textContent = stats.avg_win ? formatCurrency(stats.avg_win) : '-'
        document.getElementById('dt-perf-avg-loss').textContent = stats.avg_loss ? formatCurrency(stats.avg_loss) : '-'
        
        // Net P/L with color
        const netPLElement = document.getElementById('dt-perf-net-pl')
        if (stats.net_pl !== null && stats.net_pl !== undefined) {
            const sign = stats.net_pl >= 0 ? '+' : ''
            netPLElement.textContent = sign + formatCurrency(stats.net_pl)
            netPLElement.className = `text-2xl font-bold ${stats.net_pl >= 0 ? 'text-green-600' : 'text-red-600'}`
        } else {
            netPLElement.textContent = '-'
            netPLElement.className = 'text-2xl font-bold text-gray-900'
        }
        
        // Avg P/L with color
        const avgPLElement = document.getElementById('dt-perf-avg-pl')
        if (stats.avg_pl !== null && stats.avg_pl !== undefined) {
            const sign = stats.avg_pl >= 0 ? '+' : ''
            avgPLElement.textContent = sign + formatCurrency(stats.avg_pl)
            avgPLElement.className = `text-2xl font-bold ${stats.avg_pl >= 0 ? 'text-green-600' : 'text-red-600'}`
        } else {
            avgPLElement.textContent = '-'
            avgPLElement.className = 'text-2xl font-bold text-gray-900'
        }
        
        // Best trade with date
        document.getElementById('dt-perf-best-trade').textContent = stats.best_trade ? '+' + formatCurrency(stats.best_trade) : '-'
        document.getElementById('dt-perf-best-trade-date').textContent = stats.best_trade_date 
            ? formatDate(stats.best_trade_date) 
            : '-'
        
        // Worst trade with date
        document.getElementById('dt-perf-worst-trade').textContent = stats.worst_trade ? formatCurrency(stats.worst_trade) : '-'
        document.getElementById('dt-perf-worst-trade-date').textContent = stats.worst_trade_date 
            ? formatDate(stats.worst_trade_date) 
            : '-'
        
        // Update chart title
        let chartTitle = 'P/L Trend'
        if (period === 'rolling') {
            // Get rolling window from cached config
            let rollingWindow = 50 // Default
            if (dailyTradeConfigCache && dailyTradeConfigCache.rolling_profit_window) {
                rollingWindow = parseInt(dailyTradeConfigCache.rolling_profit_window)
            } else {
                // Fallback: try to read from DOM if cache not available
                const rollingWindowInput = document.getElementById('dt-rolling-profit-window')
                if (rollingWindowInput && rollingWindowInput.value) {
                    rollingWindow = parseInt(rollingWindowInput.value)
                }
            }
            chartTitle += ` (Last ${rollingWindow} Trades)`
        } else if (period === 'year') {
            chartTitle += ' (YTD)'
        } else {
            chartTitle += ' (All Time)'
        }
        document.getElementById('dt-chart-title').innerHTML = `<i class="fas fa-chart-line mr-2 text-orange-600"></i>${chartTitle}`
        
        // Render P/L Trend Chart
        await renderPLTrendChart(period)
        
        console.log('Performance stats loaded:', stats)
    } catch (error) {
        console.error('Error loading performance stats:', error)
        // Reset to defaults
        document.getElementById('dt-perf-total-trades').textContent = '-'
        document.getElementById('dt-perf-win-rate').textContent = '-'
        document.getElementById('dt-perf-avg-win').textContent = '-'
        document.getElementById('dt-perf-avg-loss').textContent = '-'
        document.getElementById('dt-perf-net-pl').textContent = '-'
        document.getElementById('dt-perf-avg-pl').textContent = '-'
        document.getElementById('dt-perf-best-trade').textContent = '-'
        document.getElementById('dt-perf-best-trade-date').textContent = '-'
        document.getElementById('dt-perf-worst-trade').textContent = '-'
        document.getElementById('dt-perf-worst-trade-date').textContent = '-'
    }
}

// Format date helper (YYYY-MM-DD to Mon DD, YYYY)
function formatDate(dateStr) {
    if (!dateStr) return '-'
    const date = new Date(dateStr + 'T00:00:00')
    const options = { month: 'short', day: 'numeric', year: 'numeric' }
    return date.toLocaleDateString('en-US', options)
}

// Format currency helper
// Global chart instance
let plTrendChart = null

// Render P/L Trend Chart
async function renderPLTrendChart(period) {
    try {
        // Helper function to format strategy type
        const formatStrategyType = (strategyType) => {
            if (!strategyType) return 'N/A'
            const strategyObj = STRATEGY_TYPES.find(st => st.value === strategyType)
            return strategyObj ? strategyObj.label : strategyType.replace(/_/g, ' ')
        }
        
        // Build API query params
        let queryParams = `period=${period}`
        if (period === 'rolling') {
            // Get rolling window from cached config
            let rollingWindow = 50 // Default
            if (dailyTradeConfigCache && dailyTradeConfigCache.rolling_profit_window) {
                rollingWindow = parseInt(dailyTradeConfigCache.rolling_profit_window)
            } else {
                // Fallback: try to read from DOM if cache not available
                const rollingWindowInput = document.getElementById('dt-rolling-profit-window')
                if (rollingWindowInput && rollingWindowInput.value) {
                    rollingWindow = parseInt(rollingWindowInput.value)
                }
            }
            queryParams += `&limit=${rollingWindow}`
        }
        
        // Fetch trade data for chart
        const response = await api.get(`/api/daily-trades/chart-data?${queryParams}`)
        const trades = response.data.trades || []
        
        // Prepare chart data
        const labels = []
        const plData = []
        const cumulativeData = []
        const tradeDetails = [] // Store trade details for tooltips
        let cumulativePL = 0
        
        trades.forEach((trade, index) => {
            // Label: Trade # or Date
            labels.push(`#${index + 1}`)
            
            // Individual P/L
            plData.push(trade.profit_loss || 0)
            
            // Cumulative P/L
            cumulativePL += (trade.profit_loss || 0)
            cumulativeData.push(cumulativePL)
            
            // Store trade details for tooltip
            tradeDetails.push({
                date: trade.trade_date,
                strategy: formatStrategyType(trade.strategy_type),
                ticker: 'SPX' // Daily trades are SPX options
            })
        })
        
        // Calculate Y-axis ranges
        // Left axis (cumulative): based on cumulative data
        const cumulativeMax = Math.max(...cumulativeData, 0)
        const cumulativeMin = Math.min(...cumulativeData, 0)
        
        let cumulativeRange = cumulativeMax - cumulativeMin
        const minCumulativeRange = 500 // Minimum $500 range
        if (cumulativeRange < minCumulativeRange) {
            cumulativeRange = minCumulativeRange
        }
        
        // Add 15% padding for cumulative axis
        const cumulativePadding = cumulativeRange * 0.15
        let yMaxCumulative = cumulativeMax + cumulativePadding
        let yMinCumulative = cumulativeMin - cumulativePadding
        
        // Round to nearest $1000
        yMaxCumulative = Math.ceil(yMaxCumulative / 1000) * 1000
        yMinCumulative = Math.floor(yMinCumulative / 1000) * 1000
        
        // Right axis (individual trades): based on individual P/L data
        const maxProfit = Math.max(...plData.filter(v => v > 0), 0)
        const maxLoss = Math.min(...plData.filter(v => v < 0), 0)
        
        // Max value: double the current max profit (or $500 minimum)
        let yMaxIndividual = Math.max(maxProfit * 2, 500)
        
        // Min value: 20% larger than the largest loss (more negative)
        let yMinIndividual = maxLoss * 1.2 // 1.2 makes it 20% larger in magnitude
        if (yMinIndividual === 0) {
            yMinIndividual = -500 // Default minimum if no losses
        }
        
        // Round individual axis to nice values
        yMaxIndividual = Math.ceil(yMaxIndividual / 100) * 100
        yMinIndividual = Math.floor(yMinIndividual / 100) * 100
        
        // Store the required minimum (cannot be less negative than this)
        const requiredMinIndividual = yMinIndividual
        
        // Normalize both axes so zero appears at the same vertical position
        // The ratio (max / range) should be equal for both axes
        // ratio = max / (max - min)
        const cumulativeRatio = Math.abs(yMaxCumulative) / (yMaxCumulative - yMinCumulative)
        const individualRatio = Math.abs(yMaxIndividual) / (yMaxIndividual - yMinIndividual)
        
        // Adjust axes to match ratios
        if (cumulativeRatio > individualRatio) {
            // Individual axis needs more negative range to match cumulative ratio
            const targetRange = yMaxIndividual / cumulativeRatio
            yMinIndividual = yMaxIndividual - targetRange
            yMinIndividual = Math.floor(yMinIndividual / 100) * 100
            
            // Ensure we don't violate the 20% buffer requirement
            if (yMinIndividual > requiredMinIndividual) {
                // The normalization made it less negative, so use the required minimum
                // and adjust the cumulative axis instead to maintain normalization
                yMinIndividual = requiredMinIndividual
                const individualRatioFinal = Math.abs(yMaxIndividual) / (yMaxIndividual - yMinIndividual)
                const targetRangeCumulative = yMaxCumulative / individualRatioFinal
                yMinCumulative = yMaxCumulative - targetRangeCumulative
                yMinCumulative = Math.floor(yMinCumulative / 1000) * 1000
            }
        } else if (individualRatio > cumulativeRatio) {
            // Cumulative axis needs adjustment to match individual ratio
            const targetRange = yMaxCumulative / individualRatio
            yMinCumulative = yMaxCumulative - targetRange
            yMinCumulative = Math.floor(yMinCumulative / 1000) * 1000
        }
        
        // Destroy existing chart if it exists
        if (plTrendChart) {
            plTrendChart.destroy()
        }
        
        // Get canvas context
        const ctx = document.getElementById('dt-pl-trend-chart')
        if (!ctx) {
            console.error('Chart canvas not found')
            return
        }
        
        // Create new chart with mixed type (bar + line)
        plTrendChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: labels,
                datasets: [
                    {
                        type: 'bar',
                        label: 'Individual P/L',
                        data: plData,
                        backgroundColor: plData.map(val => val >= 0 ? 'rgba(34, 197, 94, 0.7)' : 'rgba(239, 68, 68, 0.7)'),
                        borderColor: plData.map(val => val >= 0 ? 'rgb(34, 197, 94)' : 'rgb(239, 68, 68)'),
                        borderWidth: 1,
                        yAxisID: 'y-right',
                        order: 2
                    },
                    {
                        type: 'line',
                        label: 'Cumulative P/L',
                        data: cumulativeData,
                        borderColor: 'rgb(59, 130, 246)', // Blue-500
                        backgroundColor: 'rgba(59, 130, 246, 0.1)',
                        borderWidth: 3,
                        pointRadius: 0,
                        pointHoverRadius: 6,
                        tension: 0.3,
                        yAxisID: 'y',
                        fill: false,
                        order: 1
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: {
                    mode: 'index',
                    intersect: false
                },
                plugins: {
                    legend: {
                        display: true,
                        position: 'top',
                        labels: {
                            font: {
                                size: 12
                            },
                            usePointStyle: true,
                            padding: 15,
                            generateLabels: function(chart) {
                                // Custom legend to show profit, loss, and cumulative
                                return [
                                    {
                                        text: 'Individual P/L Profit',
                                        fillStyle: 'rgba(34, 197, 94, 0.7)',
                                        strokeStyle: 'rgb(34, 197, 94)',
                                        lineWidth: 1,
                                        hidden: false,
                                        index: 0
                                    },
                                    {
                                        text: 'Individual P/L Loss',
                                        fillStyle: 'rgba(239, 68, 68, 0.7)',
                                        strokeStyle: 'rgb(239, 68, 68)',
                                        lineWidth: 1,
                                        hidden: false,
                                        index: 1
                                    },
                                    {
                                        text: 'Cumulative P/L',
                                        fillStyle: 'rgba(59, 130, 246, 0.1)',
                                        strokeStyle: 'rgb(59, 130, 246)',
                                        lineWidth: 3,
                                        hidden: false,
                                        index: 2
                                    }
                                ]
                            }
                        }
                    },
                    tooltip: {
                        callbacks: {
                            title: function(context) {
                                // Show trade number and date in title
                                const index = context[0].dataIndex
                                const trade = tradeDetails[index]
                                if (trade) {
                                    return [`Trade ${context[0].label}`, `Date: ${trade.date}`, `Strategy: ${trade.strategy}${trade.ticker ? ' (' + trade.ticker + ')' : ''}`]
                                }
                                return `Trade ${context[0].label}`
                            },
                            label: function(context) {
                                let label = context.dataset.label || ''
                                if (label) {
                                    label += ': '
                                }
                                const value = context.parsed.y
                                if (value === null || value === undefined) {
                                    return null // Skip null values
                                }
                                const sign = value >= 0 ? '+' : '-'
                                label += sign + '$' + Math.abs(value).toFixed(2)
                                return label
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        display: true,
                        title: {
                            display: true,
                            text: 'Trade Number',
                            font: {
                                size: 12
                            }
                        },
                        ticks: {
                            maxRotation: 0,
                            autoSkip: true,
                            maxTicksLimit: 20
                        }
                    },
                    y: {
                        type: 'linear',
                        display: true,
                        position: 'left',
                        min: yMinCumulative,
                        max: yMaxCumulative,
                        title: {
                            display: true,
                            text: 'Cumulative P/L ($)',
                            font: {
                                size: 12,
                                weight: 'bold'
                            }
                        },
                        ticks: {
                            callback: function(value) {
                                const sign = value >= 0 ? '+' : '-'
                                return sign + '$' + Math.abs(value).toLocaleString()
                            }
                        },
                        grid: {
                            color: function(context) {
                                if (context.tick.value === 0) {
                                    return 'rgba(0, 0, 0, 0.3)'
                                }
                                return 'rgba(0, 0, 0, 0.05)'
                            }
                        }
                    },
                    'y-right': {
                        type: 'linear',
                        display: true,
                        position: 'right',
                        min: yMinIndividual,
                        max: yMaxIndividual,
                        title: {
                            display: true,
                            text: 'Individual Trade P/L ($)',
                            font: {
                                size: 12,
                                weight: 'bold'
                            }
                        },
                        ticks: {
                            callback: function(value) {
                                const sign = value >= 0 ? '+' : '-'
                                return sign + '$' + Math.abs(value).toLocaleString()
                            }
                        },
                        grid: {
                            drawOnChartArea: false // Don't draw grid lines for right axis
                        }
                    }
                }
            }
        })
        
        console.log(`P/L Trend chart rendered with ${trades.length} trades`)
    } catch (error) {
        console.error('Error rendering P/L trend chart:', error)
    }
}


// Load recent trade history (last 7 days)
async function loadRecentTrades() {
    try {
        const sevenDaysAgo = new Date()
        sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7)
        const startDate = sevenDaysAgo.toISOString().split('T')[0]
        
        const response = await api.get('/api/daily-trades')
        const allTrades = response.data.trades || []
        
        // Filter trades from last 7 days and closed only
        const recentTrades = allTrades.filter(trade => {
            return trade.trade_date >= startDate && !trade.is_open
        })
        
        // Calculate current week (Mon-Fri) P/L
        calculateWeeklyPL(allTrades)
        
        const tbody = document.getElementById('dt-recent-trades-tbody')
        
        if (recentTrades.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="px-4 py-8 text-center text-gray-500 italic">
                        No trades in the last 7 days
                    </td>
                </tr>
            `
            return
        }
        
        // Render trades
        tbody.innerHTML = recentTrades.map(trade => {
            const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
                : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
                : 'Put Spread'
            
            const entryTime = trade.entry_time ? trade.entry_time.substring(0, 5) : '-'
            const exitTime = trade.exit_time ? trade.exit_time.substring(0, 5) : '-'
            
            const plColor = trade.profit_loss >= 0 ? 'text-green-600' : 'text-red-600'
            const plSign = trade.profit_loss >= 0 ? '+' : ''
            const statusIcon = trade.profit_loss >= 0 ? '✅' : '❌'
            
            return `
                <tr class="border-b border-gray-200 hover:bg-gray-50">
                    <td class="px-4 py-3">${trade.trade_date}</td>
                    <td class="px-4 py-3">${strategyLabel}</td>
                    <td class="px-4 py-3">${entryTime}</td>
                    <td class="px-4 py-3">${exitTime}</td>
                    <td class="px-4 py-3 text-right">${formatCurrency(trade.total_credit)}</td>
                    <td class="px-4 py-3 text-center">${trade.contracts}</td>
                    <td class="px-4 py-3 text-right ${plColor} font-semibold">${plSign}${formatCurrency(trade.profit_loss)}</td>
                    <td class="px-4 py-3 text-center">${statusIcon}</td>
                </tr>
            `
        }).join('')
        
        console.log('Recent trades loaded:', recentTrades.length, 'trades')
    } catch (error) {
        console.error('Error loading recent trades:', error)
        const tbody = document.getElementById('dt-recent-trades-tbody')
        tbody.innerHTML = `
            <tr>
                <td colspan="8" class="px-4 py-8 text-center text-red-500">
                    Failed to load trades. Please try again.
                </td>
            </tr>
        `
    }
}

// Calculate and display current week (Mon-Fri) P/L
function calculateWeeklyPL(allTrades) {
    // Get current date
    const today = new Date()
    
    // Find the Monday of the current week
    const dayOfWeek = today.getDay() // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1 // Sunday counts as 6 days from Monday
    const monday = new Date(today)
    monday.setDate(today.getDate() - daysFromMonday)
    monday.setHours(0, 0, 0, 0)
    
    // Find Friday of the current week
    const friday = new Date(monday)
    friday.setDate(monday.getDate() + 4)
    friday.setHours(23, 59, 59, 999)
    
    // Format dates for comparison (YYYY-MM-DD)
    const mondayStr = monday.toISOString().split('T')[0]
    const fridayStr = friday.toISOString().split('T')[0]
    
    console.log('Weekly P/L calculation:', {
        today: today.toISOString().split('T')[0],
        dayOfWeek,
        monday: mondayStr,
        friday: fridayStr,
        totalTrades: allTrades.length
    })
    
    // Filter trades for this week (Mon-Fri) that are closed
    const weekTrades = allTrades.filter(trade => {
        // Compare date strings directly (YYYY-MM-DD format)
        const tradeDate = trade.trade_date
        const isInRange = tradeDate >= mondayStr && tradeDate <= fridayStr
        const isClosed = !trade.is_open
        
        if (isInRange && isClosed) {
            console.log('Week trade:', {
                date: tradeDate,
                pl: trade.profit_loss,
                isClosed
            })
        }
        
        return isInRange && isClosed
    })
    
    console.log('Week trades found:', weekTrades.length)
    
    // Calculate total P/L
    const totalPL = weekTrades.reduce((sum, trade) => sum + (trade.profit_loss || 0), 0)
    
    console.log('Weekly P/L total:', totalPL)
    
    // Update display
    const plElement = document.getElementById('dt-weekly-pl')
    const tradesElement = document.getElementById('dt-weekly-trades')
    const startDateElement = document.getElementById('dt-week-start-date')
    const endDateElement = document.getElementById('dt-week-end-date')
    
    if (plElement) {
        const plColor = totalPL >= 0 ? 'text-green-600' : 'text-red-600'
        const plSign = totalPL >= 0 ? '+' : ''
        plElement.textContent = plSign + formatCurrency(totalPL, 'USD')
        plElement.className = `text-2xl font-bold ${plColor}`
    }
    
    if (tradesElement) {
        tradesElement.textContent = `${weekTrades.length} trade${weekTrades.length !== 1 ? 's' : ''}`
    }
    
    if (startDateElement) {
        startDateElement.textContent = formatDate(mondayStr)
    }
    
    if (endDateElement) {
        endDateElement.textContent = formatDate(fridayStr)
    }
}

// Helper function to format date as MMM DD
// Load day of week statistics
async function loadDayOfWeekStats() {
    try {
        const response = await api.get('/api/daily-trades/day-stats')
        const days = response.data.days || []
        
        const container = document.getElementById('dt-day-stats-container')
        
        if (days.length === 0) {
            container.innerHTML = `
                <div class="text-center py-8 text-gray-500 italic">
                    No trades yet to calculate day of week statistics
                </div>
            `
            return
        }
        
        // Find best day (highest avg P/L)
        let bestDay = null
        let bestAvgPL = -Infinity
        days.forEach(day => {
            if (day.avg_pl > bestAvgPL) {
                bestAvgPL = day.avg_pl
                bestDay = day.day_name
            }
        })
        
        // Day name emojis
        const dayEmojis = {
            'Monday': '📅',
            'Tuesday': '📊',
            'Wednesday': '💼',
            'Thursday': '📈',
            'Friday': '🚀',
            'Saturday': '🏖️',
            'Sunday': '☀️'
        }
        
        // Render day statistics
        container.innerHTML = days.map(day => {
            const isBestDay = day.day_name === bestDay && day.avg_pl > 0
            const bgClass = isBestDay ? 'bg-green-50 border-2 border-green-200' : 'bg-gray-50'
            const winRateClass = parseFloat(day.win_rate) >= 70 ? 'text-green-700' : 'text-gray-700'
            const plColor = day.net_pl >= 0 ? 'text-green-600' : 'text-red-600'
            const plSign = day.net_pl >= 0 ? '+' : ''
            const avgSign = day.avg_pl >= 0 ? '+' : ''
            
            const emoji = dayEmojis[day.day_name] || ''
            const displayName = isBestDay ? `${day.day_name} ${emoji}` : day.day_name
            
            return `
                <div class="flex items-center justify-between p-3 ${bgClass} rounded-lg">
                    <div class="font-semibold w-24">${displayName}</div>
                    <div class="text-sm text-gray-600 w-20">${day.total_trades} trades</div>
                    <div class="text-sm font-semibold ${winRateClass} w-20">${day.win_rate}% win</div>
                    <div class="text-sm font-semibold ${plColor} w-24">${plSign}${formatCurrency(day.net_pl)}</div>
                    <div class="text-sm text-gray-600 w-28">Avg: ${avgSign}${formatCurrency(day.avg_pl)}</div>
                </div>
            `
        }).join('')
        
        console.log('Day of week stats loaded:', days.length, 'days')
    } catch (error) {
        console.error('Error loading day of week stats:', error)
        const container = document.getElementById('dt-day-stats-container')
        container.innerHTML = `
            <div class="text-center py-8 text-red-500">
                Failed to load statistics. Please try again.
            </div>
        `
    }
}


// ============================================================================
// TODAY'S TRADING - ACTIVE/CLOSED POSITIONS AND JOURNAL
// ============================================================================

// Global variable to store today's journal entries
let todayJournalEntries = []

// Store all trades data for modal access (shared with Full History)
let allTradesData = []
let filteredTradesData = []

// Load active trades table (displays in Active Positions section)
async function loadActiveTrades() {
    const section = document.getElementById('dt-active-trades-section')
    const tbody = document.getElementById('dt-active-trades-tbody')
    const countBadge = document.getElementById('dt-active-trade-count')
    const openPositionDisplay = document.getElementById('dt-open-position-display')
    const noOpenPositionDisplay = document.getElementById('dt-no-open-position')
    
    if (!token) {
        section.classList.add('hidden')
        if (openPositionDisplay) openPositionDisplay.classList.add('hidden')
        if (noOpenPositionDisplay) noOpenPositionDisplay.classList.remove('hidden')
        return
    }
    
    try {
        // Get ALL open trades, not just today's
        const response = await api.get('/api/daily-trades')
        const trades = response.data.trades || []
        
        // Update shared data (for modals)
        allTradesData = trades
        
        // Filter only open trades
        const activeTrades = trades.filter(trade => trade.is_open)
        
        if (activeTrades.length === 0) {
            section.classList.add('hidden')
            if (openPositionDisplay) openPositionDisplay.classList.add('hidden')
            if (noOpenPositionDisplay) noOpenPositionDisplay.classList.remove('hidden')
            return
        }
        
        // Show section and update count
        section.classList.remove('hidden')
        countBadge.textContent = `${activeTrades.length} open`
        
        // Hide the "no position" message, show the active trades section
        if (openPositionDisplay) openPositionDisplay.classList.add('hidden')
        if (noOpenPositionDisplay) noOpenPositionDisplay.classList.add('hidden')
        
        // Build table rows
        tbody.innerHTML = activeTrades.map(trade => {
            const entryTime = trade.entry_time ? trade.entry_time.substring(0, 5) : '-'
            const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
                : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
                : 'Put Spread'
            
            // Build spreads display
            let callSpreadDisplay = '-'
            if (trade.call_enabled) {
                callSpreadDisplay = `${trade.call_short_strike} ($${parseFloat(trade.call_total_credit).toFixed(2)})`
            }
            
            let putSpreadDisplay = '-'
            if (trade.put_enabled) {
                putSpreadDisplay = `${trade.put_short_strike} ($${parseFloat(trade.put_total_credit).toFixed(2)})`
            }
            
            return `
                <tr class="border-b border-gray-200 hover:bg-gray-50">
                    <td class="px-4 py-3">
                        <div class="font-semibold">${trade.trade_date}</div>
                        <div class="text-xs text-gray-500">${entryTime}</div>
                    </td>
                    <td class="px-4 py-3">${strategyLabel}</td>
                    <td class="px-4 py-3 text-center font-semibold">${trade.contracts}</td>
                    <td class="px-4 py-3">${callSpreadDisplay}</td>
                    <td class="px-4 py-3">${putSpreadDisplay}</td>
                    <td class="px-4 py-3 text-right font-semibold text-green-600">$${parseFloat(trade.total_credit).toFixed(2)}</td>
                    <td class="px-4 py-3 text-right text-gray-600">$${parseFloat(trade.commission || 0).toFixed(2)}</td>
                    <td class="px-4 py-3">
                        <div class="flex justify-center gap-2">
                            <button onclick="openEditTradeModal(${trade.id})" class="text-blue-600 hover:text-blue-800" title="Edit">
                                <i class="fas fa-edit"></i>
                            </button>
                            <button onclick="openCloseTradeModal(${trade.id})" class="text-green-600 hover:text-green-800" title="Close Trade">
                                <i class="fas fa-check-circle"></i>
                            </button>
                            <button onclick="deleteTrade(${trade.id})" class="text-red-600 hover:text-red-800" title="Delete Trade">
                                <i class="fas fa-trash"></i>
                            </button>
                        </div>
                    </td>
                </tr>
            `
        }).join('')
        
    } catch (error) {
        console.error('Error loading active trades:', error)
        section.classList.add('hidden')
        if (openPositionDisplay) openPositionDisplay.classList.add('hidden')
        if (noOpenPositionDisplay) noOpenPositionDisplay.classList.remove('hidden')
    }
}

// Load closed positions for today
async function loadClosedPositionsToday() {
    const container = document.getElementById('dt-closed-positions-container')
    
    // If no token, show friendly empty state immediately
    if (!token) {
        container.innerHTML = `
            <div class="text-center py-12">
                <i class="fas fa-calendar-check text-gray-300 text-6xl mb-4"></i>
                <p class="text-gray-500 text-lg">No closed positions today</p>
                <p class="text-gray-400 text-sm mt-2">Closed trades will appear here once you exit a position</p>
            </div>
        `
        return
    }
    
    try {
        const response = await api.get('/api/daily-trades/today')
        const trades = response.data.trades || []
        
        // Filter only closed trades
        const closedPositions = trades.filter(trade => !trade.is_open)
        
        if (closedPositions.length === 0) {
            container.innerHTML = `
                <div class="text-center py-12">
                    <i class="fas fa-calendar-check text-gray-300 text-6xl mb-4"></i>
                    <p class="text-gray-500 text-lg">No closed positions today</p>
                    <p class="text-gray-400 text-sm mt-2">Closed trades will appear here once you exit a position</p>
                </div>
            `
            return
        }
        
        // Build table with closed positions
        let tableHTML = `
            <table class="w-full text-sm">
                <thead>
                    <tr class="bg-gray-100">
                        <th class="px-4 py-3 text-left">Entry</th>
                        <th class="px-4 py-3 text-left">Exit</th>
                        <th class="px-4 py-3 text-left">Strategy</th>
                        <th class="px-4 py-3 text-right">Credit</th>
                        <th class="px-4 py-3 text-right">Debit</th>
                        <th class="px-4 py-3 text-center">Contracts</th>
                        <th class="px-4 py-3 text-right">P/L</th>
                        <th class="px-4 py-3 text-center">Result</th>
                        <th class="px-4 py-3 text-center">Actions</th>
                    </tr>
                </thead>
                <tbody>
        `
        
        closedPositions.forEach(trade => {
            const entryTime = trade.entry_time ? trade.entry_time.substring(0, 5) : '-'
            const exitTime = trade.exit_time ? trade.exit_time.substring(0, 5) : '-'
            const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
                : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
                : 'Put Spread'
            
            const plColor = trade.profit_loss >= 0 ? 'text-green-600' : 'text-red-600'
            const plSign = trade.profit_loss >= 0 ? '+' : ''
            const statusIcon = trade.profit_loss >= 0 ? '✅' : '❌'
            
            // Calculate profit percentage
            const profitPercent = trade.total_credit > 0 
                ? ((trade.profit_loss / (trade.total_credit * trade.contracts * 100)) * 100).toFixed(0)
                : 0
            
            tableHTML += `
                <tr class="border-b border-gray-200 hover:bg-gray-50">
                    <td class="px-4 py-3">${entryTime}</td>
                    <td class="px-4 py-3">${exitTime}</td>
                    <td class="px-4 py-3">${strategyLabel}</td>
                    <td class="px-4 py-3 text-right text-green-600">${formatCurrency(trade.total_credit)}</td>
                    <td class="px-4 py-3 text-right text-red-600">${formatCurrency(trade.total_debit || 0)}</td>
                    <td class="px-4 py-3 text-center font-semibold">${trade.contracts}</td>
                    <td class="px-4 py-3 text-right">
                        <div class="${plColor} font-bold">${plSign}${formatCurrency(trade.profit_loss)}</div>
                        <div class="text-xs text-gray-500">(${profitPercent}%)</div>
                    </td>
                    <td class="px-4 py-3 text-center text-xl">${statusIcon}</td>
                    <td class="px-4 py-3 text-center">
                        <button onclick="reopenDailyTrade(${trade.id})" class="px-3 py-1 bg-amber-500 text-white text-xs rounded hover:bg-amber-600 transition" title="Reopen this trade">
                            <i class="fas fa-undo mr-1"></i>Reopen
                        </button>
                    </td>
                </tr>
            `
        })
        
        tableHTML += '</tbody></table>'
        container.innerHTML = tableHTML
        
        console.log('Closed positions loaded:', closedPositions.length)
    } catch (error) {
        console.error('Error loading closed positions:', error)
        console.log('Error response:', error.response)
        
        // Always show friendly message for any error when loading positions
        // Common scenarios: auth errors, network errors, empty database
        container.innerHTML = `
            <div class="text-center py-12">
                <i class="fas fa-calendar-check text-gray-300 text-6xl mb-4"></i>
                <p class="text-gray-500 text-lg">No closed positions today</p>
                <p class="text-gray-400 text-sm mt-2">Closed trades will appear here once you exit a position</p>
            </div>
        `
    }
}

// Load trade journal entries for today
async function loadTodayJournal() {
    try {
        const today = new Date().toISOString().split('T')[0]
        
        // For now, store journal entries in localStorage per date
        const storageKey = `journal_${today}`
        const stored = localStorage.getItem(storageKey)
        todayJournalEntries = stored ? JSON.parse(stored) : []
        
        const container = document.getElementById('dt-journal-entries')
        
        if (todayJournalEntries.length === 0) {
            container.innerHTML = `
                <div class="text-center py-12">
                    <i class="fas fa-journal-whills text-gray-300 text-6xl mb-4"></i>
                    <p class="text-gray-500 text-lg">No journal entries yet</p>
                    <p class="text-gray-400 text-sm mt-2">Track your thoughts, market observations, and trade rationale</p>
                </div>
            `
            return
        }
        
        // Render journal entries
        container.innerHTML = todayJournalEntries.map((entry, index) => `
            <div class="p-3 bg-gradient-to-r from-orange-50 to-amber-50 border border-orange-200 rounded-lg text-sm flex justify-between items-start">
                <div class="flex-1">
                    <span class="font-semibold text-orange-700">${entry.time}</span>
                    <span class="text-gray-700"> - ${entry.text}</span>
                </div>
                <button onclick="deleteJournalEntry(${index})" class="text-red-500 hover:text-red-700 ml-2" title="Delete entry">
                    <i class="fas fa-trash-alt"></i>
                </button>
            </div>
        `).join('')
        
        console.log('Journal entries loaded:', todayJournalEntries.length)
    } catch (error) {
        console.error('Error loading journal:', error)
        const container = document.getElementById('dt-journal-entries')
        container.innerHTML = `
            <div class="text-center py-8 text-red-500">
                <i class="fas fa-exclamation-triangle mr-2"></i>Failed to load journal
            </div>
        `
    }
}

// Add a journal entry
function addJournalEntry() {
    const input = document.getElementById('dt-journal-input')
    const text = input.value.trim()
    
    if (!text) {
        alert('Please enter a journal entry')
        return
    }
    
    const now = new Date()
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    
    todayJournalEntries.push({ time, text })
    
    // Save to localStorage
    const today = new Date().toISOString().split('T')[0]
    localStorage.setItem(`journal_${today}`, JSON.stringify(todayJournalEntries))
    
    // Clear input and reload
    input.value = ''
    loadTodayJournal()
}

// Delete a journal entry
function deleteJournalEntry(index) {
    if (!confirm('Delete this journal entry?')) return
    
    todayJournalEntries.splice(index, 1)
    
    // Save to localStorage
    const today = new Date().toISOString().split('T')[0]
    localStorage.setItem(`journal_${today}`, JSON.stringify(todayJournalEntries))
    
    // Reload
    loadTodayJournal()
}

// Placeholder functions for trade actions
function closeTrade(tradeId) {
    alert(`Close trade functionality will be implemented. Trade ID: ${tradeId}`)
    // TODO: Implement close trade modal/form
}

function editTradeNotes(tradeId) {
    alert(`Edit notes functionality will be implemented. Trade ID: ${tradeId}`)
    // TODO: Implement edit notes modal
}


// ============================================================================
// DAILY TRADE ENTRY - SUBMIT AND RESET
// ============================================================================

// Submit a new daily trade
async function submitDailyTrade() {
    try {
        // Collect form data
        const entryDate = document.getElementById('dt-entry-date').value
        const entryTime = document.getElementById('dt-entry-time').value
        const spxPrice = parseFloat(document.getElementById('dt-spx-price').value) || null
        const vixPrice = parseFloat(document.getElementById('dt-vix-price').value) || null
        const contracts = parseInt(document.getElementById('dt-contracts').value)
        const strikeWidth = dailyTradeConfigCache?.strike_width || 5
        const notes = document.getElementById('dt-notes').value.trim()
        
        // Check required fields
        if (!entryDate) {
            alert('Please enter an entry date')
            return
        }
        
        if (!entryTime) {
            alert('Please enter an entry time')
            return
        }
        
        if (contracts < 1) {
            alert('Contracts must be at least 1')
            return
        }
        
        // Get call spread data
        const callEnabled = document.getElementById('enable-call-spread').checked
        const callShortStrike = callEnabled ? parseFloat(document.getElementById('call-short-strike').value) : null
        const callTotalCredit = callEnabled ? parseFloat(document.getElementById('call-total-credit').value) : null
        const callCommission = callEnabled ? parseFloat(document.getElementById('call-commission').value) || 0 : 0
        
        // Get put spread data
        const putEnabled = document.getElementById('enable-put-spread').checked
        const putShortStrike = putEnabled ? parseFloat(document.getElementById('put-short-strike').value) : null
        const putTotalCredit = putEnabled ? parseFloat(document.getElementById('put-total-credit').value) : null
        const putCommission = putEnabled ? parseFloat(document.getElementById('put-commission').value) || 0 : 0
        
        // Validate at least one side is enabled
        if (!callEnabled && !putEnabled) {
            alert('Please enable at least one side (Call Spread or Put Spread)')
            return
        }
        
        // Validate strikes and credits
        if (callEnabled && (!callShortStrike || !callTotalCredit)) {
            alert('Please enter Call Spread short strike and credit')
            return
        }
        
        if (putEnabled && (!putShortStrike || !putTotalCredit)) {
            alert('Please enter Put Spread short strike and credit')
            return
        }
        
        // Determine strategy type
        let strategyType = 'IRON_CONDOR'
        if (callEnabled && !putEnabled) {
            strategyType = 'CREDIT_SPREAD_CALL'
        } else if (putEnabled && !callEnabled) {
            strategyType = 'CREDIT_SPREAD_PUT'
        }
        
        // Calculate total credit and commission
        const totalCredit = (callEnabled ? callTotalCredit : 0) + (putEnabled ? putTotalCredit : 0)
        const totalCommission = callCommission + putCommission
        
        // Get account ID from config (if loaded)
        const accountId = null // TODO: Get from config when implemented
        
        // Build trade data
        const tradeData = {
            trade_date: entryDate, // Use the date from the form
            entry_time: entryTime + ':00', // Add seconds
            strategy_type: strategyType,
            contracts: contracts,
            strike_width: strikeWidth,
            call_enabled: callEnabled ? 1 : 0,
            call_short_strike: callShortStrike,
            call_total_credit: callTotalCredit,
            put_enabled: putEnabled ? 1 : 0,
            put_short_strike: putShortStrike,
            put_total_credit: putTotalCredit,
            spx_entry_price: spxPrice,
            vix_entry_price: vixPrice,
            total_credit: totalCredit,
            commission: totalCommission,
            notes: notes || null,
            is_open: 1
        }
        
        // Submit to API
        const response = await api.post('/api/daily-trades', tradeData)
        
        if (response.data.error) {
            alert(`Error: ${response.data.error}`)
            return
        }
        
        // Success!
        showNotification('Trade entered successfully!', 'success')
        
        // Reset form
        resetDailyTradeForm()
        
        // Reload active positions
        await loadActiveTrades()
        
    } catch (error) {
        console.error('Error submitting trade:', error)
        alert(`Failed to enter trade: ${error.response?.data?.error || error.message}`)
    }
}

// Delete a daily trade
async function deleteDailyTrade(tradeId) {
    if (!confirm('Are you sure you want to delete this trade? This action cannot be undone.')) {
        return
    }
    
    try {
        await api.delete(`/api/daily-trades/${tradeId}`)
        showNotification('Trade deleted successfully', 'success')
        
        // Reload all daily trade data
        await loadActiveTrades()
        await loadClosedPositionsToday()
        
        // If on full history, reload that too
        if (allTradesData) {
            await loadFullTradeHistory()
        }
    } catch (error) {
        console.error('Error deleting trade:', error)
        alert(`Failed to delete trade: ${error.response?.data?.error || error.message}`)
    }
}

// Reset the daily trade form
function resetDailyTradeForm() {
    // Reset date and time to current date/time
    const now = new Date()
    const year = now.getFullYear()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    const day = String(now.getDate()).padStart(2, '0')
    const hours = String(now.getHours()).padStart(2, '0')
    const minutes = String(now.getMinutes()).padStart(2, '0')
    
    document.getElementById('dt-entry-date').value = `${year}-${month}-${day}`
    document.getElementById('dt-entry-time').value = `${hours}:${minutes}`
    
    // Clear SPX price
    document.getElementById('dt-spx-price').value = ''
    
    // Reset contracts to default or 1
    document.getElementById('dt-contracts').value = '1'
    
    // Enable both sides
    document.getElementById('enable-call-spread').checked = true
    document.getElementById('enable-put-spread').checked = true
    
    // Clear strikes and credits
    document.getElementById('call-short-strike').value = ''
    document.getElementById('call-total-credit').value = ''
    document.getElementById('call-commission').value = '1.30'
    document.getElementById('put-short-strike').value = ''
    document.getElementById('put-total-credit').value = ''
    document.getElementById('put-commission').value = '1.30'
    
    // Clear notes
    document.getElementById('dt-notes').value = ''
    
    // Recalculate
    initializeDailyTradeCalculations()
    
    showNotification('Form reset', 'info')
}

// Full History Modal Functions
// (allTradesData and filteredTradesData are declared earlier with Active Trades)

async function openFullHistoryModal() {
    const modal = document.getElementById('full-history-modal')
    modal.classList.remove('hidden')
    await loadFullHistory()
}

function closeFullHistoryModal() {
    const modal = document.getElementById('full-history-modal')
    modal.classList.add('hidden')
}

async function loadFullHistory() {
    try {
        const response = await api.get('/api/daily-trades')
        allTradesData = response.data.trades || []
        filteredTradesData = allTradesData
        renderFullHistory()
    } catch (error) {
        console.error('Error loading full history:', error)
        const tbody = document.getElementById('full-history-tbody')
        tbody.innerHTML = `
            <tr>
                <td colspan="9" class="px-4 py-8 text-center text-red-500">
                    Failed to load trade history. Please try again.
                </td>
            </tr>
        `
    }
}

function filterFullHistory() {
    const statusFilter = document.getElementById('history-status-filter').value
    const searchText = document.getElementById('history-search').value.toLowerCase()
    
    filteredTradesData = allTradesData.filter(trade => {
        // Status filter
        if (statusFilter === 'closed' && trade.is_open) return false
        if (statusFilter === 'open' && !trade.is_open) return false
        
        // Search filter
        if (searchText) {
            const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
                : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
                : 'Put Spread'
            
            const searchable = [
                trade.trade_date,
                strategyLabel,
                trade.notes || '',
                trade.exit_reason || ''
            ].join(' ').toLowerCase()
            
            if (!searchable.includes(searchText)) return false
        }
        
        return true
    })
    
    renderFullHistory()
}

function renderFullHistory() {
    const tbody = document.getElementById('full-history-tbody')
    
    if (filteredTradesData.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="9" class="px-4 py-8 text-center text-gray-500 italic">
                    No trades found matching your filters
                </td>
            </tr>
        `
        return
    }
    
    tbody.innerHTML = filteredTradesData.map(trade => {
        const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
            : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
            : 'Put Spread'
        
        const entryTime = trade.entry_time ? trade.entry_time.substring(0, 5) : '-'
        const exitTime = trade.exit_time ? trade.exit_time.substring(0, 5) : '-'
        
        let statusBadge = ''
        let plDisplay = '-'
        let plColor = 'text-gray-600'
        
        if (trade.is_open) {
            statusBadge = '<span class="px-2 py-1 bg-blue-100 text-blue-700 rounded-full text-xs font-semibold">Open</span>'
        } else {
            const plColor = trade.profit_loss >= 0 ? 'text-green-600' : 'text-red-600'
            const plSign = trade.profit_loss >= 0 ? '+' : ''
            plDisplay = `<span class="${plColor} font-semibold">${plSign}${formatCurrency(trade.profit_loss)}</span>`
            const statusIcon = trade.profit_loss >= 0 ? '✅' : '❌'
            statusBadge = `<span class="px-2 py-1 bg-gray-100 text-gray-700 rounded-full text-xs font-semibold">${statusIcon} Closed</span>`
        }
        
        const actionButtons = trade.is_open 
            ? `
                <button onclick="openEditTradeModal(${trade.id})" class="text-blue-600 hover:text-blue-800 mr-2" title="Edit">
                    <i class="fas fa-edit"></i>
                </button>
                <button onclick="openCloseTradeModal(${trade.id})" class="text-green-600 hover:text-green-800 mr-2" title="Close Trade">
                    <i class="fas fa-check-circle"></i>
                </button>
                <button onclick="deleteTrade(${trade.id})" class="text-red-600 hover:text-red-800" title="Delete Trade">
                    <i class="fas fa-trash"></i>
                </button>
            `
            : `
                <button onclick="openEditTradeModal(${trade.id})" class="text-blue-600 hover:text-blue-800 mr-2" title="Edit">
                    <i class="fas fa-edit"></i>
                </button>
                <button onclick="deleteTrade(${trade.id})" class="text-red-600 hover:text-red-800" title="Delete Trade">
                    <i class="fas fa-trash"></i>
                </button>
            `
        
        return `
            <tr class="border-b border-gray-200 hover:bg-gray-50">
                <td class="px-4 py-3">${trade.trade_date}</td>
                <td class="px-4 py-3">${entryTime}</td>
                <td class="px-4 py-3">${exitTime}</td>
                <td class="px-4 py-3">${strategyLabel}</td>
                <td class="px-4 py-3 text-right">${formatCurrency(trade.total_credit)}</td>
                <td class="px-4 py-3 text-center">${trade.contracts}</td>
                <td class="px-4 py-3 text-right">${plDisplay}</td>
                <td class="px-4 py-3 text-center">${statusBadge}</td>
                <td class="px-4 py-3 text-center">${actionButtons}</td>
            </tr>
        `
    }).join('')
}

// Edit Trade Modal Functions
async function openEditTradeModal(tradeId) {
    try {
        // Find trade in our data
        const trade = allTradesData.find(t => t.id === tradeId)
        if (!trade) {
            alert('Trade not found')
            return
        }
        
        // Populate ENTRY form fields
        document.getElementById('edit-trade-id').value = trade.id
        document.getElementById('edit-trade-date').value = trade.trade_date
        document.getElementById('edit-entry-time').value = trade.entry_time || ''
        document.getElementById('edit-spx-entry').value = trade.spx_entry_price || ''
        document.getElementById('edit-vix-entry').value = trade.vix_entry_price || ''
        document.getElementById('edit-contracts').value = trade.contracts
        document.getElementById('edit-strike-width').value = trade.strike_width || 5
        document.getElementById('edit-entry-commission').value = trade.commission || 1.30
        document.getElementById('edit-trade-notes').value = trade.notes || ''
        
        // Set strategy type
        document.getElementById('edit-strategy-type').value = trade.strategy_type
        
        // Set up spread sections based on strategy
        const callEnabled = trade.call_enabled || trade.strategy_type === 'IRON_CONDOR' || trade.strategy_type === 'CREDIT_SPREAD_CALL'
        const putEnabled = trade.put_enabled || trade.strategy_type === 'IRON_CONDOR' || trade.strategy_type === 'CREDIT_SPREAD_PUT'
        
        document.getElementById('edit-enable-call-spread').checked = callEnabled
        document.getElementById('edit-enable-put-spread').checked = putEnabled
        
        // Populate spread data
        document.getElementById('edit-call-short-strike').value = trade.call_short_strike || ''
        document.getElementById('edit-call-credit').value = trade.call_total_credit || ''
        document.getElementById('edit-put-short-strike').value = trade.put_short_strike || ''
        document.getElementById('edit-put-credit').value = trade.put_total_credit || ''
        
        // Show/hide EXIT section based on trade status
        const exitSection = document.getElementById('edit-exit-section')
        if (trade.is_open === 0 || trade.is_open === false) {
            // Trade is closed - show exit data
            exitSection.classList.remove('hidden')
            document.getElementById('edit-exit-time').value = trade.exit_time || ''
            document.getElementById('edit-exit-cost').value = trade.total_debit || ''
            document.getElementById('edit-exit-commission').value = trade.close_commission || 1.30
            document.getElementById('edit-exit-reason').value = trade.exit_reason || 'MANUAL'
        } else {
            // Trade is open - hide exit section
            exitSection.classList.add('hidden')
        }
        
        // Update strike width displays
        updateEditStrikeWidthDisplays()
        
        // Update strategy display (show/hide spreads)
        updateEditStrategyDisplay()
        
        // Show modal
        document.getElementById('edit-trade-modal').classList.remove('hidden')
        
    } catch (error) {
        console.error('Error opening edit modal:', error)
        alert('Failed to open edit modal')
    }
}

function closeEditTradeModal() {
    document.getElementById('edit-trade-modal').classList.add('hidden')
}

function updateEditStrikeWidthDisplays() {
    const strikeWidthInput = document.getElementById('edit-strike-width')
    const strikeWidth = strikeWidthInput ? parseInt(strikeWidthInput.value) : 5
    
    const callSpreadTitle = document.getElementById('edit-call-spread-title')
    const putSpreadTitle = document.getElementById('edit-put-spread-title')
    
    if (callSpreadTitle) {
        callSpreadTitle.innerHTML = `<span class="text-red-600">BEARISH:</span> Call Spread <span class="text-sm font-normal text-gray-600">($${strikeWidth} wide)</span>`
    }
    if (putSpreadTitle) {
        putSpreadTitle.innerHTML = `<span class="text-green-600">BULLISH:</span> Put Spread <span class="text-sm font-normal text-gray-600">($${strikeWidth} wide)</span>`
    }
}

function updateEditStrategyDisplay() {
    const strategyType = document.getElementById('edit-strategy-type').value
    const callEnabled = document.getElementById('edit-enable-call-spread').checked
    const putEnabled = document.getElementById('edit-enable-put-spread').checked
    
    const callSection = document.getElementById('edit-call-spread-section')
    const putSection = document.getElementById('edit-put-spread-section')
    const callCheckbox = document.getElementById('edit-enable-call-spread')
    const putCheckbox = document.getElementById('edit-enable-put-spread')
    
    // Strategy-specific behavior
    if (strategyType === 'IRON_CONDOR') {
        // Both spreads must be enabled for Iron Condor
        callSection.classList.remove('hidden')
        putSection.classList.remove('hidden')
        callCheckbox.checked = true
        callCheckbox.disabled = true
        putCheckbox.checked = true
        putCheckbox.disabled = true
    } else if (strategyType === 'CREDIT_SPREAD_CALL') {
        // Only call spread for Call Credit Spread
        callSection.classList.remove('hidden')
        putSection.classList.add('hidden')
        callCheckbox.checked = true
        callCheckbox.disabled = true
        putCheckbox.checked = false
        putCheckbox.disabled = true
    } else if (strategyType === 'CREDIT_SPREAD_PUT') {
        // Only put spread for Put Credit Spread
        callSection.classList.add('hidden')
        putSection.classList.remove('hidden')
        callCheckbox.checked = false
        callCheckbox.disabled = true
        putCheckbox.checked = true
        putCheckbox.disabled = true
    }
}

async function updateTrade(event) {
    event.preventDefault()
    
    try {
        const tradeId = document.getElementById('edit-trade-id').value
        const trade = allTradesData.find(t => t.id == tradeId)
        const strategyType = document.getElementById('edit-strategy-type').value
        const callEnabled = document.getElementById('edit-enable-call-spread').checked
        const putEnabled = document.getElementById('edit-enable-put-spread').checked
        
        const updateData = {
            trade_date: document.getElementById('edit-trade-date').value,
            entry_time: document.getElementById('edit-entry-time').value,
            spx_entry_price: parseFloat(document.getElementById('edit-spx-entry').value) || null,
            vix_entry_price: parseFloat(document.getElementById('edit-vix-entry').value) || null,
            contracts: parseInt(document.getElementById('edit-contracts').value),
            strike_width: parseInt(document.getElementById('edit-strike-width').value) || 5,
            commission: parseFloat(document.getElementById('edit-entry-commission').value) || 1.30,
            strategy_type: strategyType,
            notes: document.getElementById('edit-trade-notes').value
        }
        
        // Add call spread data if enabled
        if (callEnabled) {
            updateData.call_enabled = true
            updateData.call_short_strike = parseFloat(document.getElementById('edit-call-short-strike').value) || 0
            updateData.call_total_credit = parseFloat(document.getElementById('edit-call-credit').value) || 0
        } else {
            updateData.call_enabled = false
            updateData.call_short_strike = null
            updateData.call_total_credit = 0
        }
        
        // Add put spread data if enabled
        if (putEnabled) {
            updateData.put_enabled = true
            updateData.put_short_strike = parseFloat(document.getElementById('edit-put-short-strike').value) || 0
            updateData.put_total_credit = parseFloat(document.getElementById('edit-put-credit').value) || 0
        } else {
            updateData.put_enabled = false
            updateData.put_short_strike = null
            updateData.put_total_credit = 0
        }
        
        // Calculate new total credit
        updateData.total_credit = (updateData.call_total_credit || 0) + (updateData.put_total_credit || 0)
        
        // Add exit data if trade is closed
        const exitSection = document.getElementById('edit-exit-section')
        if (!exitSection.classList.contains('hidden')) {
            updateData.exit_time = document.getElementById('edit-exit-time').value
            updateData.total_debit = parseFloat(document.getElementById('edit-exit-cost').value) || 0
            updateData.close_commission = parseFloat(document.getElementById('edit-exit-commission').value) || 0
            updateData.exit_reason = document.getElementById('edit-exit-reason').value
            
            // Recalculate profit/loss
            const entryCredit = updateData.total_credit * updateData.contracts * 100
            const exitDebit = updateData.total_debit * updateData.contracts * 100
            const entryCommission = updateData.commission || 0
            const closeCommission = updateData.close_commission || 0
            updateData.profit_loss = entryCredit - exitDebit - entryCommission - closeCommission
        }
        
        await api.put(`/api/daily-trades/${tradeId}`, updateData)
        
        showNotification('Trade updated successfully', 'success')
        closeEditTradeModal()
        await loadFullHistory()
        
        // Also reload other views if needed
        if (document.getElementById('dt-performance-tab').classList.contains('hidden') === false) {
            loadRecentTrades()
        }
        if (document.getElementById('dt-today-tab').classList.contains('hidden') === false) {
            loadActiveTrades()
            loadClosedPositionsToday()
        }
        
    } catch (error) {
        console.error('Error updating trade:', error)
        alert(`Failed to update trade: ${error.response?.data?.error || error.message}`)
    }
}

// Close Trade Modal Functions
async function openCloseTradeModal(tradeId) {
    try {
        const trade = allTradesData.find(t => t.id === tradeId)
        if (!trade) {
            alert('Trade not found')
            return
        }
        
        if (!trade.is_open) {
            alert('This trade is already closed')
            return
        }
        
        // Populate hidden field
        document.getElementById('close-trade-id').value = trade.id
        
        // Set exit time to current time (no exit date field - 0DTE uses trade_date)
        const now = new Date()
        const hours = String(now.getHours()).padStart(2, '0')
        const minutes = String(now.getMinutes()).padStart(2, '0')
        
        document.getElementById('close-exit-time').value = `${hours}:${minutes}`
        
        // Clear other fields
        // SPX Exit Price removed - not needed for 0DTE
        document.getElementById('close-exit-cost').value = ''
        document.getElementById('close-commission').value = '1.30'
        document.getElementById('close-trade-notes').value = ''
        
        // Show/hide spread sections - NO LONGER NEEDED
        // Removed call/put spread sections - using single Exit Cost field instead
        
        // Build summary
        const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
            : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
            : 'Put Spread'
        
        // Get strike width from config (default 5)
        const strikeWidth = dailyTradeConfigCache?.strike_width || 5
        
        let strikeInfo = ''
        let titleStrikes = ''
        
        if (trade.call_spread_enabled) {
            const callShort = parseFloat(trade.call_short_strike)
            const callLong = callShort + strikeWidth
            strikeInfo += `<div><strong>Call Strikes:</strong> ${callShort}/${callLong} (Credit: $${parseFloat(trade.call_total_credit).toFixed(2)})</div>`
            titleStrikes += `Call ${callShort}/${callLong}`
        }
        if (trade.put_spread_enabled) {
            const putShort = parseFloat(trade.put_short_strike)
            const putLong = putShort - strikeWidth
            strikeInfo += `<div><strong>Put Strikes:</strong> ${putLong}/${putShort} (Credit: $${parseFloat(trade.put_total_credit).toFixed(2)})</div>`
            if (titleStrikes) titleStrikes += ' | '
            titleStrikes += `Put ${putLong}/${putShort}`
        }
        
        // Update modal title to include strikes
        const modalTitle = document.querySelector('#close-trade-modal h3')
        if (modalTitle) {
            modalTitle.innerHTML = `
                <i class="fas fa-check-circle mr-2"></i>Close Trade: ${strategyLabel} - ${titleStrikes}
            `
        }
        
        document.getElementById('close-trade-summary').innerHTML = `
            <div class="grid grid-cols-2 gap-4 text-sm">
                <div><strong>Date:</strong> ${trade.trade_date}</div>
                <div><strong>Entry:</strong> ${trade.entry_time ? trade.entry_time.substring(0, 5) : '-'}</div>
                <div><strong>Strategy:</strong> ${strategyLabel}</div>
                <div><strong>Contracts:</strong> ${trade.contracts}</div>
                ${strikeInfo}
                <div><strong>Entry Credit:</strong> $${parseFloat(trade.total_credit).toFixed(2)}</div>
                <div><strong>Entry Commission:</strong> $${parseFloat(trade.commission || 1.30).toFixed(2)}</div>
            </div>
        `
        
        // Add listeners for P/L preview
        document.getElementById('close-exit-cost').addEventListener('input', updateClosePLPreview)
        document.getElementById('close-commission').addEventListener('input', updateClosePLPreview)
        
        // Initial preview calculation
        updateClosePLPreview()
        
        // Show modal
        document.getElementById('close-trade-modal').classList.remove('hidden')
        
    } catch (error) {
        console.error('Error opening close modal:', error)
        alert('Failed to open close modal')
    }
}

function closeCloseTradeModal() {
    document.getElementById('close-trade-modal').classList.add('hidden')
}

function updateClosePLPreview() {
    try {
        const tradeId = document.getElementById('close-trade-id').value
        const trade = allTradesData.find(t => t.id == tradeId)
        if (!trade) return
        
        const exitCost = parseFloat(document.getElementById('close-exit-cost').value) || 0
        const closeCommission = parseFloat(document.getElementById('close-commission').value) || 0
        
        const exitDebit = exitCost * trade.contracts * 100
        const entryCredit = trade.total_credit * trade.contracts * 100
        const entryCommission = trade.commission || 1.30
        
        const profitLoss = entryCredit - exitDebit - entryCommission - closeCommission
        
        // Calculate Dollars At Work: For both single spreads and iron condors,
        // only ONE side can be at risk at a time, so use: strike_width × contracts × 100
        // Get strike width from config (not from trade record, which may be outdated)
        const strikeWidth = dailyTradeConfigCache?.strike_width || 5
        const dollarsAtWork = strikeWidth * trade.contracts * 100
        
        // Calculate RORC (Return on Risk Capital)
        const rorc = dollarsAtWork > 0 ? (profitLoss / dollarsAtWork) * 100 : 0
        
        const plDiv = document.getElementById('close-pl-preview')
        const plAmount = document.getElementById('close-pl-amount')
        const rorcAmount = document.getElementById('close-rorc-amount')
        const dollarsAtWorkSpan = document.getElementById('close-dollars-at-work')
        
        // Always show preview when modal is open
        plDiv.classList.remove('hidden')
        
        // Update P/L
        const plColor = profitLoss >= 0 ? 'text-green-600' : 'text-red-600'
        const plSign = profitLoss >= 0 ? '+' : ''
        plAmount.innerHTML = `<span class="${plColor}">${plSign}$${profitLoss.toFixed(2)}</span>`
        
        // Update RORC
        const rorcColor = rorc >= 0 ? 'text-green-600' : 'text-red-600'
        const rorcSign = rorc >= 0 ? '+' : ''
        rorcAmount.innerHTML = `<span class="${rorcColor}">${rorcSign}${rorc.toFixed(2)}%</span>`
        
        // Update Dollars At Work
        dollarsAtWorkSpan.textContent = `$${dollarsAtWork.toFixed(2)}`
        
    } catch (error) {
        console.error('Error calculating P/L preview:', error)
    }
}

async function submitCloseTrade(event) {
    event.preventDefault()
    
    try {
        const tradeId = document.getElementById('close-trade-id').value
        const trade = allTradesData.find(t => t.id == tradeId)
        
        const exitTime = document.getElementById('close-exit-time').value
        const exitCost = parseFloat(document.getElementById('close-exit-cost').value) || 0
        const closeCommission = parseFloat(document.getElementById('close-commission').value) || 0
        
        // Validate required fields
        if (!exitTime) {
            alert('Please enter an exit time')
            return
        }
        
        const closeData = {
            exit_time: exitTime,
            exit_cost: exitCost,
            close_commission: closeCommission,
            exit_reason: document.getElementById('close-exit-reason').value,
            notes: document.getElementById('close-trade-notes').value
        }
        
        await api.post(`/api/daily-trades/${tradeId}/close`, closeData)
        
        showNotification('Trade closed successfully', 'success')
        closeCloseTradeModal()
        await loadFullHistory()
        
        // Reload other views
        if (document.getElementById('dt-performance-tab').classList.contains('hidden') === false) {
            loadRecentTrades()
        }
        if (document.getElementById('dt-today-tab').classList.contains('hidden') === false) {
            loadActiveTrades()
            loadClosedPositionsToday()
        }
        
    } catch (error) {
        console.error('Error closing trade:', error)
        console.error('Error response:', error.response?.data)
        const errorMsg = error.response?.data?.details || error.response?.data?.error || error.message
        alert(`Failed to close trade: ${errorMsg}`)
    }
}

// Delete Trade Function
async function deleteTrade(tradeId) {
    try {
        const trade = allTradesData.find(t => t.id === tradeId)
        if (!trade) {
            alert('Trade not found')
            return
        }
        
        const strategyLabel = trade.strategy_type === 'IRON_CONDOR' ? 'Iron Condor' 
            : trade.strategy_type === 'CREDIT_SPREAD_CALL' ? 'Call Spread'
            : 'Put Spread'
        
        const confirmMsg = `Are you sure you want to DELETE this trade?\n\n` +
            `Date: ${trade.trade_date}\n` +
            `Strategy: ${strategyLabel}\n` +
            `Contracts: ${trade.contracts}\n` +
            `Credit: $${trade.total_credit}\n` +
            `Status: ${trade.is_open ? 'OPEN' : 'CLOSED'}\n\n` +
            `This action cannot be undone!`
        
        if (!confirm(confirmMsg)) {
            return
        }
        
        await api.delete(`/api/daily-trades/${tradeId}`)
        
        showNotification('Trade deleted successfully', 'success')
        await loadFullHistory()
        
        // Reload other views
        if (document.getElementById('dt-performance-tab').classList.contains('hidden') === false) {
            loadRecentTrades()
            loadDayOfWeekStats()
        }
        if (document.getElementById('dt-today-tab').classList.contains('hidden') === false) {
            loadActiveTrades()
            loadClosedPositionsToday()
        }
        
    } catch (error) {
        console.error('Error deleting trade:', error)
        alert(`Failed to delete trade: ${error.response?.data?.error || error.message}`)
    }
}

// Reopen a closed daily trade
async function reopenDailyTrade(tradeId) {
    if (!confirm('Reopen this closed trade? This will clear the exit information and mark it as open.')) {
        return
    }
    
    try {
        await api.put(`/api/daily-trades/${tradeId}/reopen`)
        
        showNotification('Trade reopened successfully!', 'success')
        
        // Reload views
        loadActiveTrades()
        loadClosedPositionsToday()
        
        // Reload other views if visible
        if (document.getElementById('dt-performance-tab').classList.contains('hidden') === false) {
            loadRecentTrades()
            loadDayOfWeekStats()
        }
        
    } catch (error) {
        console.error('Error reopening trade:', error)
        alert(`Failed to reopen trade: ${error.response?.data?.error || error.message}`)
    }
}

// ============================================================================
// REPORTS SECTION - NEW TAB-BASED REPORTS DASHBOARD
// ============================================================================

// Tab switching for reports
function showReportTab(tabName) {
    // Hide all tabs
    document.querySelectorAll('.report-tab-content').forEach(tab => {
        tab.classList.add('hidden')
    })
    
    // Remove active class from all tab buttons
    document.querySelectorAll('.report-tab').forEach(btn => {
        btn.classList.remove('active', 'text-brand-teal', 'border-b-2', 'border-brand-teal')
        btn.classList.add('text-gray-600')
    })
    
    // Show selected tab
    const selectedTab = document.getElementById(`report-tab-${tabName}`)
    if (selectedTab) {
        selectedTab.classList.remove('hidden')
    }
    
    // Add active class to selected button
    const selectedBtn = document.querySelector(`.report-tab[data-tab="${tabName}"]`)
    if (selectedBtn) {
        selectedBtn.classList.add('active', 'text-brand-teal', 'border-b-2', 'border-brand-teal')
        selectedBtn.classList.remove('text-gray-600')
    }
    
    // Load data for the selected tab
    switch(tabName) {
        case 'overview':
            loadPortfolioOverview()
            break
        case 'pl-summary':
            loadPLSummary('ytd')
            break
        case 'performance':
            loadPerformanceAnalysis('ytd')
            break
        case 'strategy':
            loadStrategyAnalysis('ytd')
            break
        case 'rate-sensitivity': if (typeof loadRateSensitivity === 'function') loadRateSensitivity(); break
        case 'options-probability': if (typeof loadOptionsProbability === 'function') loadOptionsProbability(); break
        case 'positions':
            loadPositionAnalysis()
            break
        case 'dividends':
            loadDividendsReport('account', 'ytd')
            break
        case 'closed-trades':
            loadClosedTrades()
            break
        case 'monthly-income':
            initializeMonthlyIncome()
            break
    }
}

// Portfolio Overview - Main function
async function loadPortfolioOverview(timeframe = '12months') {
    try {
        // Fetch portfolio overview data from backend
        const response = await api.get(`/api/reports/portfolio-overview?timeframe=${timeframe}`)
        const data = response.data
        
        // Update key metrics cards
        updateOverviewMetrics(data.metrics)
        
        // Render charts
        renderPortfolioValueChart(data.portfolioValue)
        renderAccountDistributionChart(data.accounts)
        renderMonthlyPLChart(data.monthlyPL)
        
    } catch (error) {
        console.error('Error loading portfolio overview:', error)
        showNotification('Failed to load portfolio overview', 'error')
    }
}

// Change portfolio value chart timeframe
async function changePortfolioTimeframe(timeframe) {
    // Show loading indicator
    const loadingIndicator = document.getElementById('portfolio-chart-loading')
    if (loadingIndicator) {
        loadingIndicator.style.display = 'flex'
    }
    
    // Update button states and disable all buttons
    const buttons = document.querySelectorAll('.portfolio-timeframe-btn')
    buttons.forEach(btn => {
        btn.disabled = true
        const btnTimeframe = btn.getAttribute('data-timeframe')
        if (btnTimeframe === timeframe) {
            btn.classList.add('bg-brand-teal', 'text-white', 'border-brand-teal')
            btn.classList.remove('bg-white', 'text-gray-700')
        } else {
            btn.classList.remove('bg-brand-teal', 'text-white', 'border-brand-teal')
            btn.classList.add('bg-white', 'text-gray-700')
        }
    })
    
    try {
        // Fetch portfolio overview data from backend
        const response = await api.get(`/api/reports/portfolio-overview?timeframe=${timeframe}`)
        const data = response.data
        
        // Update key metrics cards
        updateOverviewMetrics(data.metrics)
        
        // Render charts
        renderPortfolioValueChart(data.portfolioValue)
        renderAccountDistributionChart(data.accounts)
        renderMonthlyPLChart(data.monthlyPL)
    } catch (error) {
        console.error('Error loading portfolio overview:', error)
        showNotification('Failed to load portfolio data', 'error')
    } finally {
        // Hide loading indicator and re-enable buttons
        if (loadingIndicator) {
            loadingIndicator.style.display = 'none'
        }
        buttons.forEach(btn => {
            btn.disabled = false
        })
    }
}

// Store current display currency and metrics for toggling
let currentTotalValueCurrency = 'CAD'
let cachedMetrics = null

// Update metrics cards
function updateOverviewMetrics(metrics) {
    // Cache metrics for currency toggle
    cachedMetrics = metrics
    
    // Total Value - display based on current currency preference
    updateTotalValueDisplay()
    
    // YTD P/L
    const ytdPL = metrics.ytdPL || 0
    const ytdPLElement = document.getElementById('overview-ytd-pl')
    ytdPLElement.textContent = (ytdPL >= 0 ? '+' : '') + formatCurrency(ytdPL, 'USD')
    ytdPLElement.className = `text-2xl font-bold ${ytdPL >= 0 ? 'text-green-600' : 'text-red-600'}`
    
    const ytdChange = metrics.ytdPercentage || 0
    document.getElementById('overview-ytd-pl-change').textContent = 
        `${ytdChange >= 0 ? '↑' : '↓'} ${Math.abs(ytdChange).toFixed(2)}%`
    
    // Win Rate
    document.getElementById('overview-win-rate').textContent = `${(metrics.winRate || 0).toFixed(1)}%`
    document.getElementById('overview-trades-count').textContent = 
        `${metrics.totalTrades || 0} trades (${metrics.winningTrades || 0} wins)`
    
    // Avg P/L
    const avgPL = metrics.avgPL || 0
    const avgPLElement = document.getElementById('overview-avg-pl')
    avgPLElement.textContent = (avgPL >= 0 ? '+' : '') + formatCurrency(avgPL, 'USD')
    avgPLElement.className = `text-2xl font-bold ${avgPL >= 0 ? 'text-green-600' : 'text-red-600'}`
    document.getElementById('overview-best-trade').textContent = 
        `Best: ${formatCurrency(metrics.bestTrade || 0, 'USD')}`
}

// Update total value display based on current currency
function updateTotalValueDisplay() {
    if (!cachedMetrics) return
    
    const totalValueElement = document.getElementById('overview-total-value')
    const subtitleElement = document.getElementById('overview-total-value-subtitle')
    const currencyLabel = document.getElementById('overview-currency-label')
    
    if (currentTotalValueCurrency === 'CAD') {
        totalValueElement.textContent = formatCurrency(cachedMetrics.totalValueCAD, 'CAD')
        subtitleElement.textContent = `USD: ${formatCurrency(cachedMetrics.totalValueUSD, 'USD')}`
        currencyLabel.textContent = '(CAD)'
    } else {
        totalValueElement.textContent = formatCurrency(cachedMetrics.totalValueUSD, 'USD')
        subtitleElement.textContent = `CAD: ${formatCurrency(cachedMetrics.totalValueCAD, 'CAD')}`
        currencyLabel.textContent = '(USD)'
    }
}

// Toggle between CAD and USD display
function toggleTotalValueCurrency() {
    currentTotalValueCurrency = currentTotalValueCurrency === 'CAD' ? 'USD' : 'CAD'
    updateTotalValueDisplay()
}

// Render Portfolio Value Chart (ApexCharts)
function renderPortfolioValueChart(portfolioData) {
    const chartElement = document.getElementById('overview-portfolio-chart')
    
    // Destroy previous chart instance if exists
    if (portfolioValueChart) {
        portfolioValueChart.destroy()
    }
    
    // Prepare data - separate USD and CAD lines
    const dates = portfolioData.map(d => d.date)
    const valuesUSD = portfolioData.map(d => d.valueUSD || 0)
    const valuesCAD = portfolioData.map(d => d.valueCAD || 0)
    const exchangeRates = portfolioData.map(d => d.exchangeRate || 1.35)
    
    const options = {
        series: [{
            name: 'USD Value',
            data: valuesUSD
        }, {
            name: 'CAD Value',
            data: valuesCAD
        }],
        chart: {
            type: 'line',
            height: 350,
            zoom: {
                enabled: true
            },
            toolbar: {
                show: true
            }
        },
        dataLabels: {
            enabled: false
        },
        stroke: {
            curve: 'smooth',
            width: 3
        },
        colors: ['#10B981', '#000000'],  // Green for USD, Black for CAD
        markers: {
            size: 5,
            hover: {
                size: 7
            }
        },
        xaxis: {
            categories: dates,
            labels: {
                rotate: -45,
                style: {
                    fontSize: '12px'
                }
            }
        },
        yaxis: {
            labels: {
                formatter: function(value) {
                    return '$' + (value / 1000).toFixed(0) + 'k'
                }
            }
        },
        legend: {
            position: 'top',
            horizontalAlign: 'center'
        },
        tooltip: {
            shared: true,
            intersect: false,
            custom: function({series, seriesIndex, dataPointIndex, w}) {
                const date = dates[dataPointIndex]
                const usdValue = series[0][dataPointIndex]
                const cadValue = series[1][dataPointIndex]
                const rate = exchangeRates[dataPointIndex]
                
                return '<div class="apexcharts-tooltip-custom" style="padding: 10px; background: white; border: 1px solid #e5e7eb; border-radius: 4px; box-shadow: 0 2px 4px rgba(0,0,0,0.1);">' +
                    '<div style="font-weight: 600; margin-bottom: 8px; color: #111827;">' + date + '</div>' +
                    '<div style="display: flex; align-items: center; margin-bottom: 4px;">' +
                        '<span style="width: 12px; height: 12px; background: #10B981; border-radius: 50%; margin-right: 8px;"></span>' +
                        '<span style="color: #6B7280;">USD:</span>' +
                        '<span style="margin-left: auto; font-weight: 600; color: #111827;">$' + usdValue.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + '</span>' +
                    '</div>' +
                    '<div style="display: flex; align-items: center; margin-bottom: 8px;">' +
                        '<span style="width: 12px; height: 12px; background: #000000; border-radius: 50%; margin-right: 8px;"></span>' +
                        '<span style="color: #6B7280;">CAD:</span>' +
                        '<span style="margin-left: auto; font-weight: 600; color: #111827;">$' + cadValue.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + '</span>' +
                    '</div>' +
                    '<div style="padding-top: 8px; border-top: 1px solid #e5e7eb; color: #6B7280; font-size: 12px;">' +
                        'Exchange Rate: 1 USD = ' + rate.toFixed(4) + ' CAD' +
                    '</div>' +
                '</div>'
            }
        },
        grid: {
            borderColor: '#f1f1f1'
        }
    }
    
    portfolioValueChart = new ApexCharts(chartElement, options)
    portfolioValueChart.render()
}

// Render Account Distribution Chart (Donut)
function renderAccountDistributionChart(accountsData) {
    const chartElement = document.getElementById('overview-account-chart')
    
    // Destroy previous chart instance if exists
    if (accountDistributionChart) {
        accountDistributionChart.destroy()
    }
    
    const accountNames = accountsData.map(a => a.name)
    const accountValues = accountsData.map(a => a.value)
    
    const options = {
        series: accountValues,
        chart: {
            type: 'donut',
            height: 300
        },
        labels: accountNames,
        colors: ['#0D9488', '#F59E0B', '#3B82F6', '#8B5CF6', '#10B981'],
        legend: {
            position: 'bottom'
        },
        plotOptions: {
            pie: {
                donut: {
                    size: '65%',
                    labels: {
                        show: true,
                        total: {
                            show: true,
                            label: 'Total Value',
                            formatter: function(w) {
                                const total = w.globals.seriesTotals.reduce((a, b) => a + b, 0)
                                return '$' + (total / 1000).toFixed(1) + 'k'
                            }
                        }
                    }
                }
            }
        },
        tooltip: {
            y: {
                formatter: function(value) {
                    return '$' + value.toFixed(2)
                }
            }
        }
    }
    
    accountDistributionChart = new ApexCharts(chartElement, options)
    accountDistributionChart.render()
}

// Render Monthly P/L Chart (Bar)
function renderMonthlyPLChart(monthlyData) {
    const chartElement = document.getElementById('overview-monthly-pl-chart')
    
    // Destroy previous chart instance if exists
    if (monthlyPLChart) {
        monthlyPLChart.destroy()
    }
    
    const months = monthlyData.map(m => m.month)
    const plValues = monthlyData.map(m => m.pl)
    
    const options = {
        series: [{
            name: 'Monthly P/L',
            data: plValues
        }],
        chart: {
            type: 'bar',
            height: 300
        },
        plotOptions: {
            bar: {
                borderRadius: 4,
                dataLabels: {
                    position: 'top'
                },
                colors: {
                    ranges: [{
                        from: -10000,
                        to: 0,
                        color: '#EF4444'
                    }, {
                        from: 0,
                        to: 100000,
                        color: '#10B981'
                    }]
                }
            }
        },
        dataLabels: {
            enabled: false
        },
        xaxis: {
            categories: months,
            labels: {
                style: {
                    fontSize: '12px'
                }
            }
        },
        yaxis: {
            labels: {
                formatter: function(value) {
                    return '$' + (value / 1000).toFixed(1) + 'k'
                }
            }
        },
        tooltip: {
            y: {
                formatter: function(value) {
                    return '$' + value.toFixed(2)
                }
            }
        },
        grid: {
            borderColor: '#f1f1f1'
        }
    }
    
    monthlyPLChart = new ApexCharts(chartElement, options)
    monthlyPLChart.render()
}

// ===== UTILITIES FUNCTIONS =====

// Handle option tax file upload
async function handleOptionTaxFileUpload(event) {
    const file = event.target.files[0]
    if (!file) return
    
    // Validate file type
    if (!file.name.endsWith('.csv')) {
        alert('Please upload a CSV file')
        event.target.value = '' // Clear on validation failure
        return
    }
    
    // Show status
    const statusDiv = document.getElementById('option-tax-status')
    const statusText = document.getElementById('option-tax-status-text')
    statusDiv.classList.remove('hidden')
    statusText.textContent = 'Processing file...'
    
    try {
        // Create form data
        const formData = new FormData()
        formData.append('file', file)
        
        // Clear the input immediately after reading the file to prevent re-uploads
        event.target.value = ''
        
        // Upload and process
        const response = await fetch('/api/utilities/transform-option-tax', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            },
            body: formData
        })
        
        if (!response.ok) {
            const errorData = await response.json()
            let errorMessage = errorData.error || 'Failed to process file'
            
            // If debug info is available, show it in console and alert
            if (errorData.debug) {
                console.log('Debug information:', errorData.debug)
                errorMessage += '\n\nDebug Info (check console for details):\n'
                if (errorData.debug.missingColumns) {
                    errorMessage += `\nMissing columns: ${errorData.debug.missingColumns.join(', ')}`
                    errorMessage += `\nFound columns: ${errorData.debug.foundHeaders.join(', ')}`
                }
                if (errorData.debug.hint) {
                    errorMessage += `\n\n${errorData.debug.hint}`
                }
            }
            
            throw new Error(errorMessage)
        }
        
        // Download the result
        const blob = await response.blob()
        const url = window.URL.createObjectURL(blob)
        const a = document.createElement('a')
        a.href = url
        a.download = 'option_tax_transform_output.csv'
        document.body.appendChild(a)
        a.click()
        window.URL.revokeObjectURL(url)
        document.body.removeChild(a)
        
        // Show success
        statusText.textContent = 'File processed successfully! Download started.'
        statusDiv.querySelector('i').classList.remove('fa-spinner', 'fa-spin')
        statusDiv.querySelector('i').classList.add('fa-check-circle', 'text-green-600')
        
        // Reset after 3 seconds (file input already cleared above)
        setTimeout(() => {
            statusDiv.classList.add('hidden')
            statusDiv.querySelector('i').classList.remove('fa-check-circle', 'text-green-600')
            statusDiv.querySelector('i').classList.add('fa-spinner', 'fa-spin')
        }, 3000)
        
    } catch (error) {
        console.error('Error processing file:', error)
        statusText.textContent = `Error: ${error.message}`
        statusDiv.querySelector('i').classList.remove('fa-spinner', 'fa-spin')
        statusDiv.querySelector('i').classList.add('fa-exclamation-circle', 'text-red-600')
        
        // Reset after 5 seconds (file input already cleared above, but do it again to be safe)
        setTimeout(() => {
            statusDiv.classList.add('hidden')
            statusDiv.querySelector('i').classList.remove('fa-exclamation-circle', 'text-red-600')
            statusDiv.querySelector('i').classList.add('fa-spinner', 'fa-spin')
            event.target.value = ''  // Clear file input again
        }, 5000)
    }
}

// ============================================================================
// HISTORICAL BALANCES FUNCTIONS
// ============================================================================

// Load historical balances when utilities section is shown
async function loadHistoricalBalances() {
    try {
        // Check if user is logged in
        const token = localStorage.getItem('token')
        if (!token) {
            const tbody = document.getElementById('historical-balances-table')
            if (tbody) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="8" class="px-4 py-8 text-center text-gray-500">
                            <i class="fas fa-lock text-3xl mb-2"></i>
                            <p class="font-semibold">Please log in to view historical balances</p>
                        </td>
                    </tr>
                `
            }
            return
        }
        
        // Load accounts for dropdown
        const accountsResponse = await fetch('/api/accounts', {
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        })
        
        if (accountsResponse.ok) {
            const data = await accountsResponse.json()
            const accounts = data.accounts || []
            
            // Populate form dropdown
            const select = document.getElementById('hist-balance-account')
            if (select) {
                select.innerHTML = '<option value="">Select Account...</option>'
                accounts.forEach(account => {
                    const option = document.createElement('option')
                    option.value = account.id
                    option.textContent = `${account.account_name} (${account.account_type})`
                    select.appendChild(option)
                })
            }
            
            // Populate filter dropdown
            const filterSelect = document.getElementById('hist-balance-filter')
            if (filterSelect) {
                filterSelect.innerHTML = '<option value="">All Accounts</option>'
                accounts.forEach(account => {
                    const option = document.createElement('option')
                    option.value = account.id
                    option.textContent = `${account.account_name} (${account.account_type})`
                    filterSelect.appendChild(option)
                })
            }
        }
        
        // Load historical balances for the table
        await loadHistoricalBalancesTable()
        
    } catch (error) {
        console.error('Error loading historical balances:', error)
        const tbody = document.getElementById('historical-balances-table')
        if (tbody) {
            // Show error message in table instead of alert
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="px-4 py-8 text-center text-orange-500">
                        <i class="fas fa-exclamation-triangle text-3xl mb-2"></i>
                        <p class="font-semibold">Unable to load historical balances</p>
                        <p class="text-sm mt-2 text-gray-600">Please ensure you're logged in and try refreshing the page</p>
                    </td>
                </tr>
            `
        }
    }
}

// Calculate the other currency balance
function calculateHistoricalBalance() {
    const currency = document.getElementById('hist-balance-currency').value
    const amount = parseFloat(document.getElementById('hist-balance-amount').value) || 0
    const rate = parseFloat(document.getElementById('hist-balance-rate').value) || 0
    
    const calculatedInput = document.getElementById('hist-balance-calculated')
    const calculatedLabel = document.getElementById('hist-balance-calculated-label')
    
    if (amount && rate) {
        if (currency === 'USD') {
            const cad = (amount * rate).toFixed(2)
            calculatedInput.value = `$${cad}`
            calculatedLabel.textContent = 'CAD Balance'
        } else {
            const usd = (amount / rate).toFixed(2)
            calculatedInput.value = `$${usd}`
            calculatedLabel.textContent = 'USD Balance'
        }
    } else {
        calculatedInput.value = ''
    }
}

// Save historical balance
async function saveHistoricalBalance() {
    try {
        const account_id = document.getElementById('hist-balance-account').value
        const balance_date = document.getElementById('hist-balance-date').value
        const currency = document.getElementById('hist-balance-currency').value
        const entered_amount = document.getElementById('hist-balance-amount').value
        const exchange_rate = document.getElementById('hist-balance-rate').value
        const edit_id = document.getElementById('hist-balance-edit-id').value
        
        // Validate
        if (!account_id) {
            alert('Please select an account')
            return
        }
        if (!balance_date) {
            alert('Please select a month/year')
            return
        }
        if (!entered_amount || parseFloat(entered_amount) <= 0) {
            alert('Please enter a valid balance amount')
            return
        }
        if (!exchange_rate || parseFloat(exchange_rate) <= 0) {
            alert('Please enter a valid exchange rate')
            return
        }
        
        // Parse month and year from YYYY-MM format
        const [year, month] = balance_date.split('-').map(n => parseInt(n))
        
        const method = edit_id ? 'PUT' : 'POST'
        const url = edit_id ? `/api/historical-balances/${edit_id}` : '/api/historical-balances'
        
        const response = await fetch(url, {
            method,
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            },
            body: JSON.stringify({
                account_id,
                month,
                year,
                currency,
                balance: parseFloat(entered_amount),
                exchange_rate_to_cad: parseFloat(exchange_rate)
            })
        })
        
        if (!response.ok) {
            const error = await response.json()
            throw new Error(error.error || 'Failed to save balance')
        }
        
        alert(edit_id ? 'Balance updated successfully!' : 'Balance saved successfully!')
        clearHistoricalBalanceForm()
        
        // Reload table with current filter
        const filterSelect = document.getElementById('hist-balance-filter')
        const accountId = filterSelect && filterSelect.value ? filterSelect.value : null
        loadHistoricalBalancesTable(accountId)
        
    } catch (error) {
        console.error('Error saving historical balance:', error)
        alert(error.message)
    }
}

// Edit historical balance - show modal
async function editHistoricalBalance(id) {
    try {
        const response = await fetch('/api/historical-balances', {
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        })
        
        if (!response.ok) throw new Error('Failed to load balance')
        
        const balances = await response.json()
        const balance = balances.find(b => b.id === id)
        
        if (!balance) throw new Error('Balance not found')
        
        // Populate modal accounts dropdown
        const accountsResponse = await fetch('/api/accounts', {
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        })
        
        if (accountsResponse.ok) {
            const data = await accountsResponse.json()
            const accounts = data.accounts || []
            const select = document.getElementById('edit-hist-balance-account')
            if (select) {
                select.innerHTML = '<option value="">Select Account...</option>'
                accounts.forEach(account => {
                    const option = document.createElement('option')
                    option.value = account.id
                    option.textContent = `${account.account_name} (${account.account_type})`
                    select.appendChild(option)
                })
            }
        }
        
        // Populate modal form
        document.getElementById('edit-hist-balance-account').value = balance.account_id
        const monthStr = String(balance.month).padStart(2, '0')
        document.getElementById('edit-hist-balance-date').value = `${balance.year}-${monthStr}`
        document.getElementById('edit-hist-balance-currency').value = balance.currency
        document.getElementById('edit-hist-balance-amount').value = balance.balance
        document.getElementById('edit-hist-balance-rate').value = balance.exchange_rate_to_cad
        document.getElementById('edit-hist-balance-id').value = balance.id
        
        calculateEditHistoricalBalance()
        
        // Show modal
        document.getElementById('edit-hist-balance-modal').classList.remove('hidden')
        
    } catch (error) {
        console.error('Error editing historical balance:', error)
        alert('Failed to load balance for editing')
    }
}

// Delete historical balance
async function deleteHistoricalBalance(id) {
    if (!confirm('Are you sure you want to delete this historical balance entry?')) {
        return
    }
    
    try {
        const response = await fetch(`/api/historical-balances/${id}`, {
            method: 'DELETE',
            headers: {
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            }
        })
        
        if (!response.ok) throw new Error('Failed to delete balance')
        
        alert('Balance deleted successfully!')
        
        // Reload table with current filter
        const filterSelect = document.getElementById('hist-balance-filter')
        const accountId = filterSelect && filterSelect.value ? filterSelect.value : null
        loadHistoricalBalancesTable(accountId)
        
    } catch (error) {
        console.error('Error deleting historical balance:', error)
        alert('Failed to delete balance')
    }
}

// Clear historical balance form
function clearHistoricalBalanceForm() {
    document.getElementById('hist-balance-account').value = ''
    document.getElementById('hist-balance-date').value = ''
    document.getElementById('hist-balance-currency').value = 'USD'
    document.getElementById('hist-balance-amount').value = ''
    document.getElementById('hist-balance-rate').value = ''
    document.getElementById('hist-balance-calculated').value = ''
    document.getElementById('hist-balance-edit-id').value = ''
}

// ============================================================================
// UTILITIES TAB SWITCHING
// ============================================================================

function showUtilityTab(tabName) {
    // Hide all utility content
    document.querySelectorAll('.utility-content').forEach(content => {
        content.classList.add('hidden')
    })
    
    // Remove active class from all tabs
    document.querySelectorAll('.utility-tab').forEach(tab => {
        tab.classList.remove('active', 'border-brand-teal', 'text-brand-teal')
        tab.classList.add('text-gray-600', 'border-transparent')
    })
    
    // Show selected content
    const content = document.getElementById(`${tabName}-utility`)
    if (content) {
        content.classList.remove('hidden')
    }
    
    // Add active class to selected tab
    const activeTab = document.querySelector(`[data-utility-tab="${tabName}"]`)
    if (activeTab) {
        activeTab.classList.add('active', 'border-brand-teal', 'text-brand-teal')
        activeTab.classList.remove('text-gray-600', 'border-transparent')
    }
    
    // Load data if switching to historical balances
    if (tabName === 'historical-balances') {
        loadHistoricalBalances()
    }
    
    // Load data if switching to dividend repository
    if (tabName === 'dividend-repository') {
        loadDividendRepository()
        loadDividendFetchLogs()
    }
}

async function loadResearchQueue() {
    const tbody = document.getElementById('research-queue-table')
    tbody.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-spinner fa-spin mr-2"></i>Loading...</td></tr>'
    try {
        const response = await researchFetch('/queue')
        if (!response.ok) throw new Error('Queue request failed: ' + response.status)
        const data = await response.json()
        const queue = data.queue || []
        updateRunNextButton(queue, data.run_request)
        if (queue.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-gray-500"><i class="fas fa-inbox text-3xl mb-2"></i><p>Queue is empty</p></td></tr>'
            return
        }
        const movable = queue.filter(q => q.status === 'pending' && !q.awaiting_reply_response)
        tbody.innerHTML = queue.map(item => {
            const statusColors = {
                'pending': 'bg-blue-100 text-blue-800',
                'in_progress': 'bg-yellow-100 text-yellow-800',
                'failed': 'bg-red-100 text-red-800',
                'awaiting_meaning_clarity': 'bg-purple-100 text-purple-800',
                'awaiting_fcf_trend_clarity': 'bg-purple-100 text-purple-800',
            }
            const statusClass = statusColors[item.status] || 'bg-gray-100 text-gray-800'
            return `
                <tr>
                    <td class="px-4 py-2 font-semibold">${item.ticker}</td>
                    <td class="px-4 py-2">${item.update_type}</td>
                    <td class="px-4 py-2"><span class="px-2 py-1 rounded text-xs font-semibold ${statusClass}">${item.status}</span></td>
                    <td class="px-4 py-2 text-center">${item.attempts}</td>
                    <td class="px-4 py-2 text-sm text-gray-600">${item.requested_at || ''}</td>
                    <td class="px-4 py-2 text-sm text-gray-600">${item.claimed_at || ''}</td>
                    <td class="px-4 py-2 text-center">
                        ${queueMoveButtons(item, movable)}
                        <button onclick="retryQueueItem(${item.id})" class="px-3 py-1 bg-blue-100 text-blue-700 rounded font-semibold text-sm hover:bg-blue-200 mr-1">
                            <i class="fas fa-redo mr-1"></i>Retry
                        </button>
                        <button onclick="cancelQueueItem(${item.id})" class="px-3 py-1 bg-red-100 text-red-700 rounded font-semibold text-sm hover:bg-red-200">
                            <i class="fas fa-times mr-1"></i>Cancel
                        </button>
                    </td>
                </tr>
            `
        }).join('')
    } catch (error) {
        tbody.innerHTML = '<tr><td colspan="7" class="px-4 py-8 text-center text-red-500">Failed to load queue.</td></tr>'
    }
}

async function retryQueueItem(id) {
    if (!confirm('Retry this item? It will be reset to pending with a fresh attempt count.')) return
    try {
        await researchFetch(`/queue/${id}/retry`, { method: 'POST' })
        loadResearchQueue()
    } catch (error) {
        alert('Failed to retry item.')
    }
}

async function cancelQueueItem(id) {
    if (!confirm('Cancel this item? It will be removed from active processing.')) return
    try {
        await researchFetch(`/queue/${id}/cancel`, { method: 'POST' })
        loadResearchQueue()
    } catch (error) {
        alert('Failed to cancel item.')
    }
}

// Up/down arrows for a pending run. Only runs that wait their turn can move; the first one cannot go up, the last cannot go down.
function queueMoveButtons(item, movable) {
    if (item.status !== 'pending' || item.awaiting_reply_response) return ''
    const i = movable.findIndex(q => q.id === item.id)
    if (i < 0) return ''
    const btn = (dir, icon, off) => off
        ? `<button disabled class="px-2 py-1 bg-gray-100 text-gray-300 rounded text-sm mr-1 cursor-not-allowed"><i class="fas ${icon}"></i></button>`
        : `<button onclick="moveQueueItem(${item.id}, '${dir}')" title="Move ${dir}" class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm hover:bg-gray-200 mr-1"><i class="fas ${icon}"></i></button>`
    return btn('up', 'fa-arrow-up', i === 0) + btn('down', 'fa-arrow-down', i === movable.length - 1)
}

async function moveQueueItem(id, direction) {
    try {
        const response = await researchFetch(`/queue/${id}/move-${direction}`, { method: 'POST' })
        if (!response.ok) throw new Error('Move failed: ' + response.status)
    } catch (error) {
        alert('Failed to move item.')
    }
    loadResearchQueue()
}

function updateRunNextButton(queue, runRequest) {
    const btn = document.getElementById('run-next-btn')
    const note = document.getElementById('run-next-note')
    if (!btn) return
    const running = queue.find(q => q.status === 'in_progress')
    const waiting = queue.find(q => q.status === 'awaiting_reply')
    const pending = queue.filter(q => q.status === 'pending')
    const next = pending.find(q => q.awaiting_reply_response) || pending[0]
    let reason = ''
    let hint = ''
    if (runRequest) {
        const t = new Date(String(runRequest.expires_at).replace(' ', 'T') + 'Z')
        const when = isNaN(t.getTime()) ? '' : ' (expires ' + t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ')'
        reason = 'Run requested; the research server starts it within a minute' + when
    } else if (running) {
        reason = running.ticker + ' is running'
    } else if (!waiting && !next) {
        reason = 'Nothing is pending'
    } else if (waiting) {
        hint = waiting.ticker + ' is waiting for your answer; Run next picks it up if you have sent it'
    }
    btn.disabled = !!reason
    btn.dataset.next = waiting ? waiting.ticker : (next ? next.ticker : '')
    btn.dataset.mode = waiting ? 'reply' : 'start'
    btn.className = reason
        ? 'px-4 py-2 bg-gray-200 text-gray-400 rounded-lg font-semibold cursor-not-allowed'
        : 'px-4 py-2 bg-green-600 text-white rounded-lg font-semibold hover:bg-green-700'
    if (note) note.textContent = reason || hint
}

async function runNextResearch() {
    const btn = document.getElementById('run-next-btn')
    const next = (btn && btn.dataset.next) || 'the next pending run'
    const question = btn && btn.dataset.mode === 'reply'
        ? 'Check for your answer on ' + next + ' and continue its research?'
        : 'Start research on ' + next + ' now?'
    if (!confirm(question)) return
    try {
        const response = await researchFetch('/queue/run-now', { method: 'POST' })
        if (!response.ok) {
            let msg = 'Could not start a run.'
            try { msg = (await response.json()).error || msg } catch (e) { /* keep the generic message */ }
            alert(msg)
        }
    } catch (error) {
        alert('Failed to request a run.')
    }
    loadResearchQueue()
}

// ====================================
// Dividend Repository Functions
// ====================================

async function fetchDividends() {
    try {
        const token = localStorage.getItem('token')
        if (!token) {
            showNotification('Please log in first', 'error')
            return
        }
        
        const btn = document.getElementById('fetch-dividends-btn')
        const statusDiv = document.getElementById('fetch-status')
        
        btn.disabled = true
        btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-2"></i>Fetching dividends...'
        statusDiv.innerHTML = '<div class="text-blue-600"><i class="fas fa-info-circle mr-1"></i>Processing... This may take a few minutes.</div>'
        
        const response = await fetch('/api/dividend-repository/fetch', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            }
        })
        
        const data = await response.json()
        
        btn.disabled = false
        btn.innerHTML = '<i class="fas fa-sync mr-2"></i>Fetch Dividends for All Holdings'
        
        if (response.ok || response.status === 202) {
            // Handle 202 Accepted response (background processing started)
            if (data.status === 'accepted') {
                statusDiv.innerHTML = `
                    <div class="bg-blue-50 border border-blue-200 rounded p-3 text-sm">
                        <div class="font-semibold text-blue-900 mb-1">
                            <i class="fas fa-clock mr-1"></i>Dividend fetch started in background
                        </div>
                        <div class="text-blue-700">
                            • Processing is running in the background (4-5 minutes)<br>
                            • Check "Fetch History Logs" below for progress<br>
                            • You can continue using the app while it completes<br>
                            • Started at: ${new Date(data.started_at).toLocaleTimeString()}
                        </div>
                    </div>
                `
                
                // Reload logs immediately to show the new "in_progress" entry
                loadDividendFetchLogs()
                
                // Poll for completion every 15 seconds for up to 6 minutes
                let pollCount = 0
                const maxPolls = 24 // 6 minutes (24 * 15 seconds)
                const pollInterval = setInterval(async () => {
                    pollCount++
                    
                    // Check if we should stop polling
                    if (pollCount >= maxPolls) {
                        clearInterval(pollInterval)
                        statusDiv.innerHTML = `
                            <div class="bg-yellow-50 border border-yellow-200 rounded p-3 text-sm">
                                <div class="font-semibold text-yellow-900 mb-1">
                                    <i class="fas fa-info-circle mr-1"></i>Still processing...
                                </div>
                                <div class="text-yellow-700">
                                    The fetch is taking longer than expected. Check the Fetch History Logs below for the latest status.
                                </div>
                            </div>
                        `
                        return
                    }
                    
                    // Reload logs to check for completion
                    await loadDividendFetchLogs()
                    
                    // Check if the most recent log is completed
                    try {
                        const logsResponse = await fetch('/api/dividend-repository/logs', {
                            headers: { 'Authorization': `Bearer ${token}` }
                        })
                        if (logsResponse.ok) {
                            const logsData = await logsResponse.json()
                            if (logsData.logs && logsData.logs.length > 0) {
                                const latestLog = logsData.logs[0]
                                if (latestLog.status === 'success' || latestLog.status === 'partial' || latestLog.status === 'failed') {
                                    // Fetch completed!
                                    clearInterval(pollInterval)
                                    
                                    statusDiv.innerHTML = `
                                        <div class="bg-green-50 border border-green-200 rounded p-3 text-sm">
                                            <div class="font-semibold text-green-900 mb-1">
                                                <i class="fas fa-check-circle mr-1"></i>Fetch completed!
                                            </div>
                                            <div class="text-green-700">
                                                • Status: ${latestLog.status}<br>
                                                • Found ${latestLog.dividends_found || 0} dividends<br>
                                                • ${latestLog.dividends_eligible || 0} eligible based on holding dates<br>
                                                • ${latestLog.api_calls_made || 0} API calls made<br>
                                                • Completed in ${((latestLog.fetch_duration_ms || 0) / 1000).toFixed(2)} seconds
                                            </div>
                                            ${latestLog.error_message ? `<div class="text-orange-600 mt-2">Errors: ${latestLog.error_message}</div>` : ''}
                                        </div>
                                    `
                                    
                                    // Reload the dividend repository to show new data
                                    loadDividendRepository()
                                }
                            }
                        }
                    } catch (e) {
                        console.error('Error polling for fetch completion:', e)
                    }
                }, 15000) // Poll every 15 seconds
                
            } else {
                // Legacy synchronous response (should not happen with new code)
                // Build debug info HTML if available
                let debugHTML = ''
                if (data.debug && data.debug.length > 0) {
                    debugHTML = `
                        <details class="mt-3">
                            <summary class="cursor-pointer text-gray-700 font-medium">
                                <i class="fas fa-bug mr-1"></i>Debug Info (${data.debug.length} entries)
                            </summary>
                            <div class="mt-2 text-xs text-gray-600 max-h-64 overflow-y-auto bg-gray-50 p-2 rounded">
                                ${data.debug.map(log => `<div class="mb-1">${log}</div>`).join('')}
                            </div>
                        </details>
                    `
                }
                
                statusDiv.innerHTML = `
                    <div class="bg-green-50 border border-green-200 rounded p-3 text-sm">
                        <div class="font-semibold text-green-900 mb-1">
                            <i class="fas fa-check-circle mr-1"></i>Fetch completed successfully!
                        </div>
                        <div class="text-green-700">
                            • Found ${data.dividends_found} dividends<br>
                            • ${data.dividends_eligible} are eligible based on your holding dates<br>
                            • ${data.api_calls_made} API calls made<br>
                            • Completed in ${(data.duration_ms / 1000).toFixed(2)} seconds
                        </div>
                        ${data.errors ? `<div class="text-orange-600 mt-2">Some errors occurred: ${data.errors.join('; ')}</div>` : ''}
                        ${debugHTML}
                    </div>
                `
                loadDividendRepository()
                loadDividendFetchLogs()
            }
        } else {
            statusDiv.innerHTML = `
                <div class="text-red-600">
                    <i class="fas fa-exclamation-triangle mr-1"></i>
                    ${data.error || 'Failed to fetch dividends'}
                </div>
            `
        }
    } catch (error) {
        console.error('Error fetching dividends:', error)
        const btn = document.getElementById('fetch-dividends-btn')
        const statusDiv = document.getElementById('fetch-status')
        btn.disabled = false
        btn.innerHTML = '<i class="fas fa-sync mr-2"></i>Fetch Dividends for All Holdings'
        statusDiv.innerHTML = '<div class="text-red-600"><i class="fas fa-times-circle mr-1"></i>Error: ' + error.message + '</div>'
    }
}

async function loadDividendRepository() {
    try {
        const token = localStorage.getItem('token')
        if (!token) return
        
        const tickerFilter = document.getElementById('dividend-ticker-filter')
        if (!tickerFilter) return // Not on dividend page
        
        const ticker = tickerFilter.value
        
        let url = `/api/dividend-repository?status=all`
        if (ticker) {
            url += `&ticker=${ticker.toUpperCase()}`
        }
        
        const response = await fetch(url, {
            headers: { 'Authorization': `Bearer ${token}` }
        })
        
        if (!response.ok) throw new Error('Failed to load dividends')
        
        const data = await response.json()
        const tbody = document.getElementById('dividend-repository-table')
        
        if (!tbody) return // Table not found
        
        if (!data.dividends || data.dividends.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" class="px-4 py-8 text-center text-gray-500">
                        <i class="fas fa-coins text-3xl mb-2"></i>
                        <p>No dividends found matching your filters</p>
                    </td>
                </tr>
            `
            updateDividendStats([])
            return
        }
        
        tbody.innerHTML = ''
        data.dividends.forEach(div => {
            const row = document.createElement('tr')
            row.className = 'border-b border-gray-100 hover:bg-gray-50'
            
            // Format frequency
            let frequencyText = 'Unknown'
            if (div.frequency === 52) frequencyText = 'Weekly'
            else if (div.frequency === 12) frequencyText = 'Monthly'
            else if (div.frequency === 4) frequencyText = 'Quarterly'
            else if (div.frequency === 2) frequencyText = 'Semi-Annual'
            else if (div.frequency === 1) frequencyText = 'Annual'
            else if (div.frequency) frequencyText = `${div.frequency}/year`
            
            row.innerHTML = `
                <td class="px-4 py-3">
                    <div class="font-semibold text-gray-800">${div.ticker}</div>
                </td>
                <td class="px-4 py-3 text-sm">${div.ex_date}</td>
                <td class="px-4 py-3 text-sm">${div.pay_date || 'N/A'}</td>
                <td class="px-4 py-3 text-right font-mono text-sm">$${parseFloat(div.amount).toFixed(4)}</td>
                <td class="px-4 py-3 text-sm text-gray-600">${frequencyText}</td>
                <td class="px-4 py-3 text-center">
                    <button onclick="openEditDividendModal(${div.id})" class="text-brand-teal hover:text-teal-700" title="Edit dividend">
                        <i class="fas fa-edit"></i>
                    </button>
                </td>
            `
            tbody.appendChild(row)
        })
        
        updateDividendStats(data.dividends)
        
    } catch (error) {
        console.error('Error loading dividend repository:', error)
        showNotification('Failed to load dividend repository', 'error')
    }
}

function updateDividendStats(dividends) {
    const total = dividends.length
    const weekly = dividends.filter(d => d.frequency === 52).length
    const monthly = dividends.filter(d => d.frequency === 12).length
    const quarterly = dividends.filter(d => d.frequency === 4).length
    
    const statsTotal = document.getElementById('stats-total')
    const statsEligible = document.getElementById('stats-eligible')
    const statsPending = document.getElementById('stats-pending')
    const statsTotalAmount = document.getElementById('stats-total-amount')
    
    if (statsTotal) statsTotal.textContent = total
    if (statsEligible) statsEligible.textContent = weekly
    if (statsPending) statsPending.textContent = monthly
    if (statsTotalAmount) statsTotalAmount.textContent = quarterly
}

async function loadDividendFetchLogs() {
    try {
        const token = localStorage.getItem('token')
        if (!token) return
        
        const response = await fetch('/api/dividend-repository/logs', {
            headers: { 'Authorization': `Bearer ${token}` }
        })
        
        if (!response.ok) return
        
        const data = await response.json()
        const logsDiv = document.getElementById('dividend-fetch-logs')
        
        if (!logsDiv) return // Not on dividend page
        
        if (!data.logs || data.logs.length === 0) {
            logsDiv.innerHTML = '<p class="text-sm text-gray-500">No fetch history yet</p>'
            return
        }
        
        logsDiv.innerHTML = data.logs.map(log => `
            <div class="bg-white border border-gray-200 rounded p-3">
                <div class="flex justify-between items-start mb-1">
                    <span class="font-semibold text-sm">${new Date(log.started_at).toLocaleString()}</span>
                    <span class="text-xs px-2 py-1 rounded ${log.status === 'success' ? 'bg-green-100 text-green-700' : log.status === 'partial' ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700'}">
                        ${log.status}
                    </span>
                </div>
                <div class="text-xs text-gray-600">
                    Tickers: ${log.tickers_processed || 'N/A'}<br>
                    Found: ${log.dividends_found} | Eligible: ${log.dividends_eligible} | API Calls: ${log.api_calls_made}<br>
                    Duration: ${log.fetch_duration_ms ? (log.fetch_duration_ms / 1000).toFixed(2) + 's' : 'N/A'}
                    ${log.error_message ? `<br><span class="text-red-600">Errors: ${log.error_message}</span>` : ''}
                </div>
            </div>
        `).join('')
    } catch (error) {
        console.error('Error loading fetch logs:', error)
    }
}

async function openEditDividendModal(dividendId) {
    try {
        const token = localStorage.getItem('token')
        if (!token) return
        
        // Fetch dividend details
        const response = await fetch(`/api/dividend-repository/${dividendId}`, {
            headers: { 'Authorization': `Bearer ${token}` }
        })
        
        if (!response.ok) throw new Error('Failed to load dividend details')
        
        const dividend = await response.json()
        
        // Populate form fields
        document.getElementById('edit-dividend-id').value = dividend.id
        document.getElementById('edit-dividend-ticker').value = dividend.ticker
        document.getElementById('edit-dividend-ex-date').value = dividend.ex_date
        document.getElementById('edit-dividend-pay-date').value = dividend.pay_date || ''
        document.getElementById('edit-dividend-record-date').value = dividend.record_date || ''
        document.getElementById('edit-dividend-declared-date').value = dividend.declared_date || ''
        document.getElementById('edit-dividend-amount').value = dividend.amount
        document.getElementById('edit-dividend-frequency').value = dividend.frequency || '12'
        
        // Show modal
        document.getElementById('edit-dividend-modal').classList.remove('hidden')
    } catch (error) {
        console.error('Error opening edit modal:', error)
        showNotification('Failed to load dividend details', 'error')
    }
}

function closeEditDividendModal() {
    document.getElementById('edit-dividend-modal').classList.add('hidden')
}

async function saveEditDividend() {
    try {
        const token = localStorage.getItem('token')
        if (!token) return
        
        const dividendId = document.getElementById('edit-dividend-id').value
        const exDate = document.getElementById('edit-dividend-ex-date').value
        const amount = document.getElementById('edit-dividend-amount').value
        
        // Validate required fields
        if (!exDate || !amount) {
            showNotification('Ex-Date and Amount are required', 'error')
            return
        }
        
        // Build update payload
        const payload = {
            ex_date: exDate,
            pay_date: document.getElementById('edit-dividend-pay-date').value || null,
            record_date: document.getElementById('edit-dividend-record-date').value || null,
            declared_date: document.getElementById('edit-dividend-declared-date').value || null,
            amount: parseFloat(amount),
            frequency: parseInt(document.getElementById('edit-dividend-frequency').value)
        }
        
        const response = await fetch(`/api/dividend-repository/${dividendId}`, {
            method: 'PUT',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        })
        
        if (!response.ok) throw new Error('Failed to update dividend')
        
        showNotification('Dividend updated successfully', 'success')
        closeEditDividendModal()
        loadDividendRepository()
        
    } catch (error) {
        console.error('Error saving dividend:', error)
        showNotification('Failed to save dividend changes', 'error')
    }
}

// Load historical balances table with optional account filter
async function loadHistoricalBalancesTable(accountId = null) {
    try {
        const token = localStorage.getItem('token')
        if (!token) {
            const tbody = document.getElementById('historical-balances-table')
            if (tbody) {
                tbody.innerHTML = `
                    <tr>
                        <td colspan="8" class="px-4 py-8 text-center text-gray-500">
                            <i class="fas fa-lock text-3xl mb-2"></i>
                            <p class="font-semibold">Please log in to view historical balances</p>
                        </td>
                    </tr>
                `
            }
            return
        }
        
        // Build URL with optional filter
        let url = '/api/historical-balances'
        if (accountId) {
            url += `?account_id=${accountId}`
        }
        
        const response = await fetch(url, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        })
        
        if (!response.ok) {
            const error = await response.json()
            if (response.status === 401) {
                throw new Error('Please log in to view historical balances')
            }
            throw new Error(error.error || 'Failed to load historical balances')
        }
        
        const balances = await response.json()
        const tbody = document.getElementById('historical-balances-table')
        
        if (!tbody) return
        
        if (balances.length === 0) {
            const filterSelect = document.getElementById('hist-balance-filter')
            const accountName = filterSelect && filterSelect.value ? 
                filterSelect.options[filterSelect.selectedIndex].text : 'this account'
            
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="px-4 py-8 text-center text-gray-500">
                        <i class="fas fa-inbox text-3xl mb-2"></i>
                        <p>${accountId ? `No historical balances for ${accountName}` : 'No historical balances yet'}</p>
                    </td>
                </tr>
            `
            return
        }
        
        tbody.innerHTML = balances.map(balance => {
            const date = `${balance.year}-${String(balance.month).padStart(2, '0')}`
            const balanceAmount = parseFloat(balance.balance).toFixed(2)
            const rate = parseFloat(balance.exchange_rate_to_cad).toFixed(6)
            
            // Calculate USD and CAD balances
            let usd, cad
            if (balance.currency === 'USD') {
                usd = balanceAmount
                cad = (parseFloat(balance.balance) * balance.exchange_rate_to_cad).toFixed(2)
            } else {
                cad = balanceAmount
                usd = (parseFloat(balance.balance) * balance.exchange_rate_to_usd).toFixed(2)
            }
            
            return `
                <tr class="border-t border-gray-200 hover:bg-gray-50">
                    <td class="px-4 py-2 text-sm">${date}</td>
                    <td class="px-4 py-2 text-sm">${balance.account_name}</td>
                    <td class="px-4 py-2 text-sm">${balance.currency}</td>
                    <td class="px-4 py-2 text-sm text-right">$${balanceAmount}</td>
                    <td class="px-4 py-2 text-sm text-right">${rate}</td>
                    <td class="px-4 py-2 text-sm text-right">$${usd}</td>
                    <td class="px-4 py-2 text-sm text-right">$${cad}</td>
                    <td class="px-4 py-2 text-center">
                        <button onclick="editHistoricalBalance(${balance.id})" class="text-blue-600 hover:text-blue-800 mx-1" title="Edit">
                            <i class="fas fa-edit"></i>
                        </button>
                        <button onclick="deleteHistoricalBalance(${balance.id})" class="text-red-600 hover:text-red-800 mx-1" title="Delete">
                            <i class="fas fa-trash"></i>
                        </button>
                    </td>
                </tr>
            `
        }).join('')
        
    } catch (error) {
        console.error('Error loading historical balances table:', error)
        const tbody = document.getElementById('historical-balances-table')
        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="8" class="px-4 py-8 text-center text-orange-500">
                        <i class="fas fa-exclamation-triangle text-3xl mb-2"></i>
                        <p class="font-semibold">Unable to load historical balances</p>
                        <p class="text-sm mt-2 text-gray-600">Please ensure you're logged in and try refreshing the page</p>
                    </td>
                </tr>
            `
        }
    }
}

// Filter historical balances by account
function filterHistoricalBalances() {
    const filterSelect = document.getElementById('hist-balance-filter')
    const accountId = filterSelect ? filterSelect.value : null
    loadHistoricalBalancesTable(accountId || null)
}

// Calculate the other currency balance for edit modal
function calculateEditHistoricalBalance() {
    const currency = document.getElementById('edit-hist-balance-currency').value
    const amount = parseFloat(document.getElementById('edit-hist-balance-amount').value) || 0
    const rate = parseFloat(document.getElementById('edit-hist-balance-rate').value) || 0
    
    const calculatedInput = document.getElementById('edit-hist-balance-calculated')
    const calculatedLabel = document.getElementById('edit-hist-balance-calculated-label')
    
    if (amount && rate) {
        if (currency === 'USD') {
            const cad = (amount * rate).toFixed(2)
            calculatedInput.value = `$${cad}`
            calculatedLabel.textContent = 'CAD Balance'
        } else {
            const usd = (amount / rate).toFixed(2)
            calculatedInput.value = `$${usd}`
            calculatedLabel.textContent = 'USD Balance'
        }
    } else {
        calculatedInput.value = ''
    }
}

// Save edited historical balance
async function saveEditHistoricalBalance() {
    try {
        const account_id = document.getElementById('edit-hist-balance-account').value
        const balance_date = document.getElementById('edit-hist-balance-date').value
        const currency = document.getElementById('edit-hist-balance-currency').value
        const entered_amount = document.getElementById('edit-hist-balance-amount').value
        const exchange_rate = document.getElementById('edit-hist-balance-rate').value
        const edit_id = document.getElementById('edit-hist-balance-id').value
        
        // Validate
        if (!account_id) {
            alert('Please select an account')
            return
        }
        if (!balance_date) {
            alert('Please select a month/year')
            return
        }
        if (!entered_amount || parseFloat(entered_amount) <= 0) {
            alert('Please enter a valid balance amount')
            return
        }
        if (!exchange_rate || parseFloat(exchange_rate) <= 0) {
            alert('Please enter a valid exchange rate')
            return
        }
        
        // Parse month and year from YYYY-MM format
        const [year, month] = balance_date.split('-').map(n => parseInt(n))
        
        const response = await fetch(`/api/historical-balances/${edit_id}`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            },
            body: JSON.stringify({
                account_id,
                month,
                year,
                currency,
                balance: parseFloat(entered_amount),
                exchange_rate_to_cad: parseFloat(exchange_rate)
            })
        })
        
        if (!response.ok) {
            const error = await response.json()
            throw new Error(error.error || 'Failed to update balance')
        }
        
        alert('Balance updated successfully!')
        closeEditHistBalanceModal()
        
        // Reload table with current filter
        const filterSelect = document.getElementById('hist-balance-filter')
        const accountId = filterSelect && filterSelect.value ? filterSelect.value : null
        loadHistoricalBalancesTable(accountId)
        
    } catch (error) {
        console.error('Error updating historical balance:', error)
        alert(error.message)
    }
}

// Close edit modal
function closeEditHistBalanceModal() {
    document.getElementById('edit-hist-balance-modal').classList.add('hidden')
    // Clear form
    document.getElementById('edit-hist-balance-account').value = ''
    document.getElementById('edit-hist-balance-date').value = ''
    document.getElementById('edit-hist-balance-currency').value = 'USD'
    document.getElementById('edit-hist-balance-amount').value = ''
    document.getElementById('edit-hist-balance-rate').value = ''
    document.getElementById('edit-hist-balance-calculated').value = ''
    document.getElementById('edit-hist-balance-id').value = ''
}
// ============================================================================
// P/L SUMMARY REPORT FUNCTIONS
// ============================================================================

let plSummaryCharts = {
    asset: null,
    account: null,
    monthly: null
}

// Main P/L Summary loading function
async function loadPLSummary(period = 'ytd') {
    try {
        // Update button states
        document.querySelectorAll('.pl-period-btn').forEach(btn => {
            btn.classList.remove('active', 'bg-brand-teal', 'text-white')
            btn.classList.add('bg-gray-200', 'text-gray-700')
        })
        const activeBtn = document.querySelector(`.pl-period-btn[data-period="${period}"]`)
        if (activeBtn) {
            activeBtn.classList.add('active', 'bg-brand-teal', 'text-white')
            activeBtn.classList.remove('bg-gray-200', 'text-gray-700')
        }
        
        // Fetch P/L summary data
        const response = await api.get(`/api/reports/pl-summary?period=${period}`)
        const data = response.data
        
        console.log('P/L Summary data loaded:', data)
        
        // Update summary metrics
        updatePLSummaryMetrics(data.summary)
        
        // Render charts
        renderPLAssetChart(data.byAssetType)
        renderPLAccountChart(data.byAccountType)
        renderPLMonthlyChart(data.monthlyTrend)
        
        // Update tables
        updatePLAssetTable(data.byAssetType)
        updatePLAccountTable(data.byAccountType)
        
    } catch (error) {
        console.error('Error loading P/L summary:', error)
        console.error('Error response:', error.response?.data)
        console.error('Error status:', error.response?.status)
        
        if (error.response?.status === 401) {
            showNotification('Please log in to view P/L Summary', 'error')
        } else {
            showNotification('Failed to load P/L summary: ' + (error.response?.data?.error || error.message), 'error')
        }
    }
}

// Update summary metrics cards
function updatePLSummaryMetrics(summary) {
    // Total P/L
    const totalEl = document.getElementById('pl-total')
    const totalSubtitle = document.getElementById('pl-total-subtitle')
    if (totalEl) {
        const sign = summary.totalPL >= 0 ? '+' : ''
        const color = summary.totalPL >= 0 ? 'text-green-600' : 'text-red-600'
        totalEl.textContent = `${sign}$${summary.totalPL.toFixed(2)}`
        totalEl.className = `text-2xl font-bold ${color}`
    }
    if (totalSubtitle) {
        totalSubtitle.textContent = `${summary.totalTrades} trades`
    }
    
    // Win Rate
    const winRateEl = document.getElementById('pl-win-rate')
    const winLossEl = document.getElementById('pl-win-loss')
    if (winRateEl) {
        winRateEl.textContent = `${summary.winRate.toFixed(1)}%`
    }
    if (winLossEl) {
        winLossEl.textContent = `${summary.winningTrades}W / ${summary.losingTrades}L`
    }
    
    // Average Trade
    const avgTradeEl = document.getElementById('pl-avg-trade')
    if (avgTradeEl) {
        const sign = summary.avgTrade >= 0 ? '+' : ''
        const color = summary.avgTrade >= 0 ? 'text-green-600' : 'text-red-600'
        avgTradeEl.textContent = `${sign}$${summary.avgTrade.toFixed(2)}`
        avgTradeEl.className = `text-2xl font-bold ${color}`
    }
    
    // Best Trade
    const bestTradeEl = document.getElementById('pl-best-trade')
    const worstTradeEl = document.getElementById('pl-worst-trade')
    if (bestTradeEl) {
        bestTradeEl.textContent = `$${summary.bestTrade.toFixed(2)}`
    }
    if (worstTradeEl) {
        worstTradeEl.textContent = `Worst: $${summary.worstTrade.toFixed(2)}`
    }
}

// Render P/L by Asset Type chart
function renderPLAssetChart(data) {
    const chartElement = document.getElementById('pl-asset-chart')
    if (!chartElement) return
    
    // Destroy previous chart
    if (plSummaryCharts.asset) {
        plSummaryCharts.asset.destroy()
    }
    
    if (data.length === 0) {
        chartElement.innerHTML = '<div class="flex items-center justify-center h-full text-gray-500">No data available</div>'
        return
    }
    
    // Check if there are any negative values - pie charts can't handle negatives
    const hasNegative = data.some(item => item.pl < 0)
    
    if (hasNegative) {
        // Use bar chart instead for mixed positive/negative data
        const options = {
            series: [{
                name: 'P/L',
                data: data.map(item => item.pl)
            }],
            chart: {
                type: 'bar',
                height: 300,
                toolbar: {
                    show: false
                }
            },
            plotOptions: {
                bar: {
                    horizontal: false,
                    dataLabels: {
                        position: 'top'
                    },
                    colors: {
                        ranges: [{
                            from: -Infinity,
                            to: 0,
                            color: '#ef4444'
                        }, {
                            from: 0,
                            to: Infinity,
                            color: '#10b981'
                        }]
                    }
                }
            },
            dataLabels: {
                enabled: false
            },
            xaxis: {
                categories: data.map(item => item.name)
            },
            yaxis: {
                labels: {
                    formatter: function(val) {
                        return '$' + val.toFixed(0)
                    }
                }
            },
            tooltip: {
                y: {
                    formatter: function(val) {
                        return '$' + val.toFixed(2)
                    }
                }
            }
        }
        plSummaryCharts.asset = new ApexCharts(chartElement, options)
    } else {
        // Use pie chart for all positive data
        const options = {
            series: data.map(item => item.pl),
            chart: {
                type: 'pie',
                height: 300
            },
            labels: data.map(item => item.name),
            colors: ['#14b8a6', '#f59e0b', '#8b5cf6'],
            legend: {
                position: 'bottom'
            },
            tooltip: {
                y: {
                    formatter: function(val) {
                        return '$' + val.toFixed(2)
                    }
                }
            }
        }
        plSummaryCharts.asset = new ApexCharts(chartElement, options)
    }
    
    plSummaryCharts.asset.render()
}

// Render P/L by Account Type chart
function renderPLAccountChart(data) {
    const chartElement = document.getElementById('pl-account-chart')
    if (!chartElement) return
    
    // Destroy previous chart
    if (plSummaryCharts.account) {
        plSummaryCharts.account.destroy()
    }
    
    if (data.length === 0) {
        chartElement.innerHTML = '<div class="flex items-center justify-center h-full text-gray-500">No data available</div>'
        return
    }
    
    const options = {
        series: [{
            name: 'P/L',
            data: data.map(item => item.pl)
        }],
        chart: {
            type: 'bar',
            height: 300,
            toolbar: {
                show: false
            }
        },
        plotOptions: {
            bar: {
                horizontal: true,
                dataLabels: {
                    position: 'top'
                },
                colors: {
                    ranges: [{
                        from: -Infinity,
                        to: 0,
                        color: '#ef4444'
                    }, {
                        from: 0,
                        to: Infinity,
                        color: '#10b981'
                    }]
                }
            }
        },
        dataLabels: {
            enabled: true,
            formatter: function(val) {
                return '$' + val.toFixed(0)
            },
            offsetX: 0
        },
        xaxis: {
            categories: data.map(item => item.name),
            labels: {
                formatter: function(val) {
                    return '$' + val.toFixed(0)
                }
            }
        }
    }
    
    plSummaryCharts.account = new ApexCharts(chartElement, options)
    plSummaryCharts.account.render()
}

// Render monthly P/L trend chart
function renderPLMonthlyChart(data) {
    const chartElement = document.getElementById('pl-monthly-chart')
    if (!chartElement) return
    
    // Destroy previous chart
    if (plSummaryCharts.monthly) {
        plSummaryCharts.monthly.destroy()
    }
    
    if (data.length === 0) {
        chartElement.innerHTML = '<div class="flex items-center justify-center h-full text-gray-500">No data available</div>'
        return
    }
    
    const options = {
        series: [{
            name: 'Monthly P/L',
            data: data.map(item => item.pl)
        }],
        chart: {
            type: 'bar',
            height: 350,
            toolbar: {
                show: true
            }
        },
        plotOptions: {
            bar: {
                colors: {
                    ranges: [{
                        from: -Infinity,
                        to: 0,
                        color: '#ef4444'
                    }, {
                        from: 0,
                        to: Infinity,
                        color: '#10b981'
                    }]
                },
                columnWidth: '70%'
            }
        },
        dataLabels: {
            enabled: false
        },
        xaxis: {
            categories: data.map(item => {
                const [year, month] = item.month.split('-')
                const date = new Date(year, month - 1)
                return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short' })
            }),
            labels: {
                rotate: -45
            }
        },
        yaxis: {
            labels: {
                formatter: function(val) {
                    return '$' + val.toFixed(0)
                }
            }
        },
        tooltip: {
            y: {
                formatter: function(val) {
                    return '$' + val.toFixed(2)
                }
            }
        }
    }
    
    plSummaryCharts.monthly = new ApexCharts(chartElement, options)
    plSummaryCharts.monthly.render()
}

// Update asset type breakdown table
function updatePLAssetTable(data) {
    const tbody = document.getElementById('pl-asset-table')
    if (!tbody) return
    
    if (data.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="px-4 py-3 text-center text-gray-500">No data available</td></tr>'
        return
    }
    
    tbody.innerHTML = data.map(item => {
        const plColor = item.pl >= 0 ? 'text-green-600' : 'text-red-600'
        const plSign = item.pl >= 0 ? '+' : ''
        return `
            <tr class="border-t hover:bg-gray-50">
                <td class="px-4 py-3 font-semibold">${item.name}</td>
                <td class="px-4 py-3 text-right">${item.trades}</td>
                <td class="px-4 py-3 text-right ${plColor} font-semibold">${plSign}$${item.pl.toFixed(2)}</td>
                <td class="px-4 py-3 text-right">${item.winRate.toFixed(1)}%</td>
            </tr>
        `
    }).join('')
}

// Update account type breakdown table
function updatePLAccountTable(data) {
    const tbody = document.getElementById('pl-account-table')
    if (!tbody) return
    
    if (data.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="px-4 py-3 text-center text-gray-500">No data available</td></tr>'
        return
    }
    
    tbody.innerHTML = data.map(item => {
        const plColor = item.pl >= 0 ? 'text-green-600' : 'text-red-600'
        const plSign = item.pl >= 0 ? '+' : ''
        return `
            <tr class="border-t hover:bg-gray-50">
                <td class="px-4 py-3 font-semibold">${item.name}</td>
                <td class="px-4 py-3 text-right">${item.trades}</td>
                <td class="px-4 py-3 text-right ${plColor} font-semibold">${plSign}$${item.pl.toFixed(2)}</td>
                <td class="px-4 py-3 text-right">${item.winRate.toFixed(1)}%</td>
            </tr>
        `
    }).join('')
}

// ============================================================================
// STRATEGY ANALYSIS FUNCTIONS
// ============================================================================

async function loadStrategyAnalysis(period = 'ytd') {
    try {
        // Update button states
        document.querySelectorAll('.strategy-period-btn').forEach(btn => {
            btn.classList.remove('active', 'bg-brand-teal', 'text-white')
            btn.classList.add('bg-gray-200', 'text-gray-700')
        })
        const activeBtn = document.querySelector(`.strategy-period-btn[data-period="${period}"]`)
        if (activeBtn) {
            activeBtn.classList.add('active', 'bg-brand-teal', 'text-white')
            activeBtn.classList.remove('bg-gray-200', 'text-gray-700')
        }
        
        // Fetch strategy analysis data
        const response = await api.get(`/api/reports/strategy-analysis?period=${period}`)
        const data = response.data
        
        console.log('Strategy Analysis data:', data)
        
        // Update overall metrics
        updateStrategyMetrics(data.overall)
        
        // Render strategy comparison chart and table
        renderStrategyPerformanceChart(data.strategies)
        renderStrategyWinRateChart(data.strategies)
        updateStrategyTable(data.strategies)
        
        // Update benchmark comparison (placeholder for now)
        updateBenchmarkComparison(data.overall)
        
        // Render monthly heatmap
        renderMonthlyHeatmap(data.monthlyData)
        
    } catch (error) {
        console.error('Error loading strategy analysis:', error)
        console.error('Error response:', error.response?.data)
        if (error.response?.status === 401) {
            showNotification('Please log in to view Strategy Analysis', 'error')
        } else {
            showNotification('Failed to load strategy analysis: ' + (error.response?.data?.error || error.message), 'error')
        }
    }
}

function updateStrategyMetrics(overall) {
    // Total Return
    const returnEl = document.getElementById('strategy-total-return')
    const plEl = document.getElementById('strategy-total-pl')
    if (returnEl) {
        const sign = overall.totalReturn >= 0 ? '+' : ''
        returnEl.textContent = `${sign}${overall.totalReturn.toFixed(2)}%`
        returnEl.className = `text-2xl font-bold ${overall.totalReturn >= 0 ? 'text-green-600' : 'text-red-600'}`
    }
    if (plEl) {
        const sign = overall.totalPL >= 0 ? '+' : ''
        plEl.textContent = `${sign}$${overall.totalPL.toFixed(2)}`
    }
    
    // Sharpe Ratio
    const sharpeEl = document.getElementById('strategy-sharpe')
    if (sharpeEl) {
        sharpeEl.textContent = overall.sharpe.toFixed(2)
    }
    
    // Max Drawdown
    const ddEl = document.getElementById('strategy-max-dd')
    if (ddEl) {
        ddEl.textContent = `-${overall.maxDrawdown.toFixed(2)}%`
    }
    
    // Win Rate
    const winRateEl = document.getElementById('strategy-win-rate')
    const winLossEl = document.getElementById('strategy-win-loss')
    if (winRateEl) {
        winRateEl.textContent = `${overall.winRate.toFixed(1)}%`
    }
    if (winLossEl) {
        winLossEl.textContent = `${overall.wins}W / ${overall.losses}L`
    }
}

function renderStrategyPerformanceChart(strategies) {
    const chartElement = document.getElementById('strategy-performance-chart')
    if (!chartElement || strategies.length === 0) return
    
    // Strategy name mapping
    const strategyNames = {
        'SELLING_PUT': 'Short Put',
        'CREDIT_SPREAD': 'Credit Spread',
        'DEBIT_SPREAD': 'Debit Spread',
        'IRON_CONDOR': 'Iron Condor',
        'CREDIT_SPREAD_CALL': 'Call Credit Spread',
        'CREDIT_SPREAD_PUT': 'Put Credit Spread'
    }
    
    const options = {
        series: [{
            name: 'Total P/L',
            data: strategies.map(s => s.totalPL)
        }],
        chart: {
            type: 'bar',
            height: 350
        },
        plotOptions: {
            bar: {
                horizontal: false,
                colors: {
                    ranges: [{
                        from: -Infinity,
                        to: 0,
                        color: '#ef4444'
                    }, {
                        from: 0,
                        to: Infinity,
                        color: '#10b981'
                    }]
                }
            }
        },
        dataLabels: {
            enabled: false
        },
        xaxis: {
            categories: strategies.map(s => strategyNames[s.strategy] || s.strategy)
        },
        yaxis: {
            labels: {
                formatter: function(val) {
                    return '$' + val.toFixed(0)
                }
            }
        }
    }
    
    new ApexCharts(chartElement, options).render()
}

function renderStrategyWinRateChart(strategies) {
    const chartElement = document.getElementById('strategy-winrate-chart')
    if (!chartElement || strategies.length === 0) return
    
    const strategyNames = {
        'SELLING_PUT': 'Short Put',
        'CREDIT_SPREAD': 'Credit Spread',
        'DEBIT_SPREAD': 'Debit Spread',
        'IRON_CONDOR': 'Iron Condor',
        'CREDIT_SPREAD_CALL': 'Call Credit Spread',
        'CREDIT_SPREAD_PUT': 'Put Credit Spread'
    }
    
    const options = {
        series: [{
            name: 'Win Rate',
            data: strategies.map(s => s.winRate)
        }],
        chart: {
            type: 'bar',
            height: 350
        },
        plotOptions: {
            bar: {
                horizontal: true
            }
        },
        colors: ['#14b8a6'],
        xaxis: {
            categories: strategies.map(s => strategyNames[s.strategy] || s.strategy),
            labels: {
                formatter: function(val) {
                    return val.toFixed(1) + '%'
                }
            }
        }
    }
    
    new ApexCharts(chartElement, options).render()
}

function updateStrategyTable(strategies) {
    const tbody = document.getElementById('strategy-table')
    if (!tbody) return
    
    const strategyNames = {
        'SELLING_PUT': 'Short Put',
        'CREDIT_SPREAD': 'Credit Spread',
        'DEBIT_SPREAD': 'Debit Spread',
        'IRON_CONDOR': 'Iron Condor',
        'CREDIT_SPREAD_CALL': 'Call Credit Spread',
        'CREDIT_SPREAD_PUT': 'Put Credit Spread'
    }
    
    tbody.innerHTML = strategies.map(s => {
        const plColor = s.totalPL >= 0 ? 'text-green-600' : 'text-red-600'
        const plSign = s.totalPL >= 0 ? '+' : ''
        return `
            <tr class="border-t hover:bg-gray-50">
                <td class="px-4 py-3 font-semibold">${strategyNames[s.strategy] || s.strategy}</td>
                <td class="px-4 py-3 text-right">${s.trades}</td>
                <td class="px-4 py-3 text-right ${plColor} font-semibold">${plSign}$${s.totalPL.toFixed(2)}</td>
                <td class="px-4 py-3 text-right">${plSign}$${s.avgPL.toFixed(2)}</td>
                <td class="px-4 py-3 text-right">${s.winRate.toFixed(1)}%</td>
                <td class="px-4 py-3 text-right text-green-600">$${s.bestTrade.toFixed(2)}</td>
                <td class="px-4 py-3 text-right text-red-600">$${s.worstTrade.toFixed(2)}</td>
                <td class="px-4 py-3 text-right">${s.sharpe.toFixed(2)}</td>
            </tr>
        `
    }).join('')
}

function updateBenchmarkComparison(overall) {
    // Placeholder - would need actual market data API
    document.getElementById('benchmark-spy').textContent = '+10.5%'
    document.getElementById('benchmark-qqq').textContent = '+12.8%'
    const portfolioReturn = overall.totalReturn
    const portfolioEl = document.getElementById('benchmark-portfolio')
    if (portfolioEl) {
        const sign = portfolioReturn >= 0 ? '+' : ''
        portfolioEl.textContent = `${sign}${portfolioReturn.toFixed(1)}%`
        portfolioEl.className = `text-xl font-bold ${portfolioReturn >= 0 ? 'text-green-600' : 'text-red-600'}`
    }
    
    // Update comparison table
    const tbody = document.getElementById('benchmark-table')
    if (tbody) {
        tbody.innerHTML = `
            <tr class="border-t"><td class="px-4 py-3">YTD Return</td><td class="px-4 py-3 text-right font-semibold">${portfolioReturn.toFixed(1)}%</td><td class="px-4 py-3 text-right">10.5%</td><td class="px-4 py-3 text-right">12.8%</td><td class="px-4 py-3 text-right">8-12%</td></tr>
            <tr class="border-t"><td class="px-4 py-3">Sharpe Ratio</td><td class="px-4 py-3 text-right font-semibold">${overall.sharpe.toFixed(2)}</td><td class="px-4 py-3 text-right">1.2</td><td class="px-4 py-3 text-right">1.4</td><td class="px-4 py-3 text-right">1.5-2.0</td></tr>
            <tr class="border-t"><td class="px-4 py-3">Max Drawdown</td><td class="px-4 py-3 text-right font-semibold">${overall.maxDrawdown.toFixed(1)}%</td><td class="px-4 py-3 text-right">8.5%</td><td class="px-4 py-3 text-right">12.3%</td><td class="px-4 py-3 text-right">10-15%</td></tr>
            <tr class="border-t"><td class="px-4 py-3">Win Rate</td><td class="px-4 py-3 text-right font-semibold">${overall.winRate.toFixed(1)}%</td><td class="px-4 py-3 text-right">N/A</td><td class="px-4 py-3 text-right">N/A</td><td class="px-4 py-3 text-right">55-65%</td></tr>
        `
    }
}

function renderMonthlyHeatmap(monthlyData) {
    const chartElement = document.getElementById('strategy-heatmap-chart')
    if (!chartElement || monthlyData.length === 0) return
    
    const options = {
        series: [{
            name: 'Monthly P/L',
            data: monthlyData.map(m => m.pl)
        }],
        chart: {
            type: 'bar',
            height: 400
        },
        plotOptions: {
            bar: {
                colors: {
                    ranges: [{
                        from: -Infinity,
                        to: 0,
                        color: '#ef4444'
                    }, {
                        from: 0,
                        to: Infinity,
                        color: '#10b981'
                    }]
                }
            }
        },
        xaxis: {
            categories: monthlyData.map(m => {
                const [year, month] = m.month.split('-')
                const date = new Date(year, month - 1)
                return date.toLocaleDateString('en-US', { year: 'numeric', month: 'short' })
            }),
            labels: {
                rotate: -45
            }
        },
        yaxis: {
            labels: {
                formatter: function(val) {
                    return '$' + val.toFixed(0)
                }
            }
        }
    }
    
    new ApexCharts(chartElement, options).render()
}

// ============================================================================
// PERFORMANCE ANALYSIS FUNCTIONS
// ============================================================================

// Chart instances for performance tab
const performanceCharts = {
    growth: null,
    drawdown: null,
    rolling: null
}

async function loadPerformanceAnalysis(period = 'ytd') {
    try {
        console.log(`Loading performance analysis for period: ${period}`)
        
        // Update button states
        document.querySelectorAll('.performance-period-btn').forEach(btn => {
            btn.classList.remove('active', 'bg-brand-teal', 'text-white')
            btn.classList.add('bg-gray-200', 'text-gray-700')
        })
        const activeBtn = document.querySelector(`.performance-period-btn[data-period="${period}"]`)
        if (activeBtn) {
            activeBtn.classList.add('active', 'bg-brand-teal', 'text-white')
            activeBtn.classList.remove('bg-gray-200', 'text-gray-700')
        }
        
        // Fetch performance data
        const response = await api.get(`/api/reports/performance?period=${period}`)
        const data = response.data
        
        console.log('Performance data:', data)
        
        // Update summary metrics
        updatePerformanceMetrics(data.summary)
        
        // Render charts
        renderPortfolioGrowthChart(data.portfolioGrowth)
        renderDrawdownChart(data.drawdownData)
        renderRollingReturnsChart(data.rollingReturns.rolling30)
        
        // Update monthly returns table
        updateMonthlyReturnsTable(data.rollingReturns.monthly)
        
    } catch (error) {
        console.error('Error loading performance analysis:', error)
        console.error('Error response:', error.response?.data)
        if (error.response?.status === 401) {
            showNotification('Please log in to view Performance Analysis', 'error')
        } else {
            showNotification('Failed to load performance analysis: ' + (error.response?.data?.error || error.message), 'error')
        }
    }
}

function updatePerformanceMetrics(summary) {
    // Total Return
    const returnEl = document.getElementById('perf-total-return')
    const plEl = document.getElementById('perf-total-pl')
    if (returnEl) {
        const sign = summary.totalReturn >= 0 ? '+' : ''
        returnEl.textContent = `${sign}${summary.totalReturn.toFixed(2)}%`
        returnEl.className = `text-2xl font-bold ${summary.totalReturn >= 0 ? 'text-green-600' : 'text-red-600'}`
    }
    if (plEl) {
        const sign = summary.totalPL >= 0 ? '+' : ''
        plEl.textContent = `${sign}$${summary.totalPL.toFixed(2)}`
    }
    
    // Max Drawdown
    const ddEl = document.getElementById('perf-max-dd')
    const ddDateEl = document.getElementById('perf-dd-date')
    if (ddEl) {
        ddEl.textContent = `-${summary.maxDrawdown.toFixed(2)}%`
    }
    if (ddDateEl && summary.maxDrawdownDate) {
        const date = new Date(summary.maxDrawdownDate)
        ddDateEl.textContent = date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
    }
    
    // Volatility
    const volEl = document.getElementById('perf-volatility')
    if (volEl) {
        volEl.textContent = `${summary.volatility.toFixed(2)}%`
    }
    
    // Sharpe Ratio
    const sharpeEl = document.getElementById('perf-sharpe')
    if (sharpeEl) {
        sharpeEl.textContent = summary.sharpeRatio.toFixed(2)
        // Color code based on Sharpe value
        if (summary.sharpeRatio > 2) {
            sharpeEl.className = 'text-2xl font-bold text-green-600'
        } else if (summary.sharpeRatio > 1) {
            sharpeEl.className = 'text-2xl font-bold text-blue-600'
        } else {
            sharpeEl.className = 'text-2xl font-bold text-purple-600'
        }
    }
    
    // Drawdown details
    const ddDetailEl = document.getElementById('perf-max-dd-detail')
    const ddDateDetailEl = document.getElementById('perf-max-dd-date')
    if (ddDetailEl) {
        ddDetailEl.textContent = `-${summary.maxDrawdown.toFixed(2)}%`
    }
    if (ddDateDetailEl && summary.maxDrawdownDate) {
        const date = new Date(summary.maxDrawdownDate)
        ddDateDetailEl.textContent = date.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })
    }
    
    // Longest drawdown
    const longestDDEl = document.getElementById('perf-longest-dd')
    if (longestDDEl) {
        longestDDEl.textContent = `${summary.longestDrawdown} days`
    }
}

function renderPortfolioGrowthChart(growthData) {
    const chartElement = document.getElementById('portfolio-growth-chart')
    if (!chartElement) return
    
    // Destroy existing chart
    if (performanceCharts.growth) {
        performanceCharts.growth.destroy()
    }
    
    if (growthData.length === 0) {
        chartElement.innerHTML = '<div class="text-center text-gray-500 py-8"><i class="fas fa-chart-line text-4xl mb-2"></i><p>No data available</p></div>'
        return
    }
    
    const options = {
        series: [
            {
                name: 'Cumulative P/L',
                data: growthData.map(d => ({ x: new Date(d.date).getTime(), y: d.value }))
            },
            {
                name: 'Peak Value',
                data: growthData.map(d => ({ x: new Date(d.date).getTime(), y: d.peak }))
            }
        ],
        chart: {
            type: 'area',
            height: 400,
            toolbar: {
                show: true,
                tools: {
                    download: true,
                    zoom: true,
                    zoomin: true,
                    zoomout: true,
                    pan: true,
                    reset: true
                }
            },
            animations: {
                enabled: true
            }
        },
        colors: ['#14b8a6', '#94a3b8'],
        dataLabels: {
            enabled: false
        },
        stroke: {
            curve: 'smooth',
            width: [3, 2]
        },
        fill: {
            type: 'gradient',
            gradient: {
                shadeIntensity: 1,
                opacityFrom: 0.7,
                opacityTo: 0.2,
                stops: [0, 90, 100]
            }
        },
        xaxis: {
            type: 'datetime',
            labels: {
                datetimeUTC: false
            }
        },
        yaxis: {
            labels: {
                formatter: function(val) {
                    return '$' + val.toFixed(0)
                }
            }
        },
        tooltip: {
            x: {
                format: 'MMM dd, yyyy'
            },
            y: {
                formatter: function(val) {
                    return '$' + val.toFixed(2)
                }
            }
        },
        legend: {
            position: 'top',
            horizontalAlign: 'right'
        },
        grid: {
            borderColor: '#e5e7eb'
        }
    }
    
    performanceCharts.growth = new ApexCharts(chartElement, options)
    performanceCharts.growth.render()
}

function renderDrawdownChart(drawdownData) {
    const chartElement = document.getElementById('drawdown-chart')
    if (!chartElement) return
    
    // Destroy existing chart
    if (performanceCharts.drawdown) {
        performanceCharts.drawdown.destroy()
    }
    
    if (drawdownData.length === 0) {
        chartElement.innerHTML = '<div class="text-center text-gray-500 py-8"><i class="fas fa-arrow-down text-4xl mb-2"></i><p>No data available</p></div>'
        return
    }
    
    const options = {
        series: [{
            name: 'Drawdown %',
            data: drawdownData.map(d => ({ x: new Date(d.date).getTime(), y: d.drawdown }))
        }],
        chart: {
            type: 'area',
            height: 300,
            toolbar: {
                show: false
            }
        },
        colors: ['#ef4444'],
        dataLabels: {
            enabled: false
        },
        stroke: {
            curve: 'smooth',
            width: 2
        },
        fill: {
            type: 'gradient',
            gradient: {
                shadeIntensity: 1,
                opacityFrom: 0.7,
                opacityTo: 0.2,
                stops: [0, 90, 100]
            }
        },
        xaxis: {
            type: 'datetime',
            labels: {
                datetimeUTC: false
            }
        },
        yaxis: {
            labels: {
                formatter: function(val) {
                    return val.toFixed(1) + '%'
                }
            },
            max: 0 // Drawdowns are negative, so max is 0
        },
        tooltip: {
            x: {
                format: 'MMM dd, yyyy'
            },
            y: {
                formatter: function(val) {
                    return val.toFixed(2) + '%'
                }
            }
        },
        grid: {
            borderColor: '#e5e7eb'
        }
    }
    
    performanceCharts.drawdown = new ApexCharts(chartElement, options)
    performanceCharts.drawdown.render()
}

function renderRollingReturnsChart(rollingData) {
    const chartElement = document.getElementById('rolling-returns-chart')
    if (!chartElement) return
    
    // Destroy existing chart
    if (performanceCharts.rolling) {
        performanceCharts.rolling.destroy()
    }
    
    if (rollingData.length === 0) {
        chartElement.innerHTML = '<div class="text-center text-gray-500 py-8"><i class="fas fa-calendar-check text-4xl mb-2"></i><p>No data available</p></div>'
        return
    }
    
    const options = {
        series: [{
            name: '30-Day Return %',
            data: rollingData.map(d => ({ x: new Date(d.date).getTime(), y: d.return }))
        }],
        chart: {
            type: 'line',
            height: 300,
            toolbar: {
                show: false
            }
        },
        colors: ['#3b82f6'],
        dataLabels: {
            enabled: false
        },
        stroke: {
            curve: 'smooth',
            width: 2
        },
        xaxis: {
            type: 'datetime',
            labels: {
                datetimeUTC: false
            }
        },
        yaxis: {
            labels: {
                formatter: function(val) {
                    return val.toFixed(1) + '%'
                }
            }
        },
        tooltip: {
            x: {
                format: 'MMM dd, yyyy'
            },
            y: {
                formatter: function(val) {
                    return val.toFixed(2) + '%'
                }
            }
        },
        markers: {
            size: 0,
            hover: {
                size: 5
            }
        },
        grid: {
            borderColor: '#e5e7eb'
        },
        annotations: {
            yaxis: [{
                y: 0,
                borderColor: '#94a3b8',
                strokeDashArray: 3,
                label: {
                    text: 'Break-even',
                    style: {
                        color: '#64748b',
                        background: '#f1f5f9'
                    }
                }
            }]
        }
    }
    
    performanceCharts.rolling = new ApexCharts(chartElement, options)
    performanceCharts.rolling.render()
}

function updateMonthlyReturnsTable(monthlyData) {
    const tbody = document.getElementById('monthly-returns-table')
    if (!tbody) return
    
    tbody.innerHTML = ''
    
    if (monthlyData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-gray-500">No monthly data available</td></tr>'
        return
    }
    
    // Sort by month descending (most recent first)
    const sortedData = [...monthlyData].sort((a, b) => b.month.localeCompare(a.month))
    
    sortedData.forEach(month => {
        const row = document.createElement('tr')
        row.className = 'border-b border-gray-100 hover:bg-gray-50'
        
        // Format month
        const [year, monthNum] = month.month.split('-')
        const date = new Date(year, monthNum - 1)
        const monthLabel = date.toLocaleDateString('en-US', { year: 'numeric', month: 'long' })
        
        // Color coding for return
        const returnClass = month.return >= 0 ? 'text-green-600' : 'text-red-600'
        const plClass = month.pl >= 0 ? 'text-green-600' : 'text-red-600'
        const sign = month.return >= 0 ? '+' : ''
        const plSign = month.pl >= 0 ? '+' : ''
        
        // Status icon
        const statusIcon = month.return >= 0 
            ? '<i class="fas fa-arrow-up text-green-600"></i>' 
            : '<i class="fas fa-arrow-down text-red-600"></i>'
        
        row.innerHTML = `
            <td class="px-4 py-3">
                <span class="font-semibold text-gray-800">${monthLabel}</span>
            </td>
            <td class="px-4 py-3 text-right ${returnClass} font-bold">
                ${sign}${month.return.toFixed(2)}%
            </td>
            <td class="px-4 py-3 text-right ${plClass} font-semibold">
                ${plSign}$${month.pl.toFixed(2)}
            </td>
            <td class="px-4 py-3 text-center">
                <span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm">${month.trades}</span>
            </td>
            <td class="px-4 py-3 text-center">
                ${statusIcon}
            </td>
        `
        
        tbody.appendChild(row)
    })
}

// ============================================================================
// POSITION ANALYSIS FUNCTIONS
// ============================================================================

// Chart instances for position tab
const positionCharts = {
    sector: null,
    account: null
}

// Position analysis state
let positionAnalysisData = null
let currentHoldingsView = 'account' // 'account' or 'portfolio'

async function loadPositionAnalysis() {
    try {
        console.log('Loading position analysis')
        
        // Fetch position data
        const response = await api.get('/api/reports/positions')
        positionAnalysisData = response.data
        
        console.log('Position data:', positionAnalysisData)
        
        // Update summary metrics
        updatePositionMetrics(positionAnalysisData.summary)
        
        // Render holdings based on current view
        renderHoldingsByView()
        
        // Render charts
        renderSectorAllocationChart(positionAnalysisData.sectorAllocation)
        renderAccountAllocationChart(positionAnalysisData.accountAllocation)
        
        // Update breakdown tables
        updateSectorBreakdownTable(positionAnalysisData.sectorAllocation)
        updateIndustryBreakdownTable(positionAnalysisData.industryAllocation)
        
        // Update concentration analysis
        updateConcentrationAnalysis(positionAnalysisData.summary)
        
    } catch (error) {
        console.error('Error loading position analysis:', error)
        console.error('Error response:', error.response?.data)
        if (error.response?.status === 401) {
            showNotification('Please log in to view Position Analysis', 'error')
        } else {
            showNotification('Failed to load position analysis: ' + (error.response?.data?.error || error.message), 'error')
        }
    }
}

// Dividends Report Functions
async function loadDividendsReport(groupBy = 'account', period = 'ytd') {
    try {
        const response = await axios.get(`/api/reports/dividends?groupBy=${groupBy}&period=${period}`, {
            headers: { 'Authorization': `Bearer ${localStorage.getItem('token')}` }
        })
        
        const data = response.data
        console.log('Dividends report loaded:', data)
        
        // Update active buttons
        document.querySelectorAll('.dividends-group-btn').forEach(btn => {
            btn.classList.remove('active', 'bg-brand-teal', 'text-white')
            btn.classList.add('bg-gray-200', 'text-gray-700')
        })
        document.getElementById(`dividends-group-${groupBy}`).classList.remove('bg-gray-200', 'text-gray-700')
        document.getElementById(`dividends-group-${groupBy}`).classList.add('active', 'bg-brand-teal', 'text-white')
        
        document.querySelectorAll('.dividends-period-btn').forEach(btn => {
            btn.classList.remove('active', 'bg-brand-teal', 'text-white')
            btn.classList.add('bg-gray-200', 'text-gray-700')
        })
        document.getElementById(`dividends-period-${period}`).classList.remove('bg-gray-200', 'text-gray-700')
        document.getElementById(`dividends-period-${period}`).classList.add('active', 'bg-brand-teal', 'text-white')
        
        // Update summary
        document.getElementById('dividends-total').textContent = '$' + (data.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        const totalCount = data.data.reduce((sum, item) => sum + (item.dividend_count || 0), 0)
        document.getElementById('dividends-count').textContent = totalCount + ' payment' + (totalCount !== 1 ? 's' : '')
        
        // Update table header
        const headerCol1 = document.getElementById('dividends-header-col1')
        if (groupBy === 'account') {
            headerCol1.innerHTML = '<i class="fas fa-building mr-2"></i>Account'
        } else {
            headerCol1.innerHTML = '<i class="fas fa-chart-line mr-2"></i>Stock'
        }
        
        // Update table body
        const tbody = document.getElementById('dividends-table-body')
        tbody.innerHTML = ''
        
        if (data.data.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="3" class="px-4 py-8 text-center text-gray-400">
                        <i class="fas fa-coins text-4xl mb-2"></i>
                        <p>No dividend payments found for this period</p>
                    </td>
                </tr>
            `
            return
        }
        
        data.data.forEach((item, index) => {
            const row = document.createElement('tr')
            row.className = 'border-b border-gray-100 hover:bg-gray-50 transition'
            
            if (groupBy === 'account') {
                row.innerHTML = `
                    <td class="px-4 py-3">
                        <div class="flex items-center">
                            <i class="fas fa-building text-brand-teal mr-3"></i>
                            <div>
                                <div class="font-semibold text-gray-800">${item.account_name}</div>
                                <div class="text-xs text-gray-500">${item.account_type}</div>
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3 text-right">
                        <span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm">${item.dividend_count}</span>
                    </td>
                    <td class="px-4 py-3 text-right">
                        <span class="font-bold text-brand-gold">$${(item.total_dividends || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </td>
                `
            } else {
                row.innerHTML = `
                    <td class="px-4 py-3">
                        <div class="flex items-center">
                            <i class="fas fa-chart-line text-brand-teal mr-3"></i>
                            <div>
                                <div class="font-semibold text-gray-800">${item.ticker}</div>
                                ${item.company_name ? `<div class="text-xs text-gray-500">${item.company_name}</div>` : ''}
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3 text-right">
                        <span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm">${item.dividend_count}</span>
                    </td>
                    <td class="px-4 py-3 text-right">
                        <span class="font-bold text-brand-gold">$${(item.total_dividends || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </td>
                `
            }
            
            tbody.appendChild(row)
        })
        
    } catch (error) {
        console.error('Error loading dividends report:', error)
        if (error.response?.status === 401) {
            showNotification('Session expired. Please log in again.', 'error')
            logout()
        } else {
            showNotification('Failed to load dividends report: ' + (error.response?.data?.error || error.message), 'error')
        }
    }
}

function getCurrentDividendGroupBy() {
    const activeBtn = document.querySelector('.dividends-group-btn.active')
    return activeBtn.id.replace('dividends-group-', '')
}

function getCurrentDividendPeriod() {
    const activeBtn = document.querySelector('.dividends-period-btn.active')
    return activeBtn.id.replace('dividends-period-', '')
}

function switchHoldingsView(view) {
    currentHoldingsView = view
    
    // Update button styles
    const accountBtn = document.getElementById('holdings-by-account-btn')
    const portfolioBtn = document.getElementById('holdings-by-portfolio-btn')
    
    if (view === 'account') {
        accountBtn.className = 'px-4 py-2 bg-brand-teal text-white rounded font-semibold hover:bg-brand-teal-dark transition'
        portfolioBtn.className = 'px-4 py-2 bg-gray-200 text-gray-700 rounded font-semibold hover:bg-gray-300 transition'
    } else {
        accountBtn.className = 'px-4 py-2 bg-gray-200 text-gray-700 rounded font-semibold hover:bg-gray-300 transition'
        portfolioBtn.className = 'px-4 py-2 bg-brand-teal text-white rounded font-semibold hover:bg-brand-teal-dark transition'
    }
    
    // Re-render holdings
    renderHoldingsByView()
}

function renderHoldingsByView() {
    if (!positionAnalysisData) return
    
    let holdings
    if (currentHoldingsView === 'account') {
        // Show top 10 by account (already in response)
        holdings = positionAnalysisData.topHoldings
    } else {
        // Aggregate by ticker across all accounts for portfolio view
        const aggregated = new Map()
        positionAnalysisData.allPositions.forEach(pos => {
            if (aggregated.has(pos.ticker)) {
                const existing = aggregated.get(pos.ticker)
                // Accumulate total cost (cost basis per share × quantity)
                const totalCost = existing.costBasis * existing.quantity
                const additionalCost = pos.costBasis * pos.quantity
                
                existing.quantity += pos.quantity
                existing.value += pos.value
                existing.weight += pos.weight
                
                // Recalculate weighted average cost basis per share
                existing.costBasis = (totalCost + additionalCost) / existing.quantity
                
                // Track unique accounts
                if (!existing.accounts.includes(pos.accountType)) {
                    existing.accounts.push(pos.accountType)
                }
            } else {
                aggregated.set(pos.ticker, {
                    ticker: pos.ticker,
                    companyName: pos.companyName,
                    quantity: pos.quantity,
                    avgPrice: pos.value / pos.quantity, // Recalculate avg price
                    costBasis: pos.costBasis, // Already per share from backend
                    value: pos.value,
                    weight: pos.weight,
                    accounts: [pos.accountType]
                })
            }
        })
        
        // After aggregation, determine accountType display
        aggregated.forEach((holding, ticker) => {
            if (holding.accounts.length > 1) {
                holding.accountType = 'Multiple'
            } else {
                holding.accountType = holding.accounts[0]
            }
        })
        
        // Sort by value and take top 10
        holdings = Array.from(aggregated.values())
            .sort((a, b) => b.value - a.value)
            .slice(0, 10)
    }
    
    updateTopHoldingsTable(holdings)
}

function updatePositionMetrics(summary) {
    // Total Positions
    const totalPosEl = document.getElementById('pos-total-positions')
    if (totalPosEl) {
        totalPosEl.textContent = summary.totalPositions
    }
    
    // Top 5 Concentration
    const top5El = document.getElementById('pos-top5-concentration')
    if (top5El) {
        top5El.textContent = `${summary.top5Concentration.toFixed(1)}%`
        // Color code based on concentration
        if (summary.top5Concentration > 60) {
            top5El.className = 'text-2xl font-bold text-red-600'
        } else if (summary.top5Concentration > 40) {
            top5El.className = 'text-2xl font-bold text-orange-600'
        } else {
            top5El.className = 'text-2xl font-bold text-green-600'
        }
    }
    
    // Diversification Score
    const divEl = document.getElementById('pos-diversification')
    if (divEl) {
        divEl.textContent = summary.diversificationScore.toFixed(0)
        // Color code based on score
        if (summary.diversificationScore > 75) {
            divEl.className = 'text-2xl font-bold text-green-600'
        } else if (summary.diversificationScore > 50) {
            divEl.className = 'text-2xl font-bold text-blue-600'
        } else {
            divEl.className = 'text-2xl font-bold text-orange-600'
        }
    }
    
    // Largest Position
    const largestEl = document.getElementById('pos-largest')
    if (largestEl) {
        largestEl.textContent = `${summary.largestPosition.toFixed(1)}%`
        // Color code based on size
        if (summary.largestPosition > 20) {
            largestEl.className = 'text-2xl font-bold text-red-600'
        } else if (summary.largestPosition > 10) {
            largestEl.className = 'text-2xl font-bold text-orange-600'
        } else {
            largestEl.className = 'text-2xl font-bold text-purple-600'
        }
    }
}

function updateTopHoldingsTable(holdings) {
    const tbody = document.getElementById('top-holdings-table')
    if (!tbody) return
    
    tbody.innerHTML = ''
    
    if (holdings.length === 0) {
        tbody.innerHTML = '<tr><td colspan="9" class="text-center py-8 text-gray-500">No open positions</td></tr>'
        return
    }
    
    holdings.forEach((holding, index) => {
        const row = document.createElement('tr')
        row.className = 'border-b border-gray-100 hover:bg-gray-50'
        
        // Rank badge
        let rankBadge = `<span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm font-semibold">${index + 1}</span>`
        if (index === 0) {
            rankBadge = `<span class="px-2 py-1 bg-yellow-100 text-yellow-700 rounded text-sm font-semibold"><i class="fas fa-crown mr-1"></i>1</span>`
        } else if (index === 1) {
            rankBadge = `<span class="px-2 py-1 bg-gray-300 text-gray-700 rounded text-sm font-semibold">2</span>`
        } else if (index === 2) {
            rankBadge = `<span class="px-2 py-1 bg-orange-200 text-orange-700 rounded text-sm font-semibold">3</span>`
        }
        
        // Weight bar
        const weightBarWidth = Math.min(holding.weight, 100)
        const weightColor = holding.weight > 20 ? 'bg-red-500' : holding.weight > 10 ? 'bg-orange-500' : 'bg-green-500'
        
        // Account display (handle portfolio view)
        let accountDisplay
        if (holding.accountType === 'Multiple') {
            accountDisplay = `<span class="px-2 py-1 bg-purple-100 text-purple-700 rounded text-xs">Multiple Accounts</span>`
        } else {
            accountDisplay = `<span class="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs">${holding.accountType}</span>`
        }
        
        row.innerHTML = `
            <td class="px-4 py-3 text-center">
                ${rankBadge}
            </td>
            <td class="px-4 py-3">
                <span class="font-bold text-brand-teal">${holding.ticker}</span>
            </td>
            <td class="px-4 py-3">
                <span class="text-gray-800">${holding.companyName}</span>
            </td>
            <td class="px-4 py-3 text-right font-semibold">
                ${holding.quantity.toLocaleString()}
            </td>
            <td class="px-4 py-3 text-right">
                $${holding.avgPrice.toFixed(2)}
            </td>
            <td class="px-4 py-3 text-right font-semibold text-gray-700">
                $${holding.costBasis.toFixed(2)}
            </td>
            <td class="px-4 py-3 text-right font-bold text-blue-600">
                $${holding.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td class="px-4 py-3 text-right">
                <div class="flex items-center justify-end gap-2">
                    <span class="font-bold">${holding.weight.toFixed(2)}%</span>
                </div>
                <div class="w-full bg-gray-200 rounded-full h-2 mt-1">
                    <div class="${weightColor} h-2 rounded-full" style="width: ${weightBarWidth}%"></div>
                </div>
            </td>
            <td class="px-4 py-3">
                ${accountDisplay}
            </td>
        `
        
        tbody.appendChild(row)
    })
}

function renderSectorAllocationChart(sectorData) {
    const chartElement = document.getElementById('sector-allocation-chart')
    if (!chartElement) return
    
    // Destroy existing chart
    if (positionCharts.sector) {
        positionCharts.sector.destroy()
    }
    
    if (sectorData.length === 0) {
        chartElement.innerHTML = '<div class="text-center text-gray-500 py-8"><i class="fas fa-chart-pie text-4xl mb-2"></i><p>No sector data available</p></div>'
        return
    }
    
    const options = {
        series: sectorData.map(s => s.weight),
        chart: {
            type: 'donut',
            height: 350
        },
        labels: sectorData.map(s => s.sector),
        colors: ['#14b8a6', '#3b82f6', '#8b5cf6', '#f59e0b', '#ef4444', '#10b981', '#6366f1', '#ec4899', '#84cc16', '#f97316'],
        plotOptions: {
            pie: {
                donut: {
                    size: '65%',
                    labels: {
                        show: true,
                        total: {
                            show: true,
                            label: 'Total Sectors',
                            formatter: function () {
                                return sectorData.length
                            }
                        }
                    }
                }
            }
        },
        dataLabels: {
            enabled: true,
            formatter: function(val) {
                return val.toFixed(1) + '%'
            }
        },
        legend: {
            position: 'bottom',
            horizontalAlign: 'center'
        },
        tooltip: {
            y: {
                formatter: function(val) {
                    return val.toFixed(2) + '%'
                }
            }
        }
    }
    
    positionCharts.sector = new ApexCharts(chartElement, options)
    positionCharts.sector.render()
}

function renderAccountAllocationChart(accountData) {
    const chartElement = document.getElementById('account-allocation-chart')
    if (!chartElement) return
    
    // Destroy existing chart
    if (positionCharts.account) {
        positionCharts.account.destroy()
    }
    
    if (accountData.length === 0) {
        chartElement.innerHTML = '<div class="text-center text-gray-500 py-8"><i class="fas fa-chart-pie text-4xl mb-2"></i><p>No account data available</p></div>'
        return
    }
    
    const options = {
        series: accountData.map(a => a.weight),
        chart: {
            type: 'donut',
            height: 350
        },
        labels: accountData.map(a => a.accountType),
        colors: ['#004F59', '#C9B25F', '#14b8a6', '#8b5cf6'],
        plotOptions: {
            pie: {
                donut: {
                    size: '65%',
                    labels: {
                        show: true,
                        total: {
                            show: true,
                            label: 'Total Accounts',
                            formatter: function () {
                                return accountData.length
                            }
                        }
                    }
                }
            }
        },
        dataLabels: {
            enabled: true,
            formatter: function(val) {
                return val.toFixed(1) + '%'
            }
        },
        legend: {
            position: 'bottom',
            horizontalAlign: 'center'
        },
        tooltip: {
            y: {
                formatter: function(val) {
                    return val.toFixed(2) + '%'
                }
            }
        }
    }
    
    positionCharts.account = new ApexCharts(chartElement, options)
    positionCharts.account.render()
}

function updateSectorBreakdownTable(sectorData) {
    const tbody = document.getElementById('sector-breakdown-table')
    if (!tbody) return
    
    tbody.innerHTML = ''
    
    if (sectorData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="text-center py-8 text-gray-500">No sector data available</td></tr>'
        return
    }
    
    sectorData.forEach(sector => {
        const row = document.createElement('tr')
        row.className = 'border-b border-gray-100 hover:bg-gray-50'
        
        // Weight bar
        const weightBarWidth = Math.min(sector.weight, 100)
        
        row.innerHTML = `
            <td class="px-4 py-3">
                <span class="font-semibold text-gray-800">${sector.sector}</span>
            </td>
            <td class="px-4 py-3 text-right font-bold text-blue-600">
                $${sector.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td class="px-4 py-3 text-right">
                <span class="font-bold">${sector.weight.toFixed(2)}%</span>
            </td>
            <td class="px-4 py-3 text-center">
                <span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm">${sector.positions}</span>
            </td>
            <td class="px-4 py-3">
                <div class="w-full bg-gray-200 rounded-full h-2">
                    <div class="bg-blue-500 h-2 rounded-full" style="width: ${weightBarWidth}%"></div>
                </div>
            </td>
        `
        
        tbody.appendChild(row)
    })
}

function updateIndustryBreakdownTable(industryData) {
    const tbody = document.getElementById('industry-breakdown-table')
    if (!tbody) return
    
    tbody.innerHTML = ''
    
    if (industryData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="4" class="text-center py-8 text-gray-500">No industry data available</td></tr>'
        return
    }
    
    industryData.forEach(industry => {
        const row = document.createElement('tr')
        row.className = 'border-b border-gray-100 hover:bg-gray-50'
        
        row.innerHTML = `
            <td class="px-4 py-3">
                <span class="text-gray-800">${industry.industry}</span>
            </td>
            <td class="px-4 py-3 text-right font-bold text-green-600">
                $${industry.value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td class="px-4 py-3 text-right font-bold">
                ${industry.weight.toFixed(2)}%
            </td>
            <td class="px-4 py-3 text-center">
                <span class="px-2 py-1 bg-gray-100 text-gray-700 rounded text-sm">${industry.positions}</span>
            </td>
        `
        
        tbody.appendChild(row)
    })
}

function updateConcentrationAnalysis(summary) {
    // Top 5 Concentration
    const top5El = document.getElementById('concentration-top5')
    if (top5El) {
        top5El.textContent = `${summary.top5Concentration.toFixed(1)}%`
    }
    
    // Top 10 Concentration
    const top10El = document.getElementById('concentration-top10')
    if (top10El) {
        top10El.textContent = `${summary.top10Concentration.toFixed(1)}%`
    }
    
    // HHI Score
    const hhiEl = document.getElementById('concentration-hhi')
    const hhiLabelEl = document.getElementById('concentration-hhi-label')
    if (hhiEl) {
        hhiEl.textContent = summary.hhi.toFixed(0)
        
        // Update label and color
        if (summary.hhi > 2500) {
            hhiEl.className = 'text-xl font-bold text-red-600'
            if (hhiLabelEl) hhiLabelEl.textContent = 'High concentration'
        } else if (summary.hhi > 1500) {
            hhiEl.className = 'text-xl font-bold text-orange-600'
            if (hhiLabelEl) hhiLabelEl.textContent = 'Moderate concentration'
        } else {
            hhiEl.className = 'text-xl font-bold text-green-600'
            if (hhiLabelEl) hhiLabelEl.textContent = 'Low concentration'
        }
    }
}

// ============================================================================
// RESEARCH MODAL FUNCTIONS
// ============================================================================

// Global research state
let currentResearchData = null

// Open research modal for a specific symbol
async function openResearchModal(symbol) {
    const modal = document.getElementById('research-modal')
    const modalTitle = document.getElementById('research-modal-title')
    const loadingEl = document.getElementById('research-loading')
    const errorEl = document.getElementById('research-error')
    const errorMessageEl = document.getElementById('research-error-message')
    
    // Close company details modal if open
    const companyModal = document.querySelector('.fixed.inset-0.bg-black.bg-opacity-50')
    if (companyModal) {
        companyModal.remove()
    }
    
    // Show modal
    modal.classList.remove('hidden')
    
    // Show loading state
    loadingEl.classList.remove('hidden')
    errorEl.classList.add('hidden')
    document.querySelectorAll('.research-tab-content').forEach(el => el.classList.add('hidden'))
    
    // Update title
    modalTitle.innerHTML = `
        <i class="fas fa-spinner fa-spin mr-2"></i>Loading ${symbol}...
    `
    
    try {
        // Fetch company research data from API
        const response = await axios.get(`${RESEARCH_API_BASE}/api/research/${symbol}`)
        
        currentResearchData = response.data
        
        // Update title
        const companyName = response.data.company?.name || symbol
        modalTitle.innerHTML = `
            <i class="fas fa-chart-bar mr-2"></i>${symbol} - ${companyName}
        `
        
        // Hide loading
        loadingEl.classList.add('hidden')
        
        // Render all tabs
        renderOverviewTab(currentResearchData)
        renderAnalysisTab(currentResearchData)
        renderNotesTab(currentResearchData)
        
        // Show overview tab by default
        switchResearchTab('overview')
        
    } catch (error) {
        console.error('Error loading research data:', error)
        
        // Show error
        loadingEl.classList.add('hidden')
        errorEl.classList.remove('hidden')
        
        if (error.response?.status === 404) {
            errorMessageEl.textContent = `Company ${symbol} not found in research database`
        } else {
            errorMessageEl.textContent = error.message || 'Failed to load company data'
        }
        
        modalTitle.innerHTML = `
            <i class="fas fa-exclamation-circle mr-2"></i>Error Loading ${symbol}
        `
    }
}

// Close research modal
function closeResearchModal() {
    document.getElementById('research-modal').classList.add('hidden')
    currentResearchData = null
}

// Switch between research tabs
function switchResearchTab(tabName) {
    // Update tab buttons
    document.querySelectorAll('.research-tab').forEach(tab => {
        tab.classList.remove('active', 'text-teal-600', 'bg-white', 'border-teal-600')
        tab.classList.add('text-gray-600', 'border-transparent')
    })
    
    // Find and activate the correct tab by matching the onclick attribute
    document.querySelectorAll('.research-tab').forEach(tab => {
        if (tab.getAttribute('onclick')?.includes(`'${tabName}'`)) {
            tab.classList.remove('text-gray-600', 'border-transparent')
            tab.classList.add('active', 'text-teal-600', 'bg-white', 'border-teal-600')
        }
    })
    
    // Update tab content
    document.querySelectorAll('.research-tab-content').forEach(content => {
        content.classList.add('hidden')
    })
    document.getElementById(`research-${tabName}-tab`).classList.remove('hidden')
}

// ============================================================================
// Overview Tab - Quick-Five, Valuation, Scoresheet, Anti-Fragile
// ============================================================================
function modelEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

// Note at the top of the research Overview: which AI model ran the latest research round. Research from before model recording began has none.
async function loadResearchModelNote(ticker) {
    const el = document.getElementById('research-model-note')
    if (!el || !ticker) return
    try {
        const response = await researchFetch('/model-settings/for/' + encodeURIComponent(ticker))
        if (!response.ok) return
        const data = await response.json()
        const models = data.models || []
        if (!models.length || !document.body.contains(el)) return
        const calls = n => n + (Number(n) === 1 ? ' call' : ' calls')
        let when = ''
        if (data.until) {
            const d = new Date(String(data.until).replace(' ', 'T') + 'Z')
            if (!isNaN(d.getTime())) when = ' &middot; ' + modelEsc(d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }))
        }
        const main = models[0]
        const others = models.slice(1).map(m => modelEsc(m.provider + '/' + m.model) + ' (' + calls(m.calls) + ')')
        el.innerHTML = '<div class="p-3 bg-teal-50 border border-teal-200 rounded-lg text-sm text-gray-700">'
            + '<i class="fas fa-robot text-teal-600 mr-2"></i>Researched by <strong>' + modelEsc(main.provider + '/' + main.model) + '</strong> (' + calls(main.calls) + ')'
            + (others.length ? ' &middot; backup also answered: ' + others.join(', ') : '') + when + '</div>'
        el.hidden = false
    } catch (e) {
        /* the note is optional */
    }
}

// Profile > AI Model: see which model Kendry runs on, swap with the first backup, or pick another. The research server applies it at the
// start of its next pass (within about a minute when idle; after the current run when one is in progress).
async function showModelSettings() {
    const dd = document.getElementById('user-dropdown')
    if (dd) dd.classList.add('hidden')
    const old = document.getElementById('model-modal')
    if (old) old.remove()
    const modal = document.createElement('div')
    modal.id = 'model-modal'
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50'
    modal.innerHTML = '<div class="bg-white rounded-lg shadow-xl w-full max-w-lg p-6">'
        + '<div class="flex justify-between items-center mb-4">'
        + '<h2 class="text-2xl font-bold text-brand-teal"><i class="fas fa-robot mr-2"></i>AI Model</h2>'
        + '<button onclick="document.getElementById(\'model-modal\').remove()" class="text-gray-500 hover:text-gray-700"><i class="fas fa-times text-xl"></i></button>'
        + '</div><div id="model-modal-body" class="text-sm text-gray-700">Loading...</div></div>'
    document.body.appendChild(modal)
    await renderModelSettings()
}

async function renderModelSettings() {
    const body = document.getElementById('model-modal-body')
    if (!body) return
    let s
    try {
        const response = await researchFetch('/model-settings')
        if (!response.ok) throw new Error('status ' + response.status)
        s = await response.json()
    } catch (e) {
        body.textContent = 'Could not load the model settings.'
        return
    }
    if (!s.reported) {
        body.innerHTML = '<p>The research server has not reported its models yet. It does so at the start of its next pass (within about 15 minutes); then this page lists them.</p>'
        return
    }
    const backups = (s.fallbacks || []).map((m, i) => '<li>' + (i + 1) + '. ' + modelEsc(m) + '</li>').join('')
    const choices = (s.options || []).filter(m => m !== s.primary).map(m => {
        const n = (s.fallbacks || []).indexOf(m)
        return '<option value="' + modelEsc(m) + '">' + modelEsc(m) + (n >= 0 ? '  (backup ' + (n + 1) + ')' : '') + '</option>'
    }).join('')
    let html = '<div class="mb-4 p-3 bg-gray-50 rounded-lg"><div class="text-xs text-gray-500 mb-1">Primary (used first)</div><div class="text-base font-semibold">' + modelEsc(s.primary) + '</div>'
        + '<div class="text-xs text-gray-500 mt-3 mb-1">Backups, in order (used if the primary fails)</div>'
        + (backups ? '<ul class="space-y-1">' + backups + '</ul>' : '<div>None</div>') + '</div>'
    if (s.pending) {
        html += '<div class="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg">Change requested: <strong>' + modelEsc(s.pending.model) + '</strong> becomes the primary. '
            + 'The research server applies it at the start of its next pass; if a research run is in progress it waits until that run ends. '
            + '<button onclick="requestModelChange(\'cancel\')" class="ml-2 underline text-amber-900">Cancel the change</button></div>'
    } else if (s.last_result) {
        html += '<div class="mb-4 p-3 ' + (s.last_result.ok ? 'bg-green-50 border border-green-200' : 'bg-red-50 border border-red-200') + ' rounded-lg">'
            + (s.last_result.ok ? 'Last change applied: ' : 'Last change failed: ') + modelEsc(s.last_result.message) + '</div>'
    }
    html += '<div class="flex flex-col gap-3">'
        + ((s.fallbacks || []).length
            ? '<button onclick="requestModelChange(\'swap\')" class="px-4 py-2 bg-brand-teal text-white rounded-lg hover:bg-opacity-90"><i class="fas fa-exchange-alt mr-2"></i>Swap with the first backup (' + modelEsc(s.fallbacks[0]) + ')</button>'
            : '')
        + (choices
            ? '<div class="flex gap-2"><select id="model-pick" class="flex-1 px-3 py-2 border border-gray-300 rounded-lg">' + choices + '</select>'
                + '<button onclick="requestModelChange(\'set\')" class="px-4 py-2 bg-gray-200 text-gray-800 rounded-lg hover:bg-gray-300">Make primary</button></div>'
            : '')
        + '</div><p class="mt-4 text-xs text-gray-500">The old primary becomes the first backup. A switch never interrupts a run that is already going; a run waiting for your answer continues on the new model.'
        + ' Reported by the research server ' + modelEsc(s.reported_at || '') + ' UTC.</p>'
    body.innerHTML = html
}

async function requestModelChange(action) {
    const payload = { action }
    if (action === 'set') {
        const pick = document.getElementById('model-pick')
        if (!pick || !pick.value) return
        payload.model = pick.value
    }
    if (action !== 'cancel' && !confirm(action === 'swap' ? 'Swap the primary model with the first backup?' : 'Make ' + payload.model + ' the primary model?')) return
    try {
        const response = await researchFetch('/model-settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
        if (!response.ok) {
            let msg = 'Could not request the change.'
            try { msg = (await response.json()).error || msg } catch (e) { /* keep the generic message */ }
            alert(msg)
        }
    } catch (error) {
        alert('Failed to request the change.')
    }
    renderModelSettings()
}

// ---------- Pitch Deck: button in the research window, request/status, PDF ----------
// The research window shows a Pitch Deck button. Clicking it asks the research server (SER8) to write the narrative with the same AI stack as
// research runs and to add the numbers; a few minutes later the button becomes Download PDF. The PDF is built here in the browser.
var PITCH_PDFMAKE_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.7/pdfmake.min.js'
var PITCH_FONTS_URL = 'https://cdnjs.cloudflare.com/ajax/libs/pdfmake/0.2.7/vfs_fonts.js'
var pitchDeckTimer = null
var pitchDeckSymbol = null

function pdkSetBox(html) {
    const box = document.getElementById('pitch-deck-box')
    if (box) box.innerHTML = html
    return box
}

async function mountPitchDeckButton(symbol) {
    if (!symbol) return
    if (pitchDeckTimer) { clearTimeout(pitchDeckTimer); pitchDeckTimer = null }
    pitchDeckSymbol = symbol
    let box = document.getElementById('pitch-deck-box')
    if (!box) {
        box = document.createElement('div')
        box.id = 'pitch-deck-box'
        box.className = 'ml-auto mr-4 flex items-center gap-3 text-sm'
        const title = document.getElementById('research-modal-title')
        const header = title && title.parentElement
        const closeBtn = header && header.querySelector ? header.querySelector('button') : null
        if (header && closeBtn) header.insertBefore(box, closeBtn)
        else {
            const ov = document.getElementById('research-overview-tab')
            if (!ov || !ov.prepend) return
            box.className = 'mb-3 flex items-center gap-3 text-sm text-gray-700'
            ov.prepend(box)
        }
    }
    await refreshPitchDeckBox(symbol)
}

async function refreshPitchDeckBox(symbol) {
    const box = document.getElementById('pitch-deck-box')
    if (!box || pitchDeckSymbol !== symbol) return
    let s
    try {
        const response = await researchFetch('/pitch-deck/' + encodeURIComponent(symbol))
        if (!response.ok) throw new Error('status ' + response.status)
        s = await response.json()
    } catch (e) {
        pdkSetBox('<span class="text-xs opacity-80">Pitch Deck unavailable</span>')
        return
    }
    if (!document.getElementById('pitch-deck-box') || pitchDeckSymbol !== symbol) return
    const sym = modelEsc(symbol)
    const btn = 'px-3 py-1.5 bg-white text-teal-800 rounded font-semibold hover:bg-teal-50'
    const link = 'underline text-xs opacity-90 hover:opacity-100'
    const dl = s.has_deck ? '<button onclick="downloadPitchDeck(\'' + sym + '\')" class="' + btn + '"><i class="fas fa-file-pdf mr-1"></i>Download PDF</button>' : ''
    const built = s.generated_at ? '<span class="text-xs opacity-80">Built ' + modelEsc(String(s.generated_at).slice(0, 16)) + ' UTC</span>' : ''
    if (s.status === 'requested' || s.status === 'generating') {
        pdkSetBox(dl + '<span class="px-3 py-1.5 bg-teal-800 rounded"><i class="fas fa-spinner fa-spin mr-1"></i>' + (s.has_deck ? 'Rebuilding' : 'Building pitch deck') + ' (2 to 5 minutes)</span>')
        pitchDeckTimer = setTimeout(() => refreshPitchDeckBox(symbol), 15000)
    } else if (s.status === 'failed') {
        pdkSetBox(dl + '<button onclick="requestPitchDeck(\'' + sym + '\')" class="' + btn + '"><i class="fas fa-redo mr-1"></i>' + (s.has_deck ? 'Rebuild' : 'Retry pitch deck') + '</button>'
            + '<span class="text-xs text-red-200" title="' + modelEsc(s.error || '') + '">Last build failed</span>')
    } else if (s.has_deck) {
        pdkSetBox(dl + '<button onclick="requestPitchDeck(\'' + sym + '\')" class="' + link + '" title="Rebuild with the latest research and a fresh price">Regenerate</button>' + built)
    } else {
        pdkSetBox('<button onclick="requestPitchDeck(\'' + sym + '\')" class="' + btn + '"><i class="fas fa-file-pdf mr-1"></i>Pitch Deck</button>')
    }
}

async function requestPitchDeck(symbol) {
    try {
        const response = await researchFetch('/pitch-deck/' + encodeURIComponent(symbol) + '/request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
        if (!response.ok) {
            let msg = 'Could not request the pitch deck.'
            try { msg = (await response.json()).error || msg } catch (e) { /* keep the generic message */ }
            alert(msg)
        }
    } catch (error) {
        alert('Failed to request the pitch deck.')
    }
    if (pitchDeckTimer) { clearTimeout(pitchDeckTimer); pitchDeckTimer = null }
    await refreshPitchDeckBox(symbol)
}

function pdkLoadScript(src) {
    return new Promise((resolve, reject) => {
        const s = document.createElement('script')
        s.src = src
        s.onload = resolve
        s.onerror = () => reject(new Error('Could not load ' + src))
        document.head.appendChild(s)
    })
}

async function pdkLoadPdfMake() {
    if (typeof pdfMake !== 'undefined' && pdfMake.vfs) return
    await pdkLoadScript(PITCH_PDFMAKE_URL)
    await pdkLoadScript(PITCH_FONTS_URL)
}

async function downloadPitchDeck(symbol) {
    const box = document.getElementById('pitch-deck-box')
    const before = box ? box.innerHTML : ''
    pdkSetBox('<span class="px-3 py-1.5 bg-teal-800 rounded"><i class="fas fa-spinner fa-spin mr-1"></i>Preparing PDF...</span>')
    try {
        const response = await researchFetch('/pitch-deck/' + encodeURIComponent(symbol) + '/data')
        if (!response.ok) {
            let msg = 'The pitch deck could not be loaded.'
            try { msg = (await response.json()).error || msg } catch (e) { /* keep the generic message */ }
            throw new Error(msg)
        }
        const data = await response.json()
        await pdkLoadPdfMake()
        const doc = buildPitchDeckDoc(data.deck)
        const day = String((data.deck && data.deck.bundle && data.deck.bundle.price && data.deck.bundle.price.as_of) || data.generated_at || '').slice(0, 10)
        pdfMake.createPdf(doc).download(symbol.toUpperCase() + '_Pitch_Deck' + (day ? '_' + day : '') + '.pdf')
    } catch (e) {
        alert('Pitch deck PDF failed: ' + (e && e.message ? e.message : e))
    }
    if (document.getElementById('pitch-deck-box')) await refreshPitchDeckBox(symbol)
    else if (box) box.innerHTML = before
}

// ---- number and text helpers for the PDF ----
function pdkNum(v) {
    if (v === null || v === undefined || v === '') return null
    const n = Number(v)
    return isFinite(n) ? n : null
}
function pdkMoney(v, d) {
    const n = pdkNum(v)
    if (n === null) return 'n/a'
    const dd = d === undefined ? 2 : d
    return (n < 0 ? '-$' : '$') + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: dd, maximumFractionDigits: dd })
}
function pdkBig(v, d) {
    const n = pdkNum(v)
    if (n === null) return 'n/a'
    const a = Math.abs(n), sign = n < 0 ? '-' : '', dd = d === undefined ? 1 : d
    if (a >= 1e9) return sign + '$' + (a / 1e9).toFixed(dd) + 'B'
    if (a >= 1e6) return sign + '$' + (a / 1e6).toFixed(dd) + 'M'
    return pdkMoney(n, 0)
}
function pdkFrac(v, d) {
    const n = pdkNum(v)
    return n === null ? 'n/a' : (n * 100).toFixed(d === undefined ? 1 : d) + '%'
}
function pdkAuto(v, d) {
    const n = pdkNum(v)
    if (n === null) return 'n/a'
    return (Math.abs(n) <= 1.5 ? n * 100 : n).toFixed(d === undefined ? 1 : d) + '%'
}
var PDK_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
function pdkDate(s, long) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || ''))
    if (!m) return String(s || '')
    const name = PDK_MONTHS[Number(m[2]) - 1] || ''
    return long ? name + ' ' + Number(m[3]) + ', ' + m[1] : name.slice(0, 3) + ' ' + Number(m[3]) + ', ' + m[1]
}
function pdkXml(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
}
function pdkInline(s) {
    const out = []
    String(s).split('**').forEach((p, i) => { if (p) out.push(i % 2 ? { text: p, bold: true } : { text: p }) })
    return out.length ? out : [{ text: '' }]
}
function pdkParas(text) {
    const out = []
    const raw = String(text == null ? '' : text).replace(/\r/g, '').trim()
    if (!raw || /^not covered by the research\.?$/i.test(raw)) return [{ text: 'Not covered by the research.', style: 'muted', margin: [0, 0, 0, 5] }]
    raw.split(/\n\s*\n/).forEach(block => {
        const lines = block.split('\n').map(l => l.trim()).filter(Boolean)
        if (!lines.length) return
        const bullet = /^([-*\u2022]|\d+[.)])\s+/
        if (lines.every(l => bullet.test(l))) out.push({ ul: lines.map(l => ({ text: pdkInline(l.replace(bullet, '')) })), style: 'body', margin: [8, 0, 0, 5] })
        else out.push({ text: pdkInline(lines.join(' ')), style: 'body', margin: [0, 0, 0, 5] })
    })
    return out
}
// A sub-heading always travels with the block that follows it, and a section heading with its first block, so nothing is stranded at the foot of a page.
function pdkGlue(nodes) {
    const out = []
    for (let i = 0; i < nodes.length; i++) {
        const nd = nodes[i]
        if (nd && nd.style === 'h3' && i + 1 < nodes.length) { out.push({ unbreakable: true, stack: [nd, nodes[i + 1]] }); i++ }
        else out.push(nd)
    }
    return out
}
function pdkSection(title, nodes) {
    const glued = pdkGlue(nodes)
    const head = [
        { text: title.toUpperCase(), style: 'h2', margin: [0, 14, 0, 3] },
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 504, y2: 0, lineWidth: 1, lineColor: '#0f766e' }], margin: [0, 0, 0, 6] },
    ]
    return [{ unbreakable: true, stack: head.concat(glued.slice(0, 1)) }].concat(glued.slice(1))
}
function pdkSub(t) {
    return { text: t, style: 'h3', margin: [0, 6, 0, 2], keepWithNext: true }
}
var PDK_LAYOUT = {
    hLineWidth: (i, node) => (i <= 1 || i === node.table.body.length ? 0.8 : 0.3),
    vLineWidth: () => 0,
    hLineColor: (i) => (i <= 1 ? '#0f766e' : '#d4d4d4'),
    paddingTop: () => 3, paddingBottom: () => 3, paddingLeft: () => 4, paddingRight: () => 4,
}
function pdkTable(head, rows, widths, style, left) {
    const al = i => (i === 0 || (left || []).indexOf(i) >= 0 ? 'left' : 'right')
    const cell = (c, i) => {
        const o = c && typeof c === 'object' && !Array.isArray(c) ? c : { text: c === null || c === undefined ? 'n/a' : String(c) }
        return Object.assign({ style: style || 'td', alignment: al(i) }, o)
    }
    const body = [head.map((h, i) => ({ text: h, style: 'th', alignment: al(i) }))].concat(rows.map(r => r.map(cell)))
    return { table: { headerRows: 1, widths: widths, body: body }, layout: PDK_LAYOUT, margin: [0, 2, 0, 8], unbreakable: true }
}
// label / value / note rows for the valuation blocks
function pdkKV(rows) {
    return pdkTable(['', 'Value', 'How it is worked out'], rows.map(r => [{ text: r[0], bold: !!r[3] }, { text: r[1], bold: !!r[3] }, { text: r[2] || '', alignment: 'left', style: 'muted' }]), [170, 78, '*'], undefined, [2])
}

// ---- charts (SVG, drawn into the PDF) ----
var PDK_BLUE = '#257de0', PDK_ORANGE = '#f47230', PDK_INK = '#191919', PDK_GREY = '#666666', PDK_GRID = '#e5e5e5'
function pdkNiceStep(range, n) {
    const raw = range / n, pow = Math.pow(10, Math.floor(Math.log10(raw)))
    for (const m of [1, 2, 2.5, 5, 10]) if (m * pow >= raw) return m * pow
    return 10 * pow
}
function pdkBarSvg(o) {
    const W = o.width || 504, H = o.height || 170, L = 46, R = 14, T = (o.series.length > 1 || o.ref) ? 24 : 12, B = 22
    const vals = [], fmt = o.fmt || (v => String(v))
    o.series.forEach(s => s.values.forEach(v => { if (pdkNum(v) !== null) vals.push(pdkNum(v)) }))
    if (o.ref) vals.push(o.ref.value)
    let max = Math.max.apply(null, vals.concat([0])), min = Math.min.apply(null, vals.concat([0]))
    const step = pdkNiceStep((max - min) || 1, 4)
    max = Math.ceil(max / step - 1e-9) * step
    min = Math.floor(min / step + 1e-9) * step
    const pw = W - L - R, ph = H - T - B
    const y = v => T + ph - ((v - min) / (max - min)) * ph
    let g = ''
    for (let t = min; t <= max + step / 1000; t += step) {
        g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="' + (Math.abs(t) < step / 1000 ? '#a3a3a3' : PDK_GRID) + '" stroke-width="' + (Math.abs(t) < step / 1000 ? 1 : 0.6) + '"/>'
        g += '<text x="' + (L - 5) + '" y="' + (y(t) + 3).toFixed(1) + '" font-size="8" text-anchor="end" fill="' + PDK_GREY + '" font-family="Roboto">' + pdkXml(fmt(t)) + '</text>'
    }
    const n = o.labels.length, gw = pw / n, k = o.series.length
    const bw = Math.max(3, Math.min(16, (gw * 0.7) / k - 2))
    o.labels.forEach((lab, i) => {
        const gx = L + gw * i + gw / 2
        g += '<text x="' + gx.toFixed(1) + '" y="' + (H - 7) + '" font-size="8" text-anchor="middle" fill="' + PDK_GREY + '" font-family="Roboto">' + pdkXml(lab) + '</text>'
        o.series.forEach((s, j) => {
            const v = pdkNum(s.values[i])
            if (v === null) return
            const x = gx - (k * (bw + 2) - 2) / 2 + j * (bw + 2)
            const y0 = y(0), y1 = y(v), top = Math.min(y0, y1), h = Math.max(1, Math.abs(y1 - y0))
            g += '<rect x="' + x.toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="2" fill="' + s.color + '"/>'
            if (i === n - 1) g += '<text x="' + (x + bw / 2).toFixed(1) + '" y="' + (v >= 0 ? top - 3 : top + h + 9).toFixed(1) + '" font-size="8" font-weight="bold" text-anchor="middle" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(fmt(v)) + '</text>'
        })
    })
    if (o.ref) {
        const ry = y(o.ref.value)
        g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + ry.toFixed(1) + '" y2="' + ry.toFixed(1) + '" stroke="' + PDK_INK + '" stroke-width="1.2" stroke-dasharray="5,3"/>'
    }
    let lx = L
    o.series.forEach(s => {
        if (o.series.length < 2) return
        g += '<rect x="' + lx + '" y="5" width="9" height="9" rx="2" fill="' + s.color + '"/><text x="' + (lx + 13) + '" y="13" font-size="8.5" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(s.name) + '</text>'
        lx += 24 + s.name.length * 4.6
    })
    if (o.ref) g += '<line x1="' + lx + '" x2="' + (lx + 16) + '" y1="9.5" y2="9.5" stroke="' + PDK_INK + '" stroke-width="1.2" stroke-dasharray="5,3"/><text x="' + (lx + 20) + '" y="13" font-size="8.5" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(o.ref.label) + '</text>'
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + g + '</svg>'
}

// One decimal for scoresheet scores; whole numbers stay whole for the anti-fragile total.
function pdkScore1(v) {
    const n = pdkNum(v)
    return n === null ? 'n/a' : n.toFixed(1)
}
function pdkScore(v) {
    const n = pdkNum(v)
    return n === null ? 'n/a' : (Number.isInteger(n) ? String(n) : n.toFixed(1))
}
// Actual bars up to and including the base year, then one line per growth case from the base year out. Cases are named at the line ends.
function pdkProjSvg(o) {
    const W = 504, H = 210, L = 46, R = 112, T = 26, B = 22
    const nh = o.hist.length, nf = o.future.length, n = nh + nf, fmt = o.fmt
    const vals = [0]
    o.hist.forEach(h => { if (pdkNum(h.value) !== null) vals.push(h.value) })
    o.lines.forEach(l => l.values.forEach(v => vals.push(v)))
    let max = Math.max.apply(null, vals), min = Math.min.apply(null, vals)
    const step = pdkNiceStep((max - min) || 1, 4)
    max = Math.ceil(max / step - 1e-9) * step
    min = Math.floor(min / step + 1e-9) * step
    const pw = W - L - R, ph = H - T - B, gw = pw / n
    const x = i => L + gw * i + gw / 2
    const y = v => T + ph - ((v - min) / (max - min)) * ph
    let g = ''
    for (let t = min; t <= max + step / 1000; t += step) {
        const zero = Math.abs(t) < step / 1000
        g += '<line x1="' + L + '" x2="' + (L + pw) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="' + (zero ? '#a3a3a3' : PDK_GRID) + '" stroke-width="' + (zero ? 1 : 0.6) + '"/>'
        g += '<text x="' + (L - 5) + '" y="' + (y(t) + 3).toFixed(1) + '" font-size="8" text-anchor="end" fill="' + PDK_GREY + '" font-family="Roboto">' + pdkXml(fmt(t)) + '</text>'
    }
    const bw = Math.max(3, Math.min(16, gw * 0.62))
    o.hist.concat(o.future.map(f => ({ label: f, value: null }))).forEach((h, i) => {
        g += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 7) + '" font-size="7.5" text-anchor="middle" fill="' + PDK_GREY + '" font-family="Roboto">' + pdkXml(h.label) + '</text>'
        if (i < nh && pdkNum(h.value) !== null) {
            const y0 = y(0), y1 = y(h.value), top = Math.min(y0, y1)
            g += '<rect x="' + (x(i) - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + Math.max(1, Math.abs(y1 - y0)).toFixed(1) + '" rx="2" fill="' + PDK_BLUE + '"/>'
        }
    })
    const xb = L + gw * nh
    g += '<line x1="' + xb.toFixed(1) + '" x2="' + xb.toFixed(1) + '" y1="' + (T - 4) + '" y2="' + (T + ph) + '" stroke="#a3a3a3" stroke-width="0.8" stroke-dasharray="3,3"/>'
    g += '<text x="' + (xb + 5).toFixed(1) + '" y="' + (T - 7) + '" font-size="8" fill="' + PDK_GREY + '" font-family="Roboto">Projected</text>'
    g += '<rect x="' + L + '" y="5" width="9" height="9" rx="2" fill="' + PDK_BLUE + '"/><text x="' + (L + 13) + '" y="13" font-size="8.5" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(o.histName) + '</text>'
    const ends = []
    o.lines.forEach(l => {
        let pts = ''
        l.values.forEach((v, k) => { pts += (k ? ' ' : '') + x(nh - 1 + k).toFixed(1) + ',' + y(v).toFixed(1) })
        g += '<polyline points="' + pts + '" fill="none" stroke="' + l.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>'
        o.marks.forEach(k => { g += '<circle cx="' + x(nh - 1 + k).toFixed(1) + '" cy="' + y(l.values[k]).toFixed(1) + '" r="3" fill="' + l.color + '" stroke="#ffffff" stroke-width="1.5"/>' })
        ends.push({ l: l, y: y(l.values[nf]) })
    })
    ends.sort((a, b) => a.y - b.y)
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 11) ends[i].y = ends[i - 1].y + 11
    ends.forEach(e => {
        const lx = x(n - 1) + 9
        g += '<line x1="' + lx.toFixed(1) + '" x2="' + (lx + 8).toFixed(1) + '" y1="' + e.y.toFixed(1) + '" y2="' + e.y.toFixed(1) + '" stroke="' + e.l.color + '" stroke-width="2.5" stroke-linecap="round"/>'
        g += '<text x="' + (lx + 12).toFixed(1) + '" y="' + (e.y + 3).toFixed(1) + '" font-size="8.5" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(e.l.name) + '  <tspan font-weight="bold">' + pdkXml(fmt(e.l.values[nf])) + '</tspan></text>'
    })
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + g + '</svg>'
}

// Peak-to-trough falls of at least `minDrop` (a fraction) in a series of [date, close]; an episode ends when the price gets back above its old peak.
function pdkDrawdowns(series, minDrop) {
    const out = []
    let peak = -1, peakI = 0, cur = null
    series.forEach((pt, i) => {
        const c = pt[1]
        if (c >= peak) {
            if (cur) { cur.recovered = pt[0]; out.push(cur); cur = null }
            peak = c; peakI = i
        } else if (c <= peak * (1 - minDrop)) {
            if (!cur) cur = { peakI: peakI, peak: peak, troughI: i, trough: c }
            else if (c < cur.trough) { cur.trough = c; cur.troughI = i }
        } else if (cur && c < cur.trough) { cur.trough = c; cur.troughI = i }
    })
    if (cur) { cur.recovered = null; out.push(cur) }
    return out.map(e => ({ peakI: e.peakI, troughI: e.troughI, peakDate: series[e.peakI][0], troughDate: series[e.troughI][0], peak: e.peak, trough: e.trough, drop: 1 - e.trough / e.peak, recovered: e.recovered }))
}
// Price history with the buy price, sticker price and Wheel ceiling as lines, and falls of 25% or more shaded.
function pdkPriceSvg(o) {
    const W = 504, H = 230, L = 40, R = 104, T = 14, B = 22
    const s = o.series, n = s.length
    const levels = o.levels.filter(l => pdkNum(l.value) !== null)
    const vals = s.map(p => p[1]).concat(levels.map(l => l.value))
    let max = Math.max.apply(null, vals)
    const step = pdkNiceStep(max, 5)
    max = Math.ceil(max / step - 1e-9) * step
    const pw = W - L - R, ph = H - T - B
    const x = i => L + (pw * i) / (n - 1)
    const y = v => T + ph - (v / max) * ph
    let g = ''
    for (let t = 0; t <= max + step / 1000; t += step) {
        g += '<line x1="' + L + '" x2="' + (L + pw) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="' + (t === 0 ? '#a3a3a3' : PDK_GRID) + '" stroke-width="' + (t === 0 ? 1 : 0.6) + '"/>'
        g += '<text x="' + (L - 5) + '" y="' + (y(t) + 3).toFixed(1) + '" font-size="8" text-anchor="end" fill="' + PDK_GREY + '" font-family="Roboto">$' + t + '</text>'
    }
    let lastLabel = -99
    s.forEach((p, i) => {
        const yr = p[0].slice(0, 4), mo = p[0].slice(5, 7)
        if (mo === '01' && (i === 0 || s[i - 1][0].slice(0, 4) !== yr) && i - lastLabel > 8) {
            lastLabel = i
            g += '<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + (T + ph) + '" y2="' + (T + ph + 3) + '" stroke="#a3a3a3" stroke-width="0.6"/>'
            g += '<text x="' + x(i).toFixed(1) + '" y="' + (H - 7) + '" font-size="7.5" text-anchor="middle" fill="' + PDK_GREY + '" font-family="Roboto">' + yr + '</text>'
        }
    })
    o.drops.forEach(d => {
        g += '<rect x="' + x(d.peakI).toFixed(1) + '" y="' + T + '" width="' + Math.max(2, x(d.troughI) - x(d.peakI)).toFixed(1) + '" height="' + ph + '" fill="#d93025" fill-opacity="0.10"/>'
        g += '<text x="' + ((x(d.peakI) + x(d.troughI)) / 2).toFixed(1) + '" y="' + (T + 9) + '" font-size="7.5" text-anchor="middle" fill="' + PDK_INK + '" font-family="Roboto">-' + Math.round(d.drop * 100) + '%</text>'
    })
    const ends = []
    levels.forEach(l => {
        g += '<line x1="' + L + '" x2="' + (L + pw) + '" y1="' + y(l.value).toFixed(1) + '" y2="' + y(l.value).toFixed(1) + '" stroke="' + l.color + '" stroke-width="1.4"' + (l.dash ? ' stroke-dasharray="5,3"' : '') + '/>'
        ends.push({ l: l, y: y(l.value) })
    })
    let pts = ''
    s.forEach((p, i) => { pts += (i ? ' ' : '') + x(i).toFixed(1) + ',' + y(p[1]).toFixed(1) })
    g += '<polyline points="' + pts + '" fill="none" stroke="' + PDK_BLUE + '" stroke-width="1.6" stroke-linejoin="round"/>'
    const lastP = s[n - 1]
    g += '<circle cx="' + x(n - 1).toFixed(1) + '" cy="' + y(lastP[1]).toFixed(1) + '" r="3" fill="' + PDK_BLUE + '" stroke="#ffffff" stroke-width="1.5"/>'
    ends.push({ l: { name: 'Price now', color: PDK_BLUE, value: lastP[1] }, y: y(lastP[1]) })
    ends.sort((a, b) => a.y - b.y)
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 11) ends[i].y = ends[i - 1].y + 11
    ends.forEach(e => {
        const lx = L + pw + 8
        g += '<line x1="' + lx + '" x2="' + (lx + 8) + '" y1="' + e.y.toFixed(1) + '" y2="' + e.y.toFixed(1) + '" stroke="' + e.l.color + '" stroke-width="2.5" stroke-linecap="round"/>'
        g += '<text x="' + (lx + 12) + '" y="' + (e.y + 3).toFixed(1) + '" font-size="8.5" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(e.l.name) + '  <tspan font-weight="bold">$' + Number(e.l.value).toFixed(2) + '</tspan></text>'
    })
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + g + '</svg>'
}

// Blended buy price against growth rate: the curve, today's price as a line, the three cases as dots, and where the curve meets today's price.
function pdkImpliedSvg(o) {
    const W = 504, H = 210, L = 46, R = 20, T = 16, B = 30
    const pts = o.points
    const gmin = pts[0][0], gmax = pts[pts.length - 1][0]
    let max = Math.max.apply(null, pts.map(p => p[1]).concat([o.price]))
    const step = pdkNiceStep(max, 4)
    max = Math.ceil(max / step - 1e-9) * step
    const pw = W - L - R, ph = H - T - B
    const x = gr => L + ((gr - gmin) / (gmax - gmin)) * pw
    const y = v => T + ph - (v / max) * ph
    let g = ''
    for (let t = 0; t <= max + step / 1000; t += step) {
        g += '<line x1="' + L + '" x2="' + (L + pw) + '" y1="' + y(t).toFixed(1) + '" y2="' + y(t).toFixed(1) + '" stroke="' + (t === 0 ? '#a3a3a3' : PDK_GRID) + '" stroke-width="' + (t === 0 ? 1 : 0.6) + '"/>'
        g += '<text x="' + (L - 5) + '" y="' + (y(t) + 3).toFixed(1) + '" font-size="8" text-anchor="end" fill="' + PDK_GREY + '" font-family="Roboto">$' + t + '</text>'
    }
    for (let gr = Math.ceil(gmin * 20) / 20; gr <= gmax + 1e-9; gr += 0.05) {
        g += '<text x="' + x(gr).toFixed(1) + '" y="' + (H - 16) + '" font-size="8" text-anchor="middle" fill="' + PDK_GREY + '" font-family="Roboto">' + Math.round(gr * 100) + '%</text>'
    }
    g += '<text x="' + (L + pw / 2) + '" y="' + (H - 4) + '" font-size="8" text-anchor="middle" fill="' + PDK_GREY + '" font-family="Roboto">Growth rate used in the valuation</text>'
    g += '<line x1="' + L + '" x2="' + (L + pw) + '" y1="' + y(o.price).toFixed(1) + '" y2="' + y(o.price).toFixed(1) + '" stroke="' + PDK_BLUE + '" stroke-width="1.4" stroke-dasharray="5,3"/>'
    g += '<text x="' + (L + 4) + '" y="' + (y(o.price) - 4).toFixed(1) + '" font-size="8.5" fill="' + PDK_INK + '" font-family="Roboto">Price now <tspan font-weight="bold">$' + o.price.toFixed(2) + '</tspan></text>'
    let line = ''
    pts.forEach((q, i) => { line += (i ? ' ' : '') + x(q[0]).toFixed(1) + ',' + y(q[1]).toFixed(1) })
    g += '<polyline points="' + line + '" fill="none" stroke="' + PDK_INK + '" stroke-width="1.6" stroke-linejoin="round"/>'
    if (o.implied !== null) {
        const xi = x(o.implied)
        g += '<line x1="' + xi.toFixed(1) + '" x2="' + xi.toFixed(1) + '" y1="' + y(o.price).toFixed(1) + '" y2="' + (T + ph) + '" stroke="' + PDK_BLUE + '" stroke-width="1" stroke-dasharray="2,2"/>'
        g += '<circle cx="' + xi.toFixed(1) + '" cy="' + y(o.price).toFixed(1) + '" r="3.5" fill="' + PDK_BLUE + '" stroke="#ffffff" stroke-width="1.5"/>'
        const right = xi < L + pw - 120
        g += '<text x="' + (xi + (right ? 7 : -7)).toFixed(1) + '" y="' + (T + ph - 6) + '" font-size="8.5" text-anchor="' + (right ? 'start' : 'end') + '" fill="' + PDK_INK + '" font-family="Roboto">Market is pricing in <tspan font-weight="bold">' + (o.implied * 100).toFixed(1) + '%</tspan></text>'
    }
    o.cases.forEach(c => {
        g += '<circle cx="' + x(c.g).toFixed(1) + '" cy="' + y(c.v).toFixed(1) + '" r="3.5" fill="' + c.color + '" stroke="#ffffff" stroke-width="1.5"/>'
        g += '<text x="' + (x(c.g) - 6).toFixed(1) + '" y="' + (y(c.v) - 7).toFixed(1) + '" font-size="8" text-anchor="end" fill="' + PDK_INK + '" font-family="Roboto">' + pdkXml(c.name) + '  <tspan font-weight="bold">$' + c.v.toFixed(0) + '</tspan></text>'
    })
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + g + '</svg>'
}


var PDK_TRIM_REASON = 'We trim large growth estimates to stay conservative: extreme growth rates come with high variance, so growth above 20% counts at 20% plus a quarter of the excess.'
var PDK_TRIM_SHORT = 'We trim large growth estimates to stay conservative, because extreme growth rates come with high variance.'
var PDK_BASE_EDGE = 'Our foundational edge is independent research: we do the work ourselves and put in the effort to follow this company closely, rather than relying on consensus views.'

// Where revenue and free cash flow have to get to for each growth case, and what that means for earnings per share.
function pdkProjection(fin, v, scen) {
    const cases = ['Pessimistic', 'Standard', 'Optimistic'].map(l => scen.filter(s => s.label === l)[0]).filter(Boolean)
    const base = fin[0]
    if (!base || cases.length < 2 || !isFinite(Number(base.fiscal_year))) return []
    const fy0 = Number(base.fiscal_year), eps0 = v ? pdkNum(v.eps_used) : null
    const colors = { Pessimistic: PDK_ORANGE, Standard: PDK_INK, Optimistic: '#008a17' }
    const grow = (x0, g, k) => x0 * Math.pow(1 + Number(g), k)
    const bn = x => '$' + (Math.abs(x) >= 10 ? x.toFixed(0) : x.toFixed(1)) + 'B'
    const fut = [1, 2, 3, 4, 5].map(k => String(fy0 + k))
    const kinds = [
        { key: 'revenue', title: 'Revenue', hist: 'Actual revenue', show: true },
        { key: 'fcf', title: 'Free cash flow', hist: 'Actual free cash flow' },
    ].map(kd => {
        const x0 = pdkNum(base[kd.key])
        if (x0 === null) return null
        kd.x0 = x0 / 1e9
        kd.chart = { hist: fin.slice(0, 8).reverse().map(r => ({ label: String(r.fiscal_year), value: pdkNum(r[kd.key]) === null ? null : pdkNum(r[kd.key]) / 1e9 })), histName: kd.hist, future: fut, marks: [3, 5], fmt: bn,
            lines: cases.map(s => ({ name: s.label + ' ' + pdkFrac(s.fgr, 1), color: colors[s.label], values: [0, 1, 2, 3, 4, 5].map(k => grow(kd.x0, s.fgr, k)) })) }
        return kd
    }).filter(Boolean)
    if (!kinds.length) return []
    const head = ['Growth case', 'Growth rate']
    kinds.forEach(kd => head.push(kd.title + ' in 3 years (FY' + (fy0 + 3) + ')', kd.title + ' in 5 years (FY' + (fy0 + 5) + ')'))
    if (eps0 !== null) head.push('EPS in 5 years', 'EPS in 10 years')
    const rows = cases.map(s => {
        const r = [s.label, pdkFrac(s.fgr, 2)]
        kinds.forEach(kd => r.push(pdkBig(grow(kd.x0, s.fgr, 3) * 1e9, 1), pdkBig(grow(kd.x0, s.fgr, 5) * 1e9, 1)))
        if (eps0 !== null) r.push(pdkMoney(grow(eps0, s.fgr, 5)), pdkMoney(grow(eps0, s.fgr, 10)))
        return r
    })
    const out = [pdkSub('What the growth rates require')]
    out.push({ text: 'Starting from FY' + fy0 + ' actuals (' + kinds.map(kd => kd.title.toLowerCase() + ' ' + pdkBig(kd.x0 * 1e9, 2)).join(', ') + (eps0 !== null ? ', EPS ' + pdkMoney(eps0) : '') + '), each line shows where revenue has to be if it grows at that case\'s rate; the table adds free cash flow and EPS. The dots mark years 3 and 5. The valuation only works if earnings and cash flow grow at about these rates. Revenue and free cash flow use the same rates, which assumes margins hold; the share count is assumed unchanged.', style: 'muted', margin: [0, 0, 0, 4] })
    kinds.filter(kd => kd.show).forEach(kd => {
        out.push({ text: kd.title, style: 'h3', margin: [0, 2, 0, 1] }, { svg: pdkProjSvg(kd.chart), width: 504, margin: [0, 0, 0, 4] })
    })
    const nc = head.length, fixed = 58 + 44, per = Math.floor((504 - fixed) / (nc - 2))
    out.push(pdkTable(head, rows, ['*', 44].concat(new Array(nc - 2).fill(per))))
    return [{ unbreakable: true, stack: out }]
}

// The price history chart, the list of falls of 25% or more, and how often the price has been at or below the buy price.
function pdkPriceHistory(ph, v, cur) {
    const series = ((ph && ph.weekly) || []).filter(p => p && p[0] && pdkNum(p[1]) !== null).map(p => [String(p[0]), Number(p[1])])
    if (series.length < 26) return []
    const buy = v ? pdkNum(v.blended_buy_price) : null, sticker = v ? pdkNum(v.blended_sticker) : null, ceil = v ? pdkNum(v.rop_wheel_ceiling) : null
    const drops = pdkDrawdowns(series, 0.25)
    const levels = [
        { name: 'Sticker price', value: sticker, color: PDK_INK, dash: true },
        { name: 'Wheel ceiling', value: ceil, color: PDK_ORANGE },
        { name: 'Buy price', value: buy, color: '#008a17' },
    ]
    const out = [pdkSub('Price history against our prices')]
    out.push({ svg: pdkPriceSvg({ series: series, levels: levels, drops: drops }), width: 504, margin: [0, 0, 0, 2] })
    const first = series[0][0], last = series[series.length - 1][0]
    const atBuy = buy !== null ? series.filter(p => p[1] <= buy).length : null
    let cap = 'Weekly closing prices, ' + pdkDate(first) + ' to ' + pdkDate(last) + (ph.source ? ' (' + ph.source + ')' : '') + '. Shaded bands are falls of 25% or more from a peak to the low.'
    if (atBuy !== null) cap += atBuy ? ' The price closed at or below today\'s buy price in ' + atBuy + ' of ' + series.length + ' weeks.' : ' The price has not closed at or below today\'s buy price in this period.'
    out.push({ text: cap, style: 'muted', margin: [0, 0, 0, 4] })
    const head = [{ unbreakable: true, stack: out.splice(0, out.length) }]
    if (drops.length) {
        const rows = drops.slice().reverse().map(d => [pdkDate(d.peakDate), pdkMoney(d.peak), pdkDate(d.troughDate), pdkMoney(d.trough), { text: '-' + (d.drop * 100).toFixed(0) + '%', bold: true }, d.recovered ? pdkDate(d.recovered) : 'Not yet'])
        head.push(pdkTable(['Peak', 'Peak price', 'Low', 'Low price', 'Fall', 'Back above peak'], rows, ['*', 70, '*', 70, 50, 90]))
    } else head.push({ text: 'The price has not fallen 25% or more from a peak in this period.', style: 'muted', margin: [0, 0, 0, 6] })
    return head
}

// Where today's price sits on the curve of buy price against growth rate, in words and as a chart.
function pdkImplied(curve, v, cur, scen, base) {
    const pts = ((curve && curve.points) || []).filter(q => q && pdkNum(q[0]) !== null && pdkNum(q[1]) !== null && Number(q[1]) > 0).map(q => [Number(q[0]), Number(q[1])]).sort((a, b) => a[0] - b[0])
    if (pts.length < 4 || cur === null || !(cur > 0)) return []
    let implied = null
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i]
        if ((a[1] - cur) * (b[1] - cur) <= 0 && a[1] !== b[1]) { implied = a[0] + (b[0] - a[0]) * (Math.log(cur) - Math.log(a[1])) / (Math.log(b[1]) - Math.log(a[1])); break }
    }
    // keep the chart readable: stop the curve shortly after it passes about twice today's price
    let cut = pts.findIndex(q => q[1] > cur * 2)
    const shown = cut < 0 ? pts : pts.slice(0, Math.max(cut + 1, 4))
    const colors = { Pessimistic: PDK_ORANGE, Standard: PDK_INK, Optimistic: '#008a17' }
    const cases = ['Pessimistic', 'Standard', 'Optimistic'].map(l => scen.filter(s => s.label === l)[0]).filter(s => s && pdkNum(s.fgr) !== null && pdkNum(s.blended_buy_price) !== null && Number(s.fgr) >= shown[0][0] && Number(s.fgr) <= shown[shown.length - 1][0])
        .map(s => ({ name: s.label, g: Number(s.fgr), v: Number(s.blended_buy_price), color: colors[s.label] }))
    const std = scen.filter(s => s.label === 'Standard')[0]
    const out = [pdkSub('What growth is the market pricing in?')]
    let t
    if (implied !== null) {
        t = 'At ' + pdkMoney(cur) + ' the market is pricing in growth of about ' + (implied * 100).toFixed(1) + '% a year'
        if (std && pdkNum(std.fgr) !== null) t += ', against ' + pdkFrac(std.fgr, 2) + ' in our standard case'
        t += '.'
        const rev0 = base ? pdkNum(base.revenue) : null
        if (rev0 !== null && isFinite(Number(base.fiscal_year))) t += ' Growing that fast would take revenue from ' + pdkBig(rev0, 1) + ' in FY' + base.fiscal_year + ' to about ' + pdkBig(rev0 * Math.pow(1 + implied, 5), 1) + ' by FY' + (Number(base.fiscal_year) + 5) + '.'
    } else if (cur > pts[pts.length - 1][1]) t = 'Today\'s price is above the buy price at every growth rate we tested, up to ' + Math.round(pts[pts.length - 1][0] * 100) + '% a year.'
    else t = 'Today\'s price is below the buy price at every growth rate we tested, down to ' + Math.round(pts[0][0] * 100) + '% a year.'
    const blk = [out.pop()]
    blk.push({ text: t, margin: [0, 0, 0, 4] })
    blk.push({ svg: pdkImpliedSvg({ points: shown, price: cur, implied: implied, cases: cases }), width: 504, margin: [0, 0, 0, 2] })
    blk.push({ text: 'The curve is the blended buy price at each growth rate' + (curve.source ? ' (' + curve.source + ')' : '') + '. Growth rates are the ones used in the valuation, after our trim of large estimates. Where the curve meets the price line is the growth the current price needs.', style: 'muted', margin: [0, 0, 0, 6] })
    return [{ unbreakable: true, stack: blk }]
}

// ---- the PDF itself, in the order of the pitch deck template ----
function buildPitchDeckDoc(deck) {
    const nar = deck.narrative || {}, b = deck.bundle || {}, v = b.valuation || null
    const tk = String(deck.ticker || b.ticker || '').toUpperCase()
    const name = b.name || tk
    const px = b.price || {}
    const cur = pdkNum(px.current_price)
    const fin = (b.financials || []).filter(r => r && r.fiscal_year).slice(0, 10)       // newest first, as stored
    const n = (sec, key) => (nar[sec] && nar[sec][key]) || ''
    const priceNote = px.source === 'Yahoo Finance'
        ? 'Yahoo Finance, ' + (px.as_of || '')
        : (cur !== null ? 'saved with the valuation on ' + pdkDate(px.as_of) + '; live quote unavailable' : '')
    const buy = v ? pdkNum(v.blended_buy_price) : null
    const content = []

    // title block, logo top right
    const logo = b.logo && b.logo.png_base64 ? 'data:image/png;base64,' + b.logo.png_base64 : null
    const titleStack = [
        { text: pdkDate(deck.generated_at, true), style: 'muted' },
        { text: name + ' (' + tk + ') Pitch Deck', style: 'title', margin: [0, 4, 0, 4] },
        { text: 'By: Rob Page', style: 'body' },
        { text: [{ text: 'Current Market Price: ', bold: true }, cur !== null ? pdkMoney(cur) : 'n/a', { text: priceNote ? '   (' + priceNote + ')' : '', style: 'muted' }], style: 'body', margin: [0, 2, 0, 0] },
    ]
    content.push({ columns: logo ? [{ width: '*', stack: titleStack }, { width: 76, image: 'logo', fit: [76, 76], alignment: 'right' }] : [{ width: '*', stack: titleStack }], margin: [0, 0, 0, 10] })

    // at a glance
    const q5 = b.quick_five, ss = b.scoresheet, af = b.anti_fragile
    const passTxt = (x) => (x === null || x === undefined ? { text: 'n/a' } : { text: Number(x) ? 'Pass' : 'Fail', color: Number(x) ? '#008a17' : '#ec4647', bold: true })
    content.push(pdkTable(['Price now', 'Buy price', 'Sticker price', 'Wheel ceiling', 'Quick-5', 'Scoresheet', 'Anti-fragile'], [[
        { text: pdkMoney(cur), bold: true }, pdkMoney(buy), pdkMoney(v && v.blended_sticker), pdkMoney(v && v.rop_wheel_ceiling),
        passTxt(q5 ? q5.overall_pass : null),
        ss ? (String(ss.grade || '') + (ss.total_pct !== undefined && ss.total_pct !== null ? '  ' + pdkAuto(ss.total_pct, 0) : '')).trim() || 'n/a' : 'n/a',
        af && af.total_score !== undefined && af.total_score !== null ? pdkScore(af.total_score) : 'n/a',
    ]], ['*', '*', '*', '*', 50, '*', 60]))
    if (cur !== null && buy) {
        const over = (cur / buy - 1) * 100
        const ceil = v ? pdkNum(v.rop_wheel_ceiling) : null
        const status = cur <= buy
            ? { text: 'ON SALE: the price is at or below the blended buy price of ' + pdkMoney(buy) + '.', color: '#008a17', bold: true }
            : { text: 'Not yet at the buy price: the stock trades ' + over.toFixed(0) + '% above the blended buy price of ' + pdkMoney(buy) + '; it would have to fall to that price.' + (ceil !== null && cur <= ceil ? ' It is below the Wheel ceiling of ' + pdkMoney(ceil) + '.' : ''), color: '#9a3412', bold: true }
        content.push(Object.assign({ style: 'body', margin: [0, 0, 0, 4] }, status))
    }
    const chk = b.valuation_check
    if (!v) content.push({ text: 'Valuation figures are unavailable for this deck' + (b.valuation_error ? ' (' + b.valuation_error + ')' : '') + '.', style: 'muted' })
    else if (chk && chk.matches_saved === false) content.push({ text: 'The valuation figures were recomputed from the stored inputs and differ from the saved valuation by ' + chk.delta_pct + '% (saved buy price ' + pdkMoney(chk.saved_blended_buy) + ', ' + pdkDate(chk.saved_valuation_date) + '). Re-run the valuation to bring the website in line.', style: 'muted' })

    // CONCLUSION
    const scen = v && Array.isArray(v.scenarios) ? v.scenarios : []
    const conc = pdkParas(n('conclusion', 'state'))
        .concat([pdkSub('Valuation assumptions')]).concat(pdkParas(n('conclusion', 'valuation_assumptions')))
    if (scen.length) {
        const rows = scen.map(s => {
            const bp = pdkNum(s.blended_buy_price)
            return [String(s.label || '') + (s.label === 'Untrimmed' ? ' (our estimate, not trimmed)' : ''), pdkFrac(s.fgr, 2), pdkMoney(s.dfe_buy_price), { text: pdkMoney(bp), bold: true }, cur !== null && bp ? ((cur / bp - 1) * 100).toFixed(0) + '% above' : 'n/a']
        })
        conc.push(pdkTable(['Growth case', 'Growth rate (FGR)', 'DFE buy price', 'Blended buy price', 'Price now vs buy price'], rows, ['*', 80, 80, 90, 100]))
        if (v.fgr_trimmed) conc.push({ text: PDK_TRIM_REASON + ' Our untrimmed estimate is shown for reference.', style: 'muted', margin: [0, 0, 0, 6] })
    }
    conc.push(pdkSub('The opportunity')); conc.push.apply(conc, pdkParas(n('conclusion', 'opportunity')))
    conc.push.apply(conc, pdkPriceHistory(b.price_history, v, cur))
    content.push.apply(content, pdkSection('Overview', conc))

    // WHY INTERESTING
    const why = [pdkSub('Guru Investors')].concat(pdkParas(n('why_interesting', 'gurus')))
    const gurus = (b.guru_holdings || []).slice(0, 8)
    if (gurus.length) why.push(pdkTable(['Guru', '% of portfolio', 'Implied buy price', 'Versus price now', 'Latest activity', 'Filed'], gurus.map(g => {
        const ip = pdkNum(g.implied_price)
        return [g.guru_name || '', pdkAuto(g.pct_of_portfolio, 1), pdkMoney(ip), cur !== null && ip !== null ? (ip > cur ? 'Underwater by ' + ((1 - cur / ip) * 100).toFixed(0) + '%' : 'In profit ' + ((cur / ip - 1) * 100).toFixed(0) + '%') : 'n/a', { text: g.activity || '', alignment: 'left' }, pdkDate(g.filing_date)]
    }), ['*', 62, 66, 84, 70, 62], undefined, [4]))
    const edgeRaw = String(n('why_interesting', 'edge') || '').trim()
    const noEdge = !edgeRaw || /^not covered by the research\.?$/i.test(edgeRaw)
    why.push(pdkSub('Where the analysis has an edge')); why.push.apply(why, pdkParas(noEdge ? PDK_BASE_EDGE : edgeRaw))
    content.push.apply(content, pdkSection('Why this company is interesting', why))

    // SIMPLE AND PREDICTABLE
    content.push.apply(content, pdkSection('Simple and predictable', [pdkSub('How it makes money')].concat(pdkParas(n('simple_predictable', 'how_it_makes_money')), [pdkSub('The industry')], pdkParas(n('simple_predictable', 'industry')), [pdkSub('The cycle')], pdkParas(n('simple_predictable', 'cycle')))))

    // DOMINANT MARKET POSITION
    const dom = pdkParas(n('dominant_position', 'summary'))
    const comps = (nar.dominant_position && nar.dominant_position.competitors) || []
    if (comps.length) dom.push(pdkTable(['Competitor', 'How it compares'], comps.map(c => [c.name, { text: c.comparison, alignment: 'left' }]), [110, '*'], undefined, [1]))
    content.push.apply(content, pdkSection('Dominant market position', dom))

    content.push.apply(content, pdkSection('Large barrier to entry', [pdkSub('Moats')].concat(pdkParas(n('barrier_to_entry', 'moats')), [pdkSub('Intrinsic strengths')], pdkParas(n('barrier_to_entry', 'intrinsic')))))
    content.push.apply(content, pdkSection('Management is talented and has integrity', [pdkSub('Track record')].concat(pdkParas(n('management', 'track_record')), [pdkSub('Integrity')], pdkParas(n('management', 'integrity')), [pdkSub('Ownership')], pdkParas(n('management', 'ownership')))))

    // HIGH ROIC
    const roic = pdkParas(n('returns_on_capital', 'trend'))
    if (fin.length) {
        const chron = fin.slice().reverse()
        roic.push({ unbreakable: true, stack: [pdkSub('Return on invested capital, by fiscal year'), { svg: pdkBarSvg({ labels: chron.map(r => String(r.fiscal_year)), series: [{ name: 'ROIC', values: chron.map(r => (pdkNum(r.roic) === null ? null : pdkNum(r.roic) * 100)), color: PDK_BLUE }], ref: { value: 10, label: '10% minimum' }, fmt: x => Math.round(x) + '%', height: 160 }), width: 504, margin: [0, 0, 0, 4] }] })
        roic.push({ unbreakable: true, stack: [pdkSub('Revenue and free cash flow, by fiscal year'), { svg: pdkBarSvg({ labels: chron.map(r => String(r.fiscal_year)), series: [{ name: 'Revenue', values: chron.map(r => (pdkNum(r.revenue) === null ? null : pdkNum(r.revenue) / 1e9)), color: PDK_BLUE }, { name: 'Free cash flow', values: chron.map(r => (pdkNum(r.fcf) === null ? null : pdkNum(r.fcf) / 1e9)), color: PDK_ORANGE }], fmt: x => '$' + (Math.abs(x) >= 10 ? x.toFixed(0) : x.toFixed(1)) + 'B', height: 170 }), width: 504, margin: [0, 0, 0, 4] }] })
        const yr = [{ text: '', style: 'th' }].concat(fin.map(r => String(r.fiscal_year)))
        const row = (label, f) => [label].concat(fin.map(f))
        roic.push(pdkTable(yr.map(y => (typeof y === 'string' ? y : '')), [
            row('ROIC', r => pdkFrac(r.roic, 0)), row('Operating margin', r => pdkFrac(r.operating_margin, 0)), row('FCF margin', r => pdkFrac(r.fcf_margin, 0)),
            row('Revenue', r => pdkBig(r.revenue)), row('Net income', r => pdkBig(r.net_income)), row('Free cash flow', r => pdkBig(r.fcf)),
        ], [66].concat(fin.map(() => '*')), 'tdsmall'))
        roic.push({ text: 'ROE and ROA are not part of the stored research data; ROIC, margins and cash flow are shown instead. Most recent year first.', style: 'muted' })
    }
    content.push.apply(content, pdkSection('High ROIC and returns on capital', roic))

    // BALANCE SHEET
    const bs = pdkParas(n('balance_sheet', 'strength'))
    if (fin.length) {
        const f6 = fin.slice(0, 6)
        bs.push(pdkTable([''].concat(f6.map(r => String(r.fiscal_year))), [
            ['Total debt'].concat(f6.map(r => pdkBig(r.total_debt))), ['Cash'].concat(f6.map(r => pdkBig(r.cash))),
            ['Net cash (cash less debt)'].concat(f6.map(r => (pdkNum(r.cash) === null || pdkNum(r.total_debt) === null ? 'n/a' : pdkBig(pdkNum(r.cash) - pdkNum(r.total_debt))))),
            ['Debt as years of FCF'].concat(f6.map(r => (pdkNum(r.total_debt) === null || !(pdkNum(r.fcf) > 0) ? 'n/a' : (pdkNum(r.total_debt) / pdkNum(r.fcf)).toFixed(1)))),
        ], [120].concat(f6.map(() => '*'))))
    }
    content.push.apply(content, pdkSection('Strong balance sheet', bs))

    content.push.apply(content, pdkSection('Event analysis', pdkParas(n('event_analysis', 'event'))))
    content.push.apply(content, pdkSection('Exposure to PEST risk', [pdkSub('Political')].concat(pdkParas(n('pest', 'political')), [pdkSub('Economic')], pdkParas(n('pest', 'economic')), [pdkSub('Social')], pdkParas(n('pest', 'social')), [pdkSub('Technological')], pdkParas(n('pest', 'technological')))))

    // VALUATION
    const val = [pdkSub('Historical growth')].concat(pdkParas(n('valuation', 'historical_growth')), [pdkSub('Future growth estimate')], pdkParas(n('valuation', 'future_growth')), (v ? pdkProjection(fin, v, scen) : []), (v ? pdkImplied(b.valuation_curve, v, cur, scen, fin[0]) : []), [pdkSub('Buy prices')], pdkParas(n('valuation', 'buy_prices')))
    if (v) {
        const fgrNote = v.fgr_trimmed ? 'Our estimate is ' + pdkFrac(v.fgr_raw, 2) + '; trimmed to ' + pdkFrac(v.fgr_used, 2) + ' to stay conservative, because extreme growth rates carry high variance' : 'Future growth rate used'
        val.push(pdkSub('Margin of safety valuation'))
        val.push(pdkKV([
            ['Price now', pdkMoney(cur), px.as_of ? 'As of ' + px.as_of : ''],
            ['EPS (FY' + v.fiscal_year + ', diluted)', pdkMoney(v.eps_used), 'Reported earnings per share'],
            ['Future growth rate (FGR)', pdkFrac(v.fgr_used, 2), fgrNote],
            ['Future EPS in 10 years', pdkMoney(v.future_eps), 'EPS grown at the FGR for 10 years'],
            ['Future P/E', pdkNum(v.future_pe) === null ? 'n/a' : Number(v.future_pe).toFixed(1), 'FGR times 2, or the highest historic P/E if lower'],
            ['Future value', pdkMoney(v.future_value), 'Future EPS times future P/E'],
            ['Sticker price', pdkMoney(v.dfe_sticker), 'Future value discounted 10 years at 15%', true],
            ['Buy price (50% margin of safety)', pdkMoney(v.dfe_buy_price), 'Half the sticker price', true],
        ]))
        val.push(pdkSub('Payback time valuation'))
        val.push(pdkKV([
            ['Free cash flow per share', pdkMoney(v.fcf_per_share), 'EPS times the average FCF ratio of ' + (pdkNum(v.avg_fcf_ratio) === null ? 'n/a' : Number(v.avg_fcf_ratio).toFixed(2))],
            ['Future growth rate (FGR)', pdkFrac(v.fgr_used, 2), 'Same rate as above'],
            ['Price that pays back in 8 years', pdkMoney(v.pbt_price), 'Eight years of FCF per share, growing at the FGR, added up', true],
            ['Sticker equivalent', pdkMoney(v.pbt_sticker), 'Twice the payback price'],
        ]))
        const t = v.ten_cap_inputs || {}
        val.push(pdkSub('Ten cap valuation (owner earnings)'))
        val.push(pdkKV([
            ['Operating cash flow (FY' + (t.fiscal_year || v.fiscal_year) + ')', pdkBig(t.operating_cash_flow, 2), 'From the cash flow statement'],
            ['Less: maintenance capex', pdkBig(t.maintenance_capex, 2), pdkNum(t.maintenance_pct) === null ? '' : pdkFrac(t.maintenance_pct, 0) + ' of total capex' + (t.maintenance_source === 'default' ? ' (default: the 10-K gives no split)' : '')],
            ['Plus: taxes', pdkBig(t.taxes, 2), 'Income tax provision'],
            ['Owner earnings', pdkBig(t.owner_earnings, 2), 'Operating cash flow, less maintenance capex, plus taxes', true],
            ['Shares outstanding', pdkNum(t.shares_outstanding) === null ? 'n/a' : (Number(t.shares_outstanding) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + 'M', 'Diluted weighted average'],
            ['Owner earnings per share', pdkMoney(t.owner_earnings_per_share), ''],
            ['Ten cap buy price', pdkMoney(v.ten_cap_value), 'Owner earnings per share times 10 (a 10% return)', true],
            ['Sticker equivalent', pdkMoney(v.ten_cap_sticker), 'Twice the ten cap price'],
        ]))
        val.push(pdkSub('Blended result'))
        const w = v.weights || {}
        val.push(pdkKV([
            ['Method weights', 'DFE ' + pdkFrac(w.dfe, 0), 'Owner earnings ' + pdkFrac(w.owner_earnings, 0) + ', payback time ' + pdkFrac(w.payback_time, 0) + ' (' + (v.classification || '') + ')'],
            ['Blended sticker price', pdkMoney(v.blended_sticker), '', true],
            ['Blended buy price', pdkMoney(v.blended_buy_price), '', true],
            ['Wheel ceiling', pdkMoney(v.rop_wheel_ceiling), '80% of the sticker price'],
        ]))
        const tr = v.tranches ? Object.keys(v.tranches) : []
        if (tr.length) val.push(pdkTable(tr, [tr.map(k => pdkMoney(v.tranches[k]))], tr.map(() => '*'), 'tdsmall'))
        if (Array.isArray(v.warnings) && v.warnings.length) {
            val.push(pdkSub('Notes from the valuation tool'))
            val.push({ ul: v.warnings.map(x => (/^FGR TRIMMED/i.test(String(x)) ? 'Growth rate trimmed: our estimate of ' + pdkFrac(v.fgr_raw, 2) + ' is above 20%, so ' + pdkFrac(v.fgr_used, 2) + ' is used (20% plus 25% of the excess). ' + PDK_TRIM_SHORT : String(x))), style: 'small', margin: [8, 0, 0, 6] })
        }
    }
    content.push.apply(content, pdkSection('Valuation', val))

    // APPENDIX
    const app = []
    if (q5) {
        const lbl = [['understand_easily', 'Easy to understand', null], ['low_debt', 'Debt repayable from free cash flow', q5.debt_fcf_years === null || q5.debt_fcf_years === undefined ? '' : Number(q5.debt_fcf_years).toFixed(1) + ' years of FCF'],
            ['roic_10pct', 'ROIC above 10%', q5.roic_avg === null || q5.roic_avg === undefined ? '' : 'average ' + pdkAuto(q5.roic_avg, 0)], ['fcf_50pct', 'Free cash flow at least half of earnings', q5.fcf_pct_earnings === null || q5.fcf_pct_earnings === undefined ? '' : pdkAuto(q5.fcf_pct_earnings, 0) + ' of earnings'],
            ['understand_destroyers', 'Can name what would destroy it', null]]
        app.push(pdkSub('Quick-5 checks'))
        app.push(pdkTable(['Test', 'Result', 'Measured'], lbl.map(r => [r[1], passTxt(q5[r[0]]), { text: r[2] || '', alignment: 'left' }]).concat([[{ text: 'Overall', bold: true }, Object.assign(passTxt(q5.overall_pass), {}), '']]), ['*', 60, 150], undefined, [2]))
    }
    if (ss) {
        const parts = [['understanding_score', 'Understanding'], ['moat_score', 'Moat'], ['management_score', 'Management'], ['options_liquidity_score', 'Options liquidity']].filter(p => ss[p[0]] !== undefined && ss[p[0]] !== null)
        app.push(pdkSub('Scoresheet'))
        app.push(pdkTable(parts.map(p => p[1]).concat(['Total', 'Grade', 'Fit']), [parts.map(p => pdkScore1(ss[p[0]])).concat([ss.total_pct === undefined || ss.total_pct === null ? 'n/a' : pdkAuto(ss.total_pct, 0), String(ss.grade || 'n/a'), String(ss.fit_rating || 'n/a')])], parts.map(() => '*').concat(['*', '*', '*'])))
    }
    const peers = (b.peer_comparisons || []).slice(0, 8)
    if (peers.length) {
        app.push(pdkSub('Peer comparison'))
        app.push(pdkTable(['Peer', 'Year', 'Revenue', 'Operating margin', 'Avg ROIC (5 yr)', 'Net debt / FCF (3 yr)'], peers.map(p => [p.peer_ticker || '', String(p.fiscal_year || ''), pdkBig(p.revenue), pdkAuto(p.operating_margin, 0), pdkAuto(p.avg_roic_5yr, 0), pdkNum(p.net_debt_to_fcf_3yr) === null ? 'n/a' : Number(p.net_debt_to_fcf_3yr).toFixed(1)]), ['*', 40, 70, 80, 80, 90]))
    }
    const gaps = (Array.isArray(nar.gaps) ? nar.gaps : []).filter(g => !(noEdge && g === 'why_interesting.edge'))
    app.push(pdkSub('Not covered by the research'))
    app.push({ text: gaps.length ? gaps.join(', ') : 'Every section of this deck is supported by the research notes.', style: 'body', margin: [0, 0, 0, 5] })
    const notes = (deck.notes_used || []).map(x => x.doc_type + (x.filing_date ? ' ' + x.filing_date : '') + (x.truncated ? ' (excerpt)' : ''))
    app.push(pdkSub('How this deck was made'))
    app.push({ text: 'The written sections were drafted by ' + (Object.keys(deck.models || {}).join(', ') || 'the research AI') + ' from these research notes only: ' + (notes.join('; ') || 'n/a') + '. The numbers are computed from SEC filings and the valuation tool, not by the AI. This is research, not investment advice.', style: 'small' })
    content.push.apply(content, pdkSection('Appendix', app))

    const doc = {
        pageSize: 'LETTER', pageMargins: [54, 54, 54, 60], content: content,
        footer: (page, pages) => ({ columns: [{ text: name + ' Pitch Deck  |  ' + pdkDate(deck.generated_at), style: 'muted', margin: [54, 0, 0, 0] }, { text: page + ' / ' + pages, style: 'muted', alignment: 'right', margin: [0, 0, 54, 0] }] }),
        defaultStyle: { font: 'Roboto', fontSize: 10, color: PDK_INK, lineHeight: 1.2 },
        styles: {
            title: { fontSize: 20, bold: true, color: '#0f766e' }, h2: { fontSize: 12, bold: true, color: '#0f766e' }, h3: { fontSize: 10.5, bold: true },
            body: { fontSize: 10 }, small: { fontSize: 8.5, color: PDK_GREY }, muted: { fontSize: 8.5, color: PDK_GREY, italics: false },
            th: { fontSize: 8.5, bold: true, color: PDK_GREY }, td: { fontSize: 9 }, tdsmall: { fontSize: 8 },
        },
    }
    if (logo) doc.images = { logo: logo }
    return doc
}

function renderOverviewTab(data) {
    const container = document.getElementById('research-overview-tab')
    const { company, quick_five, valuation, scoresheet, anti_fragile } = data
    
    let html = '<div class="space-y-6"><div id="research-model-note" hidden></div>'
    setTimeout(() => loadResearchModelNote(company && company.symbol), 0)
    setTimeout(() => mountPitchDeckButton(company && company.symbol), 0)
    
    // Quick-Five Section
    if (quick_five) {
        const statusBadge = quick_five.status === 'disqualified'
            ? '<span class="px-3 py-1 bg-amber-100 text-amber-800 rounded-full text-sm font-semibold">Disqualified</span>'
            : '<span class="px-3 py-1 bg-green-100 text-green-800 rounded-full text-sm font-semibold">Active</span>'
        
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center gap-3">
                    <i class="fas fa-check-circle text-teal-600"></i>
                    Quick-Five Assessment
                    ${statusBadge}
                </h3>
                
                ${quick_five.disqualification_reason ? `
                    <div class="mb-4 p-4 bg-amber-50 border border-amber-200 rounded-lg">
                        <p class="text-sm font-semibold text-amber-900 mb-1">Disqualification Reason:</p>
                        <p class="text-sm text-amber-800">${quick_five.disqualification_reason}</p>
                    </div>
                ` : ''}
                
                <div class="grid grid-cols-2 md:grid-cols-3 gap-4 mb-4">
                    <div class="bg-gray-50 p-3 rounded">
                        <div class="text-xs text-gray-600 mb-1">Debt/FCF Years</div>
                        <div class="text-lg font-semibold">${quick_five.debt_fcf_years !== null ? quick_five.debt_fcf_years.toFixed(2) : 'N/A'}</div>
                        <div class="text-xs ${quick_five.debt_fcf_status === 'pass' ? 'text-green-600' : 'text-red-600'}">${quick_five.debt_fcf_status || 'N/A'}</div>
                    </div>
                    <div class="bg-gray-50 p-3 rounded">
                        <div class="text-xs text-gray-600 mb-1">ROIC Avg</div>
                        <div class="text-lg font-semibold">${quick_five.roic_avg !== null ? (quick_five.roic_avg * 100).toFixed(1) + '%' : 'N/A'}</div>
                        <div class="text-xs text-gray-500">Slope: ${quick_five.roic_slope !== null ? quick_five.roic_slope.toFixed(4) : 'N/A'}</div>
                    </div>
                    <div class="bg-gray-50 p-3 rounded">
                        <div class="text-xs text-gray-600 mb-1">FCF % of Earnings</div>
                        <div class="text-lg font-semibold">${quick_five.fcf_pct_earnings !== null ? (quick_five.fcf_pct_earnings * 100).toFixed(1) + '%' : 'N/A'}</div>
                    </div>
                </div>
                
                ${quick_five.understand_easily_notes ? `
                    <div class="mb-3">
                        <p class="text-sm font-semibold text-gray-700 mb-1">Understand Easily:</p>
                        <p class="text-sm text-gray-600">${quick_five.understand_easily_notes}</p>
                    </div>
                ` : ''}
                
                ${quick_five.understand_destroyers_notes ? `
                    <div>
                        <p class="text-sm font-semibold text-gray-700 mb-1">Potential Destroyers:</p>
                        <p class="text-sm text-gray-600">${quick_five.understand_destroyers_notes}</p>
                    </div>
                ` : ''}
            </div>
        `
    }
    
    // Valuation Section
    if (valuation) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-dollar-sign text-teal-600 mr-2"></i>
                    Valuation
                </h3>
                
                <div class="grid grid-cols-2 md:grid-cols-4 gap-4 mb-4">
                    <div class="bg-teal-50 p-4 rounded-lg">
                        <div class="text-xs text-gray-600 mb-1">Buy Price</div>
                        <div class="text-2xl font-bold text-teal-700">$${valuation.blended_buy_price.toFixed(2)}</div>
                    </div>
                    <div class="bg-blue-50 p-4 rounded-lg">
                        <div class="text-xs text-gray-600 mb-1">Sticker Price</div>
                        <div class="text-2xl font-bold text-blue-700">$${valuation.blended_sticker.toFixed(2)}</div>
                    </div>
                    <div class="bg-purple-50 p-4 rounded-lg">
                        <div class="text-xs text-gray-600 mb-1">Wheel Ceiling</div>
                        <div class="text-2xl font-bold text-purple-700">$${valuation.rop_wheel_ceiling.toFixed(2)}</div>
                    </div>
                    <div class="bg-gray-50 p-4 rounded-lg">
                        <div class="text-xs text-gray-600 mb-1">Growth Class</div>
                        <div class="text-lg font-semibold text-gray-700">${valuation.growth_classification}</div>
                        <div class="text-xs text-gray-500">FGR: ${(valuation.fgr_used * 100).toFixed(1)}%</div>
                    </div>
                </div>
                
                ${valuation.notes ? `
                    <div class="text-xs text-gray-600 bg-gray-50 p-3 rounded">
                        <p class="font-semibold mb-1">Notes:</p>
                        <p>${valuation.notes.substring(0, 300)}${valuation.notes.length > 300 ? '...' : ''}</p>
                    </div>
                ` : ''}
            </div>
        `
    }
    
    // Scoresheet Section
    if (scoresheet) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-star text-teal-600 mr-2"></i>
                    Research Score
                </h3>
                
                <div class="flex items-center gap-6 mb-4">
                    <div class="text-center">
                        <div class="text-5xl font-bold text-teal-600">${scoresheet.total_pct.toFixed(1)}%</div>
                        <div class="text-sm text-gray-600 mt-1">Overall Score</div>
                    </div>
                    <div class="flex-1">
                        <div class="text-lg font-semibold text-gray-700 mb-2">Grade: ${scoresheetGrade(scoresheet)}</div>
                        <div class="w-full bg-gray-200 rounded-full h-4">
                            <div class="bg-teal-600 h-4 rounded-full" style="width: ${scoresheet.total_pct}%"></div>
                        </div>
                    </div>
                </div>
                
                ${scoresheet.understanding_score || scoresheet.moat_score || scoresheet.management_score ? `
                    <div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                                                ${scoresheet.understanding_score ? `
                            <div class="bg-gray-50 p-3 rounded">
                                <div class="text-xs text-gray-600">Understanding <span class="text-gray-400">(35%)</span></div>
                                <div class="text-lg font-semibold">${scoresheet.understanding_score.toFixed(2)}</div>
                            </div>
                        ` : ''}
                        ${scoresheet.moat_score ? `
                            <div class="bg-gray-50 p-3 rounded">
                                <div class="text-xs text-gray-600">Moat <span class="text-gray-400">(25%)</span></div>
                                <div class="text-lg font-semibold">${scoresheet.moat_score.toFixed(2)}</div>
                            </div>
                        ` : ''}
                        ${scoresheet.management_score ? `
                            <div class="bg-gray-50 p-3 rounded">
                                <div class="text-xs text-gray-600">Management <span class="text-gray-400">(25%)</span></div>
                                <div class="text-lg font-semibold">${scoresheet.management_score.toFixed(2)}</div>
                            </div>
                        ` : ''}
                        ${scoresheet.options_liquidity_score ? `
                            <div class="bg-gray-50 p-3 rounded">
                                <div class="text-xs text-gray-600">Options Liquidity <span class="text-gray-400">(15%)</span></div>
                                <div class="text-lg font-semibold">${scoresheet.options_liquidity_score.toFixed(2)}</div>
                            </div>
                        ` : ''}
                    </div>
                ` : ''}
            </div>
        `
    }
    
    // Anti-Fragile Section
    if (anti_fragile) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-shield-alt text-teal-600 mr-2"></i>
                    Anti-Fragile Score
                </h3>
                
                <div class="flex items-center gap-6 mb-4">
                    <div class="text-center">
                        <div class="text-5xl font-bold text-teal-600">${anti_fragile.total_score}</div>
                        <div class="text-sm text-gray-600 mt-1">out of 32</div>
                    </div>
                    <div class="flex-1">
                        <div class="w-full bg-gray-200 rounded-full h-4">
                            <div class="bg-teal-600 h-4 rounded-full" style="width: ${(anti_fragile.total_score / 32 * 100).toFixed(0)}%"></div>
                        </div>
                    </div>
                </div>
                
                <div class="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                    ${anti_fragile.roic_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">ROIC</div>
                            <div class="font-semibold">${anti_fragile.roic_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.fgr_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">FGR</div>
                            <div class="font-semibold">${anti_fragile.fgr_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.net_debt_fcf_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">Debt/FCF</div>
                            <div class="font-semibold">${anti_fragile.net_debt_fcf_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.inflation_resilience_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">Inflation</div>
                            <div class="font-semibold">${anti_fragile.inflation_resilience_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.recession_resilience_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">Recession</div>
                            <div class="font-semibold">${anti_fragile.recession_resilience_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.purchase_frequency_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">Purchase Freq</div>
                            <div class="font-semibold">${anti_fragile.purchase_frequency_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.discretionary_essential_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">Essential</div>
                            <div class="font-semibold">${anti_fragile.discretionary_essential_score}/4</div>
                        </div>
                    ` : ''}
                    ${anti_fragile.geopolitical_risk_score !== null ? `
                        <div class="bg-gray-50 p-2 rounded">
                            <div class="text-xs text-gray-600">Geopolitical</div>
                            <div class="font-semibold">${anti_fragile.geopolitical_risk_score}/4</div>
                        </div>
                    ` : ''}
                </div>
            </div>
        `
    }
    
    // If no sections available
    if (!quick_five && !valuation && !scoresheet && !anti_fragile) {
        html += `
            <div class="text-center py-12 text-gray-600">
                <i class="fas fa-info-circle text-4xl mb-4"></i>
                <p>No research data available for this company yet.</p>
            </div>
        `
    }
    
    html += '</div>'
    container.innerHTML = html
}

// ============================================================================
// Analysis Tab - Inversions, Events, Guru Holdings, Peer Comparisons  
// ============================================================================
function renderAnalysisTab(data) {
    const container = document.getElementById('research-analysis-tab')
    const { inversions, events, guru_holdings, peer_comparisons, quick_five } = data
    
    let html = '<div class="space-y-6">'
    
    // Check if disqualified at Quick-Five stage
    if (quick_five && quick_five.status === 'disqualified') {
        html += `
            <div class="bg-amber-50 border border-amber-200 rounded-lg p-8">
                <div class="text-center">
                    <i class="fas fa-ban text-amber-600 text-4xl mb-4"></i>
                    <h3 class="text-xl font-bold text-amber-800 mb-2">Further Research Unavailable</h3>
                    <p class="text-amber-700">This company was disqualified during the Quick-Five screening phase. In-depth analysis is not performed for companies that fail the initial screening gates.</p>
                </div>
            </div>
        `
        html += '</div>'
        container.innerHTML = html
        return
    }
    
    // Inversions Section
    if (inversions && inversions.length > 0) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-balance-scale text-teal-600 mr-2"></i>
                    Inversions (${inversions.length})
                </h3>
                <div class="space-y-4">
        `
        
        inversions.forEach((inv, index) => {
            html += `
                <div class="border-l-4 border-teal-600 pl-4 py-2">
                    <div class="flex items-center gap-2 mb-2">
                        <span class="px-2 py-1 bg-teal-100 text-teal-800 text-xs font-semibold rounded">${inv.category}</span>
                    </div>
                    
                    <div class="mb-3">
                        <p class="text-sm font-semibold text-green-700 mb-1">
                            <i class="fas fa-arrow-up mr-1"></i> Reason to Own:
                        </p>
                        <p class="text-sm text-gray-700">${inv.reason_to_own}</p>
                    </div>
                    
                    <div class="mb-3">
                        <p class="text-sm font-semibold text-red-700 mb-1">
                            <i class="fas fa-arrow-down mr-1"></i> Bear Case:
                        </p>
                        <p class="text-sm text-gray-700">${inv.bear_case}</p>
                    </div>
                    
                    <div class="bg-blue-50 p-3 rounded">
                        <p class="text-sm font-semibold text-blue-900 mb-1">
                            <i class="fas fa-shield-alt mr-1"></i> Rebuttal:
                        </p>
                        <p class="text-sm text-blue-800">${inv.rebuttal}</p>
                    </div>
                </div>
            `
        })
        
        html += `
                </div>
            </div>
        `
    }
    
    // Events Section
    if (events && events.length > 0) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-calendar-alt text-teal-600 mr-2"></i>
                    Significant Events (${events.length})
                </h3>
                <div class="space-y-4">
        `
        
        events.forEach(event => {
            const statusBadge = event.status === 'Live' 
                ? '<span class="px-2 py-1 bg-green-100 text-green-800 text-xs font-semibold rounded">Live</span>'
                : '<span class="px-2 py-1 bg-gray-100 text-gray-800 text-xs font-semibold rounded">Resolved</span>'
            
            const priceImpact = event.price_impact_pct !== null
                ? `<span class="text-sm ${event.price_impact_pct < 0 ? 'text-red-600' : 'text-green-600'} font-semibold">
                     ${event.price_impact_pct > 0 ? '+' : ''}${event.price_impact_pct.toFixed(1)}%
                   </span>`
                : ''
            
            html += `
                <div class="border border-gray-200 rounded p-4">
                    <div class="flex items-center justify-between mb-2">
                        ${statusBadge}
                        ${priceImpact}
                    </div>
                    
                    <p class="text-sm text-gray-700 mb-3">${event.description}</p>
                    
                    ${event.management_acknowledged ? `
                        <div class="bg-teal-50 p-3 rounded mb-2">
                            <p class="text-xs font-semibold text-teal-900 mb-1">Management Response:</p>
                            <p class="text-xs text-teal-800">${event.management_response || 'N/A'}</p>
                        </div>
                    ` : ''}
                    
                    ${event.agent_recoverable_assessment ? `
                        <div class="bg-gray-50 p-3 rounded">
                            <p class="text-xs font-semibold text-gray-700 mb-1">Recovery Assessment:</p>
                            <p class="text-xs text-gray-600">${event.agent_recoverable_assessment}</p>
                        </div>
                    ` : ''}
                </div>
            `
        })
        
        html += `
                </div>
            </div>
        `
    }
    
    // Guru Holdings Section
    if (guru_holdings && guru_holdings.length > 0) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-users text-teal-600 mr-2"></i>
                    Notable Investor Holdings (${guru_holdings.length})
                </h3>
                <div class="overflow-x-auto">
                    <table class="min-w-full text-sm">
                        <thead class="bg-gray-100">
                            <tr>
                                <th class="px-3 py-2 text-left">Investor</th>
                                <th class="px-3 py-2 text-right">Shares</th>
                                <th class="px-3 py-2 text-right">Value</th>
                                <th class="px-3 py-2 text-right">% Portfolio</th>
                                <th class="px-3 py-2 text-center">Activity</th>
                            </tr>
                        </thead>
                        <tbody>
        `
        
        guru_holdings.slice(0, 10).forEach(holding => {
            const activityClass = holding.activity === 'ADDED' ? 'text-green-600' 
                                : holding.activity === 'REDUCED' ? 'text-red-600'
                                : 'text-blue-600'
            
            html += `
                <tr class="border-b border-gray-200 hover:bg-gray-50">
                    <td class="px-3 py-2 font-medium">${holding.guru_name}</td>
                    <td class="px-3 py-2 text-right">${holding.shares.toLocaleString()}</td>
                    <td class="px-3 py-2 text-right">$${(holding.value / 1e6).toFixed(1)}M</td>
                    <td class="px-3 py-2 text-right">${holding.pct_of_portfolio ? holding.pct_of_portfolio.toFixed(2) + '%' : '-'}</td>
                    <td class="px-3 py-2 text-center">
                        <span class="${activityClass} font-semibold text-xs">${holding.activity}</span>
                    </td>
                </tr>
            `
        })
        
        html += `
                        </tbody>
                    </table>
                </div>
                ${guru_holdings.length > 10 ? `<p class="text-xs text-gray-500 mt-2 text-center">Showing 10 of ${guru_holdings.length} holdings</p>` : ''}
            </div>
        `
    }
    
    // Peer Comparisons Section
    if (peer_comparisons && peer_comparisons.length > 0) {
        html += `
            <div class="bg-white border border-gray-200 rounded-lg p-6">
                <h3 class="text-xl font-bold text-gray-800 mb-4">
                    <i class="fas fa-chart-bar text-teal-600 mr-2"></i>
                    Peer Comparisons (${peer_comparisons.length})
                </h3>
                <div class="overflow-x-auto">
                    <table class="min-w-full text-sm">
                        <thead class="bg-gray-100">
                            <tr>
                                <th class="px-3 py-2 text-left">Peer</th>
                                <th class="px-3 py-2 text-right">Revenue</th>
                                <th class="px-3 py-2 text-right">Op. Income</th>
                                <th class="px-3 py-2 text-right">ROIC (5yr)</th>
                                <th class="px-3 py-2 text-right">Debt/FCF</th>
                            </tr>
                        </thead>
                        <tbody>
        `
        
        peer_comparisons.forEach(peer => {
            html += `
                <tr class="border-b border-gray-200 hover:bg-gray-50">
                    <td class="px-3 py-2 font-medium">${peer.peer_ticker || 'N/A'}</td>
                    <td class="px-3 py-2 text-right">${peer.revenue ? '$' + (peer.revenue / 1e9).toFixed(1) + 'B' : '-'}</td>
                    <td class="px-3 py-2 text-right">${peer.operating_income ? '$' + (peer.operating_income / 1e9).toFixed(1) + 'B' : '-'}</td>
                    <td class="px-3 py-2 text-right">${(peer.avg_roic_5yr !== null && peer.avg_roic_5yr !== undefined) ? (peer.avg_roic_5yr * 100).toFixed(1) + '%' : '-'}</td>
                    <td class="px-3 py-2 text-right">${(peer.net_debt_to_fcf_3yr !== null && peer.net_debt_to_fcf_3yr !== undefined) ? peer.net_debt_to_fcf_3yr.toFixed(1) + 'y' : '-'}</td>
                </tr>
            `
        })
        
        html += `
                        </tbody>
                    </table>
                </div>
            </div>
        `
    }
    
    // If no sections available
    if ((!inversions || inversions.length === 0) && 
        (!events || events.length === 0) && 
        (!guru_holdings || guru_holdings.length === 0) && 
        (!peer_comparisons || peer_comparisons.length === 0)) {
        html += `
            <div class="text-center py-12 text-gray-600">
                <i class="fas fa-info-circle text-4xl mb-4"></i>
                <p>No analysis data available for this company yet.</p>
            </div>
        `
    }
    
    html += '</div>'
    container.innerHTML = html
}

// ============================================================================
// Research Notes Tab - Notes list with lazy-loading detail
// ============================================================================
function renderNotesTab(data) {
    const container = document.getElementById('research-notes-tab')
    const { research_notes, quick_five } = data

    // Check if disqualified at Quick-Five stage
    if (quick_five && quick_five.status === 'disqualified') {
        container.innerHTML = `
            <div class="bg-amber-50 border border-amber-200 rounded-lg p-8">
                <div class="text-center">
                    <i class="fas fa-ban text-amber-600 text-4xl mb-4"></i>
                    <h3 class="text-xl font-bold text-amber-800 mb-2">Further Research Unavailable</h3>
                    <p class="text-amber-700">This company was disqualified during the Quick-Five screening phase. Detailed research notes are not created for companies that fail the initial screening gates.</p>
                </div>
            </div>
        `
        return
    }

    if (!research_notes || research_notes.length === 0) {
        container.innerHTML = `
            <div class="text-center py-12 text-gray-600">
                <i class="fas fa-file-alt text-4xl mb-4"></i>
                <p>No research notes available for this company yet.</p>
            </div>
        `
        return
    }

    const symbol = data.company.symbol
    const counts = {}
    research_notes.forEach(n => { const t = n.tab || 'filings'; counts[t] = (counts[t] || 0) + 1 })
    if (_notesTicker !== symbol) { _notesTicker = symbol; notesActiveTab = null }
    if (!notesActiveTab || !counts[notesActiveTab]) {
        const first = NOTES_TABS.find(t => counts[t[0]])
        notesActiveTab = first ? first[0] : 'filings'
    }

    let html = '<div class="flex flex-wrap items-center justify-between gap-2 mb-4 border-b border-gray-200">'
    html += '<div class="flex flex-wrap">'
    NOTES_TABS.forEach(([key, label]) => {
        const n = counts[key] || 0
        const active = key === notesActiveTab
        const cls = active
            ? 'border-teal-600 text-teal-700 bg-white'
            : (n ? 'border-transparent text-gray-600 hover:text-teal-600' : 'border-transparent text-gray-300')
        html += `<button class="px-3 py-2 text-sm font-semibold border-b-2 ${cls}" onclick="switchNotesTab('${key}')">${label} <span class="text-xs font-normal">(${n})</span></button>`
    })
    html += '</div>'
    html += `<button class="text-xs text-gray-500 hover:text-red-600 px-2 py-1" title="Preview and delete notes older than the retention rules" onclick="pruneNotes('${_nEsc(symbol)}')"><i class="fas fa-broom mr-1"></i>Prune old notes</button>`
    html += '</div>'

    const rows = research_notes
        .filter(n => (n.tab || 'filings') === notesActiveTab)
        .sort((a, b) => String(b.sort_date || '').localeCompare(String(a.sort_date || '')) || b.id - a.id)

    if (rows.length === 0) {
        html += '<p class="text-center py-8 text-gray-500">Nothing in this tab yet.</p>'
    } else {
        html += '<div class="space-y-3">'
        rows.forEach(note => {
            const noteId = `note-${note.id}`
            const nonIso = note.filing_date && !/^\d{4}-\d{2}-\d{2}/.test(note.filing_date)
            const dateLabel = _nEsc(note.sort_date || note.filing_date || 'N/A') + (nonIso ? ` <span class="text-gray-400">(${_nEsc(note.filing_date)})</span>` : '')
            html += `
            <div class="border border-gray-200 rounded-lg overflow-hidden">
                <div class="bg-gray-50 p-4 cursor-pointer hover:bg-gray-100 transition"
                     onclick="toggleNoteDetail('${noteId}', '${_nEsc(symbol)}', ${note.id})">
                    <div class="flex items-start justify-between">
                        <div class="flex-1">
                            <div class="flex items-center gap-3 mb-2">
                                <span class="px-3 py-1 bg-teal-100 text-teal-800 rounded text-sm font-semibold">${_nEsc(note.doc_type || 'Research Note')}</span>
                                <span class="text-sm text-gray-600"><i class="fas fa-calendar-alt mr-1"></i>${dateLabel}</span>
                            </div>
                            <p class="text-sm text-gray-700 line-clamp-2">${_nEsc(note.abstract || 'Click to view full research note...')}</p>
                        </div>
                        <i class="fas fa-chevron-down text-gray-400 ml-3 mt-2 transition-transform note-chevron" id="${noteId}-chevron"></i>
                    </div>
                </div>
                <div id="${noteId}" class="hidden border-t border-gray-200">
                    <div class="p-6 bg-white">
                        <div class="text-center py-8 text-gray-500">
                            <i class="fas fa-spinner fa-spin text-2xl mb-2"></i>
                            <p>Loading note content...</p>
                        </div>
                    </div>
                </div>
            </div>`
        })
        html += '</div>'
    }
    container.innerHTML = html
}

const NOTES_TABS = [['quick5', 'Quick 5'], ['deep', 'Deep Checklist'], ['inversions', 'Inversions'], ['events', 'Events'],
    ['valuation', 'Valuation'], ['scoresheet', 'Scoresheet'], ['antifragile', 'Anti-Fragile'], ['calls', 'Earnings Calls'], ['filings', 'Filings']]
let notesActiveTab = null
let _notesTicker = null

function _nEsc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
}

function switchNotesTab(key) {
    notesActiveTab = key
    renderNotesTab(currentResearchData)
}

async function pruneNotes(ticker) {
    try {
        const url = `${RESEARCH_API_BASE}/api/research/${ticker}/notes/prune`
        const preview = (await api.post(url, { dry_run: true })).data
        if (!preview.count) { alert('Nothing to prune: this company is within the retention limits.'); return }
        const lines = preview.notes.slice(0, 15).map(n => `${n.doc_type}  ${n.filing_date || ''}`).join('\n')
        const more = preview.count > 15 ? `\n...and ${preview.count - 15} more` : ''
        if (!confirm(`Permanently delete ${preview.count} old note(s)?\n\n${lines}${more}`)) return
        await api.post(url, { dry_run: false })
        const gone = new Set(preview.notes.map(n => n.id))
        currentResearchData.research_notes = currentResearchData.research_notes.filter(x => !gone.has(x.id))
        renderNotesTab(currentResearchData)
    } catch (e) {
        console.error('Prune failed:', e)
        alert(e.response && e.response.status === 401 ? 'Please log in again to prune notes.' : 'Prune failed.')
    }
}
// Toggle note detail expansion and lazy-load content
async function toggleNoteDetail(noteId, ticker, noteIdNum) {
    const detailContainer = document.getElementById(noteId)
    const chevron = document.getElementById(`${noteId}-chevron`)
    
    // If already open, close it
    if (!detailContainer.classList.contains('hidden')) {
        detailContainer.classList.add('hidden')
        chevron.classList.remove('rotate-180')
        return
    }
    
    // Open the detail container
    detailContainer.classList.remove('hidden')
    chevron.classList.add('rotate-180')
    
    // Check if content is already loaded
    if (detailContainer.dataset.loaded === 'true') {
        return
    }
    
    // Lazy-load the full note content
    try {
        const response = await axios.get(`${RESEARCH_API_BASE}/api/research/${ticker}/notes/${noteIdNum}`)
        const note = response.data.note
        
        if (!note || !note.content) {
            detailContainer.innerHTML = `
                <div class="p-6 bg-white">
                    <div class="text-center py-8 text-gray-500">
                        <i class="fas fa-exclamation-circle text-2xl mb-2"></i>
                        <p>Note content not available</p>
                    </div>
                </div>
            `
            return
        }
        
        // Render markdown content with DOMPurify sanitization
        const rawHtml = marked.parse(note.content)
        const cleanHtml = DOMPurify.sanitize(rawHtml)
        
        detailContainer.innerHTML = `
            <div class="p-6 bg-white prose prose-sm max-w-none">
                ${cleanHtml}
            </div>
        `
        
        // Mark as loaded
        detailContainer.dataset.loaded = 'true'
        
    } catch (error) {
        console.error('Error loading note detail:', error)
        detailContainer.innerHTML = `
            <div class="p-6 bg-white">
                <div class="text-center py-8 text-red-500">
                    <i class="fas fa-exclamation-triangle text-2xl mb-2"></i>
                    <p>Failed to load note content</p>
                </div>
            </div>
        `
    }
}

// ============================================================================
// Update Research Modal
// ============================================================================

function openUpdateResearchModal(ticker) {
    const modal = document.createElement('div')
    modal.className = 'fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center p-4 z-50'
    modal.innerHTML = `
        <div class="bg-white rounded-lg p-6 max-w-md w-full">
            <div class="flex justify-between items-center mb-4">
                <h3 class="text-xl font-bold text-gray-800">Update Research</h3>
                <button onclick="this.closest('.fixed').remove()" class="text-gray-500 hover:text-gray-700">
                    <i class="fas fa-times text-xl"></i>
                </button>
            </div>
            
            <div class="mb-4">
                <p class="text-sm text-gray-600 mb-4">Select the type of research update for <strong>${ticker}</strong>:</p>
                
                <div class="space-y-3">
                    <label class="flex items-start gap-3 p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer">
                        <input type="radio" name="update_type" value="quarterly" class="mt-1" onchange="handleUpdateTypeChange()">
                        <div>
                            <div class="font-semibold text-gray-800">Quarterly Earnings Update</div>
                            <div class="text-sm text-gray-600">Review latest quarterly earnings report</div>
                        </div>
                    </label>
                    
                    <label class="flex items-start gap-3 p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer">
                        <input type="radio" name="update_type" value="annual" class="mt-1" onchange="handleUpdateTypeChange()">
                        <div>
                            <div class="font-semibold text-gray-800">Annual Update</div>
                            <div class="text-sm text-gray-600">Full annual review of all research data</div>
                        </div>
                    </label>
                    
                    <label class="flex items-start gap-3 p-3 border border-gray-200 rounded-lg hover:bg-gray-50 cursor-pointer">
                        <input type="radio" name="update_type" value="info" class="mt-1" onchange="handleUpdateTypeChange()">
                        <div>
                            <div class="font-semibold text-gray-800">Data/Information Update</div>
                            <div class="text-sm text-gray-600">Specific information has changed</div>
                        </div>
                    </label>
                </div>
                
                <div id="info-notes-container" class="hidden mt-4">
                    <label class="block text-gray-700 mb-2 font-semibold">What needs to be considered?</label>
                    <textarea 
                        id="user-notes" 
                        rows="4" 
                        class="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:border-teal-600"
                        placeholder="Describe what needs to be considered for this research run..."
                    ></textarea>
                </div>
            </div>
            
            <div class="flex gap-3">
                <button 
                    onclick="this.closest('.fixed').remove()" 
                    class="flex-1 px-4 py-2 border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-50"
                >
                    Cancel
                </button>
                <button 
                    id="submit-update-btn"
                    onclick="submitResearchUpdate('${ticker}')" 
                    disabled
                    class="flex-1 px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                    Request Update
                </button>
            </div>
        </div>
    `
    
    document.body.appendChild(modal)
}

function handleUpdateTypeChange() {
    const selectedType = document.querySelector('input[name="update_type"]:checked')?.value
    const notesContainer = document.getElementById('info-notes-container')
    const submitBtn = document.getElementById('submit-update-btn')
    const userNotes = document.getElementById('user-notes')
    
    if (selectedType === 'info') {
        notesContainer.classList.remove('hidden')
        // Enable submit only if notes are non-empty
        const checkNotes = () => {
            submitBtn.disabled = !userNotes.value.trim()
        }
        userNotes.addEventListener('input', checkNotes)
        checkNotes() // Initial check
    } else {
        notesContainer.classList.add('hidden')
        // Enable submit for quarterly/annual
        submitBtn.disabled = !selectedType
    }
}

async function submitResearchUpdate(ticker) {
    const selectedType = document.querySelector('input[name="update_type"]:checked')?.value
    const userNotes = document.getElementById('user-notes')?.value.trim()
    const submitBtn = document.getElementById('submit-update-btn')
    
    if (!selectedType) return
    if (selectedType === 'info' && !userNotes) return
    
    // Build request body
    const body = { update_type: selectedType }
    if (selectedType === 'info') {
        body.user_notes = userNotes
    }
    
    // Close modal immediately (don't wait for response)
    document.querySelector('.fixed.inset-0.bg-black.bg-opacity-50:last-of-type').remove()
    
    // Show notification immediately
    showNotification('Update requested — this will be processed in the background', 'info')
    
    // Submit request in background (fire-and-forget)
    axios.post(
        `${RESEARCH_API_BASE}/api/research/update/${ticker}`,
        body
    ).catch(error => {
        // Log errors silently - request already acknowledged to user
        console.error('Background research update error:', error)
        const errorMsg = error.response?.data?.error || 'Research update may have failed'
        showNotification(errorMsg, 'error')
    })
}

// ============================================================================
// Perform Research (Direct Annual Update - No Modal)
// ============================================================================

async function performResearch(ticker) {
    const btn = document.getElementById('perform-research-btn')
    const btnText = btn.querySelector('.btn-text')
    const btnLoading = btn.querySelector('.btn-loading')
    
    // Show loading state briefly
    btn.disabled = true
    btnText.classList.add('hidden')
    btnLoading.classList.remove('hidden')
    
    // Show notification immediately
    showNotification('Research requested — this will be processed in the background', 'info')
    
    // Re-enable button after brief delay (visual feedback)
    setTimeout(() => {
        btn.disabled = false
        btnText.classList.remove('hidden')
        btnLoading.classList.add('hidden')
    }, 500)
    
    // Submit request in background (fire-and-forget)
    axios.post(
        `${RESEARCH_API_BASE}/api/research/update/${ticker}`,
        { update_type: 'annual' }
    ).catch(error => {
        // Log errors silently - request already acknowledged to user
        console.error('Background research request error:', error)
        const errorMsg = error.response?.data?.error || 'Research request may have failed'
        showNotification(errorMsg, 'error')
    })
}

// Remove old rendering functions (Income, Balance, CashFlow)
function renderResearchIncomeTab(data) {}
console.log('[RESEARCH] Research modal functions loaded')

// =============================================================================
// MONTHLY INCOME REPORT
// =============================================================================

// Initialize Monthly Income report - populate dropdowns and load current month
async function initializeMonthlyIncome() {
    try {
        const now = new Date()
        const currentYear = now.getFullYear()
        const currentMonth = now.getMonth() + 1 // 1-12
        
        // Populate year dropdown (current year and 2 years back)
        const yearSelect = document.getElementById('monthly-income-year')
        yearSelect.innerHTML = ''
        for (let year = currentYear; year >= currentYear - 2; year--) {
            const option = document.createElement('option')
            option.value = year
            option.textContent = year
            if (year === currentYear) option.selected = true
            yearSelect.appendChild(option)
        }
        
        // Populate month dropdown
        const monthSelect = document.getElementById('monthly-income-month')
        monthSelect.innerHTML = ''
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
                          'July', 'August', 'September', 'October', 'November', 'December']
        for (let m = 1; m <= 12; m++) {
            const option = document.createElement('option')
            option.value = m
            option.textContent = monthNames[m - 1]
            if (m === currentMonth) option.selected = true
            monthSelect.appendChild(option)
        }
        
        // Populate account tabs
        await populateMonthlyIncomeAccountTabs()
        
        // Load current month data
        await loadMonthlyIncome()
        
    } catch (error) {
        console.error('Error initializing monthly income report:', error)
        showNotification('Failed to initialize monthly income report', 'error')
    }
}

// Populate account filter tabs
async function populateMonthlyIncomeAccountTabs() {
    try {
        console.log('Loading monthly income account tabs...')
        // Get user's accounts
        const response = await api.get('/api/accounts')
        console.log('Accounts API response:', response.data)
        const accounts = response.data.accounts || response.data
        console.log('Accounts array:', accounts)
        
        const tabsContainer = document.getElementById('monthly-income-account-tabs')
        console.log('Tabs container found:', !!tabsContainer)
        let html = `
            <!-- ALL tab -->
            <button onclick="selectMonthlyIncomeAccount(null)" 
                    data-account-id="all"
                    class="monthly-income-account-tab px-4 py-2 font-semibold text-gray-600 hover:text-brand-teal border-b-2 border-transparent transition-colors">
                ALL
            </button>
        `
        
        // Add tab for each account
        accounts.forEach(account => {
            html += `
                <button onclick="selectMonthlyIncomeAccount(${account.id})"
                        data-account-id="${account.id}"
                        class="monthly-income-account-tab px-4 py-2 font-semibold text-gray-600 hover:text-brand-teal border-b-2 border-transparent transition-colors whitespace-nowrap">
                    ${account.account_name}
                </button>
            `
        })
        
        tabsContainer.innerHTML = html
        
        // Set ALL as active by default
        selectMonthlyIncomeAccount(null)
        
    } catch (error) {
        console.error('Error loading accounts for monthly income tabs:', error)
    }
}

// Select account tab
function selectMonthlyIncomeAccount(accountId) {
    // Update active tab styling
    document.querySelectorAll('.monthly-income-account-tab').forEach(tab => {
        tab.classList.remove('text-brand-teal', 'border-brand-teal')
        tab.classList.add('text-gray-600', 'border-transparent')
    })
    
    const selector = accountId ? `[data-account-id="${accountId}"]` : '[data-account-id="all"]'
    const activeTab = document.querySelector(`.monthly-income-account-tab${selector}`)
    if (activeTab) {
        activeTab.classList.remove('text-gray-600', 'border-transparent')
        activeTab.classList.add('text-brand-teal', 'border-brand-teal')
    }
    
    // Store selected account ID
    window.selectedMonthlyIncomeAccountId = accountId
    
    // Reload data
    loadMonthlyIncome()
}

// Load monthly income data for selected month/year
async function loadMonthlyIncome() {
    try {
        const year = document.getElementById('monthly-income-year').value
        const month = document.getElementById('monthly-income-month').value
        
        if (!year || !month) {
            document.getElementById('monthly-income-content').innerHTML = `
                <p class="text-center text-gray-500 py-8">Select a month to view income details</p>
            `
            return
        }
        
        // Show loading state
        document.getElementById('monthly-income-content').innerHTML = `
            <div class="flex justify-center items-center py-12">
                <i class="fas fa-spinner fa-spin text-4xl text-brand-teal"></i>
            </div>
        `
        
        // Build URL with account filter if selected
        const accountId = window.selectedMonthlyIncomeAccountId
        let url = `/api/reports/monthly-income?year=${year}&month=${month}`
        if (accountId) {
            url += `&account_id=${accountId}`
        }
        
        // Fetch data from API
        const response = await api.get(url)
        const data = response.data
        
        // Render the report
        renderMonthlyIncomeReport(data)
        
    } catch (error) {
        console.error('Error loading monthly income:', error)
        document.getElementById('monthly-income-content').innerHTML = `
            <div class="text-center text-red-600 py-8">
                <i class="fas fa-exclamation-triangle text-4xl mb-4"></i>
                <p>Failed to load monthly income data</p>
            </div>
        `
        showNotification('Failed to load monthly income data', 'error')
    }
}

// A switched-off area (Profile > Menu Settings) is left out of the report
function menuAreaOff(key) {
    return typeof MenuSettings !== 'undefined' && MenuSettings.isHidden(key)
}

// Render the complete monthly income report
function renderMonthlyIncomeReport(data) {
    const monthNames = ['January', 'February', 'March', 'April', 'May', 'June',
                      'July', 'August', 'September', 'October', 'November', 'December']
    const monthName = monthNames[data.month - 1]
    
    let html = `
        <div class="space-y-8">
            <!-- Header -->
            <div class="bg-gradient-to-r from-teal-50 to-blue-50 p-6 rounded-lg border border-teal-200">
                <h4 class="text-xl font-bold text-gray-800 mb-2">
                    <i class="fas fa-calendar-alt mr-2 text-teal-600"></i>
                    ${monthName} ${data.year} Income Summary
                </h4>
                <p class="text-sm text-gray-600">Period: ${data.startDate} to ${data.endDate}</p>
            </div>
    `
    
    // Calculate grand totals
    let grandTotal = 0
    
    // STOCK INVESTMENTS SECTION
    if (!(menuAreaOff('stocks') && menuAreaOff('options'))) html += renderStockInvestmentsSection(data.stockInvestments)
    grandTotal += calculateStockInvestmentsTotal(data.stockInvestments)
    
    // OPTION TRADES SECTION
    if (!(menuAreaOff('options') && menuAreaOff('daily-trade'))) html += renderOptionTradesSection(data.optionTrades)
    grandTotal += calculateOptionTradesTotal(data.optionTrades)
    
    // GRAND TOTAL
    html += `
            <!-- Grand Total -->
            <div class="bg-gradient-to-r from-green-50 to-emerald-50 p-6 rounded-lg border-2 border-green-300">
                <div class="flex justify-between items-center">
                    <h4 class="text-2xl font-bold text-gray-800">
                        <i class="fas fa-trophy mr-2 text-yellow-500"></i>
                        Total Income for ${monthName} ${data.year}
                    </h4>
                    <div class="text-3xl font-bold ${grandTotal >= 0 ? 'text-green-600' : 'text-red-600'}">
                        ${formatCurrency(grandTotal)}
                    </div>
                </div>
            </div>
        </div>
    `
    
    document.getElementById('monthly-income-content').innerHTML = html
}

// Render Stock Investments section
function renderStockInvestmentsSection(stockInvestments) {
    let html = `
        <div class="bg-white rounded-lg shadow-md overflow-hidden">
            <div class="bg-gradient-to-r from-teal-600 to-teal-700 px-6 py-4">
                <h4 class="text-xl font-bold text-white">
                    <i class="fas fa-chart-line mr-2"></i>Stock Investments
                </h4>
            </div>
            <div class="p-6 space-y-6">
    `
    
    // Dividend ETFs
    html += renderStrategySubsection('Dividend ETFs', '💰', 'green', stockInvestments.dividendETFs)
    
    // Stockpiling
    html += renderStrategySubsection('Stockpiling', '📦', 'blue', stockInvestments.stockpiling)
    
    // Wheel
    html += renderStrategySubsection('Wheel Strategy', '🎯', 'purple', stockInvestments.wheel)
    
    // Stock Investments Total
    const stockTotal = calculateStockInvestmentsTotal(stockInvestments)
    html += `
                <div class="border-t-2 border-gray-300 pt-4 mt-6">
                    <div class="flex justify-between items-center">
                        <h5 class="text-lg font-bold text-gray-800">Stock Investments Total</h5>
                        <div class="text-2xl font-bold ${stockTotal >= 0 ? 'text-green-600' : 'text-red-600'}">
                            ${formatCurrency(stockTotal)}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `
    
    return html
}

// Render a single strategy subsection (for stocks)
function renderStrategySubsection(title, icon, color, strategyData) {
    const { closedPL, coveredCalls, dividends } = strategyData
    
    // Calculate strategy total
    const closedTotal = closedPL.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    const callsTotal = coveredCalls.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    const divsTotal = dividends.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    const strategyTotal = closedTotal + callsTotal + divsTotal
    
    if (strategyTotal === 0) {
        return `
            <div class="mb-6">
                <h5 class="text-lg font-semibold text-gray-700 mb-2">
                    <span class="text-2xl mr-2">${icon}</span>${title}
                </h5>
                <p class="text-sm text-gray-500 ml-10">No income this month</p>
            </div>
        `
    }
    
    let html = `
        <div class="mb-6">
            <div class="flex justify-between items-center mb-3">
                <h5 class="text-lg font-semibold text-gray-700">
                    <span class="text-2xl mr-2">${icon}</span>${title}
                </h5>
                <div class="text-lg font-bold ${strategyTotal >= 0 ? 'text-green-600' : 'text-red-600'}">
                    ${formatCurrency(strategyTotal)}
                </div>
            </div>
            <div class="ml-10 space-y-4">
    `
    
    // Closed P/L
    if (closedPL.results && closedPL.results.length > 0) {
        html += `
                <div>
                    <h6 class="text-sm font-semibold text-gray-600 mb-2">Closed Positions</h6>
                    <div class="overflow-x-auto">
                        <table class="min-w-full text-sm">
                            <thead class="bg-gray-50">
                                <tr>
                                    <th class="px-3 py-2 text-left font-medium text-gray-700">Ticker</th>
                                    <th class="px-3 py-2 text-right font-medium text-gray-700">P/L</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-200">
        `
        closedPL.results.forEach(item => {
            const pl = parseFloat(item.profit_loss || 0)
            html += `
                                <tr>
                                    <td class="px-3 py-2 text-left font-medium">${item.ticker}</td>
                                    <td class="px-3 py-2 text-right font-semibold ${pl >= 0 ? 'text-green-600' : 'text-red-600'}">
                                        ${formatCurrency(pl)}
                                    </td>
                                </tr>
            `
        })
        html += `
                                <tr class="bg-gray-50 font-bold">
                                    <td class="px-3 py-2 text-left">Subtotal</td>
                                    <td class="px-3 py-2 text-right ${closedTotal >= 0 ? 'text-green-600' : 'text-red-600'}">
                                        ${formatCurrency(closedTotal)}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
        `
    }
    
    // Covered Calls
    if (coveredCalls.results && coveredCalls.results.length > 0) {
        html += `
                <div>
                    <h6 class="text-sm font-semibold text-gray-600 mb-2">Covered Calls</h6>
                    <div class="overflow-x-auto">
                        <table class="min-w-full text-sm">
                            <thead class="bg-gray-50">
                                <tr>
                                    <th class="px-3 py-2 text-left font-medium text-gray-700">Ticker</th>
                                    <th class="px-3 py-2 text-right font-medium text-gray-700">Premium</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-200">
        `
        coveredCalls.results.forEach(item => {
            const amount = parseFloat(item.amount || 0)
            html += `
                                <tr>
                                    <td class="px-3 py-2 text-left font-medium">${item.ticker}</td>
                                    <td class="px-3 py-2 text-right font-semibold ${amount >= 0 ? 'text-green-600' : 'text-red-600'}">
                                        ${formatCurrency(amount)}
                                    </td>
                                </tr>
            `
        })
        html += `
                                <tr class="bg-gray-50 font-bold">
                                    <td class="px-3 py-2 text-left">Subtotal</td>
                                    <td class="px-3 py-2 text-right ${callsTotal >= 0 ? 'text-green-600' : 'text-red-600'}">
                                        ${formatCurrency(callsTotal)}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
        `
    }
    
    // Dividends
    if (dividends.results && dividends.results.length > 0) {
        html += `
                <div>
                    <h6 class="text-sm font-semibold text-gray-600 mb-2">Dividends</h6>
                    <div class="overflow-x-auto">
                        <table class="min-w-full text-sm">
                            <thead class="bg-gray-50">
                                <tr>
                                    <th class="px-3 py-2 text-left font-medium text-gray-700">Ticker</th>
                                    <th class="px-3 py-2 text-right font-medium text-gray-700">Amount</th>
                                </tr>
                            </thead>
                            <tbody class="divide-y divide-gray-200">
        `
        dividends.results.forEach(item => {
            const amount = parseFloat(item.amount || 0)
            html += `
                                <tr>
                                    <td class="px-3 py-2 text-left font-medium">${item.ticker}</td>
                                    <td class="px-3 py-2 text-right font-semibold text-green-600">
                                        ${formatCurrency(amount)}
                                    </td>
                                </tr>
            `
        })
        html += `
                                <tr class="bg-gray-50 font-bold">
                                    <td class="px-3 py-2 text-left">Subtotal</td>
                                    <td class="px-3 py-2 text-right text-green-600">
                                        ${formatCurrency(divsTotal)}
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>
        `
    }
    
    html += `
            </div>
        </div>
    `
    
    return html
}

// Render Option Trades section
function renderOptionTradesSection(optionTrades) {
    let html = `
        <div class="bg-white rounded-lg shadow-md overflow-hidden">
            <div class="bg-gradient-to-r from-purple-600 to-purple-700 px-6 py-4">
                <h4 class="text-xl font-bold text-white">
                    <i class="fas fa-layer-group mr-2"></i>Option Trades
                </h4>
            </div>
            <div class="p-6 space-y-6">
    `
    
    // Short Puts - Wheel
    if (!menuAreaOff('options')) html += renderOptionStrategySubsection('Short Puts (Wheel)', '🎯', optionTrades.shortPutsWheel)
    
    // Short Puts - Stockpiling
    if (!menuAreaOff('options')) html += renderOptionStrategySubsection('Short Puts (Stockpiling)', '📦', optionTrades.shortPutsStockpiling)
    
    // Short Puts - Long Term
    if (!menuAreaOff('options')) html += renderOptionStrategySubsection('Short Puts (Long Term)', '📅', optionTrades.shortPutsLongTerm)
    
    // Fixed-risk trades: Iron Condors, Credit Spreads, Debit Spreads
    if (!menuAreaOff('options')) html += renderFixedRiskSection(optionTrades.fixedRisk)
    
    // Closed trades that match none of the sections (shown only when there are some)
    if (!menuAreaOff('options')) html += renderOtherOptionsSection(optionTrades.otherOptions)
    
    // 0DTE SPX Trades (no ticker breakdown)
    const dtePL = parseFloat(optionTrades.dteTrades?.profitLoss || 0)
    const dteCount = parseInt(optionTrades.dteTrades?.tradeCount || 0)
    
    if (menuAreaOff('daily-trade')) {
        // 0DTE SPX is switched off: leave the line out
    } else if (dteCount > 0) {
        html += `
                <div class="mb-6">
                    <div class="flex justify-between items-center mb-3">
                        <h5 class="text-lg font-semibold text-gray-700">
                            <span class="text-2xl mr-2">⚡</span>0DTE SPX Trades
                        </h5>
                        <div class="text-lg font-bold ${dtePL >= 0 ? 'text-green-600' : 'text-red-600'}">
                            ${formatCurrency(dtePL)}
                        </div>
                    </div>
                    <div class="ml-10">
                        <p class="text-sm text-gray-600">Total trades: ${dteCount}</p>
                    </div>
                </div>
        `
    } else {
        html += `
                <div class="mb-6">
                    <h5 class="text-lg font-semibold text-gray-700 mb-2">
                        <span class="text-2xl mr-2">⚡</span>0DTE SPX Trades
                    </h5>
                    <p class="text-sm text-gray-500 ml-10">No trades this month</p>
                </div>
        `
    }
    
    // Option Trades Total
    const optionsTotal = calculateOptionTradesTotal(optionTrades)
    html += `
                <div class="border-t-2 border-gray-300 pt-4 mt-6">
                    <div class="flex justify-between items-center">
                        <h5 class="text-lg font-bold text-gray-800">Option Trades Total</h5>
                        <div class="text-2xl font-bold ${optionsTotal >= 0 ? 'text-green-600' : 'text-red-600'}">
                            ${formatCurrency(optionsTotal)}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `
    
    return html
}

// Fixed-risk trades (Iron Condors, Credit Spreads, Debit Spreads): one block with a total, a table per kind that has trades
function renderFixedRiskSection(fixed) {
    const kinds = [
        ['Iron Condors', '🦅', fixed && fixed.ironCondors],
        ['Credit Spreads', '🛡️', fixed && fixed.creditSpreads],
        ['Debit Spreads', '🎟️', fixed && fixed.debitSpreads]
    ]
    const plOf = t => (t && t.results ? t.results.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) : 0)
    const used = kinds.filter(k => k[2] && k[2].results && k[2].results.length > 0)
    if (used.length === 0) {
        return `
            <div class="mb-6">
                <h5 class="text-lg font-semibold text-gray-700 mb-2">
                    <span class="text-2xl mr-2">⚖️</span>Fixed-Risk Trades
                </h5>
                <p class="text-sm text-gray-500 ml-10">No closed trades this month</p>
            </div>
        `
    }
    const total = kinds.reduce((sum, k) => sum + plOf(k[2]), 0)
    return `
        <div class="mb-6">
            <div class="flex justify-between items-center mb-3">
                <h5 class="text-lg font-semibold text-gray-700">
                    <span class="text-2xl mr-2">⚖️</span>Fixed-Risk Trades
                </h5>
                <div class="text-lg font-bold ${total >= 0 ? 'text-green-600' : 'text-red-600'}">
                    ${formatCurrency(total)}
                </div>
            </div>
            <div class="ml-6 pl-4 border-l-2 border-gray-200">
                ${used.map(k => renderOptionStrategySubsection(k[0], k[1], k[2])).join('')}
            </div>
        </div>
    `
}

// Closed option trades no other section shows (a strategy without its own section, or a covered call with no matching stock strategy).
// Left out entirely when there are none; the amounts are in the Option Trades Total.
function renderOtherOptionsSection(other) {
    if (!other || !other.results || other.results.length === 0) return ''
    return renderOptionStrategySubsection('Other Option Trades', '❔', other) +
        '<p class="text-xs text-gray-500 ml-10 -mt-4 mb-6">Closed this month and not part of any section above; included in the Option Trades Total.</p>'
}

// Render a single option strategy subsection
function renderOptionStrategySubsection(title, icon, trades) {
    if (!trades || !trades.results || trades.results.length === 0) {
        return `
            <div class="mb-6">
                <h5 class="text-lg font-semibold text-gray-700 mb-2">
                    <span class="text-2xl mr-2">${icon}</span>${title}
                </h5>
                <p class="text-sm text-gray-500 ml-10">No closed trades this month</p>
            </div>
        `
    }
    
    const total = trades.results.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0)
    
    let html = `
        <div class="mb-6">
            <div class="flex justify-between items-center mb-3">
                <h5 class="text-lg font-semibold text-gray-700">
                    <span class="text-2xl mr-2">${icon}</span>${title}
                </h5>
                <div class="text-lg font-bold ${total >= 0 ? 'text-green-600' : 'text-red-600'}">
                    ${formatCurrency(total)}
                </div>
            </div>
            <div class="ml-10">
                <div class="overflow-x-auto">
                    <table class="min-w-full text-sm">
                        <thead class="bg-gray-50">
                            <tr>
                                <th class="px-3 py-2 text-left font-medium text-gray-700">Ticker</th>
                                <th class="px-3 py-2 text-right font-medium text-gray-700">P/L</th>
                            </tr>
                        </thead>
                        <tbody class="divide-y divide-gray-200">
    `
    
    trades.results.forEach(item => {
        const pl = parseFloat(item.profit_loss || 0)
        html += `
                            <tr>
                                <td class="px-3 py-2 text-left font-medium">${item.ticker}</td>
                                <td class="px-3 py-2 text-right font-semibold ${pl >= 0 ? 'text-green-600' : 'text-red-600'}">
                                    ${formatCurrency(pl)}
                                </td>
                            </tr>
        `
    })
    
    html += `
                            <tr class="bg-gray-50 font-bold">
                                <td class="px-3 py-2 text-left">Subtotal</td>
                                <td class="px-3 py-2 text-right ${total >= 0 ? 'text-green-600' : 'text-red-600'}">
                                    ${formatCurrency(total)}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `
    
    return html
}

// Calculate total for stock investments
function calculateStockInvestmentsTotal(stockInvestments) {
    let total = 0
    
    // Dividend ETFs
    total += stockInvestments.dividendETFs.closedPL.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    total += stockInvestments.dividendETFs.coveredCalls.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    total += stockInvestments.dividendETFs.dividends.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    
    // Stockpiling
    total += stockInvestments.stockpiling.closedPL.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    total += stockInvestments.stockpiling.coveredCalls.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    total += stockInvestments.stockpiling.dividends.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    
    // Wheel
    total += stockInvestments.wheel.closedPL.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    total += stockInvestments.wheel.coveredCalls.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    total += stockInvestments.wheel.dividends.results?.reduce((sum, item) => sum + parseFloat(item.amount || 0), 0) || 0
    
    return total
}

// Calculate total for option trades
function calculateOptionTradesTotal(optionTrades) {
    let total = 0
    
    total += optionTrades.shortPutsWheel.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    total += optionTrades.shortPutsStockpiling.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    const plOf = t => (t && t.results ? t.results.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) : 0)
    const fixed = optionTrades.fixedRisk || {}
    total += plOf(fixed.ironCondors) + plOf(fixed.creditSpreads) + plOf(fixed.debitSpreads) + plOf(optionTrades.otherOptions)
    total += optionTrades.shortPutsLongTerm.results?.reduce((sum, item) => sum + parseFloat(item.profit_loss || 0), 0) || 0
    total += parseFloat(optionTrades.dteTrades?.profitLoss || 0)
    
    return total
}

