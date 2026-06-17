# Installing HQ

Step-by-step setup for a fresh machine. For a high-level feature overview, see [README.md](README.md).

## Prerequisites

- **Git**
- **Docker Engine** + the **Docker Compose plugin** (`docker compose`, not the old standalone `docker-compose`)
- A user account in the `docker` group, so you don't need `sudo` for every command (recommended but optional)

If Docker isn't installed yet:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Log out and back in (or reboot) after the `usermod` so the group change takes effect.

## 1. Clone the repo

```bash
git clone https://github.com/Doge128/HQ.git hq
cd hq
```

## 2. Configure environment variables

```bash
cp .env.example .env
```

Open `.env` and review the defaults. For a local-only dev setup on one machine, the defaults usually work as-is. Key variables:

| Variable | Purpose | Default |
|---|---|---|
| `CORS_ORIGINS` | Frontend origin the backend will accept requests from | `http://localhost:5173` |
| `VITE_API_URL` | Backend URL the frontend talks to | `http://localhost:8000` |
| `FLIPPER_PORT` / `CARDPUTER_PORT` | Serial device paths for optional hardware integration | `/dev/ttyACM0` / `/dev/ttyACM1` |

## 3. Build and start

```bash
docker compose up --build
```

First run will take a few minutes while images build. Subsequent runs are much faster.

Once it's up:

- Frontend: http://localhost:5173
- Backend API: http://localhost:8000
- API docs (Swagger UI): http://localhost:8000/docs

To run it in the background instead of holding your terminal:

```bash
docker compose up --build -d
```

## 4. Verify it's working

```bash
curl http://localhost:8000/docs   # should return HTML, not a connection error
docker compose ps                 # both `backend` and `frontend` should show "running"
```

Open http://localhost:5173 in a browser — you should land on the Dashboard.

## Updating to a newer version

```bash
git pull
docker compose up --build -d
```

The backend and frontend containers bind-mount the source directories, so most code changes hot-reload without a rebuild — `--build` is only strictly necessary when a `Dockerfile`, `requirements.txt`, or `package.json` changed.

## Stopping / removing

```bash
docker compose down          # stop containers, keep data
docker compose down -v       # stop containers AND delete the SQLite data volume
```

## Troubleshooting

**Port 5173 or 8000 already in use**
Another process is bound to that port. Either stop it, or edit the `ports:` mapping in `docker-compose.yml` (left side of the `:` is the host port).

**`permission denied while trying to connect to the Docker daemon socket`**
Your user isn't in the `docker` group yet, or the group change hasn't taken effect in this shell. Run `sudo usermod -aG docker $USER`, then fully log out and back in.

**Frontend loads but API calls fail / CORS errors in the browser console**
`CORS_ORIGINS` in `.env` doesn't match the URL you're loading the frontend from. If you're accessing HQ from another device's browser (not `localhost`), update both `CORS_ORIGINS` and `VITE_API_URL` to use that host's actual LAN IP, then `docker compose up --build -d` to apply.

**A `backend.devices` entry causes `docker compose up` to fail outright**
That hardware path doesn't exist on this machine. Device passthrough lines in `docker-compose.yml` are commented out by default for this reason — only uncomment the ones for hardware you actually have plugged in. See "Hardware integration" in [README.md](README.md).

## Running on a Raspberry Pi / remote box (production)

See the "Running on the Raspberry Pi 400 (production)" section in [README.md](README.md) — same steps as above, plus pointing `VITE_API_URL`/`CORS_ORIGINS` at the box's LAN IP instead of `localhost`.

## Security note

HQ's Command Runner executes shell commands inside the backend container with **no authentication**. Don't expose ports 8000/5173 to the public internet — keep this on a trusted local network, or put it behind a VPN (Tailscale/WireGuard) if you need remote access.
