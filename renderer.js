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

// Safe offline fallback rates (1 PHP = X of each currency)
const PHP_TO_CURRENCY = {
  PHP: 1,
  USD: 0.0162,  // 1 USD ≈ 61.7 PHP
  EUR: 0.0142,  // 1 EUR ≈ 70.4 PHP
  GBP: 0.0120,  // 1 GBP ≈ 83.3 PHP
  CAD: 0.0228,  // 1 CAD ≈ 43.9 PHP
  AUD: 0.0232,  // 1 AUD ≈ 43.1 PHP
  SGD: 0.0209,  // 1 SGD ≈ 47.8 PHP
  JPY: 2.6293,  // 1 JPY ≈ 0.38 PHP
  KRW: 24.1353  // 1 KRW ≈ 0.04 PHP
};

let appState = {
  commissions: [],
  rbxRateUsd: 0.0038, // Preset to the Official DevEx 2026 Cash-out Rate ($0.0038 USD per Robux)
  currency: 'PHP'
};

let chartInstance = null;
let selectedReceipt = null;

// Dynamically fetch live exchange rates from the web to keep everything accurate
fetch("https://open.er-api.com/v6/latest/PHP")
    .then(response => {
        if (!response.ok) throw new Error("Network request failed");
        return response.json();
    })
    .then(data => {
        if (data && data.result === "success" && data.rates) {
            Object.assign(PHP_TO_CURRENCY, data.rates);
            console.log("Live currency rates updated successfully!", PHP_TO_CURRENCY);
            // Refresh UI with the live economic rates
            updateUI();
            const rateInput = document.getElementById('rbxRateInput');
            if (rateInput) {
                rateInput.value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
            }
        }
    })
    .catch(err => {
        console.warn("Using offline backup rates. Reason:", err.message);
    });

// Calculate the Robux conversion rate for whatever currency is currently active
function getActiveRbxRate() {
  const usdToPhp = PHP_TO_CURRENCY.USD || 0.0162;
  const activeToPhp = PHP_TO_CURRENCY[appState.currency] || 1;
  
  // Convert rbxRateUsd to PHP first, then scale it to the active currency
  return (appState.rbxRateUsd / usdToPhp) * activeToPhp;
}

// Initialize data loading from main thread
window.addEventListener('DOMContentLoaded', async () => {
  const data = await window.api.getData();
  appState.commissions = data.commissions || [];
  appState.currency = data.currency || 'PHP';
  
  // If rbxRateUsd isn't in their saved file yet, default it to the standard DevEx rate
  appState.rbxRateUsd = data.rbxRateUsd !== undefined ? data.rbxRateUsd : 0.0038;

  document.getElementById('rbxRateInput').value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
  document.getElementById('currencySelector').value = appState.currency;
  document.getElementById('rbxRateCurrLabel').innerText = appState.currency;
  
  document.querySelectorAll('#prevCurrency option[value="Money"], #mCurrency option[value="Money"]').forEach(opt => {
    opt.textContent = `Fiat (${appState.currency})`;
  });

  // Automatically save manually updated exchange rates on input change
  document.getElementById('rbxRateInput').addEventListener('change', saveExchangeRate);

  // Setup drag and drop for VGen invoice uploads
  setupDragAndDrop();

  updateUI();
});

// Change active display currency & let the USD-anchored system handle the scaling
function changeCurrency(newCurrency) {
  if (!CURRENCY_CONFIG[newCurrency]) return;

  appState.currency = newCurrency;

  // Update visual UI selectors
  document.getElementById('rbxRateInput').value = formatRbxRateForInput(getActiveRbxRate(), newCurrency);
  document.getElementById('rbxRateCurrLabel').innerText = newCurrency;

  // Update "Money" options in parser and manual forms
  document.querySelectorAll('#prevCurrency option[value="Money"], #mCurrency option[value="Money"]').forEach(opt => {
    opt.textContent = `Fiat (${newCurrency})`;
  });

  saveData();
  updateUI();
  showToast(`Currency switched to ${CURRENCY_CONFIG[newCurrency].name} (${newCurrency})!`);
}

// Helper: Format Robux rates logically (keeps fractional precision for USD/EUR, but 2 decimals for PHP/JPY)
function formatRbxRateForInput(rate, currency) {
  if (rate < 0.1) {
    return Number(rate.toFixed(5)); // High-precision decimals for currencies like USD, EUR, CAD
  }
  return Number(rate.toFixed(2)); // Standard decimals for larger currencies
}

// Helper: convert a stored PHP value to the active display currency
function phpToActive(phpAmount) {
  const rate = PHP_TO_CURRENCY[appState.currency] || 1;
  return phpAmount * rate;
}

// Helper: convert an active display currency value back to stored PHP base
function activeToPhp(amount) {
  const rate = PHP_TO_CURRENCY[appState.currency] || 1;
  return amount / rate;
}

// Manually save custom user-entered exchange rates (converts it back to USD base to save)
function saveExchangeRate() {
  const rateInput = document.getElementById('rbxRateInput');
  const enteredRate = parseFloat(rateInput.value) || 0.23; // fallback to roughly 0.23 PHP
  
  const usdToPhp = PHP_TO_CURRENCY.USD || 0.0162;
  const activeToPhp = PHP_TO_CURRENCY[appState.currency] || 1;
  
  // Calculate what their entered rate equates to in USD base
  appState.rbxRateUsd = (enteredRate / activeToPhp) * usdToPhp;
  
  saveData();
  updateUI();
  showToast(`Exchange rate saved! (Base: $${appState.rbxRateUsd.toFixed(5)} USD)`);
}

// Switch view panels (Tabs)
function switchTab(tabId) {
  document.querySelectorAll('.tab-content').forEach(el => el.classList.add('hidden'));
  document.querySelectorAll('.nav-btn').forEach(el => el.classList.remove('active'));
  
  document.getElementById(`tab-${tabId}`).classList.remove('hidden');
  document.getElementById(`btn-${tabId}`).classList.add('active');
}

