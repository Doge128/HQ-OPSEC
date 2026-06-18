# Cardputer (M5Stack Cardputer 1.1, ESP32-S3) — Firmware & Connectivity Research

Date: 2026-06-17
Scope: pre-implementation research for rebuilding the Cardputer page. No code was
written as part of this task. Findings below are sourced from public docs,
GitHub READMEs/wikis, and esptool/Espressif documentation as of June 2026. Where
something is not publicly documented, that is stated explicitly rather than
guessed.

---

## 1. Serial / USB behavior on Linux

- The Cardputer (ESP32-S3) uses the chip's **native USB CDC-ACM** peripheral
  (not a USB-UART bridge chip like CP2102/CH340). Firmware is typically built
  with `ARDUINO_USB_CDC_ON_BOOT=1` / `ARDUINO_USB_MODE=1`.
- On Linux this means the device enumerates as a **CDC-ACM device**, appearing
  as `/dev/ttyACM0` (not `/dev/ttyUSB0`, which is reserved for FTDI/CP210x/CH34x
  USB-serial bridge chips). If a particular firmware build instead routes
  console over the secondary "USB-Serial/JTAG" controller, it can still show
  as `ttyACM*`; it will not appear as `ttyUSB*` on stock Cardputer hardware.
- **VID/PID**: Espressif's official VID is `0x303A` (confirmed). The exact PID
  used by Cardputer firmware builds was **not conclusively found** in public
  docs for this task — ESP32-S3's CDC-ACM PID is commonly `0x1001` for the
  built-in USB-Serial/JTAG console, but custom Arduino-CDC builds (Bruce,
  M5Launcher, Evil-M5Project, Porkchop) can set their own PID/product string.
  **Do not hardcode a single PID for firmware detection** — match on VID
  `303a` plus product-string content where available, and fall back to
  "any `/dev/ttyACM*`" with banner-based identification (see §7).
- **Baud rate for the serial console/log stream**: USB-CDC ignores the
  configured baud rate at the hardware level (it's a virtual serial port over
  USB), but firmwares conventionally still report/expect **115200** as the
  nominal rate, and most pyserial code opens the port at 115200 for
  compatibility with non-CDC fallback paths. Bruce firmware explicitly
  documents 115200/8/N/1 with no flow control for its serial command
  interface (see §5).
- pyserial usage is standard CDC-ACM: `serial.Serial(port='/dev/ttyACM0',
  baudrate=115200, timeout=1)`. Expect the port to appear/disappear from
  `/dev` based on device connect/reset (CDC re-enumerates on flash mode
  entry/exit — see esptool section), so detection code should tolerate the
  device dropping off and reappearing during a flash operation.

## 2. esptool.py flashing (ESP32-S3)

- Bootloader/download mode entry: hold **G0 (BOOT)** button while
  plugging in USB, or hold G0 while tapping RST, to force GPIO0 low at reset
  and enter the ROM serial bootloader. esptool's automatic reset (DTR/RTS
  toggling) usually handles this without manual button presses on Cardputer,
  but manual entry is the documented fallback when auto-reset fails.
- Standard offsets for ESP32-S3 Arduino/ESP-IDF builds:
  - `0x0` — bootloader.bin
  - `0x8000` — partition-table.bin
  - `0x10000` (or board-specific, sometimes `0x110000` for OTA-enabled
    layouts) — application firmware .bin
  - (Note: ESP32 *original* uses `0x1000` for bootloader; ESP32-S3 uses
    `0x0`. This distinction matters — using the wrong offset for the wrong
    chip is a common error.)
- Confirmed example command structure (ESP-IDF docs):
  ```
  python -m esptool --chip esp32s3 -b 460800 --before default-reset \
    --after hard-reset write-flash --flash-mode dio --flash-size detect \
    --flash-freq 40m 0x0 build/bootloader/bootloader.bin \
    0x8000 build/partition_table/partition-table.bin \
    0x10000 build/app.bin
  ```
- Real-world example seen for an ACM-attached ESP32-S3 board:
  ```
  esptool.py --chip esp32s3 -p /dev/ttyACM0 --before=default_reset \
    --after=no_reset write_flash --flash_mode dio --flash_size detect \
    --flash_freq 80m 0x0 bootloader.bin 0x8000 partition-table.bin \
    0xe000 ota_data_initial.bin 0x410000 tinyuf2.bin
  ```
