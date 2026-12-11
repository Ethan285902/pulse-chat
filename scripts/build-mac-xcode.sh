#!/usr/bin/env bash
# Build the native Mac app (Xcode/Swift) and zip it for GitHub Releases.
#   ./scripts/build-mac-xcode.sh
# Output: dist/Pulse-macOS.zip containing Pulse.app (ad-hoc signed).
# To bake in a hosted server URL instead of local mode, either set
# PulseServerURL in macos/PulseMac/Info.plist before building, or pass:
#   PULSE_SERVER_URL=https://your-name.duckdns.org ./scripts/build-mac-xcode.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

xcodebuild -project macos/PulseMac.xcodeproj \
  -scheme PulseMac \
  -configuration Release \
  -derivedDataPath build/xcode \
  CODE_SIGNING_ALLOWED=NO \
  build

APP="$ROOT/build/xcode/Build/Products/Release/Pulse.app"

# Optionally bake a hosted server URL into the built app (source plist
# untouched). Users can still override it later in the app's Settings.
if [ -n "${PULSE_SERVER_URL:-}" ]; then
  /usr/libexec/PlistBuddy -c "Set :PulseServerURL $PULSE_SERVER_URL" \
    "$APP/Contents/Info.plist"
  echo "Baked PulseServerURL=$PULSE_SERVER_URL"
fi

# Ad-hoc sign (no Developer ID needed for friends to run it after
# right-click -> Open once; Gatekeeper quarantine is cleared by the
# download instructions in the release notes).
codesign --force --deep --sign - "$APP"
codesign --verify --deep --strict "$APP"

mkdir -p dist
rm -f dist/Pulse-macOS.zip
ditto -c -k --keepParent "$APP" dist/Pulse-macOS.zip

echo "Built: $APP"
echo "Zipped: dist/Pulse-macOS.zip"
ls -lh dist/Pulse-macOS.zip