// Global UI Rendering & Calculations Engine
function updateUI() {
  calculateStats();
  renderSheets();
  renderChart();
}

function calculateStats() {
  let totalRobux = 0;
  let totalMoney = 0;
  let robuxCount = 0;
  let moneyCount = 0;
  const sourcesMap = {};

  appState.commissions.forEach(c => {
    const price = parseFloat(c.price) || 0;
    const tip = parseFloat(c.tip) || 0;
    const total = price + tip;

    const source = c.appOrdered || 'Unknown';
    sourcesMap[source] = (sourcesMap[source] || 0) + 1;

    if (c.currency === 'Robux') {
      totalRobux += total;
      robuxCount++;
    } else {
      totalMoney += total;
      moneyCount++;
    }
  });

  const activeRbxRate = getActiveRbxRate();
  const robuxToActive = totalRobux * activeRbxRate;
  const totalMoneyActive = phpToActive(totalMoney);
  const combinedIncome = totalMoneyActive + robuxToActive;

  // Format and update card indicators
  document.getElementById('stat-money').innerText = formatFiat(totalMoneyActive);
  document.getElementById('stat-robux').innerText = `${totalRobux.toLocaleString('en-US')} rbx`;
  document.getElementById('stat-robux-val').innerText = `≈ ${formatFiat(robuxToActive)} equivalent`;
  document.getElementById('stat-combined').innerText = formatFiat(combinedIncome);
  
  // Share calculation
  const robuxRatio = combinedIncome > 0 ? Math.round((robuxToActive / combinedIncome) * 100) : 0;
  const moneyRatio = combinedIncome > 0 ? (100 - robuxRatio) : 0;
  document.getElementById('stat-ratio').innerText = `${robuxRatio}% rbx / ${moneyRatio}% ${appState.currency}`;

  // General detail tallies
  document.getElementById('stat-total-count').innerText = appState.commissions.length;
  
  const avgMoney = moneyCount > 0 ? (totalMoneyActive / moneyCount) : 0;
  const avgRobux = robuxCount > 0 ? (totalRobux / robuxCount) : 0;
  
  document.getElementById('stat-avg-money').innerText = formatFiat(avgMoney);
  document.getElementById('stat-avg-robux').innerText = `${Math.round(avgRobux).toLocaleString('en-US')} rbx`;

  // Find most frequent lead source
  let topSrc = 'None';
  let maxCount = 0;
  Object.entries(sourcesMap).forEach(([src, count]) => {
    if (count > maxCount) {
      maxCount = count;
      topSrc = src;
    }
  });
  document.getElementById('top-source').innerText = `${topSrc} (${maxCount} orders)`;
}

