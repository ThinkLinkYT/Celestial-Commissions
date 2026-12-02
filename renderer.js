// =========================================================
// Celestial — renderer
// Data format is unchanged: fiat amounts are stored in PHP,
// Robux amounts are stored raw, rbxRateUsd is stored in USD.
// =========================================================

const CURRENCY_CONFIG = {
  PHP: { symbol: 'PHP', name: 'Philippine Peso',     decimals: 2 },
  USD: { symbol: 'USD', name: 'US Dollar',           decimals: 2 },
  EUR: { symbol: 'EUR', name: 'Euro',                decimals: 2 },
  GBP: { symbol: 'GBP', name: 'British Pound',       decimals: 2 },
  JPY: { symbol: 'JPY', name: 'Japanese Yen',        decimals: 0 },
  CAD: { symbol: 'CAD', name: 'Canadian Dollar',     decimals: 2 },
  AUD: { symbol: 'AUD', name: 'Australian Dollar',   decimals: 2 },
  KRW: { symbol: 'KRW', name: 'South Korean Won',    decimals: 0 },
  SGD: { symbol: 'SGD', name: 'Singapore Dollar',    decimals: 2 },
};

// 1 PHP = X of each currency. Built-in values are from open.er-api.com on Dec 1 2026;
// they are replaced by the last saved live rates, then by fresh live rates when online.
const PHP_TO_CURRENCY = {
  PHP: 1,
  USD: 0.015681,
  EUR: 0.014424,
  GBP: 0.012039,
  CAD: 0.02241,
  AUD: 0.02373,
  SGD: 0.020265,
  JPY: 2.505745,
  KRW: 20.799025
};
let ratesInfo = { source: 'builtin', updated: 'Dec 1, 2026' };

// Only accept a rate set that has a positive rate for every supported currency
function pickRates(rates) {
  if (!rates) return null;
  const out = {};
  for (const code of Object.keys(CURRENCY_CONFIG)) {
    const r = Number(rates[code]);
    if (!(r > 0)) return null;
    out[code] = r;
  }
  out.PHP = 1;
  return out;
}

try {
  const cached = JSON.parse(localStorage.getItem('celestial-rates') || 'null');
  const picked = cached && pickRates(cached.rates);
  if (picked) {
    Object.assign(PHP_TO_CURRENCY, picked);
    ratesInfo = { source: 'cached', updated: cached.updated };
  }
} catch (e) { /* ignore a damaged cache */ }

let appState = {
  commissions: [],
  rbxRateUsd: 0.0038, // DevEx cash-out rate ($ per Robux)
  currency: 'PHP'
};

let chartInstance = null;
let selectedReceipt = null;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTHS_SHORT = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const TAB_META = {
  dashboard: { title: 'Dashboard',     sub: 'Your earnings at a glance' },
  sheet:     { title: 'Ledger',        sub: 'Every commission in one place' },
  parser:    { title: 'VGen Import',   sub: 'Drop or paste a VGen invoice' },
  manual:    { title: 'Manual Record', sub: 'Log a commission by hand' },
  clients:   { title: 'Clients',       sub: 'Everyone you have worked with' }
};

// ---------- Helpers ----------
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function num(v) {
  return parseFloat(v) || 0;
}

// ---------- Status ----------
const STATUSES = ['Queued', 'In progress', 'Delivered', 'Paid'];
const STATUS_CLASS = { 'Queued': 'queued', 'In progress': 'progress', 'Delivered': 'delivered', 'Paid': 'paid' };

// Records from before statuses existed were logged once paid, so they count as Paid
function rowStatus(row) {
  return STATUSES.includes(row.status) ? row.status : 'Paid';
}

// ---------- Payment plans ----------
// paymentPlan is 'upfront' (100% upfront; also what older records count as) or 'split' (50/50).
// For 50/50, firstPaidDate and secondPaidDate hold each half. datePaid always mirrors the
// final payment, so totals, the chart and older versions of the app keep working.
function isSplit(row) {
  return row.paymentPlan === 'split';
}

function planLabel(row) {
  return isSplit(row) ? '50/50' : '100% upfront';
}

// 'none' | 'half' | 'full' for 50/50 rows; null for upfront
function splitProgress(row) {
  if (!isSplit(row)) return null;
  if (row.secondPaidDate) return 'full';
  if (row.firstPaidDate) return 'half';
  return 'none';
}

// Base price still owed on a row, in the row's own units (PHP for fiat, raw Robux)
function owedOnRow(row) {
  const progress = splitProgress(row);
  if (progress === 'none') return num(row.price);
  if (progress === 'half') return num(row.price) / 2;
  return 0;
}

// Switches a row between plans without losing any dates already entered
function applyPlan(row, plan) {
  if (plan === 'split' && !isSplit(row)) {
    row.paymentPlan = 'split';
    row.firstPaidDate = row.firstPaidDate || row.datePaid || '';
    row.secondPaidDate = row.secondPaidDate || (rowStatus(row) === 'Paid' ? row.datePaid || '' : '');
    row.datePaid = row.secondPaidDate;
  } else if (plan === 'upfront' && isSplit(row)) {
    row.paymentPlan = 'upfront';
    row.datePaid = row.secondPaidDate || row.firstPaidDate || row.datePaid || '';
    delete row.firstPaidDate;
    delete row.secondPaidDate;
  }
}

// ---------- Dates ----------
// Dates are stored as readable text ("July 2 2026"), exactly as before;
// the date pickers just convert to and from that format.
function parseDateLoose(str) {
  if (!str) return null;
  const text = String(str).trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const d = new Date(text);
  return isNaN(d.getTime()) ? null : d;
}

function dateToStored(d) {
  return `${MONTHS[d.getMonth()]} ${d.getDate()} ${d.getFullYear()}`;
}

function storedToInput(str) {
  const d = parseDateLoose(str);
  if (!d) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function inputToStored(value) {
  const d = parseDateLoose(value);
  return d ? dateToStored(d) : '';
}

function todayString() {
  return dateToStored(new Date());
}

function formatShortDate(d) {
  return d ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
}

function nextRowId() {
  const ids = appState.commissions.map(c => Number(c.id)).filter(n => Number.isFinite(n));
  return ids.length > 0 ? Math.max(...ids) + 1 : 1;
}

// ---------- Live exchange rates ----------
fetch("https://open.er-api.com/v6/latest/PHP")
  .then(response => {
    if (!response.ok) throw new Error("Network request failed");
    return response.json();
  })
  .then(data => {
    const picked = data && data.result === "success" ? pickRates(data.rates) : null;
    if (!picked) throw new Error("Rate data was incomplete");
    Object.assign(PHP_TO_CURRENCY, picked);
    const updated = data.time_last_update_unix
      ? new Date(data.time_last_update_unix * 1000).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
      : new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
    ratesInfo = { source: 'live', updated };
    localStorage.setItem('celestial-rates', JSON.stringify({ rates: picked, updated }));
    if (document.readyState !== 'loading' && dataLoaded) {
      syncCurrencyControls();
      updateUI();
    }
  })
  .catch(err => {
    console.warn("Using saved/built-in rates. Reason:", err.message);
  })
  .finally(() => {
    if (document.readyState !== 'loading') updateRatesStatus();
  });

function updateRatesStatus() {
  const dot = document.getElementById('rateStatus');
  if (!dot) return;
  const usdPhp = (1 / PHP_TO_CURRENCY.USD).toFixed(2);
  const label = ratesInfo.source === 'live' ? 'Live exchange rates'
    : ratesInfo.source === 'cached' ? 'Offline — using last saved rates'
    : 'Offline — using built-in rates';
  dot.className = `rate-dot ${ratesInfo.source === 'live' ? 'live' : 'offline'}`;
  dot.parentElement.title = `${label}
Updated ${ratesInfo.updated}
1 USD = ${usdPhp} PHP`;
}

// Robux → active currency rate
function getActiveRbxRate() {
  const usdToPhp = PHP_TO_CURRENCY.USD || 0.0162;
  const activeToPhp = PHP_TO_CURRENCY[appState.currency] || 1;
  return (appState.rbxRateUsd / usdToPhp) * activeToPhp;
}

// ---------- Startup ----------
let dataLoaded = false;

// Puts loaded data (from disk or a backup) into appState, repairing anything that would
// break the app: rows without a usable id can't be edited, opened or deleted otherwise.
// The saved format is unchanged — missing ids are simply filled in.
function applyLoadedData(data) {
  const rows = Array.isArray(data.commissions) ? data.commissions.filter(r => r && typeof r === 'object') : [];
  const seen = new Set();
  let next = rows.reduce((m, r) => (Number.isFinite(Number(r.id)) ? Math.max(m, Number(r.id)) : m), 0) + 1;
  rows.forEach(r => {
    const id = Number(r.id);
    if (r.id === '' || r.id === null || !Number.isFinite(id) || seen.has(id)) r.id = next++;
    else r.id = id;
    seen.add(r.id);
  });
  appState.commissions = rows;

  const cur = data.currency || data.displayCurrency;
  appState.currency = CURRENCY_CONFIG[cur] ? cur : 'PHP';
  const rate = Number(data.rbxRateUsd);
  appState.rbxRateUsd = rate > 0 ? rate : 0.0038;
}

// Dropping a file anywhere outside the invoice drop zone does nothing (instead of opening it)
['dragover', 'drop'].forEach(name => window.addEventListener(name, (e) => e.preventDefault()));

window.addEventListener('DOMContentLoaded', async () => {
  const data = await window.api.getData();
  applyLoadedData(data);
  dataLoaded = true;
  if (data.recoveredFrom) {
    showBanner(`<strong>Your ledger file couldn't be read, so the app started empty.</strong>
      A copy of it was kept at <code>${escapeHtml(data.recoveredFrom)}</code>.
      If you have a backup, use <b>Import backup</b> to restore it.`);
  }

  syncCurrencyControls();
  updateRatesStatus();
  ['prevPrice', 'prevTip', 'prevCurrency'].forEach(id => document.getElementById(id).addEventListener('input', () => updateConvHint('prev')));
  ['mPrice', 'mTip', 'mCurrency'].forEach(id => document.getElementById(id).addEventListener('input', () => updateConvHint('m')));
  document.getElementById('manualForm').addEventListener('reset', () => setTimeout(() => { setManualDefaults(); updateConvHint('m'); }, 0));
  setManualDefaults();

  document.getElementById('rbxRateInput').addEventListener('change', saveExchangeRate);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeReceipt(); closeBackups(); }
    // Ctrl+Z undoes the last delete (when you're not typing in a field)
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '');
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing && lastDeleted) {
      e.preventDefault();
      undoDelete();
    }
  });

  setupDropZone();
  syncDiscordToggle();
  setupUpdates();
  updateUI();
});

