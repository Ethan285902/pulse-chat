#!/usr/bin/env bash
# Start Pulse Chat (Mac / Linux). Then open http://localhost:8080/app
set -e
cd "$(dirname "$0")"
PORT="${PORT:-8080}"
echo "Starting Pulse on http://localhost:$PORT/app  (Ctrl+C to stop)"
PORT="$PORT" python3 server.py
