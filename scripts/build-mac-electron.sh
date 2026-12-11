#!/usr/bin/env bash
# Build Pulse for Mac on Chromium (Electron) and zip it for GitHub Releases.
#   ./scripts/build-mac-electron.sh
# Output: dist/Pulse-macOS.zip containing Pulse.app (ad-hoc signed).
#
# No Node/npm needed: this downloads the official Electron binary once
# (cached under build/electron-cache), drops our app folder into it,
# bundles server.py + public/ for the optional local-server mode,
# stamps the version/icon/bundle id, re-signs ad-hoc, and zips.
# The hosted server URL baked in as the default lives in
# macos-electron/main.js (DEFAULT_HOSTED).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

ELECTRON_VERSION="${ELECTRON_VERSION:-v45.7.0}"
ARCH="$(uname -m)"
CACHE="$ROOT/build/electron-cache"
WORK="$ROOT/build/electron"
APP="$WORK/Pulse.app"
ZIP_URL="https://github.com/electron/electron/releases/download/${ELECTRON_VERSION}/electron-${ELECTRON_VERSION}-darwin-${ARCH}.zip"
ZIP_FILE="$CACHE/electron-${ELECTRON_VERSION}-darwin-${ARCH}.zip"

VERSION="$(python3 -c "import json; print(json.load(open('macos-electron/package.json'))['version'])")"
echo "Electron ${ELECTRON_VERSION} (darwin-${ARCH}) — Pulse ${VERSION}"

mkdir -p "$CACHE" "$WORK"
if [ ! -f "$ZIP_FILE" ]; then
  echo "Downloading $ZIP_URL"
  curl -L --fail --retry 3 -o "$ZIP_FILE" "$ZIP_URL"
fi

rm -rf "$WORK/Electron.app" "$WORK/Pulse.app" "$APP"
ditto -x -k "$ZIP_FILE" "$WORK"
test -d "$WORK/Electron.app"
mv "$WORK/Electron.app" "$APP"

RES="$APP/Contents/Resources"
MACOS="$APP/Contents/MacOS"

# Our executable name (was Electron)
mv "$MACOS/Electron" "$MACOS/Pulse"

# App code (Electron loads Resources/app when no app.asar is present)
rm -rf "$RES/app" "$RES/pulse-server" "$RES/default_app.asar"
mkdir -p "$RES/app" "$RES/pulse-server/public"
cp macos-electron/package.json macos-electron/main.js \
   macos-electron/preload-main.js macos-electron/preload-settings.js \
   macos-electron/settings.html macos-electron/settings.js \
   "$RES/app/"
# Built-in local server payload (Settings -> Use built-in local server)
cp server.py "$RES/pulse-server/"
cp -R public/. "$RES/pulse-server/public/"

# Icon (repo-root pulse.icns, if present)
if [ -f "$ROOT/pulse.icns" ]; then
  cp "$ROOT/pulse.icns" "$RES/icon.icns"
fi

# Bundle identity + version + usage descriptions
PLIST="$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleName Pulse" "$PLIST" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleName string Pulse" "$PLIST"
/usr/libexec/PlistBuddy -c "Delete :CFBundleDisplayName" "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :CFBundleDisplayName string Pulse" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleExecutable Pulse" "$PLIST" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleExecutable string Pulse" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier com.ethan285902.pulse" "$PLIST" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string com.ethan285902.pulse" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$PLIST" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleShortVersionString string $VERSION" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $VERSION" "$PLIST" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleVersion string $VERSION" "$PLIST"
/usr/libexec/PlistBuddy -c "Set :CFBundleIconFile icon.icns" "$PLIST" 2>/dev/null \
  || /usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string icon.icns" "$PLIST"
/usr/libexec/PlistBuddy -c "Add :NSMicrophoneUsageDescription string Pulse uses the microphone for voice notes and calls." "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :NSCameraUsageDescription string Pulse uses the camera for video calls." "$PLIST" 2>/dev/null || true
/usr/libexec/PlistBuddy -c "Add :NSScreenCaptureUsageDescription string Pulse uses screen capture only when you share your screen in a call." "$PLIST" 2>/dev/null || true

# Fresh ad-hoc signature over the whole bundle (Electron helpers included)
find "$APP" -name .DS_Store -delete
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

mkdir -p dist
rm -f dist/Pulse-macOS.zip
ditto -c -k --keepParent "$APP" dist/Pulse-macOS.zip

echo "Built: $APP (Chromium/Electron)"
echo "Zipped: dist/Pulse-macOS.zip"
ls -lh dist/Pulse-macOS.zip
du -sh "$APP" | awk '{print "App size: " $1}'