function syncCurrencyControls() {
  document.getElementById('rbxRateInput').value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
  document.getElementById('currencySelector').value = appState.currency;
  document.getElementById('rbxRateCurrLabel').innerText = appState.currency;
  document.getElementById('legend-fiat').innerText = `Fiat (${appState.currency})`;
  ['prevCurrency', 'mCurrency'].forEach(id => fillPaidInSelect(document.getElementById(id)));
  updateConvHint('prev');
  updateConvHint('m');
}

// "Paid in" picker: Robux or any supported currency; defaults to the display currency
function fillPaidInSelect(select) {
  if (!select) return;
  const current = select.options.length ? select.value : null;
  select.innerHTML = '';
  const robux = new Option('Robux', 'Robux');
  select.add(robux);
  Object.entries(CURRENCY_CONFIG).forEach(([code, cfg]) => {
    const opt = new Option(`${code} · ${cfg.name}`, code);
    opt.defaultSelected = code === appState.currency;
    select.add(opt);
  });
  select.value = current && [...select.options].some(o => o.value === current) ? current : appState.currency;
}

// Shows what the entered amount works out to in the display currency
function updateConvHint(prefix) {
  const hint = document.getElementById(`${prefix}ConvHint`);
  if (!hint) return;
  const paidIn = document.getElementById(`${prefix}Currency`).value;
  const price = num(document.getElementById(`${prefix}Price`).value);
  const tip = num(document.getElementById(`${prefix}Tip`).value);
  const total = price + tip;
  if (!(total > 0)) { hint.innerText = ''; return; }

  if (paidIn === 'Robux') {
    hint.innerText = `${formatRobux(total)} ≈ ${formatFiat(total * getActiveRbxRate())} at your Robux rate`;
  } else if (paidIn !== appState.currency) {
    hint.innerText = `${paidIn} ${total.toLocaleString('en-US', { maximumFractionDigits: 2 })} = ${formatFiat(phpToActive(toPhp(total, paidIn)))}`;
  } else {
    hint.innerText = '';
  }
}

// ---------- Currency ----------
function changeCurrency(newCurrency) {
  if (!CURRENCY_CONFIG[newCurrency]) return;
  appState.currency = newCurrency;
  syncCurrencyControls();
  saveData();
  updateUI();
  showToast(`Showing amounts in ${CURRENCY_CONFIG[newCurrency].name} (${newCurrency})`);
}

// 4 significant digits so the box shows the real rate (e.g. 0.2423, not 0.24)
function formatRbxRateForInput(rate, currency) {
  return Number(rate.toPrecision(4));
}

function phpToActive(phpAmount) {
  const rate = PHP_TO_CURRENCY[appState.currency] || 1;
  return phpAmount * rate;
}

function activeToPhp(amount) {
  return toPhp(amount, appState.currency);
}

// Convert an amount in any supported currency to the stored PHP base
function toPhp(amount, code) {
  const rate = PHP_TO_CURRENCY[code];
  return rate > 0 ? amount / rate : amount;
}

function saveExchangeRate() {
  const rateInput = document.getElementById('rbxRateInput');
  const enteredRate = parseFloat(rateInput.value);
  if (!(enteredRate > 0)) {
    rateInput.value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
    showToast('Enter a Robux rate above zero', 'error');
    return;
  }

  const usdToPhp = PHP_TO_CURRENCY.USD || 0.0162;
  const activeToPhpRate = PHP_TO_CURRENCY[appState.currency] || 1;
  appState.rbxRateUsd = (enteredRate / activeToPhpRate) * usdToPhp;

  saveData();
  updateUI();
  showToast(`Robux rate saved ($${appState.rbxRateUsd.toFixed(5)} USD per rbx)`);
}

function formatFiat(amount) {
  const cfg = CURRENCY_CONFIG[appState.currency] || CURRENCY_CONFIG.PHP;
  return `${cfg.symbol} ${amount.toLocaleString('en-US', { minimumFractionDigits: cfg.decimals, maximumFractionDigits: cfg.decimals })}`;
}

function formatRobux(amount) {
  return `${Math.round(amount).toLocaleString('en-US')} rbx`;
}

// Amount for a row in display form (Robux raw, fiat converted from PHP)
function rowAmountDisplay(row, value) {
  return row.currency === 'Robux' ? formatRobux(num(value)) : formatFiat(phpToActive(num(value)));
}

// ---------- Navigation ----------
let currentTab = 'dashboard';

function switchTab(tabId) {
  currentTab = tabId;
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
  document.getElementById(`tab-${tabId}`).classList.remove('hidden');
  document.getElementById(`btn-${tabId}`).classList.add('active');

  const meta = TAB_META[tabId];
  if (meta) {
    document.getElementById('pageTitle').innerText = meta.title;
    document.getElementById('pageSub').innerText = meta.sub;
  }
  if (tabId === 'dashboard' && chartInstance) chartInstance.resize();
  pushDiscordPresence();
}

// ---------- Discord Rich Presence ----------
// Sends only the screen name and queue counts; the main process builds the text.
let discordEnabled = localStorage.getItem('celestial-discord') !== 'off';

function pushDiscordPresence() {
  if (!window.api.setDiscordPresence) return;
  const counts = countStatuses();
  window.api.setDiscordPresence({
    enabled: discordEnabled,
    screen: currentTab,
    queued: counts['Queued'],
    inProgress: counts['In progress']
  });
}

function syncDiscordToggle() {
  const btn = document.getElementById('discordToggle');
  btn.classList.toggle('on', discordEnabled);
  btn.title = discordEnabled
    ? 'Discord status: ON. Friends see what screen you are on and how many commissions are in progress (never client names or money). Click to turn off.'
    : 'Discord status: OFF. Click to show your Celestial activity on Discord.';
}

function toggleDiscord() {
  discordEnabled = !discordEnabled;
  localStorage.setItem('celestial-discord', discordEnabled ? 'on' : 'off');
  syncDiscordToggle();
  pushDiscordPresence();
  showToast(discordEnabled ? 'Discord status turned on' : 'Discord status turned off');
}

// ---------- Rendering ----------
function updateUI() {
  calculateStats();
  renderStatusChips();
  renderSheets();
  renderClients();
  renderChart();
  pushDiscordPresence();
}

