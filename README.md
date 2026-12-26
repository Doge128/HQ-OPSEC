# HQ

A self-hosted dashboard for security students, CTF players, and hardware tinkerers. It puts notes, CTF progress, recon tools, and radio gear in one browser tab.

![HQ dashboard with sample data](docs/img/dashboard.png)

> **HQ is a personal, single-user tool with no login.** It can run shell commands, so it only listens on your own machine by default. Read [Security](#security) before changing that. Only scan systems you own or have written permission to test.

## What it does

| Page | What you get |
|---|---|
| **Dashboard** | CPU, RAM, disk and GPU stats, recent notes, tool status, command history |
| **Notes** | Markdown notes with tags, search, pinning and auto-save |
| **CTF Tracker** | Events, challenges, points and solve rate |
| **Command Runner** | Run tools like `nmap` or `whatweb` and keep the output |
| **AI Recon** | Run nmap, whatweb, whois or dig, then ask an AI model about the results |
| **Hardware** | Pages for the Flipper Zero, HackRF with PortaPack, and M5Stack Cardputer |

No hardware is needed. Pages for devices you don't have just show "not connected".

<details>
<summary><b>More screenshots</b></summary>

**CTF Tracker** (sample data)

![CTF Tracker](docs/img/ctf.png)

**HackRF page** (no device connected)

![HackRF page](docs/img/hackrf.png)

</details>

## Quick start

You need Git and Docker with the Compose plugin. HQ was built and used on Linux.

```bash
git clone https://github.com/Doge128/HQ-OPSEC.git hq
cd hq
cp .env.example .env
docker compose up --build
```

Then open **http://localhost:5173**. The API docs are at http://localhost:8000/docs.

The first build takes a few minutes. If something breaks, see [INSTALL.md](INSTALL.md).

## Security

The Command Runner executes whatever you type inside the backend container. There are no user accounts, so HQ relies on being hard to reach:

- **Local only.** Docker publishes both ports on `127.0.0.1`, so other devices can't connect.
- **Other websites are blocked.** Without a check, any page open in your browser could send commands to `localhost`. The backend rejects requests from unknown origins and host names. See [`backend/local_guard.py`](backend/local_guard.py).
- **AI keys are encrypted at rest.** The key file sits in the same Docker volume, so this won't help if someone copies the whole volume.

None of this replaces a login. **Never expose HQ to the internet.**

### Using it from another device

Use an SSH tunnel, which needs no configuration changes:

```bash
ssh -L 5173:localhost:5173 -L 8000:localhost:8000 you@your-server
```

Then open http://localhost:5173 on the device you're using.

## AI setup

AI Recon works with Ollama, Anthropic, or any OpenAI-compatible API. Choose one on the **AI Settings** page.

If Ollama runs on the same machine, set its URL to `http://host.docker.internal:11434`. Inside the container, `localhost` means the container itself. Remote providers receive the recon output you ask about.

## Hardware setup

| Device | Status |
|---|---|
| **HackRF** | Spectrum sweep debugged on a real device. The PortaPack SD card tools are untested. |
| **Flipper Zero** | Connection confirmed on a real device. Live screen, GPIO and LED controls are untested. |
| **Cardputer** | Built from public documentation, not yet tested on a real device. |

**HackRF:** USB access is already on in `docker-compose.yml`. If your system has no `/dev/bus/usb`, remove that line or the backend won't start.

**Flipper Zero and Cardputer:**

1. Plug in the device and find its path with `ls /dev/ttyACM*`.
2. Set `FLIPPER_PORT` or `CARDPUTER_PORT` in `.env`.
3. Uncomment the matching line under `devices:` in `docker-compose.yml`.
4. Run `docker compose up --build` again.

If you unplug a device, comment its line out again. Docker won't start with a missing device path.

## Optional extras

<details>
<summary><b>NVIDIA GPU stats</b></summary>

The container can't see your GPU, so a small script on the host runs `nvidia-smi` and writes the results to a file. To run it as a user service:

```bash
mkdir -p ~/.config/systemd/user
sed "s|%h/projects/hq|$PWD|" systemd/hq-gpu-poller.service > ~/.config/systemd/user/hq-gpu-poller.service
systemctl --user daemon-reload
systemctl --user enable --now hq-gpu-poller.service
```

Run this from the repo folder.

</details>

<details>
<summary><b>Linux app launcher icon</b></summary>

From the repo folder:

```bash
mkdir -p ~/.local/share/applications
sed "s|/path/to/hq|$PWD|" scripts/hq.desktop > ~/.local/share/applications/hq.desktop
```

Then search for "HQ" in your app menu.

</details>

<details>
<summary><b>Back up your data</b></summary>

Everything is stored in SQLite, in a Docker volume that survives rebuilds.

```bash
docker compose cp backend:/app/data/hq.db ./hq-backup.db
```

</details>

## How it's built

FastAPI, SQLAlchemy and SQLite on the backend. React and Vite on the frontend. Docker Compose runs both.

```
backend/    API routes, database models, device code
frontend/   React app
scripts/    Linux launcher
systemd/    GPU stats service
```

[PROGRESS.md](PROGRESS.md) is the build log and [CHANGELOG.md](CHANGELOG.md) covers database and breaking changes.

## Bugs worth reading about

- **The Flipper kept disconnecting.** The backend opened and closed the serial port on every request, and the Flipper treated each close as an unplug. It now keeps one shared connection.
- **The HackRF waterfall was blank.** `hackrf_sweep` reports a wide sweep in small pieces, and each piece was resetting the chart. The backend now collects a full pass first.
- **Sweeps hung with no error.** Linux's USB buffer limit can stall a sweep without stopping it. HQ now times out and shows a fix.
- **Any website could run commands.** Listening on `localhost` doesn't stop other browser tabs from sending requests to it. That led to the origin and host checks above.

## Still to do

- [ ] Login
- [ ] Automated tests
- [ ] Import events from CTFtime
- [ ] Finish testing the Flipper and Cardputer features on real devices

Built by [hackshiz](https://hackshiz.me) with help from Claude Code.
