# 💬 Pulse Chat — a messaging app & website that works everywhere

**One web app, every platform.** Pulse runs in any modern browser and installs like a native app
(PWA) on **iPhone, Android, Mac, Windows and Linux** — no app store, no separate downloads.

- 🌐 **Website:** `/` — landing page with features, install instructions and FAQ
- 📱 **App:** `/app` — the full messaging app, installable to your home screen / dock
- 🖥️ **Server:** `server.py` — zero-dependency Python (3.9+) using only the standard library

There are no built-in demo accounts — Pulse starts empty. Open the app, tap **Create account** to
make the first account, then share your Pulse link (the **Invite** button) so friends can register.
To actually chat, swap **Pulse codes** (New chat → Add by code): only people you give your code to
can request a chat with you, and you approve each request. Tip: register a second account in a
private browser window to test multi-device.

---

## ⬇️ Download for Mac

**[⬇️ Download Pulse for macOS](https://github.com/Ethan285902/pulse-chat/releases/latest/download/Pulse-macOS.zip)**
(that link always points to the newest release)

1. Unzip `Pulse-macOS.zip` and move **Pulse.app** into your **Applications** folder.
2. First launch only: **right-click Pulse → Open** once (it's ad-hoc signed, so Gatekeeper
   warns the first time).
3. Just log in with your Pulse password — the live hosted server is baked into the
   app by default, so everyone lands on the same hosted accounts. (v1.4.0+ runs on
   Chromium/Electron, not WebKit; the ~114 MB download is mostly Chromium.)
   Only use **Pulse → Settings… (⌘,)** if you run your own server or want the
   built-in offline server on that Mac only. See `macos-electron/README.md`.

---

## Quick start

### Option A — Mac / Linux / Windows (Python only)

You need [Python 3.9+](https://www.python.org/downloads/). **No `pip install`, no build step.**

```bash
cd pulse-chat
python3 server.py          # Mac/Linux      (Windows:  python server.py)
# or double-click start.sh / start.bat
```

Then open:

- **Website:** http://localhost:8080/
- **App:** http://localhost:8080/app

The terminal also prints a `http://192.168.x.x:8080/app` address — open that on your phone
(same Wi-Fi) to use Pulse on mobile. Custom port: `PORT=9000 python3 server.py`.

### Option B — Docker

```bash
cd pulse-chat
docker compose up --build
# or:  docker build -t pulse . && docker run -p 8080:8080 -v pulse-data:/data pulse
```

### Option C — just open the files (on-device mode)

Open `public/index.html` / `public/app.html` directly in a browser. With no server reachable the
app switches to **on-device mode**: accounts and chats are stored only in your browser's
`localStorage` on that device and sync across its tabs. Run the server for real multi-device sync
with other people.

---

## Install Pulse on your devices (the "app" part)

Pulse is a Progressive Web App. Once served over `http://localhost`, HTTPS, or your LAN:

| Platform | How |
| -------- | --- |
| **Android / Chrome** | Tap **⬇ Install app** (or ⋮ menu → *Install app*) |
| **iPhone / iPad** | Safari → **Share ⬆️ → Add to Home Screen** |
| **Mac / Windows (Chrome/Edge)** | Install icon in the address bar, or an Install button in Pulse |

Installed, Pulse opens full-screen like a native app, stays signed in, and its shell works offline
(service worker in `public/sw.js`).

> Note the mobile caveat: iOS will only install PWAs served over HTTPS (or `localhost`).
> On your own network over plain HTTP, iPhone Safari still chats fine in the browser — put Pulse
> behind HTTPS (below) to unlock home-screen install + push-style notifications there.

## Desktop apps (actual Mac/Windows installers)

Pulse also ships as a real desktop app in its own native window — no
browser needed, no Edge/Chrome tab.

- **Mac (Chromium/Electron app, v1.4.0+):** `macos-electron/` is an
  Electron shell (bundled Chromium 156, ~114 MB zip) around the web UI.
  The live hosted server is baked in as the default, so installs log
  into the same hosted accounts everywhere; Settings (⌘,) can switch
  to a custom server or the bundled offline local server. Build with
  `./scripts/build-mac-electron.sh`. See `macos-electron/README.md`.
  (The older native Swift/WKWebView app remains in `macos/`.)
- **Windows/Linux (Python builds, v1.2.0):** `desktop_app.py` embeds
  the server and opens it natively (Qt WebEngine on Windows,
  pywebview on macOS/Linux). The Windows build bundles everything it
  needs (Python + Chromium + MSVC runtime DLLs) — hence the large
  (~480 MB) download. Build with
  `pip install -r requirements-desktop.txt && python3 build_desktop.py`.
- **Or let GitHub build it:** the *Build desktop apps* workflow
  (`.github/workflows/build-desktop.yml`) runs for free on GitHub runners —
  trigger it from the repo's **Actions** tab, or push a tag like `v1.0.0` to
  publish a Release with `Pulse-macOS.zip` and `Pulse.exe` attached.
- Builds are **unsigned**: macOS may require right-click → Open the first
  time (Gatekeeper), and Windows SmartScreen → *More info → Run anyway*.
- **Auto-update:** the Python desktop apps check GitHub Releases on
  launch (and every 6 hours while running), download in the background
  and show an *Install & restart* banner — one click swaps the app in
  place and relaunches, keeping all your chats. The native Mac app
  checks too and offers the download (manual replace for now).
  (Set `PULSE_NO_UPDATE=1` to disable checks in the Python builds.)
  Web/PWA installs update
  automatically through the service worker. To ship an update: bump
  `APP_VERSION` in `desktop_app.py`, `appVersion` in `windows-launcher/main.go`
  and `runtimeVersion` there, rebuild, and publish a new Release with both
  `Pulse-macOS.zip` and `Pulse.exe` attached.
- **Windows `.exe` without a Windows machine:** `windows-launcher/main.go`
  is a tiny Go launcher that embeds an embeddable CPython + PySide6/Qt
  WebEngine (a bundled Chromium) + the MSVC runtime DLLs + the Pulse
  files, extracts them on first run, and starts the app with no console
  window — so `GOOS=windows go build` can be cross-compiled from any OS.
  The shipped `Pulse.exe` (see Releases) was built that way. Note: use
  PySide6 **6.8.x** wheels for the payload (6.12 split WebEngine into a
  separate `PySide6-WebEngine` package).

## Putting it online (share it with friends anywhere)

Any static/Python host works — the server is a single file. Common paths:

- **Your own server/VPS:** run `server.py` behind a reverse proxy (nginx/Caddy) with TLS.
  Caddy example: `pulse.example.com { reverse_proxy localhost:8080 }` — automatic HTTPS.
- **A PaaS** (Fly.io, Render, Railway…): point it at this folder; set `PORT` from the platform env
  (Pulse reads `$PORT` automatically) and mount persistent storage at `$PULSE_DATA` (default `data.json`).
- **Docker:** `docker compose up --build -d`, then proxy the port with your TLS terminator of choice.

### Configuration (environment variables)

| Variable | Default | Purpose |
| -------- | ------- | ------- |
| `PORT` | `8080` | Listen port |
| `HOST` | `0.0.0.0` | Listen address |
| `PULSE_DATA` | `./data.json` | Where accounts/messages are stored (JSON file) |

Back up `data.json` and you’ve backed up the whole service. Delete it and Pulse starts completely fresh (no accounts — the next person to register becomes the first account).

---

## Features

**Messaging**
- Direct chats and named **group chats** (create, rename, add people, leave/delete)
- **Reactions**, **replies** (with quoted jump-to-original), **edit**, **delete**, copy
- **Forward** any message to other chats, **save** messages (bookmark icon in the sidebar), **pin** a message to the top of a chat
- **Polls**: ask a question with 2–6 options; tap to vote, results update live
- **@mentions** in groups with autocomplete — mentioned people still get notified even in muted chats
- **Photos & file attachments** (📎, up to 5 × 2.5 MB), tap an image to enlarge
- **Voice notes** recorded in-app (🎤, where the browser supports `MediaRecorder`)
- Emoji picker, linkification, emoji-only big messages, date dividers, message grouping
- **Read receipts** (✓✓), **unread badges** + tab-title counter, **typing indicators**
- Search chats, and **search within a conversation** with jump-to-message highlights
- Per-chat **pin / archive / mute** from the chat list and conversation info
- **Custom names for people**: give anyone a private nickname (chat info → Custom name) that only you see

**Group upgrades**
- **Group photo**, **shareable invite link** (`/app?join=…`) anyone can use to join
- Group creator can **remove people** individually

**Calls & push**
- **Voice and video calls** in 1-on-1 chats (WebRTC peer-to-peer, ringing/accept/decline, mute + camera toggles) — needs HTTPS or localhost
- **Real web-push notifications** (VAPID) so alerts arrive even when Pulse is closed — enable it in Profile → settings; needs HTTPS or localhost

**Accounts & social**
- Register / log in / log out (passwords hashed with PBKDF2; sessions are HttpOnly-cookie + token)
- **No public directory**: add people by exchanging private **Pulse codes** (New chat → Add by code) and approving requests — strangers can't find or message you
- Contacts with search, online presence (“Active now” / “Last seen …”)
- Profiles: display name, **profile picture**, bio, pronouns, custom status, avatar colour (any colour), password change

**Everywhere**
- Real-time updates via Server-Sent Events (with polling fallback) — same account, every device
- Installable PWA: manifest, icons (generated by `scripts/generate-icons.py`), offline shell + page
- Browser **notifications** for new messages, dark/light mode, fully responsive mobile layout
  (slide-over chat on phones, safe-area aware)
- Runs offline on-device if no server is reachable (your own account, no fake people)

**Discord-style touches**
- **Custom statuses**: Online / Idle / Do not disturb / Invisible, plus a custom status line shown in chats
- **Custom emoji**: upload images as server emoji, use them in messages (`:name:` with autocomplete) and as reactions
- **Markdown-lite**: `**bold**`, `*italic*`, <code>`code`</code>, code blocks, ~~strike~~, `>` quotes
- **Link embeds**: paste a URL and Pulse unfurls a Discord-style preview card
- **Slash commands**: `/poll`, `/shrug`, `/8ball`, `/roll`, `/flip`, `/me`, `/help`
- **Screen sharing** during video calls

## How it works

```
public/index.html   Landing website            server.py   Zero-dep Python server:
public/app.html     App shell (auth + chat)     ├─ serves the site/app + PWA assets
public/css/         styles.css + app.css        ├─ REST API  (auth, users, conversations, messages)
public/js/landing.js  Install prompt            ├─ SSE stream (/api/events) for real-time events
public/js/app.js    Whole app (1 file, no build)└─ persists everything to data.json
public/sw.js        Service worker (offline)
public/manifest.webmanifest
```

Real-time events: `message`, `message_updated`, `message_deleted`, `reaction` (via update),
`typing`, `read`, `presence`, `conversation`, `conversation_deleted`, `profile`.

## API sketch

```
POST /api/auth/register {name, username, password}      POST /api/auth/login
GET  /api/me                                            PATCH /api/me
GET  /api/users?q=                                      GET  /api/events        (SSE stream)
GET  /api/conversations                                 POST /api/conversations {memberId} | {memberIds, name}
GET  /api/conversations/:id/messages                    POST /api/conversations/:id/messages
PATCH /api/messages/:id                                 DELETE /api/messages/:id
POST /api/messages/:id/reaction {emoji}                 POST /api/conversations/:id/{read,typing,members}
PATCH /api/conversations/:id {name} | {photo} | {pinned,archived,muted}
DELETE /api/conversations/:id
POST /api/conversations/:id/{kick,pin,polls}             POST /api/messages/:id/{vote,save,forward}
GET  /api/saved                                           POST /api/join {code}
GET  /api/push/vapid-public-key                           POST|DELETE /api/push/subscribe
POST /api/calls {calleeId, convId, kind}                  POST /api/calls/:id/{signal,accept,decline,end}
```

## Regenerating icons

`python3 scripts/generate-icons.py` redraws the PNG app icons (pure stdlib, no Pillow).
If you change icon artwork, also bump `CACHE_VERSION` in `public/sw.js`.

## Honest limitations

This is a self-hostable app, not a hosted service: whoever runs `server.py` is the operator.
Messages are stored unencrypted in `data.json` (passwords *are* hashed), attachments ride along
as data URLs capped at ~2.5 MB, there is no email/password recovery. Call audio/video goes
peer-to-peer (the server only relays ringing/signalling), and push/call features need a secure
context (HTTPS or localhost) in the browser. TLS is terminated by whatever proxy fronts it.