// Generate Sheet Grid Rows
function renderSheets() {
  const tbody = document.getElementById('ledgerBody');
  tbody.innerHTML = '';

  appState.commissions.forEach((row, index) => {
    const tr = document.createElement('tr');
    tr.className = 'hover:bg-white/[0.02] transition-colors';
    
    // Formatting variables for displays
    const priceActive = row.currency === 'Robux' ? parseFloat(row.price) : phpToActive(parseFloat(row.price));
    const tipActive   = row.currency === 'Robux' ? parseFloat(row.tip)   : phpToActive(parseFloat(row.tip));
    const cfg = CURRENCY_CONFIG[appState.currency] || CURRENCY_CONFIG.PHP;
    const formattedPrice = row.currency === 'Robux' ? `${row.price} rbx` : `${cfg.symbol} ${priceActive.toFixed(cfg.decimals)}`;
    const formattedTip   = row.tip > 0 ? (row.currency === 'Robux' ? `${row.tip} rbx` : `${cfg.symbol} ${tipActive.toFixed(cfg.decimals)}`) : '';

    // Render client field with an added small email sub-input inside the cell to save table space!
    tr.innerHTML = `
      <td class="p-3 text-center text-slate-500 font-mono">${index + 1}</td>
      <td class="p-1"><input type="text" value="${row.dateOrdered}" class="sheet-input" onchange="updateRowField(${row.id}, 'dateOrdered', this.value)"></td>
      <td class="p-1"><input type="text" value="${row.commissionType}" class="sheet-input font-medium text-pink-400" onchange="updateRowField(${row.id}, 'commissionType', this.value)"></td>
      <td class="p-1 text-right"><input type="text" value="${formattedPrice}" class="sheet-input text-right font-mono text-emerald-400" onchange="updatePriceField(${row.id}, 'price', this.value)"></td>
      <td class="p-1 text-right"><input type="text" value="${formattedTip}" class="sheet-input text-right font-mono text-yellow-400" onchange="updatePriceField(${row.id}, 'tip', this.value)"></td>
      <td class="p-1"><input type="text" value="${row.appOrdered}" class="sheet-input" onchange="updateRowField(${row.id}, 'appOrdered', this.value)"></td>
      <td class="p-1"><input type="text" value="${row.appPaid}" class="sheet-input" onchange="updateRowField(${row.id}, 'appPaid', this.value)"></td>
      <td class="p-1"><input type="text" value="${row.datePaid}" class="sheet-input" onchange="updateRowField(${row.id}, 'datePaid', this.value)"></td>
      <td class="p-1">
  <input type="text" value="${row.client}" class="sheet-input font-bold" onchange="updateRowField(${row.id}, 'client', this.value)">
</td>

<td class="p-1">
  <input type="email" placeholder="Email (optional)" value="${row.clientEmail || ''}" class="sheet-input text-xs text-slate-400" onchange="updateRowField(${row.id}, 'clientEmail', this.value)">
</td>
      <td class="p-1">
        <select class="sheet-input font-bold bg-slate-900 text-white" onchange="updateRowField(${row.id}, 'currency', this.value); updateUI();">
          <option value="Money" ${row.currency === 'Money' ? 'selected' : ''}>Money</option>
          <option value="Robux" ${row.currency === 'Robux' ? 'selected' : ''}>Robux</option>
        </select>
      </td>
      <td class="p-3 text-center flex items-center justify-center gap-2">
        <button onclick="openReceipt(${row.id})" class="text-cyan-400 hover:text-cyan-300 px-2 py-1 rounded hover:bg-cyan-500/10 transition" title="View Receipt Docket"><i class="fa-solid fa-receipt"></i></button>
        <button onclick="deleteRow(${row.id})" class="text-pink-500 hover:text-pink-400 px-2 py-1 rounded hover:bg-pink-500/10 transition" title="Delete Row"><i class="fa-solid fa-trash-can"></i></button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

// Inline spreadsheet parsing rules
function updateRowField(rowId, fieldName, value) {
  const target = appState.commissions.find(c => c.id === rowId);
  if (target) {
    target[fieldName] = value;
    saveData();
    calculateStats();
    renderChart();
  }
}

function updatePriceField(rowId, fieldName, value) {
  const target = appState.commissions.find(c => c.id === rowId);
  if (target) {
    let numStr = value.replace(/[^\d.-]/g, '');
    let val = parseFloat(numStr) || 0;
    
    // Safely convert back to database's PHP base structure if the row currency is fiat
    target[fieldName] = target.currency === 'Robux' ? val : activeToPhp(val);
    saveData();
    updateUI();
  }
}

// Add raw database entry lines
function addRow() {
  const nextId = appState.commissions.length > 0 ? Math.max(...appState.commissions.map(c => c.id)) + 1 : 1;
  const newRow = {
    id: nextId,
    dateOrdered: "July 15 2026",
    commissionType: "New Commission Type",
    price: 0,
    tip: 0,
    appOrdered: "VGEN",
    appPaid: "VGEN",
    datePaid: "July 15 2026",
    client: "Client Name",
    clientEmail: "", // Track Email natively
    currency: "Money"
  };

  appState.commissions.push(newRow);
  saveData();
  updateUI();
  showToast("Blank record row appended to sheets!");
}

function deleteRow(rowId) {
  appState.commissions = appState.commissions.filter(c => c.id !== rowId);
  saveData();
  updateUI();
  showToast("Record row deleted.");
}

// Write appState storage data back to main thread
async function saveData() {
  await window.api.saveData(appState);
}

function saveAllChanges() {
  saveData();
  showToast("All current changes saved safely!");
}

// Setup and update the dynamic performance line/bar chart
function renderChart() {
  const ctx = document.getElementById('monthlyChart').getContext('2d');
  
  // 1. 🗓️ DYNAMIC GENERATION: Automatically build a rolling list of the last 5 months
  const monthsLabels = [];
  const monthNamesDisplay = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  
  const currentMonthIdx = new Date().getMonth(); // Dynamic current month index (0-11)
  
  for (let i = 4; i >= 0; i--) {
    let m = currentMonthIdx - i;
    if (m < 0) m += 12; // Wrap around safely if crossing into the previous year
    monthsLabels.push(monthNamesDisplay[m]);
  }
  
  const robuxDataset = [0, 0, 0, 0, 0];
  const fiatDataset = [0, 0, 0, 0, 0];

  // 2. 🧠 SMART MATCHING: Process records into their correct dynamic monthly slots
  appState.commissions.forEach(c => {
    const total = (parseFloat(c.price) || 0) + (parseFloat(c.tip) || 0);
    const dateStr = c.datePaid || c.dateOrdered || "";
    if (!dateStr) return;
    
    let targetMonthIdx = -1;
    const parsedDate = new Date(dateStr);
    
    // Convert string to reliable month integer to crush the "Jun" vs "June" typo bug
    if (!isNaN(parsedDate.getTime())) {
      targetMonthIdx = parsedDate.getMonth();
    } else {
      // String parsing safety fallback
      const lowerStr = dateStr.toLowerCase();
      const shortMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
      for (let m = 0; m < 12; m++) {
        if (lowerStr.includes(shortMonths[m])) {
          targetMonthIdx = m;
          break;
        }
      }
    }

    if (targetMonthIdx !== -1) {
      const targetMonthName = monthNamesDisplay[targetMonthIdx];
      const displayIdx = monthsLabels.indexOf(targetMonthName);
      
      // If the month falls inside our dynamic 5-month display layout window, count it!
      if (displayIdx !== -1) {
        if (c.currency === 'Robux') {
          robuxDataset[displayIdx] += total;
        } else {
          fiatDataset[displayIdx] += phpToActive(total);
        }
      }
    }
  });

  if (chartInstance) {
    chartInstance.destroy();
  }

  // 3. Render the dynamic UI element
  chartInstance = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: monthsLabels, // Connected directly to our dynamic list
      datasets: [
        {
          label: 'Robux Earned (rbx)',
          data: robuxDataset,
          backgroundColor: 'rgba(234, 179, 8, 0.45)',
          borderColor: 'rgba(234, 179, 8, 1)',
          borderWidth: 2,
          borderRadius: 8,
          yAxisID: 'y'
        },
        {
          label: `Fiat Earned (${appState.currency})`,
          data: fiatDataset,
          backgroundColor: 'rgba(236, 72, 153, 0.45)',
          borderColor: 'rgba(236, 72, 153, 1)',
          borderWidth: 2,
          borderRadius: 8,
          yAxisID: 'y1'
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          labels: { color: '#94a3b8', font: { family: 'sans-serif', weight: 'bold' } }
        }
      },
      scales: {
        x: {
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#94a3b8' }
        },
        y: {
          type: 'linear',
          display: true,
          position: 'left',
          grid: { color: 'rgba(255, 255, 255, 0.05)' },
          ticks: { color: '#eab308' },
          title: { display: true, text: 'Robux (rbx)', color: '#eab308' }
        },
        y1: {
          type: 'linear',
          display: true,
          position: 'right',
          ticks: { color: '#ec4899' },
          title: { display: true, text: `Fiat (${appState.currency})`, color: '#ec4899' },
          grid: { drawOnChartArea: false }
        }
      }
    }
  });
}

// Helper: format a fiat amount in current currency
function formatFiat(amount) {
  const cfg = CURRENCY_CONFIG[appState.currency] || CURRENCY_CONFIG.PHP;
  return `${cfg.symbol} ${amount.toLocaleString('en-US', { minimumFractionDigits: cfg.decimals, maximumFractionDigits: cfg.decimals })}`;
}

// VGen Invoice Parser Regex Logic (Upgraded with auto-email capture!)
function parseVGenInvoice(text) {
  // Normalize all multi-spaces and newlines into a clean continuous string
  const cleanText = text.replace(/\s+/g, ' ');

  const parsed = {
    client: 'Client Name',
    clientEmail: 'Not found',
    commissionType: 'Commission Service Type',
    price: 0,
    tip: 0.00, 
    datePaid: '',
    appPaid: 'VGen'
  };

  // 1. Extract Client Name
  const clientMatch = cleanText.match(/BILL TO\s+(.*?)\s+@/i);
  if (clientMatch && clientMatch[1]) {
    parsed.client = clientMatch[1].trim();
  }

  // 2. Extract Commission Type
  const serviceMatch = cleanText.match(/AMOUNT\s*\(USD\)\s+(.*?)\s+Milestone/i);
  if (serviceMatch && serviceMatch[1]) {
    parsed.commissionType = serviceMatch[1].trim();
  } else {
    const fallbackService = cleanText.match(/AMOUNT\s*\(USD\)\s+(.*?)\s+\d+\s+\$/i);
    if (fallbackService && fallbackService[1]) {
      parsed.commissionType = fallbackService[1].trim();
    }
  }

  // 3. Extract Invoice Date
  const dateMatch = cleanText.match(/INVOICE DATE\s+([A-Za-z]{3}\s+\d{1,2},\s+\d{4})/i);
  if (dateMatch && dateMatch[1]) {
    parsed.datePaid = dateMatch[1].trim();
  }

  // 4. Extract Payment Platform
  const platformMatch = cleanText.match(/Paid with\s+([A-Za-z0-9]+)/i);
  if (platformMatch && platformMatch[1]) {
    parsed.appPaid = platformMatch[1].trim();
  }

  // 5. 💡 EXTRACTION UPGRADE: Handle Tips Safely
  // Looks for "Tip" followed by a currency number anywhere in the transaction breakdown
  const tipMatch = cleanText.match(/Tip\s*.*?([\d.,]+)/i);
  if (tipMatch && tipMatch[1]) {
    // FIXED: Correctly targeting tipMatch instead of priceMatch
    parsed.tip = parseFloat(tipMatch[1].replace(/,/g, '')) || 0;
  }

  // 6. Extract Total Gross Paid (PHP)
  let totalGross = 0;
  const priceMatch = cleanText.match(/Client total paid\s*.*?([\d.,]+)/i);
  if (priceMatch && priceMatch[1]) {
    totalGross = parseFloat(priceMatch[1].replace(/,/g, '')) || 0;
  } else {
    const totalReceivedMatch = cleanText.match(/Total received\s*\(PHP\)\s*.*?([\d.,]+)/i);
    if (totalReceivedMatch && totalReceivedMatch[1]) {
      totalGross = parseFloat(totalReceivedMatch[1].replace(/,/g, '')) || 0;
    }
  }

  // 7. 🧠 THE AUTO-SEPARATOR MATH:
  // If there's a tip, subtract it from the gross total so Base Price stays accurate!
  if (parsed.tip > 0 && totalGross > parsed.tip) {
    parsed.price = totalGross - parsed.tip;
  } else {
    parsed.price = totalGross;
  }

  return parsed;
}

function parseVGenInput() {
  try {
    const textBox = document.getElementById('vgenPasteBox');
    if (!textBox) return;

    const text = textBox.value;
    if (!text.trim()) return;

    const data = parseVGenInvoice(text);
    const allInputs = document.querySelectorAll('input, select, textarea');
    
    allInputs.forEach(input => {
      const id = (input.id || '').toLowerCase();
      const name = (input.name || '').toLowerCase();
      const placeholder = (input.placeholder || '').toLowerCase();

      if (id === 'vgenpastebox') return;

      // 💡 INTERCEPT TIPS FIRST: Stops tip fields from being grabbed by generic "amount" checks
      if (id.includes('tip')) {
        input.value = data.tip.toFixed(2);
      } 
      // Handle Email
      else if (id.includes('email') || name.includes('email') || placeholder.includes('email')) {
        input.value = data.clientEmail; 
      } 
      // Handle Client Name
      else if (id.includes('client') || name.includes('client') || placeholder.includes('client')) {
        input.value = data.client;
      }
      // Handle Commission Type
      else if (id.includes('commission') || id.includes('service') || (id.includes('type') && !id.includes('currency'))) {
        input.value = data.commissionType;
      }
      // Handle Base Price / Base Amount
      else if (id.includes('base') || id.includes('price') || (id.includes('amount') && !id.includes('tip'))) {
        input.value = data.price;
      }
      // Handle Date Received
      else if (id.includes('date') || name.includes('date') || id.includes('received')) {
        input.value = data.datePaid;
      }
      // Handle Platform Processed
      else if (id.includes('platform') || name.includes('platform') || id.includes('app') || id.includes('processed')) {
        input.value = data.appPaid;
      }
    });

  } catch (error) {
    console.error("Error inside parseVGenInput:", error);
  }
}

// Push preview to array dataset
function commitParsedInvoice() {
  const nextId = appState.commissions.length > 0 ? Math.max(...appState.commissions.map(c => c.id)) + 1 : 1;

  // Create a clean template for our new row
  const newRow = {
    id: nextId,
    dateOrdered: '',
    commissionType: '',
    price: 0,
    tip: 0,
    appOrdered: "VGEN",
    appPaid: 'VGen',
    datePaid: '',
    client: '',
    clientEmail: '',
    currency: 'Money'
  };

  // 🧠 SMART SCROLLER: Read from whatever boxes exist on the screen dynamically
  const previewInputs = document.querySelectorAll('input, select, textarea');
  let isRobux = false;

  previewInputs.forEach(input => {
    const id = (input.id || '').toLowerCase();
    const name = (input.name || '').toLowerCase();
    const placeholder = (input.placeholder || '').toLowerCase();

    if (id === 'vgenpastebox') return;

    // Read active Currency setting
    if (id.includes('currency')) {
      newRow.currency = input.value;
      if (input.value === 'Robux') isRobux = true;
    }
    // Read Tip Field
    else if (id.includes('tip')) {
      newRow.tip = parseFloat(input.value) || 0;
    } 
    // Read Email Field
    else if (id.includes('email') || name.includes('email') || placeholder.includes('email')) {
      newRow.clientEmail = input.value;
    } 
    // Read Client Name Field
    else if (id.includes('client') || name.includes('client') || placeholder.includes('client')) {
      newRow.client = input.value;
    } 
    // Read Commission Type Field
    else if (id.includes('commission') || id.includes('service') || (id.includes('type') && !id.includes('currency'))) {
      newRow.commissionType = input.value;
    } 
    // Read Base Price Field
    else if (id.includes('base') || id.includes('price') || (id.includes('amount') && !id.includes('tip'))) {
      newRow.price = parseFloat(input.value) || 0;
    } 
    // Read Date Field
    else if (id.includes('date') || name.includes('date') || id.includes('received')) {
      newRow.datePaid = input.value;
      newRow.dateOrdered = input.value;
    } 
    // Read Platform Field
    else if (id.includes('platform') || name.includes('platform') || id.includes('app') || id.includes('processed')) {
      newRow.appPaid = input.value;
    }
  });

  // Convert fiat currency amounts back to the PHP base structure inside your database
  if (!isRobux) {
    newRow.price = activeToPhp(newRow.price);
    newRow.tip = activeToPhp(newRow.tip);
  }

  // Push, save, update, and reset the drop utility box data caches
  appState.commissions.push(newRow);
  saveData();
  updateUI();

  const pasteBox = document.getElementById('vgenPasteBox');
  if (pasteBox) pasteBox.value = '';

  showToast("VGen invoice appended successfully!");
  switchTab('sheet');
}

// Manual Form Submission
function handleManualSubmit(e) {
  e.preventDefault();

  try {
    // 1. Calculate Next ID safely
    const commissions = appState?.commissions || [];
    const nextId = commissions.length > 0 ? Math.max(...commissions.map(c => c.id || 0)) + 1 : 1;

    // 2. Fetch input elements defensively
    const currency = document.getElementById('mCurrency')?.value || 'Money';
    const isRobux = currency === 'Robux';
    
    const rawPrice = parseFloat(document.getElementById('mPrice')?.value) || 0;
    const rawTip = parseFloat(document.getElementById('mTip')?.value) || 0;

    // Safe currency converter fallback if activeToPhp isn't defined
    const toPhp = (val) => (typeof activeToPhp === 'function' ? activeToPhp(val) : val);

    // 3. Build Record (Fixed ID: 'mEmail' instead of 'mClientEmail')
    const record = {
      id: nextId,
      dateOrdered: document.getElementById('mDateOrdered')?.value || '',
      commissionType: document.getElementById('mType')?.value || '',
      price: isRobux ? rawPrice : toPhp(rawPrice),
      tip: isRobux ? rawTip : toPhp(rawTip),
      appOrdered: document.getElementById('mAppOrdered')?.value || '',
      appPaid: document.getElementById('mAppPaid')?.value || '',
      datePaid: document.getElementById('mDatePaid')?.value || '',
      client: document.getElementById('mClient')?.value || '',
      clientEmail: document.getElementById('mEmail')?.value || '', // Fixed ID mismatch here
      currency: currency
    };

    // 4. Update App State & Trigger Re-renders
    if (!appState.commissions) appState.commissions = [];
    appState.commissions.push(record);

    if (typeof saveData === 'function') saveData();
    if (typeof updateUI === 'function') updateUI();

    // 5. Cleanup & Navigate
    document.getElementById('manualForm').reset();
    
    if (typeof showToast === 'function') {
      showToast("Manual commission record registered!");
    }

    if (typeof switchTab === 'function') {
      switchTab('sheet');
    }

  } catch (err) {
    console.error("Error saving manual commission:", err);
  }
}

// Drag & Drop event listener setups
function setupDragAndDrop() {
  const zone = document.getElementById('dropZone');
  if (!zone) return;
  
  ['dragenter', 'dragover'].forEach(name => {
    zone.addEventListener(name, (e) => {
      e.preventDefault();
      zone.classList.add('border-pink-500', 'bg-pink-500/5');
    }, false);
  });

  ['dragleave', 'drop'].forEach(name => {
    zone.addEventListener(name, (e) => {
      e.preventDefault();
      zone.classList.remove('border-pink-500', 'bg-pink-500/5');
    }, false);
  });

  // 💡 REPLACE JUST THIS DROP EVENT BLOCK INSIDE setupDragAndDrop():
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    zone.classList.remove('border-pink-500', 'bg-pink-500/5');

    const dt = e.dataTransfer;
    const files = dt.files;
    if (files.length > 0) {
      const file = files[0];
      
      // 1. If it's a PDF, automatically decode the binary data into clean text strings
      if (file.name.endsWith('.pdf') || file.type === 'application/pdf') {
        const reader = new FileReader();
        reader.onload = async function(evt) {
          try {
            // Point to the CDN worker to handle heavy processing seamlessly
            pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js';
            
            const typedarray = new Uint8Array(evt.target.result);
            const pdf = await pdfjsLib.getDocument(typedarray).promise;
            let extractedText = '';
            
            // Loop through every page of the PDF and harvest the clean text content
            for (let i = 1; i <= pdf.numPages; i++) {
              const page = await pdf.getPage(i);
              const textContent = await page.getTextContent();
              const pageText = textContent.items.map(item => item.str).join(' ');
              extractedText += pageText + '\n';
            }
            
            // Shove the beautifully clean, decoded text right into the box and run your parser
            document.getElementById('vgenPasteBox').value = extractedText;
            parseVGenInput();
            showToast("PDF decoded and parsed cleanly!");
          } catch (err) {
            console.error("PDF Decoding Error:", err);
            showToast("Failed to decode this PDF structure.");
          }
        };
        reader.readAsArrayBuffer(file);
        
      } else {
        // 2. Fallback: If it's a standard text file, read it normally like before
        const reader = new FileReader();
        reader.onload = function(evt) {
          document.getElementById('vgenPasteBox').value = evt.target.result;
          parseVGenInput();
        };
        reader.readAsText(file);
      }
    }
  }, false);
}

// Modal View Controls for Receipts
function openReceipt(id) {
  const row = appState.commissions.find(c => c.id === id);
  if (!row) return;

  selectedReceipt = row;

  // Format currency representation outputs
  const priceActive = row.currency === 'Robux' ? parseFloat(row.price) : phpToActive(parseFloat(row.price));
  const tipActive   = row.currency === 'Robux' ? parseFloat(row.tip)   : phpToActive(parseFloat(row.tip));
  const totalActive = priceActive + tipActive;
  const priceDisplay = row.currency === 'Robux' ? `${row.price} rbx` : formatFiat(priceActive);
  const tipDisplay   = row.currency === 'Robux' ? `${row.tip} rbx`   : formatFiat(tipActive);
  const totalDisplay = row.currency === 'Robux' ? `${row.price + row.tip} rbx` : formatFiat(totalActive);

  document.getElementById('recId').innerText = `#CELEST-${1000 + row.id}`;
  document.getElementById('recClient').innerText = row.client;
  document.getElementById('recClientEmail').innerText = row.clientEmail || 'N/A'; // Render details
  document.getElementById('recDate').innerText = row.datePaid || row.dateOrdered;
  document.getElementById('recSource').innerText = row.appOrdered;
  document.getElementById('recPayment').innerText = row.appPaid;
  document.getElementById('recItem').innerText = row.commissionType;
  document.getElementById('recBasePrice').innerText = priceDisplay;
  document.getElementById('recTip').innerText = tipDisplay;
  document.getElementById('recTotal').innerText = totalDisplay;

  // Toggle invoice indicator badges
  const badge = document.getElementById('vgenAttachmentBadge');
  if (row.appPaid.toLowerCase() === 'vgen') {
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  document.getElementById('receiptModal').classList.remove('hidden');
}

function closeReceipt() {
  document.getElementById('receiptModal').classList.add('hidden');
  selectedReceipt = null;
}

// Compile structured receipt text template
function generateReceiptTemplate(data) {
  const priceAct = data.currency === 'Robux' ? parseFloat(data.price) : phpToActive(parseFloat(data.price));
  const tipAct   = data.currency === 'Robux' ? parseFloat(data.tip)   : phpToActive(parseFloat(data.tip));
  const priceDisplay = data.currency === 'Robux' ? `${data.price} rbx` : formatFiat(priceAct);
  const tipDisplay   = data.currency === 'Robux' ? `${data.tip} rbx`   : formatFiat(tipAct);
  const totalDisplay = data.currency === 'Robux' ? `${data.price + data.tip} rbx` : formatFiat(priceAct + tipAct);

  return `
========================================
         CELESTIAL COMMISSION RECEIPT
========================================
Receipt ID:  #CELEST-${1000 + data.id}
Date:        ${data.datePaid || data.dateOrdered}
Client:      @${data.client}
----------------------------------------
Platform Ordered:   ${data.appOrdered}
Payment Processed:  ${data.appPaid}
----------------------------------------
ITEM: ${data.commissionType}
Base Price:   ${priceDisplay}
Tip Given:    ${tipDisplay}
----------------------------------------
TOTAL PAID:   ${totalDisplay}
========================================
       THANK YOU FOR YOUR SUPPORT!
========================================
  `.trim();
}

// Download local receipt files as structured text
function downloadReceiptAsTxt() {
  if (!selectedReceipt) return;
  const template = generateReceiptTemplate(selectedReceipt);

  const blob = new Blob([template], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `receipt_CELEST_${selectedReceipt.id}_${selectedReceipt.client}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  showToast("Receipt file downloaded successfully!");
}

// NEW: Pre-fills and drafts a transactional mail client layout for direct delivery to clients
function sendReceiptViaEmail() {
  if (!selectedReceipt) return;

  const data = selectedReceipt;
  const clientEmail = data.clientEmail || '';
  const subject = encodeURIComponent(`Celestial Commission Receipt [ID: #CELEST-${1000 + data.id}]`);
  const bodyText = encodeURIComponent(generateReceiptTemplate(data));

  // Opens standard desktop mail application (Outlook, Mail, etc.)
  const mailtoLink = `mailto:${clientEmail}?subject=${subject}&body=${bodyText}`;
  window.open(mailtoLink, '_blank');
  showToast("Receipt draft opened in default email client!");
}

// Flash popup notice toast helper
function showToast(msg) {
  const toast = document.getElementById('toast');
  document.getElementById('toastMsg').innerText = msg;
  toast.classList.remove('translate-y-20', 'opacity-0');
  toast.classList.add('translate-y-0', 'opacity-100');

  setTimeout(() => {
    toast.classList.remove('translate-y-0', 'opacity-100');
    toast.classList.add('translate-y-20', 'opacity-0');
  }, 2500);
}

// NEW: Export system data using Electron's native file dialogs
async function exportBackupData() {
  try {
    const result = await window.api.exportBackup();
    if (result.success) {
      showToast("Backup exported successfully!");
    } else if (result.error) {
      showToast(`Export failed: ${result.error}`);
    }
  } catch (err) {
    showToast("An error occurred during system export.");
    console.error(err);
  }
}

// NEW: Import external JSON files to replace application state securely
async function importBackupData() {
  try {
    const result = await window.api.importBackup();
    if (result.success && result.data) {
      // Re-hydrate the current appState from retrieved JSON properties
      appState.commissions = result.data.commissions || [];
      appState.currency = result.data.displayCurrency || result.data.currency || 'PHP';
      appState.rbxRateUsd = result.data.rbxRateUsd !== undefined ? result.data.rbxRateUsd : 0.0038;

      // Synchronize DOM structures and input parameters
      document.getElementById('rbxRateInput').value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
      document.getElementById('currencySelector').value = appState.currency;
      document.getElementById('rbxRateCurrLabel').innerText = appState.currency;

      updateUI();
      showToast("Ledger restored successfully!");
    } else if (result.error) {
      showToast(`Restore failed: ${result.error}`);
    }
  } catch (err) {
    showToast("An error occurred while mounting your backup file.");
    console.error(err);
  }
}

// NEW: Reset Database safely back to baseline
async function resetToDefaultData() {
  const confirmReset = confirm(
    "⚠️ WARNING: This will factory reset your ledger to baseline configurations. All metrics will be wiped.\n\nAre you sure you want to proceed?"
  );
  if (!confirmReset) return;

  try {
    const result = await window.api.clearData();
    if (result.success) {
      appState.commissions = [];
      appState.currency = 'PHP';
      appState.rbxRateUsd = 0.0038;

      document.getElementById('rbxRateInput').value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
      document.getElementById('currencySelector').value = appState.currency;
      document.getElementById('rbxRateCurrLabel').innerText = appState.currency;

      updateUI();
      showToast("System database reset successfully!");
    } else if (result.error) {
      showToast(`Reset failed: ${result.error}`);
    }
  } catch (err) {
    showToast("An error occurred during database reset.");
    console.error(err);
  }
}

// NEW: Complete ledger purge to clean slate
async function clearAllData() {
  const confirmClear = confirm(
    "⚠️ WARNING: This will permanently delete all records, statistics, and sheets. This action CANNOT be undone unless you have a backup file.\n\nAre you sure you want to completely clear your ledger?"
  );
  if (!confirmClear) return;

  try {
    const result = await window.api.clearData();
    if (result.success && result.data) {
      // Empty the runtime cache
      appState.commissions = [];
      appState.currency = result.data.displayCurrency || 'PHP';
      appState.rbxRateUsd = result.data.rbxRateUsd || 0.0038;

      // Sync visual inputs back to empty base
      document.getElementById('rbxRateInput').value = formatRbxRateForInput(getActiveRbxRate(), appState.currency);
      document.getElementById('currencySelector').value = appState.currency;
      document.getElementById('rbxRateCurrLabel').innerText = appState.currency;

      // Refresh layout engine
      updateUI();
      showToast("All database records cleared! Your ledger is now a blank slate.");
    } else if (result.error) {
      showToast(`Clear failed: ${result.error}`);
    }
  } catch (err) {
    showToast("An error occurred during database purge.");
    console.error(err);
  }
}
// 1. Triggers the hidden explorer when the drag-and-drop box is clicked
function triggerFileInput() {
  document.getElementById('vgenFileInput').click();
}

// 2. Handles file selection when using the File Explorer
function handleFileSelect(event) {
  const file = event.target.files[0];
  if (file) {
    processVGenFile(file);
  }
}

// 3. Sets up Drag-and-Drop Event Listeners
const dropZone = document.getElementById('dropZone');

if (dropZone) {
  // Prevent default browser behaviors for dragging files
  ['dragenter', 'dragover', 'dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, (e) => {
      e.preventDefault();
      e.stopPropagation();
    }, false);
  });

  // Visual cues on drag hover
  ['dragenter', 'dragover'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => {
      dropZone.classList.add('border-pink-500/50', 'bg-slate-800/20');
    }, false);
  });

  ['dragleave', 'drop'].forEach(eventName => {
    dropZone.addEventListener(eventName, () => {
      dropZone.classList.remove('border-pink-500/50', 'bg-slate-800/20');
    }, false);
  });

  // Handles files dropped onto the element
  dropZone.addEventListener('drop', (e) => {
    const dt = e.dataTransfer;
    const file = dt.files[0];
    if (file) {
      processVGenFile(file);
    }
  });
}

