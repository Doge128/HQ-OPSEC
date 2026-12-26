# HQ Build Progress

## Status: CORE BUILD COMPLETE

## Completed
- [x] File structure
- [x] Docker Compose
- [x] FastAPI backend skeleton
- [x] SQLite models (Note, CTFEvent, Challenge, Tool, CommandHistory)
- [x] Dashboard home (system stats, quick notes, activity feed, tool status)
- [x] Notes system (markdown, tags, search, pin, auto-save)
- [x] CTF tracker (events, challenges, solve-rate widget)
- [x] Tool status board (Flipper Zero, HackRF H4M, Cardputer, Hackberry Pi CM5, O.MG Plug)
- [x] Command runner (textarea, terminal output, history, warning banner)
- [x] README with laptop + Pi setup instructions
- [x] .env.example

## Last Claude Session Notes
- Full v1 built in one pass: backend (FastAPI/SQLAlchemy/SQLite), frontend
  (React + Vite, dark hacker theme), docker-compose.yml wiring both services
  with a named volume (`hq-data`) for the SQLite file.
- Tool Status Board auto-seeds the 5 default tools on first GET to
  `/api/tools` if they don't exist yet.
- Command Runner uses `asyncio.create_subprocess_shell` with a 120s timeout;
  no auth in front of it — see README security note. This is the one part
  of the app that should never be exposed off the LAN.
- Found a `resume.sh` script in repo root that auto-relaunches Claude with
  `--dangerously-skip-permissions` after a 5-hour sleep. Not used this
  session; left in place pending user decision on whether to keep it.

## Phase 2 — Hardware Integration

- [x] pyserial + hackrf-tools deps (backend), recharts/react-simple-code-editor/prismjs (frontend)
- [x] Hardware models + schemas (HardwareEvent, HackRFCapture, CardputerScript)
- [x] Flipper Zero backend (serial_utils.py, routes/flipper.py: status, file list/download/upload, event log)
- [x] HackRF backend (routes/hackrf.py: status, presets, websocket live sweep, captures CRUD)
- [x] Cardputer backend (routes/cardputer.py: status, script CRUD, flash over serial, websocket monitor)
- [x] New routers wired into main.py (additive, existing routers untouched)
- [x] Frontend hardware components (CodeEditor w/ syntax highlighting incl. custom duckyscript grammar, SpectrumChart, HardwareEventLog)
- [x] Flipper Zero page (file browser, BadUSB editor/upload, viewer, event log)
- [x] HackRF page (presets, start/stop sweep, live chart, save/list/delete captures)
- [x] Cardputer page (script editor, save/flash, live serial monitor)
- [x] Hardware hub page + sidebar link + nested routes (/hardware/flipper, /hackrf, /cardputer)
- [x] docker-compose.yml USB/serial passthrough (FLIPPER_PORT, CARDPUTER_PORT, /dev/bus/usb)
- [x] README hardware setup section, .env.example hardware vars
- [x] CHANGELOG.md entry for 3 new tables (additive, no breaking changes)

## Last Claude Session Notes (Phase 2)
- All Phase 1 files left untouched except for required additive wiring:
  `models/__init__.py`, `schemas.py`, `main.py`, `Sidebar.jsx`, `App.jsx`,
  `package.json`, `requirements.txt`, `Dockerfile`, `docker-compose.yml`,
  `.env.example`, `README.md` — all existing entries in those files were
  preserved, only new lines added.
- **Important caveat**: the Flipper CLI protocol (storage list/read/write)
  and Cardputer MicroPython raw-REPL flashing protocol are implemented
  against public documentation but have not been verified against real
  hardware in this build environment (no physical devices attached here).
  Test against actual hardware and expect to tune timeouts/parsing in
  `backend/routes/flipper.py` and `backend/routes/cardputer.py`.
- HackRF sweep CSV parsing assumes the documented
  `date,time,hz_low,hz_high,hz_bin_width,num_samples,db,db,...` format from
  `hackrf_sweep`; also unverified against real hardware here.
- Backend Python compiles cleanly (`python3 -m py_compile`), but full
  `docker compose up --build` was not run this session (no docker group
  membership / no interactive sudo in this environment) — verify the
  build yourself.

