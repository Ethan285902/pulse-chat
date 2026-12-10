# 💬 Pulse Chat — a messaging app & website that works everywhere

**One web app, every platform.** Pulse runs in any modern browser and installs like a native app
(PWA) on **iPhone, Android, Mac, Windows and Linux** — no app store, no separate downloads.

- 🌐 **Website:** `/` — landing page with features, install instructions and FAQ
- 📱 **App:** `/app` — the full messaging app, installable to your home screen / dock
- 🖥️ **Server:** `server.py` — zero-dependency Python (3.9+) using only the standard library

Login with the demo account to poke around instantly:

| Username | Password |
| -------- | -------- |
| `demo`   | `demo1234` |

Seeded friends (`maya`, `alex`, `sam`, `jordan`, `priya` — same password `demo1234`) are there so
you can test multi-device... open the app on your phone and a laptop, log in as different users, and chat.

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

### Option C — just open the files (offline demo)

Open `public/index.html` / `public/app.html` directly in a browser. With no server reachable the
app switches to **offline demo mode**: everything (accounts, chats, bot friends who reply) is stored
in your browser's `localStorage` and syncs across tabs. This is a demo only — run the server for
real multi-device sync.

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

Pulse also ships as a real desktop app: `desktop_app.py` embeds the server
and opens it in a native window (via pywebview) — no browser needed, chats
stored locally per computer.

- **Build it yourself:** `pip install -r requirements-desktop.txt && python3 build_desktop.py`
  → macOS `dist/Pulse.app`, Windows `dist/Pulse.exe`, Linux `dist/Pulse`.
- **Or let GitHub build it:** the *Build desktop apps* workflow
  (`.github/workflows/build-desktop.yml`) runs for free on GitHub runners —
  trigger it from the repo's **Actions** tab, or push a tag like `v1.0.0` to
  publish a Release with `Pulse-macOS.zip` and `Pulse.exe` attached.
- Builds are **unsigned**: macOS may require right-click → Open the first
  time (Gatekeeper), and Windows SmartScreen → *More info → Run anyway*.
- **Windows `.exe` without a Windows machine:** `windows-launcher/main.go`
  is a tiny Go launcher that embeds an embeddable CPython + pywebview +
  the Pulse files, extracts them on first run, and starts the app — so
  `GOOS=windows go build` can be cross-compiled from any OS. The shipped
  `Pulse.exe` (see Releases) was built that way.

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

Back up `data.json` and you’ve backed up the whole service. Delete it and Pulse reseeds the demo users.

---

## Features

**Messaging**
- Direct chats and named **group chats** (create, rename, add people, leave/delete)
- **Reactions**, **replies** (with quoted jump-to-original), **edit**, **delete**, copy
- **Photos & file attachments** (📎, up to 5 × 2.5 MB), tap an image to enlarge
- **Voice notes** recorded in-app (🎤, where the browser supports `MediaRecorder`)
- Emoji picker, linkification, emoji-only big messages, date dividers, message grouping
- **Read receipts** (✓✓), **unread badges** + tab-title counter, **typing indicators**
- Search chats, and **search within a conversation** with jump-to-message highlights

**Accounts & social**
- Register / log in / log out (passwords hashed with PBKDF2; sessions are HttpOnly-cookie + token)
- People directory with search, online presence (“Active now” / “Last seen …”)
- Profiles: display name, bio, avatar emoji, avatar colour, password change

**Everywhere**
- Real-time updates via Server-Sent Events (with polling fallback) — same account, every device
- Installable PWA: manifest, icons (generated by `scripts/generate-icons.py`), offline shell + page
- Browser **notifications** for new messages, dark/light mode, fully responsive mobile layout
  (slide-over chat on phones, safe-area aware)
- Runs offline in demo mode with simulated friends if no server is reachable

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
PATCH /api/conversations/:id {name}                     DELETE /api/conversations/:id
```

## Regenerating icons

`python3 scripts/generate-icons.py` redraws the PNG app icons (pure stdlib, no Pillow).
If you change icon artwork, also bump `CACHE_VERSION` in `public/sw.js`.

## Honest limitations

This is a self-hostable app, not a hosted service: whoever runs `server.py` is the operator.
Messages are stored unencrypted in `data.json` (passwords *are* hashed), attachments ride along
as data URLs capped at ~2.5 MB, there is no email/password recovery, and push notifications are
browser notifications while a tab/device is online. TLS is terminated by whatever proxy fronts it.