// 4. Core processing logic for files (both clicked & dropped)
function processVGenFile(file) {
  const reader = new FileReader();

  // Gentle warning/handling if they upload a PDF
 

  // Handle plain text transcripts or CSV files
  reader.onload = function(e) {
    const text = e.target.result;
    
    // Paste it straight into your pastebox so the user sees it
    document.getElementById('vgenPasteBox').value = text;
    
    // Automatically trigger your parser function to extract the details!
    if (typeof parseVGenInput === "function") {
      parseVGenInput();
    }
  };

  reader.readAsText(file);
}

// ==========================================
// THEME ENGINE (RAINBOW HUE SYSTEM)
// ==========================================

/**
 * Updates the global CSS Custom Property for Hue
 * @param {string|number} hue - Angle from 0 to 360
 */
function updateTheme(hue) {
  // Update the custom property on the document root
  document.documentElement.style.setProperty('--theme-hue', hue);
  
  // Save user's preference to local storage
  localStorage.setItem('celestial-theme-hue', hue);
  
  // Ensure the slider handle position aligns perfectly
  const slider = document.getElementById('themeHueSlider');
  if (slider) {
    slider.value = hue;
  }
}

// ==========================================
// OVERHAULED GLOBAL THEME ENGINE
// ==========================================

let currentThemeMode = 'default'; // 'default' or 'custom'
let currentThemeHue = 280;        // Initial Cosmic Purple