## Hardware fixes (post-Phase 2, real device testing)
- Flipper Zero confirmed detected on `/dev/ttyACM0` (lsusb: STMicroelectronics
  Virtual COM Port, 0483:5740). Required uncommenting the Flipper line under
  `backend.devices` in `docker-compose.yml` (commented out by default after
  the earlier no-hardware-attached fix) and rebuilding the backend container.
- Fixed: `backend/routes/flipper.py` was opening and closing a brand new
  `serial.Serial` connection on every single request (status/files/download/
  upload). Closing a CDC-ACM port drops line control signals, which the
  Flipper reads as a USB disconnect — this caused visible connect/disconnect
  flapping and occasionally garbled CLI exchanges (broken file browser) when
  a request landed mid-reconnect. Replaced with a single persistent serial
  connection reused across requests, guarded by a lock (`_get_serial` /
  `_reset_serial` / `_serial_lock`). Connection is dropped and reopened only
  on error or port change.

## Flipper Zero live screen + remote input (post-Phase 2)
- Added live screen mirroring and a 6-button D-pad to the Flipper Zero page,
  using Flipper's protobuf RPC protocol (distinct from the plain-text CLI
  used for the file browser) via the `flipperzero-protobuf` PyPI package.
- New: `backend/routes/flipper.py` — `/ws/screen` websocket. A dedicated
  worker thread takes exclusive ownership of the serial port for the
  session (closing the persistent text-CLI connection first), starts an RPC
  session + screen stream, decodes each pushed 1024-byte 1bpp framebuffer
  into a PNG (assumed SSD1306/u8g2 page-tiled bit layout — **unverified
  against a real device's actual orientation/bit-order**, the first thing to
  fix if the image renders mirrored/rotated/garbled), and streams frames to
  the frontend as base64 PNG data URLs. Button taps from the D-pad are sent
  fire-and-forget over the same connection from the worker thread (a single
  reader thread owns all serial reads to avoid two threads racing on read()).
- New deps: `flipperzero-protobuf==0.1.20221108`, `Pillow==10.4.0` in
  `backend/requirements.txt` (additive). Screen routes degrade to a clean
  websocket error message if these fail to import rather than crashing the
  whole Flipper router.
- Frontend: `frontend/src/pages/hardware/FlipperPage.jsx` — added a "Live
  Screen" card (frame `<img>`, Start/Stop button, D-pad). While a screen
  session is active it holds the shared serial lock, so file browser
  requests block until the session stops (UI shows a note about this).
- **Not yet tested against real hardware in this environment** — same
  caveat as the original Flipper CLI work. First things to check on a real
  device: does the image render right-side-up, does `start_rpc_session`
  actually require/tolerate a fresh CLI prompt right after closing the
  persistent connection, and does the device accept input events sent
  without reading each ack (fire-and-forget) without complaint.

## Flipper Zero extra features (post-live-screen)
- **Device & Power info panel** — `GET /api/flipper/info` runs `info device`
  + `info power` over the text CLI and returns them as generic key:value
  dicts (parsed with a simple split-on-first-colon, not hardcoded field
  names, since exact field names are unverified against this firmware
  version). Frontend renders both as plain tables.
- **Notifications** — `POST /api/flipper/vibro?on=<bool>` (`vibro 1`/`vibro
  0`) and `POST /api/flipper/led?r=&g=&b=&bl=` (`led r/g/b/bl <0-255>`).
  Frontend: a Buzz button (vibrates ~300ms) and a color picker + backlight
  slider feeding the LED.
- **GPIO control** — `/api/flipper/gpio/{mode,set,read}` wrapping `gpio mode
  <pin> <0/1>`, `gpio set <pin> <0/1>`, `gpio read <pin>` for the 8 exposed
  pins (pa7/pa6/pa4/pb3/pb2/pc3/pc1/pc0). Frontend has a per-pin row with
  Input/Output mode buttons, High/Low (enabled once in output mode,
  client-side tracked only), and Read.
- **Long-press support** — D-pad buttons now use mousedown/mouseup (+touch
  equivalents) instead of a single click, sending a `press` action
  immediately and a `release` action carrying `long: elapsed >= 500ms`. The
  `/ws/screen` handler gained `press`/`release` message types alongside the
  original `tap` (press+short+release in one shot, kept for compatibility).
