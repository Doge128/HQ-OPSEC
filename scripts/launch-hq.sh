#!/bin/bash
# Launches HQ (and its Docker Compose dependencies) and opens it in the browser.
# Invoked by the "HQ" desktop app icon (see scripts/hq.desktop).
set -e

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$PROJECT_DIR"

echo "== HQ Launcher =="
echo "Starting Docker Compose stack in $PROJECT_DIR ..."

if docker compose up -d --build; then
  :
else
  echo "Direct docker access failed (group membership may need a fresh login) — retrying with sudo."
  sudo docker compose up -d --build
fi

echo "Waiting for backend to come up..."
for i in $(seq 1 60); do
  if curl -sf http://localhost:8000/api/system/stats >/dev/null 2>&1; then
    echo "Backend is up."
    break
  fi
  sleep 1
done

echo "Opening HQ in browser..."
xdg-open http://localhost:5173 >/dev/null 2>&1 &

echo "Done. Press Enter to close this window."
read -r
