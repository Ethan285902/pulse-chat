# Pulse for Mac — Chromium (Electron) app

The current Mac app. It's a small Electron shell (bundled Chromium — **no longer WKWebView/WebKit**) around the Pulse web UI.

- **Default server:** the live hosted Pulse (`https://pulse-chat-np88.onrender.com`, baked into `main.js` as `DEFAULT_HOSTED`), so everyone who installs it logs into the same hosted accounts — no separate per-Mac local account/password to mismatch.
- **Settings…** (Pulse menu, or `⌘,`) can point it at a custom Pulse server, back to the hosted default, or at the **built-in local server** (bundled `server.py` run with `/usr/bin/python3`, offline on that Mac only; data in `~/Library/Application Support/pulse/data.json`, same folder the older apps used).
- **Check for Updates…** compares against the latest GitHub release.
- Camera/mic permissions are allowed for calls and voice notes; external links open in the system browser.
- Startup/load diagnostics append to `~/Library/Application Support/pulse/electron.log`.

## Build

```sh
./scripts/build-mac-electron.sh
# -> build/electron/Pulse.app and dist/Pulse-macOS.zip (ad-hoc signed)
```

No Node/npm required: the script downloads the official Electron binary once (cached in `build/electron-cache/`), drops `macos-electron/` into `Contents/Resources/app`, bundles `server.py` + `public/` under `Contents/Resources/pulse-server/`, stamps version `1.4.0` (from `package.json`) and bundle id `com.ethan285902.pulse`, re-signs ad-hoc, and zips.

First launch on another Mac: right-click → Open once (ad-hoc signed, not notarised).

The older Swift/WKWebView app remains in `macos/` for reference (`./scripts/build-mac-xcode.sh`).
