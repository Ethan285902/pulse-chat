# Pulse for Mac (native Xcode/Swift app)

A real Mac app built with Xcode + SwiftUI: its own window, dock/taskbar
presence, and a WKWebView hosting the Pulse web app. No Python app
bundle, no browser tab. Open `PulseMac.xcodeproj` in Xcode and press
Run, or build the distributable zip from the repo root:

```bash
./scripts/build-mac-xcode.sh
# -> dist/Pulse-macOS.zip containing Pulse.app (ad-hoc signed)
```

## Two modes

1. **Hosted (recommended)** — the app loads your always-on Pulse
   server, so it works with your Mac off/asleep and friends anywhere
   can reach it. Set it either way:
   - In the app: gear button → enter `https://your-name.duckdns.org` → Save, or
   - Bake it into a build:
     `PULSE_SERVER_URL=https://your-name.duckdns.org ./scripts/build-mac-xcode.sh`
   No Python is needed on the user's Mac in this mode. Setting up the
   free always-on server (Oracle Cloud Always Free) is in
   `../DEPLOY.md` Route 4 — `../scripts/setup-oracle.sh` does the VM
   side in one command.
2. **Built-in (local)** — if no hosted address is set, the app starts
   the bundled `server.py` with the system `python3` on 127.0.0.1.
   Instant and offline, but only reachable on this Mac (or your LAN
   via the browser). Data is shared with the older Python desktop
   app: `~/Library/Application Support/pulse/data.json`, with the
   server log next to it in `server.log`.

## Notes

- Camera/microphone/screen-share permission prompts are granted to
  Pulse's own server inside the web view, so voice/video calls and
  screen sharing work; the matching `NSCameraUsageDescription` /
  `NSMicrophoneUsageDescription` / `NSScreenCaptureUsageDescription`
  strings are in `Info.plist`.
- File pickers (attachments, custom emoji, group photos) use the
  native open panel. External links open in your default browser.
- Updates: the app checks GitHub Releases and offers a download;
  installing is manual (replace the app) for now, unlike the old
  Python build's silent swap.
- Unsigned/ad-hoc build: first launch on another Mac needs
  right-click → Open (Gatekeeper) once.
- Windows: dropped for now (see the v1.2.0 release if you need the
  old Windows build). The web/PWA at your hosted address still works
  in any browser on any platform.
