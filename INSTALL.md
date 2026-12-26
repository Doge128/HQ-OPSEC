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
git clone https://github.com/Doge128/HQ-OPSEC.git hq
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
| `ALLOWED_HOSTS` | Host names the backend will answer to | `localhost,127.0.0.1` |
| `HQ_BIND` | Address Docker listens on | `127.0.0.1` |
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
Open HQ at exactly `http://localhost:5173`, not `127.0.0.1` or an IP address. The backend rejects origins that aren't in `CORS_ORIGINS` ("Origin not allowed") and hosts that aren't in `ALLOWED_HOSTS` ("Invalid host header"). Run `docker compose up -d` after changing `.env`.

**A `backend.devices` entry causes `docker compose up` to fail outright**
That hardware path doesn't exist on this machine. Only uncomment the serial device lines for hardware you have plugged in. If `/dev/bus/usb` is the missing path, remove that line too. See "Hardware setup" in [README.md](README.md).

## Security note

HQ runs shell commands and has **no login**. It listens on `127.0.0.1` only. To use it from another device, use the SSH tunnel in [README.md](README.md#using-it-from-another-device) instead of opening the ports.
