const { app, BrowserWindow, dialog, ipcMain, Menu, net, session, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const netNative = require('net');
const path = require('path');

// Pulse for Mac — Chromium shell (Electron).
// Default: the live hosted Pulse server (baked in below), so everyone
// who installs this app logs into the same hosted accounts — no
// separate per-Mac local account to mismatch passwords with.
// Settings (Cmd+,) can switch to a custom address or the built-in
// local server (bundled server.py + python3, offline on this Mac).

const DEFAULT_HOSTED = 'https://pulse-chat-np88.onrender.com';
const RELEASES_API = 'https://api.github.com/repos/Ethan285902/pulse-chat/releases/latest';
const RELEASES_PAGE = 'https://github.com/Ethan285902/pulse-chat/releases/latest';

const pulseDir = path.join(app.getPath('appData'), 'pulse');
const settingsPath = path.join(pulseDir, 'settings.json');
const logPath = path.join(pulseDir, 'electron.log');

function log(line) {
  try {
    fs.mkdirSync(pulseDir, { recursive: true });
    fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`);
  } catch (_) {}
}

function loadSettings() {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    return { serverURL: typeof parsed.serverURL === 'string' ? parsed.serverURL : '' };
  } catch (_) {
    return { serverURL: '' };
  }
}

function saveSettings(serverURL) {
  fs.mkdirSync(pulseDir, { recursive: true });
  fs.writeFileSync(settingsPath, JSON.stringify({ serverURL }, null, 2));
}

function normalize(raw) {
  let text = String(raw || '').trim();
  if (!text) return null;
  if (!text.includes('://')) {
    const isLocal = text.startsWith('localhost') || text.startsWith('127.');
    text = (isLocal ? 'http://' : 'https://') + text;
  }
  try {
    const u = new URL(text);
    if (!u.host) return null;
    if (u.pathname === '' || u.pathname === '/') u.pathname = '/app';
    return u.toString();
  } catch (_) {
    return null;
  }
}

// ----- built-in local server (only when Settings -> Local chosen) -----
let localProc = null;

function stopLocal() {
  if (localProc) {
    try { localProc.kill('SIGTERM'); } catch (_) {}
    localProc = null;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = netNative.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function waitForHealth(port) {
  return new Promise((resolve) => {
    let tries = 0;
    const attempt = () => {
      tries += 1;
      const req = http.get(`http://127.0.0.1:${port}/api/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve(true);
        else if (tries < 80) setTimeout(attempt, 300);
        else resolve(false);
      });
      req.on('error', () => {
        if (tries < 80) setTimeout(attempt, 300);
        else resolve(false);
      });
    };
    attempt();
  });
}

async function startLocalServer() {
  const script = path.join(process.resourcesPath, 'pulse-server', 'server.py');
  const python = '/usr/bin/python3';
  if (!fs.existsSync(script) || !fs.existsSync(python)) {
    throw new Error('Bundled local server not found in this build.');
  }
  fs.mkdirSync(pulseDir, { recursive: true });
  stopLocal();
  const port = await freePort();
  const logFd = fs.openSync(path.join(pulseDir, 'server.log'), 'a');
  localProc = spawn(python, [script], {
    cwd: path.dirname(script),
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      PULSE_DATA: path.join(pulseDir, 'data.json'),
    },
    stdio: ['ignore', logFd, logFd],
  });
  localProc.on('error', (err) => log(`local server spawn error: ${err.message}`));
  localProc.on('exit', (code) => log(`local server exited (${code})`));
  const ok = await waitForHealth(port);
  if (!ok) throw new Error('Built-in server did not respond in time (see server.log).');
  return `http://127.0.0.1:${port}/app`;
}

// ----- windows -----
let mainWindow = null;
let settingsWindow = null;
let startHost = '';

async function resolveStartURL() {
  const raw = loadSettings().serverURL.trim();
  log(`settings serverURL=${JSON.stringify(raw)}`);
  if (raw === 'local') {
    return startLocalServer();
  }
  stopLocal();
  return normalize(raw) || normalize(DEFAULT_HOSTED);
}