- **Tunable frame poll interval** — `/ws/screen?interval=<seconds>` (clamped
  0.05–2.0s server-side), exposed as a slider in the Live Screen card.
  Settable only before starting a session (changing the serial timeout
  mid-stream isn't supported).
- **Snapshot button** — "📸 Save Snapshot" triggers a plain browser download
  of the currently displayed frame's data URL as a PNG. No backend storage;
  intentionally just a local file save, not persisted into HQ.
- None of this has been run against real hardware yet — same caveat as
  everything else Flipper-related. `info device`/`info power` field names
  in particular are a guess at the CLI syntax (from current docs.flipper.net,
  which differs from the legacy `device_info` command already used by
  `/api/flipper/status`) and could need adjusting once tested.

## AI Recon Assistant (post-Flipper-features)
- New backend router `backend/routes/recon_ai.py` — `/api/recon/run`,
  `/api/recon/sessions`, `/api/recon/sessions/{id}`. Runs nmap, whatweb,
  whois, dig against a user-supplied target via `asyncio.create_subprocess_exec`
  (argv lists, never a shell string — target and nmap flags are user input,
  so shell injection isn't possible here even though they're untrusted).
  Results persist to the new `recon_sessions`/`recon_results` tables (see
  CHANGELOG.md). 90s timeout per tool, same pattern as the existing
  Command Runner.
- New backend router `backend/routes/ai_engine.py` — `/api/ai/chat`,
  `/api/ai/analyze-recon`, `/api/ai/config` (GET/POST), `/api/ai/models`,
  `/api/ai/test-connection`, `/api/ai/system-prompt/reset`,
  `/api/ai/chat/{session_id}/history`. Supports three provider backends
  selected at runtime (stored in the new `ai_config` table, id=1 row):
  - **Ollama** (default) — POSTs to `{base_url}/api/chat`, default model
    `maternion/lfm2:8b-a1b`.
  - **Anthropic** — via the official `anthropic` SDK, model selectable
    among claude-sonnet-4-6 / claude-opus-4-6 / claude-haiku-4-5.
  - **OpenAI-compatible** — via the official `openai` SDK with a
    configurable base URL, for any OpenAI-shaped local/remote endpoint.
  API keys are encrypted at rest with Fernet (`backend/ai_crypto.py`); the
  key file is generated on first use at `./data/ai_secret.key` inside the
  `hq-data` volume and never committed.
- System prompt lives at `backend/prompts/hq_system.md` (full HQ + cyber
  context, behavior rules, the 4-section recon analysis format). The
  AI Settings page can override it (`ai_config.system_prompt_override`);
  "Reset to Default" clears the override and falls back to the file.
- Conversations persist per `session_id` string (the frontend generates and
  caches one in `localStorage`) across the new `ai_conversations` /
  `ai_messages` tables — refreshing the AI Recon page keeps chat history.
- Frontend: `frontend/src/components/AIRecon.jsx` (three-panel: recon
  controls + past sessions / chat / collapsible per-tool results, "Analyze
  Results" button, warning banner, markdown rendering with a copy button on
  code blocks) and `frontend/src/components/AISettings.jsx` (provider radio
  selection, per-provider fields, Test Connection, system prompt editor).
  Both wired into `Sidebar.jsx`/`App.jsx` as `/ai-recon` and `/ai-settings`.
- New deps: `anthropic`, `openai`, `httpx`, `cryptography` in
  `requirements.txt`; `whois` and `dnsutils` (for `dig`) added to the
  backend Dockerfile's apt-get list (nmap/whatweb/curl were already there).
- **Known limitation, not implemented**: true token-by-token streaming.
  `/api/ai/chat` and `/api/ai/analyze-recon` are request/response, not
  Server-Sent Events or a websocket — the frontend shows a static "HQ AI is
  typing..." indicator rather than streaming tokens. Revisit if it matters
  in practice; would need a streaming-capable response per provider
  (Ollama's `stream: true`, Anthropic/OpenAI SDK streaming iterators) plus
  either SSE or a websocket on the FastAPI side.
- **Docker/Ollama gotcha**: if Ollama runs on the host (not in a container)
  and you pick the Ollama provider, the base URL must be
  `http://host.docker.internal:11434`, not `http://localhost:11434` —
  `localhost` inside the backend container means the container itself.
  `docker-compose.yml` now adds `extra_hosts: host.docker.internal:host-gateway`
  on the backend service to make that hostname resolvable.
- **Not yet tested end-to-end against a live Ollama instance or real
  Anthropic/OpenAI keys in this environment** — same caveat as the
  hardware integrations: code follows each provider's documented API
  shape, but verify model names, response field paths
  (`message.content` for Ollama, `content` blocks for Anthropic,
  `choices[0].message.content` for OpenAI) against the real services once
  you have credentials/Ollama running, and adjust if any field names have
  drifted.

## GPU stats on Dashboard (post-AI-Recon)
- Backend's Docker container has no GPU access, so this is solved entirely
  outside Docker: `backend/scripts/gpu_stats_poller.py` runs `nvidia-smi`
  on the **host** every 3s and writes `backend/gpu_stats.json` (inside the
  already-bind-mounted `./backend:/app` dir, so the container sees it
  immediately — no new volume wiring needed). Installed as a systemd
  **user** service (`systemd/hq-gpu-poller.service`, no sudo) and enabled
  with `loginctl enable-linger` so it survives logout/reboot. Done this way
  instead of passing the GPU into Docker (which would need
  `nvidia-container-toolkit` + a Docker daemon restart) per explicit user
  choice of the lighter-weight option.
- `backend/routes/system.py` — `/api/system/stats` now also returns a
  `gpu` key read from that JSON file; reports `{"available": false}` if
  the file is missing or older than 15s (dead poller), instead of showing
  a frozen last reading.
- Frontend: `Dashboard.jsx` System Stats card gained GPU%/VRAM bars plus
  temp/power readout when available, "GPU stats unavailable" otherwise.
- Confirmed working end-to-end against the real GTX 1650 mobile (poller
  tested manually, correct `nvidia-smi` output parsed). Verified live via
  the systemd user service in this session.
- Only useful on a machine with an NVIDIA GPU.

## App icon launcher (post-GPU-stats)
- `scripts/launch-hq.sh` — one-shot launcher: `docker compose up -d --build`
  (sudo fallback if direct Docker socket access fails), polls
  `/api/system/stats` until the backend responds, then `xdg-open`s
  `http://localhost:5173`.
- `scripts/hq.desktop` — GNOME/KDE app launcher entry, installed to
  `~/.local/share/applications/hq.desktop` so "HQ" shows up in the app
  grid. `Terminal=true` so sudo prompts (if needed) and progress are
  visible; closes on Enter.
- Needs a Linux desktop. Not useful on a headless server.

## AI Chat UI overhaul (post-app-launcher)
- **REX mascot** — `frontend/src/components/REX.jsx` + `REX.css`. Pure
  CSS/SVG pixel sprite (16x16 viewBox, `crispEdges`), no image files. One
  static sprite driven entirely by CSS animation classes rather than
  separate per-pose pixel frames: idle bob, thinking (runs side-to-side
  across the chat header), celebrate (one-shot jump), error (shake then
  slump). Every 30-90s while idle it randomly plays a look-left/look-right/
  wave/spin flourish via a self-rescheduling `setTimeout`. Lives in the
  chat panel's header bar next to the "Chat" title, with a "REX" tag
  underneath.
- **Typing indicator** — `frontend/src/components/TypingIndicator.jsx` +
  `.css`. Spinning terminal-cursor ring, three dots fading in sequence,
  and status text cycling every 2.2s through "Analyzing...", "Processing
  recon data...", "Consulting the databanks...", "Running inference...".
- **Chat history sidebar** — new card between recon controls and the chat
  panel in `AIRecon.jsx`, listing saved conversations (auto-titled from
  the first 40 chars of the first user message), click to load, delete
  with a confirm dialog, "+ New" to start a fresh session. Active
  conversation highlighted.
  - **Backend exception, explicitly user-approved**: this required two new
    endpoints that didn't exist before — `GET /api/ai/conversations` and
    `DELETE /api/ai/conversations/{id}` in `routes/ai_engine.py`, plus a
    `ConversationOut` schema in `schemas.py`. The build request for this
    UI overhaul said frontend-only, but a real (not fake/local-only) chat
    history list isn't possible without these — flagged via AskUserQuestion
    and approved before building. No schema/table changes; delete relies on
    the existing `cascade="all, delete-orphan"` on `AIConversation.messages`.
- **Ghost Mode** — toggle (👻 button) in the chat header. When on: a fresh
  session_id is generated and deliberately *not* written to localStorage,
  conversations list/sidebar is hidden, and a "GHOST MODE" badge shows.
  When off: reverts to the real persisted session_id and reloads its
  history. **Known approximation**: the backend's `/api/ai/chat` endpoint
  was not modified (out of scope per backend-exception above being
  intentionally minimal), so it still writes `AIMessage` rows for the
  throwaway ghost session_id — they're just orphaned, never linked back to
  any UI list, and gone the moment the page state resets (refresh, New
  Chat, or toggling ghost mode again generates yet another throwaway id).
  This is **not** a true no-DB-write guarantee. If that matters later, add
  a `save: bool` field to `ChatMessageIn` and skip the `db.add()`/`commit()`
  calls in `chat()` when false — deliberately not done here since it's a
  backend change.
- **General polish** — CSS-only scanline overlay on the chat panel,
  right-aligned user bubbles (accent border) vs. left-aligned AI bubbles
  (subtle surface bg), per-message timestamps, copy button on every AI
  message, client-side-measured response time (`Date.now()` delta) shown
  in small muted text next to each AI reply, smooth-scroll to bottom
  preserved.
- New files: `frontend/src/components/REX.jsx`, `REX.css`,
  `TypingIndicator.jsx`, `TypingIndicator.css`, `AIRecon.css`.
  `AIRecon.jsx` rewritten in place (recon/results panels unchanged
  behaviorally). `backend/routes/ai_engine.py` and `backend/schemas.py`
  got the two additive endpoints/schema noted above — no other backend
  logic touched.
- Not yet visually verified in a running browser in this environment (no
  working local `node_modules`/vite install here — verified instead via
  `esbuild --bundle` on each new/changed JSX file, which caught zero syntax
  errors, and `python3 -m py_compile` on the touched backend files).
  Sanity-check in the actual browser once rebuilt.

## HackRF H4M + PortaPack Mayhem full overhaul (post-AI-Chat-UI)

Full replacement of the previous basic spectrum-only HackRF page. Researched
current HackRF/PortaPack/Mayhem documentation before building (see citations
in the originating conversation) rather than guessing at protocol details.

**Connection detection** (`backend/routes/hackrf.py`, full rewrite):
- HackRF mode detected via `hackrf_info` (unambiguous — libhackrf claims the
  device over USB bulk transfer, no serial port involved).
- PortaPack/Mayhem mode detected by probing `/dev/ttyACM0`, `/dev/ttyACM1`,
  `/dev/ttyUSB0`, `/dev/ttyUSB1` — Mayhem exposes a USB CDC-ACM serial
  console in this mode. The probe is deliberately conservative (treats a
  successful port open as "alive" rather than asserting an exact banner/
  prompt string), since the official wiki documents the *commands* available
  over that console but not a reliably-quotable connection banner.
- `GET /status`, `POST /connect`, `POST /disconnect`, `GET /diagnose`,
  `GET /udev-rule` added. Diagnostics checks lsusb (vendor ID `1d50`), serial
  port presence, `dialout` group membership, hackrf-tools installation, and
  udev rules — each explicitly notes that these reflect the **container's**
  view, not the host's, since USB passthrough must be enabled in
  `docker-compose.yml` for the container to see the device at all.
- The udev rule installer only ever returns the rule text + commands for the
  user to copy and run themselves — the backend never executes `sudo`
  commands, since this dashboard has no auth in front of it.

**Spectrum analyzer**: rewritten from a WebSocket-based single-preset sweep
to a `GET /sweep/stream` Server-Sent Events endpoint (per the build spec),
with `-l`/`-g` LNA/VGA gain (clamped to hackrf_sweep's real 8dB/2dB step
sizes), `-w` bin width, `-a` amp enable, and 9 frequency presets (FM, ADS-B,
WiFi 2.4/5GHz, LoRa 915, 433 ISM, Cellular, GPS L1, Bluetooth) plus Custom.
Frontend gets a new canvas-based scrolling waterfall (`WaterfallChart.jsx`,
black→green→yellow→red gradient) alongside the existing recharts line view.
Existing `hackrf_captures` save/list/delete endpoints kept as-is.

**PortaPack SD card file manager**: implemented against a **mounted
filesystem path** (`HACKRF_SD_MOUNT` env var, default `/mnt/portapack`),
not a raw serial file-transfer protocol. Mayhem's documented, reliable way
to get arbitrary file access is its "SD over USB" mass-storage mode — the
CDC-ACM serial console's command set (confirmed via the firmware wiki:
`reboot`, `dfu`, `screenframe`, `keyboard`, `fseek`, `rtcset`, `cpld_read`,
`applist`/`appstart`, `setfreq`, etc.) does not include a confirmed generic
"list/read/write arbitrary file" opcode set in public docs, so one wasn't
invented. Browse/upload/download/delete/mkdir all operate on this mount,
with path-traversal guarding (`_safe_sd_path`) confining everything under
the mount root. A "Create standard folders" button creates
CAPTURES/PLAYLIST/SUBGHZ/REPLAY/ADSB. The Frequency Manager requirement is
covered by the same generic file browser (`.freqman` files are plain text)
rather than a dedicated parser, since the exact on-disk field grammar isn't
confidently confirmed.

**Signal capture log** (`.C16`/`.C8` files): walks the SD mount for capture
files, joins filename/size/mtime from the filesystem with notes stored in
the new `hackrf_capture_file_notes` table (see CHANGELOG.md), with
download/delete.

**Mayhem app reference panel**: static reference data (`GET /mayhem-apps`),
organized RX/TX/Tools exactly as specified, each with description/freq
range/use case. Explicitly reference-only — no remote app launching, since
that would require scripting the `keyboard`/`appstart` serial commands
against a UI whose exact screen-state handshake isn't verified against real
hardware in this environment.

**FlipperTX bridge**: only shown when `GET /flipper-bridge/status` reports
the Flipper connected (reuses `find_port`, doesn't touch flipper.py).
Recursively browses the Flipper's SD card (via the *existing*
`routes.flipper.list_files`/`download_file` functions, called directly —
no duplicated serial logic) for `.sub` files, parses the real, publicly
documented Flipper SubGHz header fields (`Frequency:`, `Preset:`,
`Protocol:`), and shows the manual copy-to-HackRF-SD-then-use-FlipperTX
workflow text (no automated transfer — that's a manual SD card move by
design, since there's no confirmed serial path between the two devices).

**Signal Capture Journal**: new `signal_log_entries` table (see
CHANGELOG.md) with full CRUD, tag filtering, free-text search, and a
markdown export endpoint.

**Diagnostics tab**: runs the backend `/diagnose` checks as green-check/red-X
cards with inline fix text, plus static "Common Fixes" cards and the udev
rule installer described above.

**UI**: tabbed layout (Spectrum | PortaPack | FlipperBridge | Signal Log |
Diagnostics) per the spec, status bar with connected/mode/firmware/port and
5s auto-refresh, blue/green/red mode color coding, pulsing scan indicator.

Files touched: `backend/routes/hackrf.py` (full rewrite), `backend/models/
hardware.py` + `backend/models/__init__.py` (two new models), `backend/
schemas.py` (new schemas), `frontend/src/pages/hardware/HackRFPage.jsx`
(full rewrite), `frontend/src/pages/hardware/HackRFPage.css` (new),
`frontend/src/components/WaterfallChart.jsx`/`.css` (new),
`frontend/src/api/client.js` (added `apiUrl` export, one line). No other
pages/routes were touched, per the build instructions.

Verified via `python3 -m py_compile` on all touched backend files and
`esbuild --bundle` on all new/changed JSX — zero errors on either. Not yet
visually verified in a running browser in this environment, and the SD card
file manager has no mounted PortaPack SD card to test against here — both
need a real hardware check once running locally.

## Cardputer full overhaul — Porkchop/Bruce/Evil/Launcher firmware guide, terminal, flasher, wardriving log (post-HackRF-overhaul)

Full replacement of the previous basic Cardputer page. Researched current
Porkchop/Bruce/Evil-M5Project/M5Launcher/MicroPython documentation before
building (`backend/docs/cardputer_research.md`) rather than guessing at
protocol details.

- [x] Status bar (connected/firmware/port/baud) with 5s auto-refresh, plus
  Connect/Disconnect buttons (`POST /api/cardputer/connect`,
  `POST /api/cardputer/disconnect`, both bodyless).
- [x] **Terminal tab**: live SSE stream (`GET /terminal/stream`) of serial
  output, send-a-command box (`POST /terminal/send`), persisted history
  (`GET /terminal/history`, backed by the new `cardputer_terminal_log`
  table) loaded on mount and prepended to the live stream.
- [x] **Scripts tab**: MicroPython script manager — full CRUD against the
  existing `cardputer_scripts` table (now with a `tags` column), import/
  export `.py` files, flash-to-device via raw-REPL file write
  (`POST /scripts/{id}/flash`).
- [x] **Flash tab**: drag-and-drop `.bin` upload, `esptool` flash via
  `POST /flash` + live progress over `GET /flash/status` (SSE), flash
  history table backed by the new `cardputer_flash_history` table
  (`result` is always exactly `"success"` or `"failed"` — verified
  frontend/backend agree on this literal string, not `"ok"` or a bool).
- [x] **Firmware Guide tab**: reference cards for Porkchop, Bruce,
  Evil-Cardputer, M5Launcher, and MicroPython — features, connection
  method, flash command (where one is actually documented), GitHub link.
  Reference-only, does not remote-control any firmware.
- [x] **Wardriving tab**: filterable table (min signal, encryption) over
  the new `cardputer_wardriving` table, ingested via
  `POST /porkchop/captures`, plus a WiGLE-format CSV export
  (`GET /porkchop/wigle-export`).
- [x] **Diagnostics tab**: lsusb (Espressif VID `303a`), serial port
  presence, `dialout` group, esptool-on-PATH, pyserial-importable checks,
  plus static common-fixes cards — same pattern as the HackRF diagnostics
  tab, with the same container-vs-host USB passthrough caveat.
- [x] New tables: `cardputer_terminal_log`, `cardputer_flash_history`,
  `cardputer_wardriving`, plus `tags` added to `cardputer_scripts` (see
  CHANGELOG.md).

**Design-decision callout — honest firmware identification**: only Bruce
has a publicly documented serial command protocol, so `_detect_firmware()`
probes for a Bruce-style reply, then falls back to checking for the
MicroPython `>>>` REPL prompt, and otherwise reports firmware as literally
`"unknown"` rather than guessing from timing/banner heuristics. Porkchop,
Evil-Cardputer, and M5Launcher are all serial-silent for identification
purposes per the research doc — the status bar and diagnostics surface
`"unknown"` honestly instead of presenting a confident-but-unverified
guess. The same honesty principle applies to wardriving: Porkchop's live
serial output format for captured networks isn't publicly documented, so
the wardriving table is fed by an ingestion endpoint (manual/CSV) rather
than a fabricated live parser.

Verified via `python3 -m py_compile` on all touched backend files and
`esbuild --bundle` on the rewritten JSX — zero errors on either. Cross-
checked the two agents' independent frontend/backend work for the 5
assumptions flagged at handoff (terminal log `direction` values, SSE
payload shapes for both streams, connect/disconnect body, wardriving
`lat`/`lng` field names, flash history `result` string) — all five
already matched with no fixes needed. Not yet visually verified against
real Cardputer hardware in this environment.

## Public release cleanup (2026-12-26)
- [x] README and INSTALL rewritten for new users, machine-specific setup removed
- [x] Ports bound to 127.0.0.1 by default (`HQ_BIND`)
- [x] Origin and Host checks added (`backend/local_guard.py`). Before this, any
  website open in the same browser could POST to the Command Runner.
- [x] Checked by running the backend and frontend directly. The Docker build
  was not re-run.

## Not yet done (Phase 3 / future work)
- [ ] Auth/login for the dashboard itself
- [ ] Tests (backend pytest, frontend component tests)
- [ ] CTFtime API auto-import of events
- [ ] Real-hardware validation of Flipper/Cardputer serial protocols