- Single-binary firmwares (Bruce, most community Cardputer builds) ship a
  pre-merged image and are flashed with a single write_flash call:
  ```
  esptool.py --chip esp32s3 --port /dev/ttyACM0 --baud 460800 \
    write_flash -z 0x0 Bruce-cardputer.bin
  ```
  (Bruce's own docs show the minimal form: `esptool.py --port /dev/ttyACM0
  write_flash 0x00000 Bruce-<device>.bin`, omitting `--chip`/`--baud`; adding
  `--chip esp32s3` and a baud flag is safer/faster but not strictly required
  if esptool auto-detects the chip.)
- Recommended flashing baud: **460800** is the most commonly documented safe
  high-speed rate; **921600** also appears in PlatformIO-based workflows but
  is more failure-prone over some USB cables/hubs — if a flash fails partway,
  the standard remedy is to drop to a lower/default baud rate and retry.
- `merge-bin` exists for producing a single distributable flashable image
  from bootloader+partition-table+app, written later with a plain
  `write_flash 0x0 merged-flash.bin`. Several of the Cardputer firmware
  projects (Bruce, Porkchop via Launcher) effectively distribute pre-merged
  binaries to end users for this reason.
- Linux gotcha: serial ports assert RTS by default when nothing is attached,
  which can interfere with auto-reset into bootloader mode; documented
  workaround is `stty -F /dev/ttyACM0 -hupcl` (also relevant if a previous
  open handle wasn't cleanly closed).

## 3. M5Launcher (`github.com/bmorcelli/Launcher`)

- M5Launcher ("Launcher") is a **multi-firmware bootstrap/launcher**, not a
  pentest tool itself — it manages installing, switching between, and
  updating other firmwares (Bruce, Marauder, Porkchop, etc.) on M5Stack,
  LilyGO, CYD, and Marauder-class ESP32 boards.
- Includes "PMan" — a custom partition manager: view/create/delete/format
  partitions, backup/restore data partitions, resize partitions to fit larger
  apps; "no more hardcoded partitions" on Cardputer.
- OTA/WiFi: provides a WebUI (served from the device over WiFi) for
  browsing/installing firmware binaries, editing text files and NVS fields,
  without requiring a USB connection once on WiFi. A "Launcher Flasher" web
  installer also exists for initial USB-based setup (WebSerial-based,
  browser-driven, detects compatible boards and guides through serial
  permission grants — this implies it uses the WebUSB/WebSerial API rather
  than a documented custom protocol).
- **No public serial banner/protocol documentation was found.** One unrelated
  fact surfaced: some Launcher-managed touchscreen calibration can be
  triggered "by sending 'calibrate' over Serial," but this is not a general
  command interface and is not confirmed specific to Cardputer.
- Conclusion: **treat M5Launcher as serial-silent for identification
  purposes** — do not assume a banner string exists. Identification would
  have to rely on absence of other known banners, or (if available at
  implementation time) inspecting the WebUI's mDNS/HTTP fingerprint once on
  WiFi.

## 4. Porkchop (`github.com/0ct0sec/M5PORKCHOP`)

- Targets M5Cardputer (ESP32-S3, 240MHz, 8MB flash). Positions itself as a
  WiFi pentesting / wardriving companion with a tongue-in-cheek "pig" theme.
- **Boot banner**: displays an ASCII-art splash on the device's own screen
  (a cow, per the README's joke about the "pig art budget") — this is a
  *display* banner, not confirmed to also be echoed over the serial/USB
  console. Firmware version is referenced in the troubleshooting docs as
  something visible on boot, but the exact serial text string was not
  found in public docs.
- **Connection methods**:
  - Serial: 115200 baud over USB-C, described as being for logs/diagnostics
    only (no documented interactive command protocol).
  - WiFi: device joins a configured 2.4GHz network and serves a web UI at
    mDNS hostname **`porkchop.local`**.
  - ESP-NOW: encrypted device-to-device sync ("PigSync") between a Cardputer
    and companion "s3rloin" units, for distributed scanning — separate from
    the master/slave WiFi-channel-coverage concept used by Evil-M5Project.
- **WiGLE export**: wardriving results are written as `*.wigle.csv` files
  under `/m5porkchop/wardriving/` on the device's storage, in **WiGLE v1.6**
  format, plus an undocumented "internal CSV with extended fields" alongside
  it. The exact extended-field schema is **not publicly documented** —
  treat the internal CSV as opaque/firmware-specific and only rely on the
  standard WiGLE v1.6 columns (§8) for any cross-firmware ingestion.
- Other features (for context, not detection-relevant): promiscuous-mode
  packet capture + EAPOL/PMKID extraction, 2.4GHz spectrum analysis with
  client tracking, vendor-aware BLE notification spam (Apple/Android/
  Samsung/Windows), beacon injection with vendor IE fingerprinting.
- **No documented serial command interface.** Device is operated via its own
  keyboard/screen UI or the WiFi web UI; serial is log-output only as far as
  public docs show.
- Flashing: README explicitly recommends installing/updating via **M5
  Launcher** because it "preserves NVS," and explicitly warns against
  M5Burner because it "nukes NVS" (erases saved settings/state). No direct
  esptool.py invocation is documented by the project itself; users are
  pointed at GitHub Releases binaries + Launcher or M5Burner.

## 5. Bruce (`github.com/BruceDevices/firmware`, formerly bmorcelli/Bruce)

- Self-described "Predatory ESP32 Firmware" — broad red-team toolkit firmware
  supporting Cardputer, M5Stick, T-Deck, T-Embed, and other ESP32 boards.
  Feature set includes IR, Sub-GHz (with add-on hardware), BLE (BLE
  beacon/scan, OpenHaystack), WiFi attacks, RFID, BadUSB, Telnet/SSH/
  WireGuard client features, etc. Distributed under AGPL, explicitly framed
  for "legal and authorized security testing."
- **This is the one firmware in this set with a publicly documented serial
  command interface** (GitHub wiki page "Serial"):
  - Connection: **115200 baud, 8N1, no flow control.**
  - Documented top-level commands include: `ir`, `subghz`, `music_player`,
    `say`, `led`, `power`, `clock`, `screen`, `color`, `tone`, `gpio`, `i2c`,
    `storage`, `settings`, `factory_reset`, `badusb`, `js`, `crypto`,
    `uptime`, `date`, `free`, `info`, `webui`, `loader`.
  - Example syntax patterns: `ir rx <timeout>`, `say <text>`,
    `power <off|reboot|sleep>`, `gpio mode <pin> <0|1>`, `storage <action>
    <path>`. The wiki states the command style is intentionally
    "compatible with the Flipper Zero CLI."
  - This means **`info` and/or `uptime` are good first commands to send for
    active identification** once a port is suspected to be a Bruce device
    (e.g., send `info\r\n` and check for a sane structured reply) — but the
    exact reply format/schema for `info` was not captured during this
    research pass and should be verified empirically against real hardware
    before depending on it.
  - No confirmed fixed **boot banner** string was found in docs (one
    tangential ESP-ROM bootloader line was found in an unrelated GitHub
    issue — `ESP-ROM:esp32c5-eco2-...` — but that's the standard ROM
    bootloader banner common to *all* ESP32 chips at power-on, not a
    Bruce-specific signature; do not use it to identify Bruce vs. stock
    ESP32-S3 vs. any other firmware).
- Flashing: documented minimal command is
  `esptool.py --port /dev/ttyACM0 write_flash 0x00000 Bruce-<device>.bin`.
  Project's primary recommended install path is the web flasher at
  `bruce.computer/flasher` (WebSerial-based), with m5burner as an alternate.
  No Cardputer-specific partition offsets beyond the single `0x0` merged
  image were found.

## 6. Evil-M5Project (`github.com/7h30th3r0n3/Evil-M5Project`)

- WiFi/Bluetooth ethical-hacking toolkit for Cardputer, AtomS3, Fire, Core2,
  StickC Plus, CYD2USB. Evil-Cardputer build is the most feature-complete
  variant (50+ features per the README at time of research; "87+ features"
  figure from the task prompt could not be independently confirmed — the
  README states "65+" across all supported boards combined and "50+" on
  Cardputer specifically, so treat any single large number with caution and
  re-check the live README at implementation time).
- Feature highlights: WiFi probe sniffing to SD, deauth + 4-way handshake/
  PMKID capture in parallel, wardriving with WiGLE-format SD output, beacon
  spam, Bluetooth-based remote control of the device, plus advanced items
  like SSH shell, BadUSB, and an "IMSI Catcher" feature listed in the README
  (capability/legality of the latter not assessed here — flagged for the
  backend agent's attention given the legal-sensitivity of that feature
  name).
- **SD card folder structure** (confirmed from README/wiki): all asset files
  must live under a top-level `evil/` folder at the SD card root:
  ```
  /SD
   └── evil/
       ├── IMG/
       ├── sites/
       ├── NTLM/
       ├── config/
       └── ... (additional subfolders for portals/logs/DeadDrop etc.)
  ```
  Without this folder present, "many features (UI, portals, NTLM, logs,
  DeadDrop, etc.) will not work" per the project's own docs. A `theme.ini`
  file at the SD root can customize UI color theme (Cardputer-only at time
  of writing).
- **Master/slave wardriving architecture**: a Cardputer acts as the "master,"
  aggregating SSID/AP data reported by up to 14 separate ESP32 "slave"
  devices, each slave dedicated to monitoring one WiFi channel — this avoids
  channel-hopping and allows full-spectrum 2.4GHz coverage simultaneously.
  The master GPS-tags incoming data and writes it to a WiGLE-compatible CSV.
  Exact wire protocol between master and slaves (ESP-NOW vs. WiFi vs.
  serial) was **not found** in the README/installation wiki page fetched for
  this task — flagged as a gap; the dedicated "Wardriving Master" wiki page
  (not fetched) likely has more detail and should be checked before building
  any cross-device feature.
- **No documented serial banner or serial command protocol.** Device is
  controlled via its own UI, optional Bluetooth remote control, or
  M5Burner/SD-card-driven config — not via a documented serial CLI.
- Flashing: two supported paths — (1) M5Burner with SD card `evil/` folder
  populated separately, or (2) Arduino IDE compilation (project specifies
  ESP32 board package **v2.1.4 or below** — newer Arduino-ESP32 core
  versions are explicitly noted as incompatible). No project-specific
  esptool.py invocation was published; standard ESP32-S3 esptool flashing
  (§2) applies if flashing a pre-built `.bin` manually.

## 7. Serial identification / banner-sniffing reality check

Summary across all five firmwares plus stock Cardputer:

| Firmware | Documented serial banner | Documented serial command protocol |
|---|---|---|
| Stock M5Stack firmware / bare ESP32-S3 | ROM bootloader prints `ESP-ROM:...` line in *download mode* only; nothing distinctive in normal run mode | No |
| M5Launcher | None found | No (one unrelated `calibrate` keyword for touch cal) |
| Porkchop | Possibly version string on boot (unconfirmed over serial; confirmed only on-screen) | No |
| Bruce | None confirmed | **Yes** — 115200 8N1, command set incl. `info`, `uptime`, etc. |
| Evil-M5Project | None found | No |

**This means a generic "sniff banner, identify firmware" strategy will work
for at most one of the five target firmwares (Bruce), and only if it prints
something identifiable in response to a command, not passively on connect.**
Any implementation should be honest with the user about this limitation
rather than presenting false confidence. See recommendations below.

## 8. WiGLE CSV format (confirmed from api.wigle.net / WiGLE forum spec)

Standard WiGLE Wardriving CSV has two header rows, then data rows:

**Row 1 (metadata/app-info line)**, comma-separated, free-form per app, e.g.:
```
WigleWifi-1.6,appRelease=2.71,model=Cardputer,release=1.0,device=Cardputer,display=cardputer,board=esp32s3,brand=M5Stack
```

**Row 2 (column header row)**, for the current **WigleWifi-1.6** spec:
```
MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type
```

(The older **WigleWifi-1.4** format — which is what some firmware/tools still
emit, including possibly some of the firmwares above unless explicitly
stated as 1.6 — has 11 columns and omits `Frequency`, `RCOIs`, `MfgrId`:
```
MAC,SSID,AuthMode,FirstSeen,Channel,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,Type
```
)

Column notes relevant to a parser:
- `MAC` — BSSID, colon-separated hex.
- `SSID` — network name, may be empty for hidden networks.
- `AuthMode` — e.g. `[WPA2-PSK-CCMP][ESS]`, `[ESS]` for open.
- `FirstSeen` — `yyyy-MM-dd HH:mm:ss` local time.
- `Channel` — integer channel number.
- `Frequency` — MHz (1.6 only).
- `RSSI` — signed integer dBm.
- `CurrentLatitude` / `CurrentLongitude` — decimal degrees, signed.
- `AltitudeMeters` — float.
- `AccuracyMeters` — float, GPS fix accuracy estimate.
- `RCOIs` — Roaming Consortium OIs for Hotspot 2.0 (1.6 only, often empty).
- `MfgrId` — manufacturer ID from OUI lookup (1.6 only, often empty).
- `Type` — `WIFI`, `BLE`, `BT`, or `GSM` depending on capture type (BLE/BT
  rows appear in some apps' exports for non-WiFi radios; useful if any of
  these Cardputer firmwares export BLE wardriving too, e.g. Porkchop's BLE
  features).

Porkchop confirms it uses "WiGLE v1.6" explicitly. Evil-M5Project's README
only says "compatible with Wigle" without specifying 1.4 vs 1.6 — **verify
empirically against an actual exported file before assuming column count.**

---

## 9. Implementation Recommendations

**Serial/USB detection strategy (realistic, not aspirational):**
1. Enumerate candidate ports by filtering for `/dev/ttyACM*` with USB VID
   `303a` (Espressif) when `pyserial`'s `list_ports.comports()` exposes
   `vid`/`pid`/`product` — fall back to listing all `ttyACM*` devices if VID
   metadata isn't exposed (common when the kernel/udev doesn't expose USB
   descriptors cleanly).
2. Do **not** attempt passive "wait for a boot banner" detection as a
   general mechanism — only Bruce has a documented protocol, and even that
   is command-response, not a passive banner. For Bruce, send `info\r\n` (or
   `uptime\r\n`) after opening the port at 115200 8N1 and pattern-match the
   reply; treat failure-to-respond within a short timeout (~1-2s) as "not
   Bruce, or not currently accepting serial commands."
3. For all other firmwares (M5Launcher, Porkchop, Evil-M5Project, stock),
   the honest answer is: **serial alone cannot positively identify the
   firmware.** Surface this in the UI — e.g., "Connected to ESP32-S3 device,
   firmware unknown" rather than guessing. If WiFi/mDNS is reachable,
   `porkchop.local` resolving is a strong positive signal for Porkchop; no
   equivalent mDNS hostname was found documented for the others.
4. Treat port disappearance/reappearance as expected during flashing (CDC
   re-enumerates); don't treat it as an error condition during a flash
   operation.

**Exact esptool.py flash command to use** (single merged/pre-built binary,
the common case for these community firmwares):
```
esptool.py --chip esp32s3 --port /dev/ttyACM0 --baud 460800 \
  write_flash -z 0x0 <firmware>.bin
```
If flashing individual bootloader/partition-table/app components (e.g. a
custom build rather than a pre-merged release binary):
```
esptool.py --chip esp32s3 --port /dev/ttyACM0 --baud 460800 \
  --before default-reset --after hard-reset \
  write_flash --flash-mode dio --flash-size detect --flash-freq 80m \
  0x0 bootloader.bin 0x8000 partition-table.bin 0x10000 app.bin
```
Fallback if 460800 fails partway through: drop `--baud` entirely (use
esptool's default, slower but more reliable rate). If auto-reset into
bootloader fails, instruct the user to hold the **G0** button while
plugging in / while pressing RST, matching the standard ESP32-S3 boot-mode
procedure.

**WiGLE CSV export — column format to standardize on:**
Use the **WigleWifi-1.6** 14-column header as the canonical target format
for any export/import feature, since that's what Porkchop explicitly
documents and it's the current WiGLE spec:
```
MAC,SSID,AuthMode,FirstSeen,Channel,Frequency,RSSI,CurrentLatitude,CurrentLongitude,AltitudeMeters,AccuracyMeters,RCOIs,MfgrId,Type
```
When parsing files actually pulled off an SD card, detect format version
from the row-1 metadata string (`WigleWifi-1.4` vs `WigleWifi-1.6`) and
handle the 11-column legacy variant defensively (missing `Frequency`,
`RCOIs`, `MfgrId`) rather than assuming 14 columns always.

**Open gaps to flag to the backend/frontend agents:**
- No confirmed Cardputer-specific USB PID; detection should not hardcode one.
- Bruce's `info`/`uptime` reply schema needs empirical verification against
  real hardware — not captured in public docs reviewed here.
- Evil-M5Project master/slave wire protocol (ESP-NOW vs WiFi) unconfirmed.
- "87+ features" claim for Evil-M5Project from the task prompt could not be
  verified; README states 50-65+ depending on board. Don't repeat the
  87+ figure as fact in UI copy without re-checking the live repo.