function calculateStats() {
  let totalRobux = 0, totalMoney = 0, robuxCount = 0, moneyCount = 0;
  let tipsMoney = 0, tipsRobux = 0, owedMoney = 0, owedRobux = 0;
  const sourcesMap = {};

  appState.commissions.forEach(c => {
    const price = num(c.price);
    const tip = num(c.tip);
    const total = price + tip;

    const source = (c.appOrdered || '').trim() || 'Unknown';
    sourcesMap[source] = (sourcesMap[source] || 0) + 1;

    if (c.currency === 'Robux') {
      totalRobux += total;
      tipsRobux += tip;
      owedRobux += owedOnRow(c);
      robuxCount++;
    } else {
      totalMoney += total;
      tipsMoney += tip;
      owedMoney += owedOnRow(c);
      moneyCount++;
    }
  });

  const activeRbxRate = getActiveRbxRate();
  const robuxToActive = totalRobux * activeRbxRate;
  const totalMoneyActive = phpToActive(totalMoney);
  const combinedIncome = totalMoneyActive + robuxToActive;

  document.getElementById('stat-money').innerText = formatFiat(totalMoneyActive);
  document.getElementById('stat-money-sub').innerText = `${moneyCount} cash order${moneyCount === 1 ? '' : 's'}`;
  document.getElementById('stat-robux').innerText = formatRobux(totalRobux);
  document.getElementById('stat-robux-val').innerText = `≈ ${formatFiat(robuxToActive)}`;
  document.getElementById('stat-combined').innerText = formatFiat(combinedIncome);

  const robuxRatio = combinedIncome > 0 ? Math.round((robuxToActive / combinedIncome) * 100) : 0;
  const moneyRatio = combinedIncome > 0 ? 100 - robuxRatio : 0;
  document.getElementById('stat-ratio').innerText = `${robuxRatio}% / ${moneyRatio}%`;
  document.getElementById('ratio-r').style.width = `${robuxRatio}%`;
  document.getElementById('ratio-f').style.width = `${moneyRatio}%`;

  const count = appState.commissions.length;
  document.getElementById('stat-total-count').innerText = count.toLocaleString('en-US');
  document.getElementById('nav-count').innerText = count;

  const avgMoney = moneyCount > 0 ? totalMoneyActive / moneyCount : 0;
  const avgRobux = robuxCount > 0 ? totalRobux / robuxCount : 0;
  document.getElementById('stat-avg-money').innerText = formatFiat(avgMoney);
  document.getElementById('stat-avg-robux').innerText = formatRobux(avgRobux);
  document.getElementById('stat-tips').innerText = formatFiat(phpToActive(tipsMoney) + tipsRobux * activeRbxRate);
  document.getElementById('stat-owed').innerText = formatFiat(phpToActive(owedMoney) + owedRobux * activeRbxRate);

  const sources = Object.entries(sourcesMap).sort((a, b) => b[1] - a[1]);
  document.getElementById('top-source').innerText = sources.length
    ? `${sources[0][0]} · ${sources[0][1]} order${sources[0][1] === 1 ? '' : 's'}`
    : 'None yet';

  const statusCounts = countStatuses();
  const active = ['Queued', 'In progress', 'Delivered'].filter(st => statusCounts[st] > 0);
  document.getElementById('stat-active').innerHTML = active.length
    ? active.map(st => `<button class="status-pill ${STATUS_CLASS[st]}" onclick="filterLedgerByStatus('${st}')">${statusCounts[st]} ${st.toLowerCase()}</button>`).join('')
    : '<span class="kv-v" style="color: var(--text-3)">All caught up</span>';

  renderRecent();
  renderSourceBars(sources, count);
}

function countStatuses() {
  const counts = { All: appState.commissions.length };
  STATUSES.forEach(st => { counts[st] = 0; });
  appState.commissions.forEach(r => { counts[rowStatus(r)]++; });
  return counts;
}

function avatarColors(name) {
  let h = 0;
  for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return [`hsl(${h}, 80%, 62%)`, `hsl(${(h + 50) % 360}, 85%, 55%)`];
}

function renderRecent() {
  const list = document.getElementById('recentList');
  const recent = appState.commissions.slice(-5).reverse();

  if (recent.length === 0) {
    list.innerHTML = `
      <div class="empty">
        <i class="fa-solid fa-feather-pointed"></i>
        <strong>No commissions yet</strong>
        <span>Import a VGen invoice or add one manually to get started.</span>
      </div>`;
    return;
  }

  list.innerHTML = recent.map(row => {
    const name = row.client || 'Unnamed client';
    const [a1, a2] = avatarColors(name);
    const initial = escapeHtml(name.trim().charAt(0).toUpperCase() || '?');
    const total = num(row.price) + num(row.tip);
    const meta = [row.commissionType, row.datePaid || row.dateOrdered].filter(Boolean).join(' · ');
    return `
      <button class="recent-row" onclick="openReceipt(${Number(row.id)})">
        <span class="avatar" style="--a1:${a1};--a2:${a2}">${initial}</span>
        <span class="recent-main">
          <div class="recent-name">${escapeHtml(name)}</div>
          <div class="recent-meta">${escapeHtml(meta)}</div>
        </span>
        <span class="amount ${row.currency === 'Robux' ? 'robux' : 'fiat'}">${escapeHtml(rowAmountDisplay(row, total))}</span>
      </button>`;
  }).join('');
}

function renderSourceBars(sources, total) {
  const box = document.getElementById('sourceBars');
  if (sources.length === 0) {
    box.innerHTML = `
      <div class="empty">
        <i class="fa-solid fa-bullhorn"></i>
        <strong>No sources yet</strong>
        <span>The platforms clients order from will show up here.</span>
      </div>`;
    return;
  }
  box.innerHTML = sources.slice(0, 6).map(([name, count]) => {
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    return `
      <div>
        <div class="bar-row-top"><span>${escapeHtml(name)}</span><span>${count} · ${pct}%</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      </div>`;
  }).join('');
}

let statusFilter = 'All';

function renderStatusChips() {
  const counts = countStatuses();
  document.getElementById('statusChips').innerHTML = ['All', ...STATUSES].map(st => `
    <button class="chip ${st === statusFilter ? 'active' : ''} ${st !== 'All' ? STATUS_CLASS[st] : ''}" onclick="setStatusFilter('${st}')">
      ${st}<span>${counts[st]}</span>
    </button>`).join('');
}

function setStatusFilter(st) {
  statusFilter = st;
  renderStatusChips();
  renderSheets();
}

function filterLedgerByStatus(st) {
  document.getElementById('ledgerSearch').value = '';
  switchTab('sheet');
  setStatusFilter(st);
}

