# Putting Pulse online

Pulse is a single Python server (`server.py`, standard library only) plus
static files in `public/`. All accounts and messages live in one file,
`data.json`. Pick whichever hosting route suits you:

| Route | Cost | Runs when your Mac is off? | Best for |
|---|---|---|---|
| 0. Render free tier + GitHub-synced data | **Free, no card** | **Yes** (wakes in ~1 min) | No-card always-available hosting |
| 1. Cloudflare Tunnel (from your Mac) | Free | No | Quick public link to test with friends |
| 2. Fly.io | ~$2–5/mo (often free allowance) | **Yes** | Easiest always-on option |
| 3. VPS + Docker + Caddy | ~$4–6/mo | **Yes** | Cheapest long-term, your own domain |
| 4. Oracle Cloud Always Free + DuckDNS | **Free forever** | **Yes** | Fully free always-on hosting |
| 5. Google Cloud Always Free VM | **Free forever** | **Yes** | Second forever-free VM (US regions only) |
| 6. Spare home device + Tunnel | Free (hardware you own) | Yes* | Raspberry Pi / old laptop / old phone at home |

Whichever route you choose, **HTTPS matters**: browsers only allow
"install app" and notifications over HTTPS (localhost excepted). All
routes below provide HTTPS automatically (directly, or via a tunnel).

---

## Before you go public — important

A fresh Pulse starts completely empty — there are no built-in accounts.
The first person to visit `/app` and tap **Create account** becomes the
first account. Register your own account first, then share your Pulse
link so friends can join. (Older installs with the built-in demo users
have them removed automatically on first boot after upgrading.)

Back up `data.json` regularly — it *is* your entire database (copy the
file, or the Docker volume: `docker compose exec pulse cp /data/data.json /data/backup.json`).

---

## Route 0 — Free, no card: Render free tier (recommended if you won't use a card)

Render's free web service needs **no credit card**, gives you an
`https://….onrender.com` address (so installable PWA, push and calls
work), and runs this exact Python server from the repo. Two catches,
both handled:

- **It sleeps after ~15 minutes** with no visitors. The next person
  to open the link waits about a minute while it wakes (Render shows
  a loading page). Free allowance is 750 instance-hours/month.
- **Its disk is wiped on every sleep.** Pulse therefore syncs its
  whole database to a private GitHub repo: set `PULSE_GITHUB_SYNC`
  (already `Ethan285902/pulse-data` in `render.yaml` — that private
  repo exists and is ready) and `PULSE_GITHUB_TOKEN`, and the server
  loads `data.json` from GitHub on boot and pushes back every save
  (debounced, as a single force-updated commit — history doesn't
  grow). Verified working: register → wipe local file → restart →
  the account is back from GitHub.

Steps (~10 minutes, no card anywhere):

1. **Make a token for the sync repo** (only you can do this): GitHub →
   Settings → Developer settings → Fine-grained tokens → *Generate
   new token*. Resource owner: your account; Repository access:
   **Only select repositories → `pulse-data`**; Permissions →
   Repository permissions → **Contents: Read and write** (Metadata
   read is automatic). No expiry, or pick a long one. Copy it once.
2. Go to <https://render.com>, sign up with GitHub (no card), then
   **New → Blueprint**, pick `Ethan285902/pulse-chat`, branch `main`.
   Render reads `render.yaml`: Python web service, **Free** instance.
3. When prompted, set `PULSE_GITHUB_TOKEN` to the token from step 1
   (`PULSE_GITHUB_SYNC` and `PULSE_DATA` are prefilled by the
   blueprint). Apply — first deploy takes a few minutes.
4. Open your `https://pulse-chat-….onrender.com` address → `/app` →
   **Create account** (first registration wins, as usual). If the
   first load sits on a Render "waking up" page for ~1 minute, that's
   the free-instance cold start — normal after idle periods.
