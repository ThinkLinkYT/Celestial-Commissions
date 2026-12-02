const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getData: () => ipcRenderer.invoke('get-data'),
  saveData: (data) => ipcRenderer.invoke('save-data', data),
  exportBackup: () => ipcRenderer.invoke('export-backup'),
  importBackup: () => ipcRenderer.invoke('import-backup'),
  clearData: () => ipcRenderer.invoke('clear-data'),
  listBackups: () => ipcRenderer.invoke('list-backups'),
  restoreBackup: (name) => ipcRenderer.invoke('restore-backup', name),
  openBackupsFolder: () => ipcRenderer.invoke('open-backups-folder'),
  setDiscordPresence: (info) => ipcRenderer.send('discord-presence', info),
  getAppInfo: () => ipcRenderer.invoke('app-info'),
  checkForUpdates: () => ipcRenderer.invoke('check-updates'),
  installUpdate: () => ipcRenderer.send('install-update'),
  onUpdateStatus: (callback) => ipcRenderer.on('update-status', (event, status) => callback(status))
});