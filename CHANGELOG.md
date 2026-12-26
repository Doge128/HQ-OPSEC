# Changelog

## 2026-06-16 — Initial schema

Created SQLite schema via SQLAlchemy models (auto-created on backend
startup, no migration tool used yet):

- `notes` — id, title, content, tags, pinned, created_at, updated_at
- `ctf_events` — id, name, date, platform, notes, created_at
- `challenges` — id, ctf_id (FK -> ctf_events), name, category, status,
  points, notes
- `tools` — id, name (unique), emoji, online, last_used, notes
- `command_history` — id, command, output, exit_code, ran_at

No prior schema existed; this is the first version.

## 2026-06-16 — Phase 2 hardware tables (additive, no breaking changes)

Added three new tables for the hardware integration phase. Existing
tables (notes, ctf_events, challenges, tools, command_history) were not
modified.

- `hardware_events` — id, device (flipper/hackrf/cardputer), event_type,
  message, created_at. Connection/action/error log for all three devices.
- `hackrf_captures` — id, label, freq_low_mhz, freq_high_mhz, notes,
  data_json (serialized spectrum points), created_at.
- `cardputer_scripts` — id, name, content, created_at, updated_at.
  Stores MicroPython scripts edited in the UI before flashing.

## 2026-06-17 — AI Recon Assistant tables (additive, no breaking changes)

Added five new tables for the AI Recon Assistant feature. No existing
tables were modified.

- `recon_sessions` — id, target, tools_used (csv), created_at.
- `recon_results` — id, session_id (FK -> recon_sessions), tool,
  raw_output, exit_code, timestamp.
- `ai_config` — id (always 1), provider, model, base_url,
  api_key_encrypted, system_prompt_override, updated_at. API keys are
  encrypted at rest with a Fernet key generated on first use and stored at
  `./data/ai_secret.key` (inside the `hq-data` volume, never committed).
- `ai_conversations` — id, session_id, created_at.
- `ai_messages` — id, conversation_id (FK -> ai_conversations), role,
  content, timestamp.

## 2026-06-17 — HackRF overhaul tables (additive, no breaking changes)

Added two new tables as part of the HackRF H4M + PortaPack Mayhem full
overhaul. The existing `hardware_events` and `hackrf_captures` tables were
not modified.

- `signal_log_entries` — id, frequency_mhz, description, signal_type,
  strength_db, notes, tags (csv), logged_at. Personal RF intelligence log
  (Signal Capture Journal tab).
- `hackrf_capture_file_notes` — id, filename (unique), notes, created_at,
  updated_at. Notes attached to `.C16`/`.C8` capture files living on the
  PortaPack's SD card (the files themselves are not stored in this DB —
  only annotations, keyed by filename).

## 2026-06-17 — Cardputer overhaul tables (additive, no breaking changes)

Added three new tables and one new column as part of the Cardputer full
overhaul (Porkchop/Bruce/Evil/Launcher firmware guide, terminal, flasher,
wardriving log). The existing `hardware_events` table was not modified.

- `cardputer_terminal_log` — id, direction (`"sent"` | `"received"`),
  content, timestamp. Rolling log of serial terminal traffic to/from the
  Cardputer (Terminal tab history + live SSE stream backfill).
- `cardputer_flash_history` — id, firmware_name, port, result
  (`"success"` | `"failed"`), timestamp, log_excerpt. Record of past
  esptool flash attempts (Flash tab history table).
- `cardputer_wardriving` — id, ssid, bssid, signal (RSSI dBm), encryption,
  lat, lng, timestamp, firmware_source. Wardriving capture rows ingested
  via `POST /api/cardputer/porkchop/captures` (Porkchop has no documented
  live-serial wardriving protocol, so this is a manual/CSV ingestion point
  pending reverse-engineering — see `backend/docs/cardputer_research.md`).
- `cardputer_scripts` — added `tags` column (csv, optional, default `""`)
  to the existing table from the Phase 2 hardware tables. No other column
  changes.

## 2026-12-26 — Local-only by default (breaking change, no schema changes)

- Ports 8000 and 5173 now listen on `127.0.0.1` only. Other devices on the
  network can no longer connect directly. Use an SSH tunnel (see README).
- The backend rejects unknown `Host` and `Origin` headers. New `.env`
  settings: `ALLOWED_HOSTS` and `HQ_BIND`.
