#!/usr/bin/env bash
# One-command Pulse install on a fresh Ubuntu VM (e.g. Oracle Cloud
# Always Free). See DEPLOY.md Route 4 for account/VM/DNS steps first.
#
# Run ON the VM, from a Pulse checkout (without your local data.json):
#   rsync -av --exclude .git --exclude data.json --exclude dist \
#     --exclude build --exclude .venv-desktop ~/pulse-chat/ \
#     ubuntu@YOURNAME.duckdns.org:~/pulse-chat/
#   ssh ubuntu@YOURNAME.duckdns.org
#   cd ~/pulse-chat && ./scripts/setup-oracle.sh YOURNAME.duckdns.org
#
# It installs Python + Caddy, runs Pulse under systemd on
# 127.0.0.1:8080, puts Caddy (automatic HTTPS) in front, and stores
# data in ~/pulse-data/data.json so updates never wipe chats.
set -euo pipefail

DOMAIN="${1:?usage: setup-oracle.sh your-name.duckdns.org}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="$HOME/pulse-data"
mkdir -p "$DATA_DIR"

echo "==> Installing Python 3 and Caddy..."
sudo apt-get update -qq
sudo apt-get install -y -qq python3 curl debian-keyring debian-archive-keyring apt-transport-https >/dev/null
if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo apt-get update -qq
  sudo apt-get install -y -qq caddy >/dev/null
fi

echo "==> Installing the pulse systemd service..."
sed -e "s|/home/ubuntu/pulse-chat|$ROOT|g" \
    -e "s|/home/ubuntu/pulse-data|$DATA_DIR|g" \
    -e "s|^User=.*|User=$USER|" \
    "$ROOT/deploy/pulse.service" \
  | sudo tee /etc/systemd/system/pulse.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now pulse

echo "==> Pointing Caddy at https://$DOMAIN ..."
sudo tee /etc/caddy/Caddyfile >/dev/null <<EOF
$DOMAIN {
	encode gzip
	reverse_proxy 127.0.0.1:8080 {
		flush_interval -1
	}
}
EOF
sudo systemctl reload caddy || sudo systemctl restart caddy

sleep 2
echo "==> Local health check:"
curl -fsS http://127.0.0.1:8080/api/health || \
  echo "(server not answering yet — check: journalctl -u pulse -n 50)"
echo
echo "Done. Open https://$DOMAIN and create the first account."
echo "Then in the Pulse Mac app: gear button -> server https://$DOMAIN -> Save."
echo "Logs: journalctl -u pulse -f    Data: $DATA_DIR/data.json"
