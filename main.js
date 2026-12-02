const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

// Set your App ID so Windows registers your custom taskbar icon
app.setAppUserModelId('com.celestial.dashboard');

// Dev runs (npm start) use their own data folder so they never touch the installed app's ledger
if (!app.isPackaged) {
  app.setPath('userData', process.env.CELESTIAL_DATA_DIR || `${app.getPath('userData')}-dev`);
}

// Only one copy of the app may run: two windows would each hold their own copy of the
// ledger in memory and overwrite each other's changes when they save.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
}

const DATA_FILE = path.join(app.getPath('userData'), 'commissions_db.json');

function blankDB() {
  return {
    commissions: [],
    displayCurrency: 'PHP',
    rbxToPhp: 0.55,
    rbxToUsd: 0.007,
    usdToPhp: 57.50,
    rbxRateUsd: 0.0038
  };
}

// Write to a temp file first, then swap it in, so a crash or power cut mid-save
// can never leave a half-written (unreadable) ledger behind.
function writeJsonSafely(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

function initDB() {
  if (!fs.existsSync(DATA_FILE)) {
    writeJsonSafely(DATA_FILE, blankDB());
  }
}

// ---------- Automatic backups ----------
// backups/daily-YYYY-MM-DD.json   one snapshot per day the app is used (last 10 kept)
// backups/safety-<time>.json      taken right before an import, clear or restore (last 10 kept)
const BACKUP_DIR = path.join(app.getPath('userData'), 'backups');
const KEEP_BACKUPS = 10;

function localDateStamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Returns the ledger on disk if it is readable and has at least one record
function readLedgerWithRecords() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
    return Array.isArray(data.commissions) && data.commissions.length > 0 ? data : null;
  } catch (e) {
    return null;
  }
}

function pruneBackups(prefix) {
  const files = fs.readdirSync(BACKUP_DIR).filter(f => f.startsWith(prefix) && f.endsWith('.json')).sort();
  files.slice(0, Math.max(0, files.length - KEEP_BACKUPS)).forEach(f => {
    try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch (e) { /* ignore */ }
  });
}

function takeBackup(kind) {
  try {
    const data = readLedgerWithRecords();
    if (!data) return; // never let empty ledgers push real backups out of the rotation
    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    if (kind === 'daily') {
      const file = path.join(BACKUP_DIR, `daily-${localDateStamp()}.json`);
      if (fs.existsSync(file)) return;
      writeJsonSafely(file, data);
      pruneBackups('daily-');
    } else {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      writeJsonSafely(path.join(BACKUP_DIR, `safety-${stamp}.json`), data);
      pruneBackups('safety-');
    }
  } catch (e) {
    console.error('Backup failed:', e);
  }
}

let mainWindow = null;

function createWindow() {
  const iconPath = path.join(__dirname, 'assets', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0b0f19',
    icon: iconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    },
    autoHideMenuBar: true,
    title: "Celestial Dashboard & Ledger"
  });

  // Email links and web links open in the user's own apps, never inside this window
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(mailto:|https?:)/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // Dropping a file anywhere else on the window would otherwise replace the app with that file
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());

  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  initDB();
  takeBackup('daily');
  createWindow();
  setupAutoUpdates();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Database IPC endpoints
ipcMain.handle('get-data', () => {
  let raw;
  try {
    raw = fs.readFileSync(DATA_FILE, 'utf-8');
  } catch (err) {
    return blankDB();
  }

  try {
    const parsed = JSON.parse(raw);
    if (parsed.rbxToPhp === undefined) parsed.rbxToPhp = 0.55;
    if (parsed.rbxToUsd === undefined) parsed.rbxToUsd = 0.007;
    if (parsed.usdToPhp === undefined) parsed.usdToPhp = 57.50;
    if (parsed.rbxRateUsd === undefined) parsed.rbxRateUsd = 0.0038;
    if (parsed.displayCurrency === undefined) parsed.displayCurrency = 'PHP';
    if (!Array.isArray(parsed.commissions)) parsed.commissions = [];
    return parsed;
  } catch (err) {
    // The file exists but can't be read. Keep a copy before anything can overwrite it,
    // so the records can still be recovered.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rescue = path.join(app.getPath('userData'), `commissions_db.unreadable-${stamp}.json`);
    try { fs.copyFileSync(DATA_FILE, rescue); } catch (e) { /* nothing more we can do */ }
    return { ...blankDB(), recoveredFrom: rescue };
  }
});