/**
 * Sets the main theme mode (Default vs Custom)
 * @param {string} mode - 'default' or 'custom'
 */
function setThemeMode(mode) {
  currentThemeMode = mode;
  localStorage.setItem('celestial-theme-mode', mode);

  const body = document.body;
  const slider = document.getElementById('themeHueSlider');
  const sliderWrapper = document.getElementById('sliderWrapper');
  const btnDefault = document.getElementById('themeBtnDefault');
  const btnCustom = document.getElementById('themeBtnCustom');

  // 1. Toggle body class for CSS adjustments
  if (mode === 'custom') {
    body.classList.add('theme-custom');
    slider.disabled = false;
    sliderWrapper.classList.remove('opacity-40', 'pointer-events-none');
    
    // Styling the Custom button as active
    btnCustom.className = "text-[10px] uppercase font-black px-2.5 py-1 rounded transition duration-150 theme-bg text-white shadow-md";
    btnDefault.className = "text-[10px] uppercase font-black px-2.5 py-1 rounded transition duration-150 text-slate-400 hover:text-white";
  } else {
    body.classList.remove('theme-custom');
    slider.disabled = true;
    sliderWrapper.classList.add('opacity-40', 'pointer-events-none');
    
    // Styling the Default button as active
    btnDefault.className = "text-[10px] uppercase font-black px-2.5 py-1 rounded transition duration-150 bg-slate-800 text-white shadow-md";
    btnCustom.className = "text-[10px] uppercase font-black px-2.5 py-1 rounded transition duration-150 text-slate-400 hover:text-white";
  }

  // 2. Sync layout with current values
  updateTheme(currentThemeHue, false);
}

