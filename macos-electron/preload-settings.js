const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pulseSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (payload) => ipcRenderer.invoke('settings:save', payload),
});