ipcMain.handle('save-data', (event, data) => {
  try {
    takeBackup('daily'); // first save of the day keeps a copy of how the ledger looked before it
    writeJsonSafely(DATA_FILE, data);
    return { success: true };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Export active DB as a JSON backup
ipcMain.handle('export-backup', async (event) => {
  try {
    const win = BrowserWindow.fromWebContents(event.sender);
    const stamp = new Date().toISOString().slice(0, 10);
    const { filePath } = await dialog.showSaveDialog(win, {
      title: 'Export Ledger Backup',
      defaultPath: path.join(app.getPath('downloads'), `celestial_backup_${stamp}.json`),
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

    const raw = fs.readFileSync(filePaths[0], 'utf-8');
    let parsed;
    try {
      parsed = JSON.parse(raw.replace(/^﻿/, '')); // tolerate a byte-order mark from Notepad
    } catch (e) {
      throw new Error("That file isn't a valid backup (it couldn't be read as JSON).");
    }

    if (!parsed || !Array.isArray(parsed.commissions)) {
      throw new Error("That file isn't a Celestial backup (no commission list found).");
    }

    takeBackup('safety');
    writeJsonSafely(DATA_FILE, parsed);
    return { success: true, data: parsed };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// Overwrite and purge the database back to a completely blank slate
ipcMain.handle('clear-data', () => {
  try {
    const clearedConfig = blankDB();
    takeBackup('safety');
    writeJsonSafely(DATA_FILE, clearedConfig);
    return { success: true, data: clearedConfig };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

// List automatic backups, newest first
ipcMain.handle('list-backups', () => {
  try {
    if (!fs.existsSync(BACKUP_DIR)) return [];
    return fs.readdirSync(BACKUP_DIR)
      .filter(f => /^(daily|safety)-.*\.json$/.test(f))
      .map(name => {
        const full = path.join(BACKUP_DIR, name);
        let records = null;
        try { records = JSON.parse(fs.readFileSync(full, 'utf-8')).commissions.length; } catch (e) { /* unreadable */ }
        return { name, kind: name.startsWith('daily-') ? 'daily' : 'safety', time: fs.statSync(full).mtimeMs, records };
      })
      .filter(b => b.records !== null)
      .sort((a, b) => b.time - a.time);
  } catch (e) {
    return [];
  }
});

ipcMain.handle('restore-backup', (event, name) => {
  try {
    if (!/^(daily|safety)-[\w.-]+\.json$/.test(String(name))) throw new Error('Unknown backup');
    const parsed = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, name), 'utf-8'));
    if (!Array.isArray(parsed.commissions)) throw new Error('That backup has no commission list');
    takeBackup('safety');
    writeJsonSafely(DATA_FILE, parsed);
    return { success: true, data: parsed };
  } catch (err) {
    return { success: false, error: err.message };
  }
});

ipcMain.handle('open-backups-folder', () => {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  return shell.openPath(BACKUP_DIR);
});

// ---------- Discord Rich Presence ----------
// Only the current screen and how much work is in the queue are shared:
// never client names, prices or earnings.
const { DiscordPresence } = require('./discord-rpc');
const discord = new DiscordPresence('1577476302745767936');
const startedAt = Date.now();

const SCREEN_TEXT = {
  dashboard: 'Checking the dashboard',
  sheet: 'Updating the ledger',
  clients: 'Looking through clients',
  parser: 'Importing a VGen invoice',
  manual: 'Logging a commission'
};

ipcMain.on('discord-presence', (event, info) => {
  const enabled = Boolean(info && info.enabled);
  if (enabled !== discord.enabled) discord.setEnabled(enabled);
  if (!enabled) return;

  const count = (n) => Math.max(0, Math.floor(Number(n) || 0));
  const inProgress = count(info.inProgress);
  const queued = count(info.queued);
  const parts = [];
  if (inProgress) parts.push(`${inProgress} in progress`);
  if (queued) parts.push(`${queued} queued`);

  discord.setActivity({
    details: SCREEN_TEXT[info.screen] || SCREEN_TEXT.dashboard,
    state: parts.length ? parts.join(' · ') : 'All caught up ✨',
    timestamps: { start: startedAt },
    assets: { large_image: 'logo', large_text: 'Celestial Commission Tracker' },
    instance: false
  });
});

app.on('before-quit', () => discord.disconnect());

// ---------- Auto-updates (installed app only) ----------
// New versions are published as GitHub Releases by the "Release" workflow.
// The app checks shortly after starting and every 4 hours, downloads in the
// background, and installs when the user clicks Restart (or next time they quit).
let autoUpdater = null;
let updateState = { state: app.isPackaged ? 'idle' : 'dev' };

function sendUpdateState(next) {
  updateState = next;
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('update-status', next);
}

function setupAutoUpdates() {
  if (!app.isPackaged) return;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch (e) {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => sendUpdateState({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => sendUpdateState({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => sendUpdateState({ state: 'downloading', version: updateState.version, percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-not-available', () => sendUpdateState({ state: 'latest' }));
  autoUpdater.on('update-downloaded', (info) => sendUpdateState({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => sendUpdateState({ state: 'error', message: String((err && err.message) || err).split(/\r?\n/)[0] }));

  const check = () => autoUpdater.checkForUpdates().catch(() => { /* reported via the error event */ });
  setTimeout(check, 5000);
  setInterval(check, 4 * 60 * 60 * 1000);
}

ipcMain.handle('app-info', () => ({ version: app.getVersion(), update: updateState }));

ipcMain.handle('check-updates', async () => {
  if (!autoUpdater) return updateState;
  if (updateState.state === 'downloading' || updateState.state === 'ready') return updateState;
  try { await autoUpdater.checkForUpdates(); } catch (e) { /* reported via the error event */ }
  return updateState;
});

ipcMain.on('install-update', () => {
  if (autoUpdater && updateState.state === 'ready') {
    // Silent install, then reopen the app on the new version
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
  }
});