/**
 * Updates the CSS custom variables and refreshes active graphs
 * @param {string|number} hue - Hue angle (0-360)
 * @param {boolean} save - Whether to write to localStorage
 */
function updateTheme(hue, save = true) {
  currentThemeHue = hue;
  if (save) {
    localStorage.setItem('celestial-theme-hue', hue);
  }

  // Update variables on document root
  document.documentElement.style.setProperty('--theme-hue', hue);
  
  const slider = document.getElementById('themeHueSlider');
  if (slider) slider.value = hue;

  // 3. Keep Chart.js in complete color harmony!
  updateChartThemeColors(hue);
}

/**
 * Automatically updates Chart.js colors to match the theme!
 */
function updateChartThemeColors(hue) {
  if (typeof monthlyChart !== 'undefined' && monthlyChart) {
    const isCustom = (currentThemeMode === 'custom');

    // Generate colors based on theme status
    const primaryColor = isCustom ? `hsl(${hue}, 85%, 60%)` : '#a855f7'; // purple-500
    const secondaryColor = isCustom ? `hsl(${(parseInt(hue) + 40) % 360}, 80%, 55%)` : '#ec4899'; // pink-500
    
    const primaryGlow = isCustom ? `hsla(${hue}, 85%, 60%, 0.1)` : 'rgba(168, 85, 247, 0.1)';
    const secondaryGlow = isCustom ? `hsla(${(parseInt(hue) + 40) % 360}, 80%, 55%, 0.1)` : 'rgba(236, 72, 153, 0.1)';

    if (monthlyChart.data && monthlyChart.data.datasets) {
      if (monthlyChart.data.datasets[0]) {
        monthlyChart.data.datasets[0].borderColor = primaryColor;
        monthlyChart.data.datasets[0].backgroundColor = primaryGlow;
      }
      if (monthlyChart.data.datasets[1]) {
        monthlyChart.data.datasets[1].borderColor = secondaryColor;
        monthlyChart.data.datasets[1].backgroundColor = secondaryGlow;
      }
      monthlyChart.update('none'); // Update without heavy animations for smoothness
    }
  }
}

