const { contextBridge } = require('electron');

// Minimal bridge for the main Pulse window (Chromium replaces WebKit;
// the web app itself needs nothing special from the shell).
contextBridge.exposeInMainWorld('pulseDesktop', {
  chromium: true,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
});