async function loadCurrent() {
  if (!mainWindow) return;
  let url;
  try {
    url = await resolveStartURL();
  } catch (err) {
    log(`start failed, falling back to hosted: ${err.message}`);
    url = normalize(DEFAULT_HOSTED);
  }
  startHost = '';
  try { startHost = new URL(url).host; } catch (_) {}
  log(`loading ${url}`);
  mainWindow.loadURL(url).catch((err) => log(`loadURL error: ${err.message}`));
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: 'Pulse',
    backgroundColor: '#101319',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload-main.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  mainWindow.webContents.on('did-finish-load', () => log('main window did-finish-load'));
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame) log(`did-fail-load ${code} ${desc} ${url}`);
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === 'http:' || u.protocol === 'https:') shell.openExternal(url);
    } catch (_) {}
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    try {
      const u = new URL(url);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.host !== startHost) {
        event.preventDefault();
        shell.openExternal(url);
      }
    } catch (_) {}
  });

  loadCurrent();
}

function openSettings() {
  if (settingsWindow) {
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 560,
    height: 380,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: 'Pulse Settings',
    parent: mainWindow || undefined,
    modal: !!mainWindow,
    backgroundColor: '#151923',
    webPreferences: {
      preload: path.join(__dirname, 'preload-settings.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.on('closed', () => { settingsWindow = null; });
  settingsWindow.loadFile(path.join(__dirname, 'settings.html'));
}

// ----- update check -----
function parseVer(tag) {
  return String(tag || '').replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
}

async function checkForUpdates(fromMenu) {
  try {
    const res = await fetch(RELEASES_API, { headers: { Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const latest = parseVer(data.tag_name);
    const current = parseVer(app.getVersion());
    const newer = latest.some((n, i) => n > (current[i] || 0));
    if (newer) {
      const { response } = await dialog.showMessageBox({
        type: 'info',
        buttons: ['Download update', 'Later'],
        defaultId: 0,
        message: `Pulse ${data.tag_name} is available`,
        detail: `This Mac app is version ${app.getVersion()}. Download the newest Pulse-macOS.zip from GitHub Releases, replace Pulse.app in Applications, and reopen it. Your chats live on the hosted server, so nothing is lost.`,
      });
      if (response === 0) shell.openExternal(data.html_url || RELEASES_PAGE);
    } else if (fromMenu) {
      dialog.showMessageBox({
        type: 'info',
        buttons: ['OK'],
        message: 'Pulse is up to date',
        detail: `This Mac app is version ${app.getVersion()} (latest release ${data.tag_name || 'unknown'}).`,
      });
    }
  } catch (err) {
    log(`update check failed: ${err.message}`);
    if (fromMenu) {
      dialog.showMessageBox({
        type: 'warning',
        buttons: ['OK'],
        message: "Couldn't check for updates",
        detail: 'Check your internet connection and try again in a minute.',
      });
    }
  }
}

function buildMenu() {
  const template = [
    {
      label: 'Pulse',
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CommandOrCtrl+,', click: openSettings },
        { label: 'Check for Updates…', click: () => checkForUpdates(true) },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'CommandOrCtrl+R', click: () => mainWindow && mainWindow.loadURL(mainWindow.webContents.getURL()) },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
    {
      label: 'Help',
      submenu: [
        { label: 'Pulse on GitHub', click: () => shell.openExternal('https://github.com/Ethan285902/pulse-chat') },
        { label: 'Download Latest Release', click: () => shell.openExternal(RELEASES_PAGE) },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ----- settings IPC -----
ipcMain.handle('settings:get', () => {
  const raw = loadSettings().serverURL.trim();
  return {
    serverURL: raw === 'local' ? '' : raw,
    mode: raw === 'local' ? 'local' : raw ? 'custom' : 'default',
    defaultURL: DEFAULT_HOSTED,
    version: app.getVersion(),
  };
});

ipcMain.handle('settings:save', async (_event, payload) => {
  let raw = '';
  if (payload && payload.mode === 'local') raw = 'local';
  else if (payload && payload.mode === 'custom') raw = String(payload.url || '').trim();
  saveSettings(raw);
  if (settingsWindow) settingsWindow.close();
  await loadCurrent();
  return { ok: true };
});

// ----- app lifecycle -----
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    log(`Pulse Electron ${app.getVersion()} starting (Chromium ${process.versions.chrome || '?'})`);
    session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
      permission === 'media' || permission === 'notifications');
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(permission === 'media' || permission === 'notifications'));
    buildMenu();
    createMainWindow();
    setTimeout(() => checkForUpdates(false), 4000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    stopLocal();
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => stopLocal());
}