// Automatically load preferences on app initialization
document.addEventListener('DOMContentLoaded', () => {
  const savedMode = localStorage.getItem('celestial-theme-mode') || 'default';
  const savedHue = localStorage.getItem('celestial-theme-hue') || '280';
  
  currentThemeHue = savedHue;
  setThemeMode(savedMode);
});

// Map database system handlers to window scope
window.exportBackupData = exportBackupData;
window.importBackupData = importBackupData;
window.clearAllData = clearAllData; // Exposed to DOM triggers
window.resetToDefaultData = resetToDefaultData; // Resolved undefined bug in old layout

// Expose functions globally to the window scope
window.switchTab = switchTab;
window.addRow = addRow;
window.saveAllChanges = saveAllChanges;
window.updateRowField = updateRowField;
window.updatePriceField = updatePriceField;
window.deleteRow = deleteRow;
window.parseVGenInput = parseVGenInput;
window.commitParsedInvoice = commitParsedInvoice;
window.handleManualSubmit = handleManualSubmit;
window.openReceipt = openReceipt;
window.closeReceipt = closeReceipt;
window.downloadReceiptAsTxt = downloadReceiptAsTxt;
window.sendReceiptViaEmail = sendReceiptViaEmail; // Exposed to window scope!
window.saveExchangeRate = saveExchangeRate;
window.changeCurrency = changeCurrency;