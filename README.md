# HQ — Personal Cybersecurity Ops Dashboard

A self-hosted dashboard for notes, CTF tracking, hardware tool status, and a
quick command runner. FastAPI backend, React frontend, SQLite storage,
runs via Docker Compose.

## Stack

- Backend: FastAPI + SQLAlchemy + SQLite (async endpoints)
- Frontend: React (Vite, functional components/hooks)
- Deployment: Docker Compose

## Security note

The Command Runner page executes arbitrary shell commands inside the
backend container with no authentication in front of it. Treat this
dashboard as **trusted-local-network only**:

- Do not expose ports 8000/5173 to the public internet.
- Only run scans/commands against systems and networks you own or are
  explicitly authorized to test.
- If you ever want to access HQ remotely, put it behind a VPN (e.g.
  Tailscale/WireGuard) rather than port-forwarding it.

For a step-by-step setup walkthrough with troubleshooting, see [INSTALL.md](INSTALL.md).

## Running on your Fedora laptop (dev)

```bash
git clone <this repo> hq && cd hq
cp .env.example .env
docker compose up --build
```

- Frontend: http://localhost:5173
- Backend API: http://localhost:8000
- API docs: http://localhost:8000/docs

Both services bind-mount the source directories, so edits to
`backend/` and `frontend/src` hot-reload without rebuilding the image.

## Running on the Raspberry Pi 400 (production)

1. Install Docker + Docker Compose plugin on the Pi if not already present:
   ```bash
   curl -fsSL https://get.docker.com | sh
   sudo usermod -aG docker $USER
   ```
2. Copy the project to the Pi (e.g. `git clone` or `rsync`).
3. Create `.env` from `.env.example`, but point it at the Pi's LAN IP:
   ```
   VITE_API_URL=http://192.168.50.117:8000
   CORS_ORIGINS=http://192.168.50.117:5173
   ```
4. Start it:
   ```bash
   docker compose up --build -d
   ```
5. Visit `http://192.168.50.117:5173` from any device on your LAN.

To update after pulling new code: `docker compose up --build -d`.

## Hardware integration (Phase 2)

The backend talks to real hardware over USB. This requires device
passthrough into the `backend` container, configured in
`docker-compose.yml` under `backend.devices`:

- **Flipper Zero** — USB CDC-ACM serial CLI, default `/dev/ttyACM0`
  (override with `FLIPPER_PORT`).
- **Cardputer** — USB CDC-ACM serial (MicroPython), default
  `/dev/ttyACM1` (override with `CARDPUTER_PORT`).
- **HackRF H4M** — accessed via `libusb`/`hackrf_sweep`, needs
  `/dev/bus/usb` passed through (already in `docker-compose.yml`).

The `backend.devices` lines in `docker-compose.yml` are **commented out
by default** — `docker compose up` hard-fails if a listed device path
doesn't exist on the host, so a fresh checkout with no hardware plugged
in would otherwise refuse to start.

Steps to enable a device:

1. Plug it in, then run `ls /dev/tty*` on the host before/after to find
   its actual path — order can shift which device gets `ttyACM0` vs
   `ttyACM1`.
2. Set `FLIPPER_PORT` / `CARDPUTER_PORT` in `.env` to match.
3. Uncomment the corresponding line under `backend.devices` in
   `docker-compose.yml` (and update the path if it differs from the
   default).
4. `docker compose up --build` again.

