const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

// Set your App ID so Windows registers your custom taskbar icon
app.setAppUserModelId('com.celestial.dashboard');

const DATA_FILE = path.join(app.getPath('userData'), 'commissions_db.json');

// Initialize the database with a clean blank state for brand-new users
function initDB() {
  if (!fs.existsSync(DATA_FILE)) {
    // Write starting database file with a completely empty slate
    fs.writeFileSync(DATA_FILE, JSON.stringify({ 
      commissions: [], // 100% empty starting table!
      displayCurrency: 'PHP',
      rbxToPhp: 0.55,
      rbxToUsd: 0.007,
      usdToPhp: 57.50,
      rbxRateUsd: 0.0038
    }, null, 2));
  }
}

function createWindow() {
  // Chromium natively prefers PNG at runtime on all platforms (Windows/Mac/Linux)
  // This fixes the missing top-left window titlebar and taskbar icon!
  const iconPath = path.join(__dirname, 'assets', 'icon.png');

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    icon: iconPath, // <-- Beautiful, stable PNG icon for runtime window chrome
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    autoHideMenuBar: true,
    title: "Celestial Dashboard & Ledger"
  });

  // Using path.join guarantees the app loads successfully inside the packaged .asar file
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  initDB();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Database IPC endpoints
ipcMain.handle('get-data', () => {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    
    // Safety Fallbacks for older DB structures
    if (parsed.rbxToPhp === undefined) parsed.rbxToPhp = 0.55;
    if (parsed.rbxToUsd === undefined) parsed.rbxToUsd = 0.007;
    if (parsed.usdToPhp === undefined) parsed.usdToPhp = 57.50;
    if (parsed.rbxRateUsd === undefined) parsed.rbxRateUsd = 0.0038;
    if (parsed.displayCurrency === undefined) parsed.displayCurrency = 'PHP';
    if (parsed.commissions === undefined) parsed.commissions = [];
    
    return parsed;
  } catch (err) {
    // Return a pristine state if reading the file completely fails
    return { 
      commissions: [], 
      displayCurrency: 'PHP',
      rbxToPhp: 0.55,
      rbxToUsd: 0.007,
      usdToPhp: 57.50,
      rbxRateUsd: 0.0038
    };
  }
});

ipcMain.handle('save-data', (event, data) => {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Export active DB as a JSON backup
ipcMain.handle('export-backup', async (event) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { filePath } = await dialog.showSaveDialog(win, {
      title: 'Export Ledger Backup',
      defaultPath: path.join(app.getPath('downloads'), 'celestial_backup.json'),
      filters: [{ name: 'JSON Files', extensions: ['json'] }]
    });

    if (!filePath) return { cancelled: true };

    const data = fs.readFileSync(DATA_FILE, 'utf-8');
    fs.writeFileSync(filePath, data, 'utf-8');
    return { success: true, filePath };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Import JSON backup file to overwrite current app state
ipcMain.handle('import-backup', async (event) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const { filePaths } = await dialog.showOpenDialog(win, {
      title: 'Import Ledger Backup',
      filters: [{ name: 'JSON Files', extensions: ['json'] }],
      properties: ['openFile']
    });

    if (!filePaths || filePaths.length === 0) return { cancelled: true };

    const filePath = filePaths[0];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);

    // Validate if the backup file is somewhat accurate
    if (!parsed.commissions || !Array.isArray(parsed.commissions)) {
      throw new Error("Invalid backup structure. File is missing commission array.");
    }

    fs.writeFileSync(DATA_FILE, JSON.stringify(parsed, null, 2));
    return { success: true, data: parsed };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Overwrite and purge the database back to a completely blank slate
ipcMain.handle('clear-data', () => {
  try {
    const clearedConfig = {
      commissions: [], // Absolutely empty slate!
      displayCurrency: 'PHP',
      rbxToPhp: 0.55,
      rbxToUsd: 0.007,
      usdToPhp: 57.50,
      rbxRateUsd: 0.0038
    };
    fs.writeFileSync(DATA_FILE, JSON.stringify(clearedConfig, null, 2));
    return { success: true, data: clearedConfig };
  } catch (err) {
    return { success: false, error: err.message };
  }
});