5. In the Mac app: gear button → server
   `https://pulse-chat-….onrender.com` → **Save**. Share the link
   with friends (any browser works too).
6. **Updates:** just push to `main` — Render redeploys automatically.
   **Backups:** your data is the `data.json` file in the private
   `pulse-data` repo; download it from GitHub any time.

Honest limits: messages may pause for ~1 minute after long idle
periods (waking); if the token is revoked/expired the server logs
`GitHub data sync failed` in Render's **Logs** and runs on its local
cache only until the disk next wipes — re-set the token then. If you
later want true 24/7 with zero wake delay and don't mind a card
verification, Route 4 (Oracle) remains the upgrade path.

---

## Route 1 — Instant public link from your Mac (Cloudflare Tunnel)

Free, no domain or port-forwarding needed. Your Mac must stay on and
awake — good for trying it out, not for permanent hosting.

```bash
# terminal 1: run Pulse as usual
cd pulse-chat && python3 server.py

# terminal 2: install cloudflared once, then create the tunnel
brew install cloudflared        # macOS; see https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/installation/
cloudflared tunnel --url http://localhost:8080
```

Cloudflare prints a public `https://….trycloudflare.com` URL — share
that. It changes every time you restart the tunnel (a free named tunnel
with your own domain keeps it fixed; see Cloudflare's docs).

---

## Route 2 — Fly.io (always on, least effort)

Needs a Fly.io account and the `flyctl` CLI. A config file (`fly.toml`)
is already in this repo.

```bash
brew install flyctl            # or your platform's installer
fly auth login

# edit fly.toml: set a unique app name, e.g. app = "pulse-chat-ethan"
fly launch --no-deploy
fly volumes create pulse_data --size 1 --region iad   # persistent storage for data.json
fly deploy
fly open                        # ---> https://<your-app>.fly.dev
```

Notes:

- `data.json` lives on the `/data` volume, so accounts/messages survive
  deploys and restarts. First boot starts empty — register the first
  account at `/app`.
- Custom domain later: `fly ips allocate -v4`, add a DNS A record, then
  `fly certs create chat.yourdomain.com`.
- Back up data: `fly ssh console` inside the machine, or copy the volume.
- Keep the machine awake (already set in `fly.toml`:
  `auto_stop_machines = false`, `min_machines_running = 1`). This also
  keeps the realtime SSE stream permanently connected.

---

## Route 3 — Your own VPS with Docker + Caddy (always on, your domain)

About $4–6/month from providers like Hetzner, DigitalOcean, or Vultr.
You get a server that runs 24/7 independent of your Mac, with automatic
HTTPS via Caddy (included config files: `docker-compose.prod.yml`,
`Caddyfile`).

```bash
# 1. On the VPS: install Docker (with the compose plugin)
#    https://docs.docker.com/engine/install/

# 2. DNS: create an A record for chat.yourdomain.com pointing at the VPS IP.

# 3. Copy this project to the VPS and configure Caddy:
scp -r pulse-chat user@your-vps:~/pulse-chat
ssh user@your-vps
cd ~/pulse-chat
#    edit Caddyfile: replace chat.example.com with your domain

# 4. Launch (Pulse + Caddy, restarts automatically on boot):
docker compose -f docker-compose.prod.yml up -d --build

# 5. Open https://chat.yourdomain.com
```

- Open ports 80/443 on the VPS firewall (most providers do this by default).
- Updates: `git pull` (or re-copy files), then
  `docker compose -f docker-compose.prod.yml up -d --build`.
- Logs: `docker compose -f docker-compose.prod.yml logs -f`.
- Everything, including the realtime stream, is handled by Caddy
  (`flush_interval -1` prevents SSE buffering delays).

---

## Route 4 — Fully free forever: Oracle Cloud Always Free + DuckDNS

This is the only genuinely free *and* always-on option: Oracle gives
every account a small VM for free, forever (not a trial). Pulse is tiny
(single Python process), so even the smallest free shape is plenty.
Total cost: $0. You need a DuckDNS subdomain (free) for HTTPS.

### Step A — Sign up (10–20 minutes, mostly waiting for email)

1. Go to <https://www.oracle.com/cloud/free/> → **Start for free**.
   Use a real email you can receive mail at (check spam for the
   welcome message), your real name/address, and **no VPN** — sign-ups
   via VPN and with prepaid/virtual cards are rejected very often.
2. Choose your **home region** (the region nearest you — this choice
   is permanent and Always Free AMD micros must live there).
3. Verify by phone, then enter a **real credit/debit card** (not
   prepaid, virtual, or PIN-debit). Oracle states the card "will not
   be charged unless you upgrade"; a temporary authorization hold may
   appear and your bank releases it within a few days.
4. Set a cloud account (tenancy) name, wait for the "welcome" email,
   then sign in. **Do not click any "upgrade to paid" prompt, ever.**
   You may ignore the separate $300 trial credit entirely.

### Step B — Create the VM

Console menu → **Compute → Instances → Create instance**:

1. **Name:** `pulse`. Compartment: leave the default (root).
2. **Image:** *Change image* → **Ubuntu 24.04**.
3. **Shape:** *Change shape* → **VM.Standard.A1.Flex**, set
   **OCPUs = 2, Memory = 12 GB**. The console marks eligible shapes
   "Always Free". ⚠️ Even though the trial lets you pick bigger for
   30 days, **never exceed 2 OCPU / 12 GB total** — oversized A1s are
   deleted after the trial. If you get "out of host capacity", try a
   different availability domain, retry at another time of day, or use
   shape **VM.Standard.E2.1.Micro** (1 GB RAM, also Always Free).
4. **Networking:** assign a **public IPv4** address; keep the default
   "create new VCN + subnet" options (note the VCN name for Step C).
5. **SSH keys:** choose **Generate SSH key pair** and **download the
   private key** (.key file) — you cannot log in without it. On your
   Mac, file it away and lock it down:
   ```bash
   mkdir -p ~/.ssh && mv ~/Downloads/<downloaded>.key ~/.ssh/pulse_oracle.key
   chmod 400 ~/.ssh/pulse_oracle.key
   ```
   (Already use SSH keys? Uploading your existing `~/.ssh/*.pub` works too.)
6. **Create instance**, wait until state = **Running**, and note the
   **Public IP address** shown on the instance page.

### Step C — Firewall + a permanent IP

1. **Cloud firewall:** Menu → **Networking → Virtual cloud networks**
   → your VCN → **Security Lists** → the default security list →
   **Add Ingress Rules**, three times: source `0.0.0.0/0`, IP protocol
   **TCP**, destination port **22**, then **80**, then **443**.
   (80 is needed by Caddy to prove domain ownership for its free
   HTTPS certificate; 443 serves the site.)
2. **Permanent IP (recommended):** Menu → **Networking → Reserved
   public IPs → Create reserved public IP** in your region, then
   assign it to this instance's primary VNIC. The IP then survives
   stop/start and even instance recreation.
3. The Ubuntu image's own firewall (`ufw`) is off by default; if you
   enable it later, allow 22/80/443 *before* turning it on.

### Step D — Free hostname (DuckDNS)

1. At <https://www.duckdns.org> (sign in with GitHub/Google/Reddit),
   create a subdomain, e.g. `pulsechat123.duckdns.org`.
2. Set its **current IP** to your VM's (reserved) public IP. Since the
   IP is reserved/static, this one-time setting is all you need — no
   updater script required. From your Mac, `ping pulsechat123.duckdns.org`
   should now answer with the VM's IP.

### Step E — Log in, install Docker, copy Pulse up

On your **Mac**:

```bash
# 1) SSH into the VM (username for Ubuntu images is "ubuntu")
ssh -i ~/.ssh/pulse_oracle.key ubuntu@pulsechat123.duckdns.org

# 2) On the VM: install Docker
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
exit            # log back in so docker permissions apply

# 3) Back on your Mac: copy Pulse to the VM WITHOUT your local data.json,
#    so the public server starts clean (empty — first registration wins):
rsync -av --exclude data.json ~/pulse-chat/ ubuntu@pulsechat123.duckdns.org:~/pulse-chat/

# 4) On the VM: point Caddy at your DuckDNS name and launch
ssh -i ~/.ssh/pulse_oracle.key ubuntu@pulsechat123.duckdns.org
cd ~/pulse-chat
sed -i 's/chat.example.com/pulsechat123.duckdns.org/' Caddyfile
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml logs -f    # watch Caddy get the HTTPS cert
```

**Simpler native alternative (no Docker):** copy the repo up the same
way (exclude `data.json`), SSH in, and run the one-command installer —
it installs Python + Caddy, runs Pulse under systemd on
127.0.0.1:8080 with data in `~/pulse-data/data.json`, and puts
automatic HTTPS in front:

```bash
cd ~/pulse-chat && ./scripts/setup-oracle.sh pulsechat123.duckdns.org
```

### Step F — Check it works, then make it yours

1. Open `https://pulsechat123.duckdns.org` — the landing page should
   load with a valid padlock. Go to `/app`, tap **Create account**, and
   register your own account first before sharing the link.
2. **Mac app (v1.3.0+):** download `Pulse-macOS.zip` from the GitHub
   release, open it, then click the **gear button** → server
   `https://pulsechat123.duckdns.org` → **Save**. From then on the app
   talks to this always-on server — your Mac being off or asleep no
   longer matters, and friends just do the same two steps. (Leave the
   field empty for the built-in on-this-Mac-only server instead.)
3. **Backups:** all data is `/data/data.json` inside the `pulse-data`
   Docker volume. Copy it out any time, e.g.
   `docker compose -f docker-compose.prod.yml exec pulse cp /data/data.json /data/backup.json`
   then fetch it with `scp`. **Updates:** copy new files up and
   re-run the `docker compose ... up -d --build` command — the volume
   (and your data) persists.
4. **Keep it free forever:** never upgrade; keep A1 at ≤ 2 OCPU/12 GB;
   glance at Billing occasionally to confirm $0; log into the Oracle
   console every few weeks so the account isn't treated as idle. If
   the instance is ever reclaimed, recreate the same Always Free
   shape, reattach the reserved IP, redeploy with the same commands,
   and restore your latest `data.json` backup into the volume
   (`docker compose exec pulse sh -c 'cat > /data/data.json' < data.json`,
   then restart the pulse service).

Caveats, honestly (checked against Oracle's current docs):
- Stay inside the Always Free limits — currently **2 OCPUs / 12 GB RAM
  total** on A1 (Oracle halved this from 4/24 in 2026), or two AMD
  micro VMs. Resources *above* the free allowance, or anything you
  create with the separate $300/30-day trial credit, are reclaimed or
  billed after the trial. Always Free resources themselves are never
  charged and don't expire, and your card is only charged if you
  explicitly upgrade to a paid account (Oracle may place a temporary
  authorization hold at sign-up that your bank releases in a few days).
- **Idle reclaim is the real risk:** if over 7 days your VM's CPU
  (95th percentile), network, *and* memory all stay under 20%, Oracle
  may reclaim the instance. A quiet chat server can trip this — on the
  1 GB micro shapes Pulse+Docker use a much larger share of memory, so
  they're less likely to look "idle" than the 12 GB ARM shape. Log
  into the Oracle console periodically (accounts idle 30 days can be
  suspended), and keep a backup of `data.json` so a reclaim is a
  5-minute redeploy, not data loss.
- Free ARM capacity can be scarce ("out of host capacity" — retry
  later or pick another region), and sign-up often rejects prepaid/
  virtual cards or VPN sign-ups; use real details.
Note that most other "free tiers" (Render, Railway, Fly.io free
allowance) either sleep (breaking the realtime stream), wipe their
filesystem (losing `data.json`), or are time-limited trials — that's
why this route uses a full VM you control.

---

## Route 5 — Google Cloud Always Free VM (if Oracle doesn't work out)

Google also has a permanent Always Free VM: one **e2-micro** instance
(1 GB RAM) per month, but only in US regions (`us-central1`,
`us-east1`, `us-west1`), plus 30 GB of disk. 1 GB is enough for Pulse —
running `python3 server.py` directly under systemd is lighter than
Docker here. Otherwise the steps mirror Route 4: free DuckDNS name,
Caddy for HTTPS (Caddyfile/compose files in this repo work as-is).
Same fine print as Oracle: card required for verification (temporary
hold, not charged within Always Free limits), separate $300 trial, and
the VM must stay within the free allowance. Egress beyond the small
monthly free amount is billed, so keep attachments modest.

## Route 6 — A spare device at home + a tunnel (free, stays home)

Any computer you already own that can stay plugged in works: a
Raspberry Pi (~5 W), an old laptop, or even an old Android phone
running the server in Termux (`pkg install python`, then
`python3 server.py`). Expose it with **Cloudflare Tunnel** (Route 1)
or **Tailscale Funnel** (free for personal use, stable public HTTPS
URL). Costs nothing beyond electricity, and it works while your Mac
is off — but it does depend on that device, your home internet, and
your power staying on. This Mac itself qualifies if you keep it
plugged in and awake (System Settings → prevent automatic sleep, or
run `caffeinate` in the server terminal).

## What doesn't work well (and why)

- **Render / Railway / Heroku free tiers** — services sleep after
  inactivity (breaking the realtime stream) and their filesystems
  reset on restart, wiping `data.json`. Trials/credits also expire.
- **Fly.io** — excellent and tiny (~$2/mo for the smallest machine),
  but pay-as-you-go rather than guaranteed free; auto-stopping the
  machine also drops SSE connections.
- **AWS / Azure free tiers** — time-limited (roughly 6–12 months),
  then billing starts. Fine for a semester project, not "forever."
- **Vercel / Netlify / GitHub Pages** — static hosting only, so Pulse
  would fall back to its on-device mode (local to each visitor's
  browser; no shared accounts or sync). Fine for a preview link, not a
  real release.
- **Cloudflare Workers / Deno Deploy** — edge/serverless runtimes;
  Pulse's long-lived Python server + file storage don't fit without a
  rewrite.

---

## Local-only keep-alive (if you want it on this Mac)

`launchd` can auto-start Pulse on this Mac and restart it after crashes
or reboots — but it still stops when the Mac is shut down/sleeping. For
most people, Route 2 or 3 is the answer to "always on". If you do want
it on the Mac, create `~/Library/LaunchAgents/com.pulse.chat.plist`
pointing at `python3 /Users/ethan/pulse-chat/server.py` with
`WorkingDirectory` set to the project folder, then
`launchctl load` it.

## Troubleshooting

- **"Address already in use"** — a Pulse server is already running.
  Find it with `lsof -nP -iTCP:8080 -sTCP:LISTEN` and stop it first.
- **Page loads but app is blank** — hard-refresh (`Cmd+Shift+R`); an old
  cached script can linger for up to an hour. (Fixed server-side with
  `Cache-Control: no-cache` on JS/CSS, but old caches expire naturally.)
- **Install prompt / notifications missing online** — you must be on
  HTTPS (all routes above provide it; plain `http://<home-ip>:8080`
  does not qualify).
- **Messages reset after deploy** — `data.json` isn't on persistent
  storage. On Fly, check the volume mount in `fly.toml`; on Docker,
  check the `pulse-data` volume.