function renderSheets() {
  const tbody = document.getElementById('ledgerBody');
  const query = (document.getElementById('ledgerSearch')?.value || '').trim().toLowerCase();
  const total = appState.commissions.length;
  const filtered = Boolean(query) || statusFilter !== 'All';

  const rows = appState.commissions
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => statusFilter === 'All' || rowStatus(row) === statusFilter)
    .filter(({ row }) => {
      if (!query) return true;
      return [row.client, row.clientEmail, row.commissionType, row.appOrdered, row.appPaid, row.dateOrdered, row.datePaid, row.firstPaidDate, row.secondPaidDate, planLabel(row)]
        .some(v => String(v || '').toLowerCase().includes(query));
    });

  document.getElementById('ledgerCount').innerHTML = filtered
    ? `Showing <b>${rows.length}</b> of <b>${total}</b> records`
    : `<b>${total}</b> record${total === 1 ? '' : 's'}`;

  if (rows.length === 0) {
    tbody.innerHTML = `
      <tr><td colspan="14">
        <div class="empty">
          <i class="fa-solid ${filtered ? 'fa-magnifying-glass' : 'fa-table-cells'}"></i>
          <strong>${filtered ? 'No matching records' : 'Your ledger is empty'}</strong>
          <span>${filtered ? 'Try a different search or status.' : 'Add a row, import a VGen invoice, or log one manually.'}</span>
        </div>
      </td></tr>`;
    return;
  }

  const cfg = CURRENCY_CONFIG[appState.currency] || CURRENCY_CONFIG.PHP;
  const fmtCell = (row, value) => {
    const v = num(value);
    if (row.currency === 'Robux') return `${v} rbx`;
    return `${cfg.symbol} ${phpToActive(v).toFixed(cfg.decimals)}`;
  };

  tbody.innerHTML = rows.map(({ row, index }) => {
    const id = Number(row.id);
    const isRobux = row.currency === 'Robux';
    const tipText = num(row.tip) > 0 ? fmtCell(row, row.tip) : '';
    const field = (name, cls = '') =>
      `<input type="text" value="${escapeHtml(row[name])}" class="sheet-input ${cls}" onchange="updateRowField(${id}, '${name}', this.value)">`;
    // Date picker when the stored date can be read; plain text otherwise, so nothing typed is lost
    const dateField = (name) => {
      const iso = storedToInput(row[name]);
      return (iso || !row[name])
        ? `<input type="date" value="${iso}" class="sheet-input date" onchange="updateDateField(${id}, '${name}', this.value)">`
        : field(name, 'muted');
    };
    const st = rowStatus(row);

    return `
      <tr>
        <td class="idx">${index + 1}</td>
        <td>
          <select class="status-select ${STATUS_CLASS[st]}" onchange="updateStatus(${id}, this.value)">
            ${STATUSES.map(o => `<option value="${o}" ${o === st ? 'selected' : ''}>${o}</option>`).join('')}
          </select>
        </td>
        <td>${dateField('dateOrdered')}</td>
        <td>${field('commissionType', 'type')}</td>
        <td><input type="text" value="${escapeHtml(fmtCell(row, row.price))}" class="sheet-input num price" onchange="updatePriceField(${id}, 'price', this.value)"></td>
        <td><input type="text" value="${escapeHtml(tipText)}" placeholder="—" class="sheet-input num tip" onchange="updatePriceField(${id}, 'tip', this.value)"></td>
        <td>${field('appOrdered')}</td>
        <td>${field('appPaid')}</td>
        <td>
          <div class="plan-cell">
            <select class="plan-select ${isSplit(row) ? 'split' : ''}" onchange="updatePaymentPlan(${id}, this.value)">
              <option value="upfront" ${!isSplit(row) ? 'selected' : ''}>100% upfront</option>
              <option value="split" ${isSplit(row) ? 'selected' : ''}>50/50</option>
            </select>
            ${isSplit(row) ? `<span class="plan-progress ${splitProgress(row)}">${{ none: 'Not paid yet', half: '50% paid', full: 'Paid in full' }[splitProgress(row)]}</span>` : ''}
          </div>
        </td>
        <td>${isSplit(row) ? `
          <div class="split-dates">
            <label><span>1st</span><input type="date" value="${storedToInput(row.firstPaidDate)}" class="sheet-input date" onchange="updateSplitDate(${id}, 'first', this.value)"></label>
            <label><span>2nd</span><input type="date" value="${storedToInput(row.secondPaidDate)}" class="sheet-input date" onchange="updateSplitDate(${id}, 'second', this.value)"></label>
          </div>` : dateField('datePaid')}</td>
        <td>${field('client', 'strong')}</td>
        <td><input type="email" placeholder="Add email" value="${escapeHtml(row.clientEmail || '')}" class="sheet-input muted" onchange="updateRowField(${id}, 'clientEmail', this.value)"></td>
        <td>
          <select class="currency-pill ${isRobux ? 'robux' : 'money'}" onchange="changeRowCurrency(${id}, this.value)">
            <option value="Money" ${!isRobux ? 'selected' : ''}>Fiat</option>
            <option value="Robux" ${isRobux ? 'selected' : ''}>Robux</option>
          </select>
        </td>
        <td>
          <div class="row-actions">
            <button onclick="openReceipt(${id})" class="icon-btn" title="View receipt"><i class="fa-solid fa-receipt"></i></button>
            <button onclick="deleteRow(${id})" class="icon-btn danger" title="Delete row"><i class="fa-solid fa-trash-can"></i></button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

// ---------- Ledger edits ----------
function findRow(rowId) {
  return appState.commissions.find(c => Number(c.id) === Number(rowId));
}

function updateRowField(rowId, fieldName, value) {
  const target = findRow(rowId);
  if (target) {
    target[fieldName] = value;
    saveData();
    calculateStats();
    renderChart();
  }
}

function updateDateField(rowId, fieldName, value) {
  const target = findRow(rowId);
  if (target) {
    target[fieldName] = inputToStored(value);
    saveData();
    calculateStats();
    renderClients();
    renderChart();
  }
}

function updatePaymentPlan(rowId, plan) {
  const target = findRow(rowId);
  if (!target) return;
  applyPlan(target, plan);
  saveData();
  updateUI();
}

function updateSplitDate(rowId, which, value) {
  const target = findRow(rowId);
  if (!target || !isSplit(target)) return;
  const stored = inputToStored(value);
  if (which === 'first') target.firstPaidDate = stored;
  else {
    target.secondPaidDate = stored;
    target.datePaid = stored; // the final payment is the "date paid"
  }
  saveData();
  updateUI();
}

function updateStatus(rowId, value) {
  const target = findRow(rowId);
  if (!target || !STATUSES.includes(value)) return;
  target.status = value;
  if (value === 'Paid' && isSplit(target) && !target.secondPaidDate) {
    const today = todayString();
    if (!target.firstPaidDate) target.firstPaidDate = today;
    target.secondPaidDate = today;
    target.datePaid = today;
  }
  if (value === 'Paid' && !target.datePaid) target.datePaid = todayString();
  saveData();
  updateUI();
}

function updatePriceField(rowId, fieldName, value) {
  const target = findRow(rowId);
  if (target) {
    const val = parseFloat(String(value).replace(/[^\d.-]/g, '')) || 0;
    target[fieldName] = target.currency === 'Robux' ? val : activeToPhp(val);
    saveData();
    updateUI();
  }
}

// Switching a row between Fiat and Robux keeps the number you see, so a mislabeled
// "PHP 900" becomes "900 rbx" (and back) instead of silently changing the amount.
function changeRowCurrency(rowId, value) {
  const target = findRow(rowId);
  if (!target || (value === 'Robux') === (target.currency === 'Robux')) return;
  ['price', 'tip'].forEach(f => {
    const v = num(target[f]);
    target[f] = value === 'Robux' ? Math.round(phpToActive(v) * 100) / 100 : activeToPhp(v);
  });
  target.currency = value;
  saveData();
  updateUI();
}

function addRow() {
  const today = todayString();
  appState.commissions.push({
    id: nextRowId(),
    dateOrdered: today,
    commissionType: "",
    price: 0,
    tip: 0,
    appOrdered: "VGEN",
    appPaid: "VGEN",
    datePaid: today,
    client: "",
    clientEmail: "",
    currency: "Money",
    status: statusFilter !== 'All' ? statusFilter : 'Paid'
  });
  saveData();
  const search = document.getElementById('ledgerSearch');
  if (search) search.value = '';
  updateUI();
  showToast("New row added to the ledger");

  const scroller = document.querySelector('.table-scroll');
  if (scroller) {
    scroller.scrollTop = scroller.scrollHeight;
    const lastRow = document.querySelector('#ledgerBody tr:last-child input[onchange*="commissionType"]');
    if (lastRow) lastRow.focus();
  }
}

// Deleting is instant; the toast offers Undo for 8 seconds (Ctrl+Z works too)
let lastDeleted = null;

function deleteRow(rowId) {
  const index = appState.commissions.findIndex(c => Number(c.id) === Number(rowId));
  if (index === -1) return;
  const [row] = appState.commissions.splice(index, 1);
  lastDeleted = { row, index };
  saveData();
  updateUI();
  const label = row.client ? `${row.client}'s commission` : 'Commission';
  showToast(`${label} deleted`, 'success', { label: 'Undo', fn: undoDelete }, 8000);
}

function undoDelete() {
  if (!lastDeleted) return;
  const { row, index } = lastDeleted;
  lastDeleted = null;
  if (findRow(row.id)) row.id = nextRowId(); // its id was reused by a newer row
  appState.commissions.splice(Math.min(index, appState.commissions.length), 0, row);
  saveData();
  updateUI();
  showToast('Commission restored');
}

async function saveData() {
  await window.api.saveData(appState);
}

function saveAllChanges() {
  saveData();
  showToast("Ledger saved");
}

// ---------- Chart ----------
function themePalette() {
  if (document.body.classList.contains('theme-custom')) {
    const h = parseInt(currentThemeHue, 10) || 0;
    return {
      robux: (a) => `hsla(${h + 30}, 100%, 65%, ${a})`,
      fiat: (a) => `hsla(${h - 30}, 95%, 65%, ${a})`,
      grid: `hsla(${h}, 85%, 70%, 0.07)`,
      tick: '#a3adc2'
    };
  }
  return {
    robux: (a) => `rgba(234, 179, 8, ${a})`,
    fiat: (a) => `rgba(236, 72, 153, ${a})`,
    grid: 'rgba(255, 255, 255, 0.05)',
    tick: '#a3adc2'
  };
}

function renderChart() {
  const canvas = document.getElementById('monthlyChart');
  if (!canvas || typeof Chart === 'undefined') return;

  // Last 6 months, oldest first
  const now = new Date();
  const slots = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    slots.push({ y: d.getFullYear(), m: d.getMonth() });
  }
  const labels = slots.map(s => MONTHS[s.m].slice(0, 3) + (s.y !== now.getFullYear() ? ` '${String(s.y).slice(2)}` : ''));
  const robuxData = slots.map(() => 0);
  const fiatData = slots.map(() => 0);

  appState.commissions.forEach(c => {
    const total = num(c.price) + num(c.tip);
    const dateStr = c.datePaid || c.dateOrdered || "";
    if (!dateStr) return;

    let slotIdx = -1;
    const parsed = parseDateLoose(dateStr);
    if (parsed) {
      slotIdx = slots.findIndex(s => s.y === parsed.getFullYear() && s.m === parsed.getMonth());
    } else {
      // No parsable year — match on month name only
      const lower = dateStr.toLowerCase();
      const m = MONTHS_SHORT.findIndex(sm => lower.includes(sm));
      if (m !== -1) {
        for (let i = slots.length - 1; i >= 0; i--) {
          if (slots[i].m === m) { slotIdx = i; break; }
        }
      }
    }

    if (slotIdx !== -1) {
      if (c.currency === 'Robux') robuxData[slotIdx] += total;
      else fiatData[slotIdx] += phpToActive(total);
    }
  });

  const p = themePalette();
  const gradient = (colorFn) => (context) => {
    const { chart } = context;
    const area = chart.chartArea;
    if (!area) return colorFn(0.5);
    const g = chart.ctx.createLinearGradient(0, area.bottom, 0, area.top);
    g.addColorStop(0, colorFn(0.15));
    g.addColorStop(1, colorFn(0.85));
    return g;
  };

  const cfg = CURRENCY_CONFIG[appState.currency] || CURRENCY_CONFIG.PHP;

  if (chartInstance) chartInstance.destroy();

  Chart.defaults.font.family = "'Inter', system-ui, sans-serif";
  chartInstance = new Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Robux',
          data: robuxData,
          backgroundColor: gradient(p.robux),
          hoverBackgroundColor: p.robux(1),
          borderRadius: 7,
          borderSkipped: false,
          maxBarThickness: 30,
          yAxisID: 'y'
        },
        {
          label: `Fiat (${appState.currency})`,
          data: fiatData,
          backgroundColor: gradient(p.fiat),
          hoverBackgroundColor: p.fiat(1),
          borderRadius: 7,
          borderSkipped: false,
          maxBarThickness: 30,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 500 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: 'rgba(10, 13, 22, 0.95)',
          borderColor: 'rgba(255, 255, 255, 0.1)',
          borderWidth: 1,
          padding: 12,
          cornerRadius: 10,
          titleFont: { weight: '700' },
          bodySpacing: 6,
          boxPadding: 4,
          usePointStyle: true,
          callbacks: {
            label: (ctx) => ctx.datasetIndex === 0
              ? ` ${formatRobux(ctx.parsed.y)}`
              : ` ${formatFiat(ctx.parsed.y)}`
          }
        }
      },
      scales: {
        x: {
          grid: { display: false },
          border: { display: false },
          ticks: { color: p.tick, font: { weight: '600' } }
        },
        y: {
          position: 'left',
          beginAtZero: true,
          grid: { color: p.grid },
          border: { display: false },
          ticks: {
            color: p.robux(0.9),
            maxTicksLimit: 6,
            callback: (v) => Number(v).toLocaleString('en-US', { notation: 'compact' })
          }
        },
        y1: {
          position: 'right',
          beginAtZero: true,
          grid: { drawOnChartArea: false },
          border: { display: false },
          ticks: {
            color: p.fiat(0.9),
            maxTicksLimit: 6,
            callback: (v) => Number(v).toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: cfg.decimals })
          }
        }
      }
    }
  });
}