Each hardware page (Hardware → Flipper/HackRF/Cardputer) shows a
connection status badge and degrades gracefully (no crash, just a "not
connected" banner) when the device is absent — but the container itself
won't start at all if an uncommented `devices:` entry points at a path
that doesn't exist, so when in doubt leave it commented.

The Flipper file-browser/upload and Cardputer flash-over-serial
protocols are implemented against each device's public documentation
but have **not been tested against real hardware** in this build
environment — verify behavior on your actual devices and expect to
tune timeouts/parsing in `backend/routes/flipper.py` and
`backend/routes/cardputer.py` if needed.

## GPU stats (dashboard)

The Dashboard's GPU panel reads from `backend/gpu_stats.json`, which is
written by a small **host-side** poller — the backend's Docker container
has no GPU access, so `nvidia-smi` is run on the host instead, on a timer,
outside Docker entirely:

- Script: `backend/scripts/gpu_stats_poller.py` (runs `nvidia-smi` every
  3s, writes JSON to `backend/gpu_stats.json`, which is inside the
  bind-mounted `./backend:/app` directory so the container sees it
  immediately with no extra wiring).
- Service: `systemd/hq-gpu-poller.service`, installed as a **user** systemd
  service (no sudo/root needed):
  ```bash
  mkdir -p ~/.config/systemd/user
  cp systemd/hq-gpu-poller.service ~/.config/systemd/user/
  systemctl --user daemon-reload
  systemctl --user enable --now hq-gpu-poller.service
  loginctl enable-linger $USER   # keeps it running after logout/reboot
  ```
- `backend/routes/system.py` treats the file as stale (GPU panel shows
  "unavailable") if it hasn't been updated in the last 15 seconds, so a
  dead poller doesn't show a frozen last reading.
- This assumes an NVIDIA GPU with working host-side `nvidia-smi` (built
  for the laptop's GTX 1650 specifically). The Raspberry Pi 400 production
  box has no discrete GPU, so this poller/service should only be set up on
  the laptop.

## Launching from an app icon (Fedora laptop)

HQ can be started with one click from the GNOME/KDE app launcher instead of
typing `docker compose up` every time:

- `scripts/launch-hq.sh` — runs `docker compose up -d --build` (falls back to
  `sudo` if direct Docker access fails, e.g. group membership not yet
  refreshed in the current login session), waits for the backend to respond,
  then opens `http://localhost:5173` in your default browser.
- `scripts/hq.desktop` — the app launcher entry, already installed to
  `~/.local/share/applications/hq.desktop`. Search for "HQ" in your app
  grid/menu and launch it like any other app.

It opens in a terminal window (so you can see progress and enter a sudo
password if needed) and closes when you press Enter. If you move the repo to
a different path, update the `Exec=` line in both
`~/.local/share/applications/hq.desktop` and `scripts/hq.desktop` to match.

## Data persistence

SQLite data lives in the `hq-data` named Docker volume
(`/app/data/hq.db` inside the backend container), so it survives
container rebuilds. Back it up with:

```bash
docker run --rm -v hq_hq-data:/data -v $(pwd):/backup alpine \
  cp /data/hq.db /backup/hq-backup.db
```

## Features

- **Dashboard** — system stats (CPU/RAM/disk/GPU), quick notes, tool
  status, recent command activity.
- **Notes** — markdown editor, tags, search, pin, auto-save.
- **CTF Tracker** — events (HTB/THM/CTFtime) with challenges, status,
  points, and solve-rate progress bars.
- **Tool Status Board** — manual online/offline toggle, last-used
  timestamp, and notes for Flipper Zero, HackRF H4M, Cardputer, Hackberry
  Pi CM5, and O.MG Plug. Hardware auto-detection is planned for Phase 2.
- **Command Runner** — run shell commands (nmap, whatweb, etc.) against
  authorized targets, with output and history saved to SQLite.
- **Hardware (Phase 2)** — real USB integration for Flipper Zero (SD card
  file browser, BadUSB editor/upload), HackRF H4M (live spectrum sweep,
  capture save), and Cardputer (MicroPython editor, flash over serial,
  live serial monitor). See "Hardware integration" above.

## Project layout

```
hq/
├── backend/        FastAPI app, models, routes, Dockerfile
├── frontend/        React app (Vite), Dockerfile
├── docker-compose.yml
├── .env.example
├── PROGRESS.md      build checklist
└── CHANGELOG.md     schema + breaking changes
```