// ---------- VGen invoice parsing ----------
function parseVGenInvoice(text) {
  const cleanText = text.replace(/\s+/g, ' ');

  const parsed = {
    client: '',
    clientEmail: '',
    commissionType: '',
    price: 0,
    tip: 0,
    datePaid: '',
    appPaid: 'VGen',
    currency: null // currency the invoice amounts are in, when it can be told
  };
  const NUM = '(\\d[\\d,]*(?:\\.\\d+)?)';
  const toNum = (str) => parseFloat(String(str).replace(/,/g, '')) || 0;

  const clientMatch = cleanText.match(/BILL TO\s+(.*?)\s+@/i);
  if (clientMatch && clientMatch[1]) parsed.client = clientMatch[1].trim();

  const emailMatch = cleanText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  if (emailMatch) parsed.clientEmail = emailMatch[0];

  const serviceMatch = cleanText.match(/AMOUNT\s*\([A-Z]{3}\)\s+(.*?)\s+Milestone/i);
  if (serviceMatch && serviceMatch[1]) {
    parsed.commissionType = serviceMatch[1].trim();
  } else {
    const fallbackService = cleanText.match(/AMOUNT\s*\([A-Z]{3}\)\s+(.*?)\s+\d+\s+\S/i);
    if (fallbackService && fallbackService[1]) parsed.commissionType = fallbackService[1].trim();
  }

  const dateMatch = cleanText.match(/INVOICE DATE\s+([A-Za-z]{3}\s+\d{1,2},\s+\d{4})/i);
  if (dateMatch && dateMatch[1]) parsed.datePaid = dateMatch[1].trim();

  const platformMatch = cleanText.match(/Paid with\s+([A-Za-z0-9]+)/i);
  if (platformMatch && platformMatch[1]) parsed.appPaid = platformMatch[1].trim();

  // \b keeps words like "multiple" from matching "tip"
  const tipMatch = cleanText.match(new RegExp('\\bTip\\b[^\\d]{0,20}' + NUM, 'i'));
  if (tipMatch) parsed.tip = toNum(tipMatch[1]);

  let totalGross = 0;
  const priceMatch = cleanText.match(new RegExp('Client total paid(.{0,20}?)' + NUM, 'i'));
  if (priceMatch) {
    totalGross = toNum(priceMatch[2]);
    parsed.currency = currencyFromText(priceMatch[1]) || currencyFromHeader(cleanText);
  } else {
    const receivedMatch = cleanText.match(new RegExp('Total received\\s*\\(([A-Z]{3})\\)(.{0,20}?)' + NUM, 'i'));
    if (receivedMatch) {
      totalGross = toNum(receivedMatch[3]);
      parsed.currency = currencyFromText(`(${receivedMatch[1]})`) || currencyFromText(receivedMatch[2]);
    }
  }

  // Split the tip out of the gross so base price stays accurate
  parsed.price = (parsed.tip > 0 && totalGross > parsed.tip) ? totalGross - parsed.tip : totalGross;
  return parsed;
}

// Finds a supported currency from a code ("USD", "(PHP)") or symbol ("₱", "$") in a short piece of text
function currencyFromText(text) {
  if (!text) return null;
  const code = String(text).toUpperCase().match(/\b(PHP|USD|EUR|GBP|JPY|CAD|AUD|KRW|SGD)\b/);
  if (code) return code[1];
  const symbols = [['₱', 'PHP'], ['€', 'EUR'], ['£', 'GBP'], ['₩', 'KRW'], ['¥', 'JPY'], ['$', 'USD']];
  const hit = symbols.find(([sym]) => text.includes(sym));
  return hit ? hit[1] : null;
}

// VGen labels its amount column like "AMOUNT (USD)"
function currencyFromHeader(text) {
  const m = text.match(/AMOUNT\s*\(([A-Z]{3})\)/i);
  return m && CURRENCY_CONFIG[m[1].toUpperCase()] ? m[1].toUpperCase() : null;
}

function setParseBadge(state) {
  const badge = document.getElementById('parseBadge');
  if (!badge) return;
  if (state === 'ok') {
    badge.className = 'badge ok';
    badge.innerHTML = '<i class="fa-solid fa-circle-check"></i>Details detected';
  } else if (state === 'partial') {
    badge.className = 'badge';
    badge.innerHTML = '<i class="fa-solid fa-circle-exclamation"></i>Check the fields';
  } else {
    badge.className = 'badge muted';
    badge.innerHTML = '<i class="fa-regular fa-circle"></i>Waiting for invoice';
  }
}

function parseVGenInput() {
  try {
    const text = document.getElementById('vgenPasteBox').value;
    if (!text.trim()) {
      showToast('Paste or drop an invoice first', 'error');
      return;
    }

    const data = parseVGenInvoice(text);
    document.getElementById('prevClient').value = data.client;
    document.getElementById('prevEmail').value = data.clientEmail;
    document.getElementById('prevCommType').value = data.commissionType;
    document.getElementById('prevPrice').value = data.price ? Number(data.price.toFixed(2)) : '';
    document.getElementById('prevTip').value = Number(data.tip.toFixed(2));
    document.getElementById('prevAppPaid').value = data.appPaid;
    document.getElementById('prevDatePaid').value = storedToInput(data.datePaid);
    document.getElementById('prevFirstPaid').value = storedToInput(data.datePaid);
    document.getElementById('prevCurrency').value = data.currency || appState.currency;
    updateConvHint('prev');

    const found = data.client && data.commissionType && data.price > 0 && data.datePaid && data.currency;
    setParseBadge(found ? 'ok' : 'partial');
    showToast(found
      ? `Invoice read (amounts in ${data.currency}) — review and add it`
      : data.currency ? 'Some details were not found — fill them in'
      : `Couldn't tell the invoice currency — check "Paid in"`, found ? 'success' : 'error');
  } catch (error) {
    console.error("Error inside parseVGenInput:", error);
    showToast('Could not read that invoice', 'error');
  }
}

function clearParsedInvoice() {
  ['prevClient', 'prevEmail', 'prevCommType', 'prevPrice', 'prevTip', 'prevAppPaid', 'prevDatePaid', 'prevFirstPaid', 'prevSecondPaid', 'vgenPasteBox']
    .forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('prevCurrency').value = appState.currency;
  document.getElementById('prevStatus').value = 'Paid';
  document.getElementById('prevPlan').value = 'upfront';
  setPlanView('prev');
  updateConvHint('prev');
  setParseBadge('idle');
}

function commitParsedInvoice() {
  const get = (id) => document.getElementById(id).value.trim();
  const paidIn = document.getElementById('prevCurrency').value;
  const isRobux = paidIn === 'Robux';
  const price = parseFloat(get('prevPrice')) || 0;
  const tip = parseFloat(get('prevTip')) || 0;

  if (!get('prevClient') && !get('prevCommType') && price === 0) {
    showToast('Read an invoice or fill in the fields first', 'error');
    return;
  }

  const planFields = readPlanFields('prev');
  const date = isSplit(planFields) ? (planFields.firstPaidDate || planFields.secondPaidDate) : planFields.datePaid;
  appState.commissions.push({
    id: nextRowId(),
    dateOrdered: date,
    commissionType: get('prevCommType'),
    price: isRobux ? price : toPhp(price, paidIn),
    tip: isRobux ? tip : toPhp(tip, paidIn),
    appOrdered: "VGEN",
    appPaid: get('prevAppPaid') || 'VGen',
    ...planFields,
    client: get('prevClient'),
    clientEmail: get('prevEmail'),
    currency: isRobux ? 'Robux' : 'Money',
    status: document.getElementById('prevStatus').value
  });

  saveData();
  updateUI();
  clearParsedInvoice();
  showToast("VGen invoice added to the ledger");
  switchTab('sheet');
}

// ---------- Payment plan fields in the forms ----------
function setPlanView(prefix) {
  const form = document.getElementById(prefix === 'm' ? 'manualForm' : 'prevForm');
  form.dataset.plan = document.getElementById(`${prefix}Plan`).value;
}

// Reads the plan + dates from a form; returns the fields to store on the record
function readPlanFields(prefix) {
  const plan = document.getElementById(`${prefix}Plan`).value;
  if (plan === 'split') {
    const first = inputToStored(document.getElementById(`${prefix}FirstPaid`).value);
    const second = inputToStored(document.getElementById(`${prefix}SecondPaid`).value);
    return { paymentPlan: 'split', firstPaidDate: first, secondPaidDate: second, datePaid: second };
  }
  return { paymentPlan: 'upfront', datePaid: inputToStored(document.getElementById(`${prefix}DatePaid`).value) };
}

// ---------- Manual form ----------
function setManualDefaults() {
  const today = storedToInput(todayString());
  const ordered = document.getElementById('mDateOrdered');
  const paid = document.getElementById('mDatePaid');
  if (!ordered.value) ordered.value = today;
  if (!paid.value) paid.value = today;
  const first = document.getElementById('mFirstPaid');
  if (!first.value) first.value = today;
  setPlanView('m');
}

function handleManualSubmit(e) {
  e.preventDefault();
  try {
    const val = (id) => document.getElementById(id).value.trim();
    const paidIn = document.getElementById('mCurrency').value || appState.currency;
    const isRobux = paidIn === 'Robux';
    const rawPrice = parseFloat(val('mPrice')) || 0;
    const rawTip = parseFloat(val('mTip')) || 0;

    appState.commissions.push({
      id: nextRowId(),
      dateOrdered: inputToStored(val('mDateOrdered')),
      commissionType: val('mType'),
      price: isRobux ? rawPrice : toPhp(rawPrice, paidIn),
      tip: isRobux ? rawTip : toPhp(rawTip, paidIn),
      appOrdered: val('mAppOrdered'),
      appPaid: val('mAppPaid'),
      ...readPlanFields('m'),
      client: val('mClient'),
      clientEmail: val('mEmail'),
      currency: isRobux ? 'Robux' : 'Money',
      status: document.getElementById('mStatus').value
    });

    saveData();
    updateUI();
    document.getElementById('manualForm').reset();
    showToast("Commission recorded");
    switchTab('sheet');
  } catch (err) {
    console.error("Error saving manual commission:", err);
    showToast('Could not save that commission', 'error');
  }
}

// ---------- File import (click or drop) ----------
function triggerFileInput() {
  document.getElementById('vgenFileInput').click();
}

function handleFileSelect(event) {
  const file = event.target.files[0];
  if (file) processVGenFile(file);
  event.target.value = ''; // allow picking the same file again
}

function setupDropZone() {
  const zone = document.getElementById('dropZone');
  if (!zone) return;

  ['dragenter', 'dragover'].forEach(name => zone.addEventListener(name, (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.add('dragging');
  }));
  ['dragleave', 'drop'].forEach(name => zone.addEventListener(name, (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('dragging');
  }));
  zone.addEventListener('drop', (e) => {
    const file = e.dataTransfer.files[0];
    if (file) processVGenFile(file);
  });
}

function processVGenFile(file) {
  const isPdf = file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf';
  const reader = new FileReader();

  if (isPdf) {
    reader.onload = async (evt) => {
      try {
        pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdf.worker.min.js';
        const pdf = await pdfjsLib.getDocument(new Uint8Array(evt.target.result)).promise;
        let text = '';
        for (let i = 1; i <= pdf.numPages; i++) {
          const page = await pdf.getPage(i);
          const content = await page.getTextContent();
          text += content.items.map(item => item.str).join(' ') + '\n';
        }
        document.getElementById('vgenPasteBox').value = text;
        parseVGenInput();
      } catch (err) {
        console.error("PDF decoding error:", err);
        showToast("Couldn't read that PDF", 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  } else {
    reader.onload = (evt) => {
      document.getElementById('vgenPasteBox').value = evt.target.result;
      parseVGenInput();
    };
    reader.readAsText(file);
  }
}

// ---------- Receipts ----------
function openReceipt(id) {
  const row = findRow(id);
  if (!row) return;
  selectedReceipt = row;

  const total = num(row.price) + num(row.tip);
  document.getElementById('recId').innerText = `#CELEST-${1000 + Number(row.id)}`;
  document.getElementById('recTotal').innerText = rowAmountDisplay(row, total);
  document.getElementById('recItem').innerText = row.commissionType || 'Commission';
  document.getElementById('recBasePrice').innerText = rowAmountDisplay(row, row.price);
  document.getElementById('recTip').innerText = num(row.tip) > 0 ? rowAmountDisplay(row, row.tip) : '—';
  document.getElementById('recStatus').innerText = rowStatus(row);
  const progress = splitProgress(row);
  document.getElementById('recTotalLabel').innerText =
    progress === 'half' ? 'Total · 50% paid so far' : progress === 'none' ? 'Total · not paid yet' : 'Total paid';
  document.getElementById('recPlan').innerText = isSplit(row)
    ? `50/50 · ${{ none: 'not paid yet', half: '50% paid', full: 'paid in full' }[progress]}`
    : '100% upfront';
  document.getElementById('recFirstRow').classList.toggle('hidden', !isSplit(row));
  document.getElementById('recSecondRow').classList.toggle('hidden', !isSplit(row));
  if (isSplit(row)) {
    const half = rowAmountDisplay(row, num(row.price) / 2);
    document.getElementById('recFirst').innerText = `${half} · ${row.firstPaidDate || 'not paid yet'}`;
    document.getElementById('recSecond').innerText = `${half} · ${row.secondPaidDate || 'not paid yet'}`;
  }
  document.getElementById('recClient').innerText = row.client || '—';
  document.getElementById('recClientEmail').innerText = row.clientEmail || '—';
  document.getElementById('recDate').innerText = row.datePaid || row.dateOrdered || '—';
  document.getElementById('recSource').innerText = row.appOrdered || '—';
  document.getElementById('recPayment').innerText = row.appPaid || '—';

  const isVgen = String(row.appPaid || '').toLowerCase() === 'vgen';
  document.getElementById('vgenAttachmentBadge').classList.toggle('hidden', !isVgen);
  document.getElementById('receiptModal').classList.remove('hidden');
}

function closeReceipt() {
  document.getElementById('receiptModal').classList.add('hidden');
  selectedReceipt = null;
}

function generateReceiptTemplate(data) {
  const total = num(data.price) + num(data.tip);
  return `
========================================
         CELESTIAL COMMISSION RECEIPT
========================================
Receipt ID:  #CELEST-${1000 + Number(data.id)}
Date:        ${data.datePaid || data.dateOrdered}
Client:      @${data.client}
----------------------------------------
Platform Ordered:   ${data.appOrdered}
Payment Processed:  ${data.appPaid}
----------------------------------------
ITEM: ${data.commissionType}
Base Price:   ${rowAmountDisplay(data, data.price)}
Tip Given:    ${rowAmountDisplay(data, data.tip)}
Payment:      ${planLabel(data)}${isSplit(data) ? `
  1st 50%:    ${rowAmountDisplay(data, num(data.price) / 2)} (${data.firstPaidDate || 'not paid yet'})
  2nd 50%:    ${rowAmountDisplay(data, num(data.price) / 2)} (${data.secondPaidDate || 'not paid yet'})` : ''}
----------------------------------------
${splitProgress(data) === 'half' || splitProgress(data) === 'none' ? 'TOTAL:       ' : 'TOTAL PAID:  '} ${rowAmountDisplay(data, total)}
========================================
       THANK YOU FOR YOUR SUPPORT!
========================================
  `.trim();
}

function downloadReceiptAsTxt() {
  if (!selectedReceipt) return;
  const blob = new Blob([generateReceiptTemplate(selectedReceipt)], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  const url = URL.createObjectURL(blob);
  a.href = url;
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  const safeClient = String(selectedReceipt.client || 'client').replace(/[^\w.-]+/g, '_');
  a.download = `receipt_CELEST_${selectedReceipt.id}_${safeClient}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast("Receipt saved");
}

function sendReceiptViaEmail() {
  if (!selectedReceipt) return;
  const data = selectedReceipt;
  const subject = encodeURIComponent(`Celestial Commission Receipt [ID: #CELEST-${1000 + Number(data.id)}]`);
  const body = encodeURIComponent(generateReceiptTemplate(data));
  window.open(`mailto:${data.clientEmail || ''}?subject=${subject}&body=${body}`, '_blank');
  showToast("Receipt draft opened in your email app");
}

// ---------- Updates ----------
let appVersion = '';
let manualUpdateCheck = false;

async function setupUpdates() {
  if (!window.api.getAppInfo) return;
  const info = await window.api.getAppInfo();
  appVersion = info.version;
  window.api.onUpdateStatus(renderUpdateState);
  renderUpdateState(info.update);
}

const UPDATE_VIEW = {
  idle:        { icon: 'fa-solid fa-circle-check',          sub: () => 'Auto-updates on' },
  checking:    { icon: 'fa-solid fa-satellite-dish',        sub: () => 'Checking…' },
  latest:      { icon: 'fa-solid fa-circle-check',          sub: () => "You're up to date" },
  downloading: { icon: 'fa-solid fa-cloud-arrow-down',      sub: (s) => `Downloading · ${s.percent || 0}%` },
  ready:       { icon: 'fa-solid fa-gift',                  sub: (s) => `v${s.version} · your data stays` },
  error:       { icon: 'fa-solid fa-triangle-exclamation',  sub: () => "Couldn't check" },
  dev:         { icon: 'fa-solid fa-code',                  sub: () => 'Dev build · updates off' }
};

let lastUpdateState = null;

function renderUpdateState(s) {
  const view = UPDATE_VIEW[s.state] || UPDATE_VIEW.idle;
  const card = document.getElementById('updateCard');
  card.dataset.state = s.state in UPDATE_VIEW ? s.state : 'idle';
  document.getElementById('ucIcon').className = view.icon;
  document.getElementById('ucTitle').innerText = s.state === 'ready' ? 'Update ready' : `Celestial v${appVersion}`;
  document.getElementById('ucSub').innerText = view.sub(s);
  document.getElementById('ucBar').style.width = `${s.state === 'downloading' ? (s.percent || 0) : 0}%`;
  const btn = document.getElementById('updateCheck');
  btn.disabled = ['checking', 'downloading', 'ready', 'dev'].includes(s.state);
  btn.title = s.state === 'dev' ? 'Updates only run in the installed app' : 'Check for updates';

  if (s.state === 'ready' && lastUpdateState !== 'ready') {
    showToast(`Update ${s.version} downloaded. Restart to install it.`);
    const sidebar = document.querySelector('.sidebar');
    requestAnimationFrame(() => { sidebar.scrollTop = sidebar.scrollHeight; });
  }
  lastUpdateState = s.state;
  if (manualUpdateCheck && s.state === 'latest') { showToast("You're on the latest version"); manualUpdateCheck = false; }
  if (manualUpdateCheck && s.state === 'error') { showToast("Couldn't check for updates (are you online?)", 'error'); manualUpdateCheck = false; }
  if (s.state === 'downloading' || s.state === 'ready') manualUpdateCheck = false;
}

function checkForUpdates() {
  manualUpdateCheck = true;
  window.api.checkForUpdates();
}

function installUpdate() {
  window.api.installUpdate();
}

// ---------- Banner (important notices that stay until dismissed) ----------
function showBanner(html) {
  const banner = document.getElementById('banner');
  banner.querySelector('.banner-text').innerHTML = html;
  banner.classList.remove('hidden');
}

function hideBanner() {
  document.getElementById('banner').classList.add('hidden');
}

// ---------- Toast ----------
let toastTimer = null;
function showToast(msg, type = 'success', action = null, duration = 2600) {
  const toast = document.getElementById('toast');
  const icon = toast.querySelector('.toast-icon i');
  const btn = document.getElementById('toastAction');
  document.getElementById('toastMsg').innerText = msg;
  toast.classList.toggle('error', type === 'error');
  icon.className = type === 'error' ? 'fa-solid fa-exclamation' : 'fa-solid fa-check';

  btn.classList.toggle('hidden', !action);
  toast.classList.toggle('has-action', Boolean(action));
  btn.onclick = action ? () => { toast.classList.remove('show'); action.fn(); } : null;
  if (action) btn.innerText = action.label;

  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
}

// ---------- Clients ----------
let clientCache = [];

function buildClients() {
  const map = new Map();
  appState.commissions.forEach((row) => {
    const name = String(row.client || '').trim();
    if (!name) return;
    const key = name.toLowerCase();
    let c = map.get(key);
    if (!c) {
      c = { name, email: '', orders: 0, fiatPhp: 0, robux: 0, lastDate: null, types: {}, active: 0 };
      map.set(key, c);
    }
    c.name = name; // latest spelling wins
    if (row.clientEmail) c.email = row.clientEmail;
    c.orders++;
    const total = num(row.price) + num(row.tip);
    if (row.currency === 'Robux') c.robux += total;
    else c.fiatPhp += total;
    const d = parseDateLoose(row.datePaid || row.dateOrdered);
    if (d && (!c.lastDate || d > c.lastDate)) c.lastDate = d;
    const type = String(row.commissionType || '').trim();
    if (type) c.types[type] = (c.types[type] || 0) + 1;
    if (rowStatus(row) !== 'Paid') c.active++;
  });

  const rate = getActiveRbxRate();
  return [...map.values()].map(c => {
    const fav = Object.entries(c.types).sort((a, b) => b[1] - a[1])[0];
    return { ...c, value: phpToActive(c.fiatPhp) + c.robux * rate, favorite: fav ? fav[0] : '' };
  });
}

function renderClients() {
  const grid = document.getElementById('clientGrid');
  if (!grid) return;
  const all = buildClients();
  document.getElementById('nav-clients').innerText = all.length;

  const query = (document.getElementById('clientSearch')?.value || '').trim().toLowerCase();
  const sort = document.getElementById('clientSort')?.value || 'spent';
  const sorters = {
    spent: (a, b) => b.value - a.value,
    orders: (a, b) => b.orders - a.orders || b.value - a.value,
    recent: (a, b) => (b.lastDate || 0) - (a.lastDate || 0),
    name: (a, b) => a.name.localeCompare(b.name)
  };
  clientCache = all
    .filter(c => !query || c.name.toLowerCase().includes(query) || c.email.toLowerCase().includes(query))
    .sort(sorters[sort] || sorters.spent);

  if (clientCache.length === 0) {
    grid.innerHTML = `
      <div class="card empty" style="grid-column: 1 / -1">
        <i class="fa-solid fa-user-group"></i>
        <strong>${query ? 'No matching clients' : 'No clients yet'}</strong>
        <span>${query ? 'Try a different search.' : 'Clients appear here as you add commissions with a client name.'}</span>
      </div>`;
    return;
  }

  grid.innerHTML = clientCache.map((c, i) => {
    const [a1, a2] = avatarColors(c.name);
    const split = [];
    if (c.fiatPhp > 0) split.push(formatFiat(phpToActive(c.fiatPhp)));
    if (c.robux > 0) split.push(formatRobux(c.robux));
    return `
      <div class="card client-card">
        <div class="client-top">
          <span class="avatar" style="--a1:${a1};--a2:${a2}">${escapeHtml(c.name.charAt(0).toUpperCase())}</span>
          <div class="client-id">
            <div class="client-name">${escapeHtml(c.name)}</div>
            <div class="client-email">${c.email ? escapeHtml(c.email) : 'No email saved'}</div>
          </div>
          ${c.active ? `<span class="status-pill progress">${c.active} active</span>` : ''}
        </div>
        <div class="client-stats">
          <div>
            <div class="eyebrow">Total value</div>
            <div class="client-big">${escapeHtml(formatFiat(c.value))}</div>
            ${c.robux > 0 ? `<div class="client-sub">${escapeHtml(split.join(' + '))}</div>` : ''}
          </div>
          <div>
            <div class="eyebrow">Orders</div>
            <div class="client-big">${c.orders}</div>
          </div>
          <div>
            <div class="eyebrow">Last order</div>
            <div class="client-big small">${formatShortDate(c.lastDate)}</div>
          </div>
        </div>
        ${c.favorite ? `<div class="client-fav"><i class="fa-solid fa-heart"></i>Usually orders <b>${escapeHtml(c.favorite)}</b></div>` : ''}
        <div class="client-actions">
          <button class="btn btn-ghost" onclick="showClientOrders(${i})"><i class="fa-solid fa-table-cells"></i>View orders</button>
          ${c.email ? `<button class="btn btn-ghost" onclick="emailClient(${i})"><i class="fa-solid fa-envelope"></i>Email</button>` : ''}
        </div>
      </div>`;
  }).join('');
}

function showClientOrders(i) {
  const c = clientCache[i];
  if (!c) return;
  document.getElementById('ledgerSearch').value = c.name;
  statusFilter = 'All';
  switchTab('sheet');
  renderStatusChips();
  renderSheets();
}

function emailClient(i) {
  const c = clientCache[i];
  if (c && c.email) window.open(`mailto:${encodeURIComponent(c.email).replace(/%40/g, '@')}`, '_blank');
}

// ---------- Automatic backups ----------
async function openBackups() {
  const list = document.getElementById('backupList');
  list.innerHTML = '<div class="empty"><span>Loading…</span></div>';
  document.getElementById('backupsModal').classList.remove('hidden');
  const backups = await window.api.listBackups();

  if (!backups.length) {
    list.innerHTML = `
      <div class="empty">
        <i class="fa-solid fa-clock-rotate-left"></i>
        <strong>No backups yet</strong>
        <span>One is made each day you use the app (once your ledger has records).</span>
      </div>`;
    return;
  }

  list.innerHTML = backups.map(b => {
    const when = new Date(b.time);
    const title = b.kind === 'daily'
      ? `Daily · ${when.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}`
      : `Before a change · ${when.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`;
    return `
      <div class="backup-row">
        <span class="backup-icon ${b.kind}"><i class="fa-solid ${b.kind === 'daily' ? 'fa-calendar-day' : 'fa-shield-halved'}"></i></span>
        <div class="backup-main">
          <div class="backup-title">${escapeHtml(title)}</div>
          <div class="backup-meta">${b.records} record${b.records === 1 ? '' : 's'}</div>
        </div>
        <button class="btn btn-ghost" onclick="restoreBackup('${escapeHtml(b.name)}', ${b.records})">Restore</button>
      </div>`;
  }).join('');
}

function closeBackups() {
  document.getElementById('backupsModal').classList.add('hidden');
}

async function restoreBackup(name, records) {
  if (!confirm(`Restore this backup (${records} record${records === 1 ? '' : 's'})?\n\nYour current ledger is saved as a safety backup first, so you can switch back.`)) return;
  const result = await window.api.restoreBackup(name);
  if (result.success && result.data) {
    applyLoadedData(result.data);
    syncCurrencyControls();
    updateUI();
    closeBackups();
    showToast('Backup restored');
  } else {
    showToast(`Restore failed: ${result.error || 'unknown error'}`, 'error');
  }
}

// ---------- Backup / restore ----------
async function exportBackupData() {
  try {
    const result = await window.api.exportBackup();
    if (result.success) showToast("Backup exported");
    else if (result.error) showToast(`Export failed: ${result.error}`, 'error');
  } catch (err) {
    showToast("Something went wrong while exporting", 'error');
    console.error(err);
  }
}

async function importBackupData() {
  if (appState.commissions.length > 0 && !confirm(`Importing a backup replaces your current ledger (${appState.commissions.length} record${appState.commissions.length === 1 ? '' : 's'}).

Tip: export a backup first if you might want them back.

Continue?`)) return;
  try {
    const result = await window.api.importBackup();
    if (result.success && result.data) {
      applyLoadedData(result.data);
      saveData(); // store any repaired row ids
      syncCurrencyControls();
      updateUI();
      showToast("Ledger restored from backup");
    } else if (result.error) {
      showToast(`Restore failed: ${result.error}`, 'error');
    }
  } catch (err) {
    showToast("Something went wrong while importing", 'error');
    console.error(err);
  }
}

async function resetToDefaultData() {
  if (!confirm("This resets your ledger to a blank state. All records will be removed.\n\nContinue?")) return;
  try {
    const result = await window.api.clearData();
    if (result.success) {
      appState.commissions = [];
      appState.currency = 'PHP';
      appState.rbxRateUsd = 0.0038;
      syncCurrencyControls();
      updateUI();
      showToast("Ledger reset");
    } else if (result.error) {
      showToast(`Reset failed: ${result.error}`, 'error');
    }
  } catch (err) {
    showToast("Something went wrong while resetting", 'error');
    console.error(err);
  }
}

async function clearAllData() {
  if (!confirm("This permanently deletes every record in your ledger. It can't be undone unless you have a backup file.\n\nClear everything?")) return;
  try {
    const result = await window.api.clearData();
    if (result.success && result.data) {
      // Records are wiped; the display currency and Robux rate settings are kept
      appState.commissions = [];
      await saveData();
      syncCurrencyControls();
      updateUI();
      showToast("All records cleared");
    } else if (result.error) {
      showToast(`Clear failed: ${result.error}`, 'error');
    }
  } catch (err) {
    showToast("Something went wrong while clearing", 'error');
    console.error(err);
  }
}

// ---------- Theme ----------
let currentThemeMode = 'default';
let currentThemeHue = 280;
let chartThemeFrame = null;

function setThemeMode(mode) {
  currentThemeMode = mode === 'custom' ? 'custom' : 'default';
  localStorage.setItem('celestial-theme-mode', currentThemeMode);

  const isCustom = currentThemeMode === 'custom';
  document.body.classList.toggle('theme-custom', isCustom);
  document.getElementById('themeHueSlider').disabled = !isCustom;
  document.getElementById('sliderWrapper').classList.toggle('disabled', !isCustom);
  document.getElementById('themeBtnCustom').classList.toggle('active', isCustom);
  document.getElementById('themeBtnDefault').classList.toggle('active', !isCustom);

  updateTheme(currentThemeHue, false);
}

function updateTheme(hue, save = true) {
  currentThemeHue = hue;
  if (save) localStorage.setItem('celestial-theme-hue', hue);
  document.documentElement.style.setProperty('--theme-hue', hue);
  const slider = document.getElementById('themeHueSlider');
  if (slider) slider.value = hue;

  // Repaint the chart in the new colors (at most once per frame while dragging)
  if (chartThemeFrame) cancelAnimationFrame(chartThemeFrame);
  chartThemeFrame = requestAnimationFrame(() => {
    chartThemeFrame = null;
    if (chartInstance) renderChart();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  currentThemeHue = localStorage.getItem('celestial-theme-hue') || '280';
  setThemeMode(localStorage.getItem('celestial-theme-mode') || 'default');
});

// ---------- Expose to inline handlers ----------
Object.assign(window, {
  exportBackupData, importBackupData, clearAllData, resetToDefaultData,
  switchTab, addRow, changeRowCurrency, saveAllChanges, updateRowField, updatePriceField, deleteRow,
  parseVGenInput, commitParsedInvoice, clearParsedInvoice, handleManualSubmit,
  openReceipt, closeReceipt, hideBanner, downloadReceiptAsTxt, sendReceiptViaEmail,
  saveExchangeRate, changeCurrency, setThemeMode, updateTheme,
  triggerFileInput, handleFileSelect, renderSheets,
  updateDateField, updateStatus, setStatusFilter, filterLedgerByStatus, undoDelete,
  renderClients, showClientOrders, emailClient, openBackups, closeBackups, restoreBackup,
  toggleDiscord, updatePaymentPlan, updateSplitDate, setPlanView,
  checkForUpdates, installUpdate
});
