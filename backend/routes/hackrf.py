import asyncio
import json
import os
import re
import shutil
import subprocess
import threading
import time

import serial
import serial.tools.list_ports
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse
from sqlalchemy.orm import Session

from database import SessionLocal, get_db
from models import HackRFCapture, HackRFCaptureFileNote, HardwareEvent, SignalLogEntry
import schemas
from serial_utils import find_port
from . import flipper as flipper_routes

router = APIRouter(prefix="/api/hackrf", tags=["hackrf"])

# --- Connection detection ---
#
# The H4M has two distinct USB personalities:
#   - "hackrf" mode: the raw HackRF board, talked to over USB bulk transfer
#     via libhackrf (hackrf_info/hackrf_sweep). No serial port involved.
#   - "portapack" mode: Mayhem firmware running on the PortaPack, which
#     exposes a USB CDC-ACM serial console (/dev/ttyACM*, /dev/ttyUSB*).
# Only one of these is active at a time, and detection below tries HackRF
# mode first (unambiguous CLI tool success) before falling back to probing
# serial candidates.

PORT_CANDIDATES = [
    os.getenv("HACKRF_PORT", "/dev/ttyACM0"),
    "/dev/ttyACM1",
    "/dev/ttyUSB0",
    "/dev/ttyUSB1",
]
FLIPPER_PORT_CANDIDATES = [os.getenv("FLIPPER_PORT", "/dev/ttyACM0")]

HACKRF_USB_VID = "1d50"  # Great Scott Gadgets

_state_lock = threading.Lock()
_last_state = {
    "connected": False,
    "mode": None,
    "port": None,
    "firmware_version": None,
    "serial_number": None,
}


def hackrf_tools_available() -> bool:
    return shutil.which("hackrf_sweep") is not None


def check_hackrf_mode():
    if shutil.which("hackrf_info") is None:
        return None
    try:
        out = subprocess.run(["hackrf_info"], capture_output=True, text=True, timeout=5)
    except Exception:
        return None
    text = (out.stdout or "") + (out.stderr or "")
    if "Found HackRF" not in text and "Serial number" not in text:
        return None
    fw = re.search(r"Firmware Version:\s*(.+)", text)
    serial_no = re.search(r"Serial number:\s*(\S+)", text)
    return {
        "mode": "hackrf",
        "port": None,
        "firmware_version": fw.group(1).strip() if fw else None,
        "serial_number": serial_no.group(1).strip() if serial_no else None,
    }


def scan_serial_candidates():
    present = {p.device for p in serial.tools.list_ports.comports()}
    return [c for c in PORT_CANDIDATES if c in present]


def probe_portapack_port(port, timeout=1.5):
    """Open the candidate port and see if anything answers.

    Mayhem's serial console banner/prompt text isn't reliably documented
    publicly, so this stays conservative: a successful open (port isn't
    claimed by something else) plus any byte of response to a bare CRLF
    is treated as "alive". Absence of a reply is not treated as failure,
    since some firmware builds are silent until a real command is sent.
    """
    try:
        with serial.Serial(port, 115200, timeout=timeout) as ser:
            ser.reset_input_buffer()
            ser.write(b"\r\n")
            time.sleep(0.2)
            reply = ser.read(256)
            return {"banner": reply.decode(errors="replace").strip()}
    except Exception:
        return None


def detect():
    hackrf = check_hackrf_mode()
    if hackrf:
        return {"connected": True, **hackrf}
    for port in scan_serial_candidates():
        probe = probe_portapack_port(port)
        if probe is not None:
            return {
                "connected": True,
                "mode": "portapack",
                "port": port,
                "firmware_version": None,
                "serial_number": None,
            }
    return {"connected": False, "mode": None, "port": None, "firmware_version": None, "serial_number": None}


@router.get("/status")
async def get_status(db: Session = Depends(get_db)):
    if _sweep_proc is not None:
        # A sweep already holds the device — libhackrf only allows one
        # exclusive open at a time, so running hackrf_info concurrently
        # (from the frontend's 5s status poll) would contend with
        # hackrf_sweep for the device and could knock it off mid-sweep.
        # We already know we're connected in hackrf mode in this case.
        with _state_lock:
            cached = dict(_last_state)
        cached["connected"] = True
        cached["mode"] = "hackrf"
        return cached
    result = await asyncio.to_thread(detect)
    with _state_lock:
        changed = (
            result["connected"] != _last_state["connected"] or result.get("mode") != _last_state.get("mode")
        )
        _last_state.update(result)
    if changed:
        db.add(
            HardwareEvent(
                device="hackrf",
                event_type="connected" if result["connected"] else "disconnected",
                message=f"mode={result.get('mode')} port={result.get('port')}",
            )
        )
        db.commit()
    return result


@router.post("/connect")
async def connect(db: Session = Depends(get_db)):
    result = await asyncio.to_thread(detect)
    with _state_lock:
        _last_state.update(result)
    db.add(HardwareEvent(device="hackrf", event_type="connect_attempt", message=json.dumps(result)))
    db.commit()
    if not result["connected"]:
        raise HTTPException(status_code=503, detail="HackRF/PortaPack not detected. Check the Diagnostics tab.")
    return result


@router.post("/disconnect")
async def disconnect(db: Session = Depends(get_db)):
    # Detection above never holds an open handle (each probe opens/closes the
    # port), so there's no real connection to tear down — this just resets
    # the cached UI state and logs the event.
    with _state_lock:
        _last_state.update(
            {"connected": False, "mode": None, "port": None, "firmware_version": None, "serial_number": None}
        )
    db.add(HardwareEvent(device="hackrf", event_type="disconnected", message="manual disconnect"))
    db.commit()
    return {"ok": True}


# --- Diagnostics ---


def _check_lsusb():
    if shutil.which("lsusb") is None:
        return {
            "check": "lsusb available",
            "passed": False,
            "detail": "lsusb command not found in this container/host.",
            "fix": "Install usbutils (Fedora: `sudo dnf install usbutils`, Debian/Ubuntu: `sudo apt install usbutils`).",
        }
    try:
        out = subprocess.run(["lsusb"], capture_output=True, text=True, timeout=5).stdout
    except Exception as e:
        return {"check": "HackRF visible in lsusb", "passed": False, "detail": str(e), "fix": "Run `lsusb` manually."}
    match = re.search(rf"ID ({HACKRF_USB_VID}:\w+)", out)
    if match:
        return {
            "check": "HackRF visible in lsusb",
            "passed": True,
            "detail": f"Found Great Scott Gadgets device {match.group(1)}",
            "fix": "",
        }
    return {
        "check": "HackRF visible in lsusb",
        "passed": False,
        "detail": f"No device with vendor ID {HACKRF_USB_VID} found.",
        "fix": "Check the USB cable/port, ensure the device is powered on, and that USB passthrough is "
        "enabled in docker-compose.yml (backend.devices) if checking from inside the container.",
    }


def _check_serial_ports():
    found = scan_serial_candidates()
    if found:
        return {"check": "Serial device present", "passed": True, "detail": f"Found: {', '.join(found)}", "fix": ""}
    return {
        "check": "Serial device present",
        "passed": False,
        "detail": f"None of {PORT_CANDIDATES} are present.",
        "fix": "Ensure the PortaPack is in normal Mayhem mode (not raw HackRF mode) and the USB cable carries data, not just power.",
    }


def _check_dialout():
    try:
        out = subprocess.run(["groups"], capture_output=True, text=True, timeout=5).stdout
    except Exception as e:
        return {"check": "User in dialout group", "passed": False, "detail": str(e), "fix": "Run `groups` manually."}
    if "dialout" in out:
        return {"check": "User in dialout group", "passed": True, "detail": out.strip(), "fix": ""}
    return {
        "check": "User in dialout group",
        "passed": False,
        "detail": out.strip() or "dialout not in groups output",
        "fix": "Run `sudo usermod -aG dialout $USER`, then fully log out and back in.",
    }


def _check_hackrf_tools():
    have_sweep = shutil.which("hackrf_sweep") is not None
    have_info = shutil.which("hackrf_info") is not None
    if have_sweep and have_info:
        return {"check": "hackrf-tools installed", "passed": True, "detail": "hackrf_sweep and hackrf_info found.", "fix": ""}
    return {
        "check": "hackrf-tools installed",
        "passed": False,
        "detail": "hackrf_sweep/hackrf_info not found on PATH.",
        "fix": "Install hackrf-tools — Fedora: `sudo dnf install hackrf`. Debian/Ubuntu: `sudo apt install hackrf`.",
    }


def _check_udev_rules():
    rules_dir = "/etc/udev/rules.d"
    try:
        if not os.path.isdir(rules_dir):
            return {
                "check": "udev rule installed",
                "passed": False,
                "detail": f"{rules_dir} not visible from here (likely running inside a container).",
                "fix": "Check this from the HOST. See the udev rule generator below.",
            }
        for fname in os.listdir(rules_dir):
            try:
                with open(os.path.join(rules_dir, fname)) as f:
                    if HACKRF_USB_VID in f.read():
                        return {
                            "check": "udev rule installed",
                            "passed": True,
                            "detail": f"Found a matching rule in {fname}",
                            "fix": "",
                        }
            except Exception:
                continue
    except Exception as e:
        return {"check": "udev rule installed", "passed": False, "detail": str(e), "fix": "Check manually."}
    return {
        "check": "udev rule installed",
        "passed": False,
        "detail": f"No rule referencing vendor ID {HACKRF_USB_VID} found.",
        "fix": "Install the udev rule below, then `sudo udevadm control --reload-rules`.",
    }


USBFS_MEMORY_PATH = "/sys/module/usbcore/parameters/usbfs_memory_mb"
USBFS_MEMORY_MIN_MB = 192


def _check_usbfs_memory():
    try:
        with open(USBFS_MEMORY_PATH) as f:
            value = int(f.read().strip())
    except Exception as e:
        return {
            "check": "usbfs_memory_mb sufficient",
            "passed": False,
            "detail": f"Could not read {USBFS_MEMORY_PATH}: {e}",
            "fix": f"Check manually on the HOST: `cat {USBFS_MEMORY_PATH}`.",
        }
    if value < USBFS_MEMORY_MIN_MB:
        return {
            "check": "usbfs_memory_mb sufficient",
            "passed": False,
            "detail": f"Currently {value}MB — hackrf_sweep needs sustained high-bandwidth USB bulk "
            "transfers, and Linux's default buffer pool is too small for that. hackrf_info still works "
            "because it's just a tiny one-off control transfer, which is why the device can show as "
            "'detected' while sweeps still produce no data.",
            "fix": f"On the HOST: `sudo sh -c 'echo 1000 > {USBFS_MEMORY_PATH}'` for now, or add "
            "`usbcore.usbfs_memory_mb=1000` to GRUB_CMDLINE_LINUX_DEFAULT in /etc/default/grub + "
            "update-grub + reboot to make it permanent.",
        }
    return {"check": "usbfs_memory_mb sufficient", "passed": True, "detail": f"Currently {value}MB.", "fix": ""}


@router.get("/diagnose")
async def diagnose():
    checks = await asyncio.to_thread(
        lambda: [
            _check_lsusb(),
            _check_serial_ports(),
            _check_dialout(),
            _check_hackrf_tools(),
            _check_udev_rules(),
            _check_usbfs_memory(),
        ]
    )
    return {
        "checks": checks,
        "container_note": (
            "This backend runs inside a Docker container by default. USB/group/udev checks above reflect "
            "the CONTAINER's view, not necessarily the host's. USB device passthrough must be enabled in "
            "docker-compose.yml (backend.devices) for the container to see the HackRF at all — see README.md."
        ),
    }


UDEV_RULE = f'ATTR{{idVendor}}=="{HACKRF_USB_VID}", ATTR{{idProduct}}=="6018", MODE="0666", GROUP="plugdev"'


@router.get("/udev-rule")
async def udev_rule():
    return {
        "rule": UDEV_RULE,
        "install_commands": [
            f"echo '{UDEV_RULE}' | sudo tee /etc/udev/rules.d/53-hackrf.rules",
            "sudo udevadm control --reload-rules",
            "sudo udevadm trigger",
        ],
        "note": "Run these on the HOST, not inside the backend container. Unplug and replug the HackRF afterward. "
        "The dashboard intentionally does not run sudo commands itself.",
    }


# --- Spectrum analyzer (hackrf_sweep + SSE) ---

PRESETS = {
    "fm": {"label": "FM Radio", "low_mhz": 87.5, "high_mhz": 108},
    "adsb": {"label": "Aircraft ADS-B", "low_mhz": 1085, "high_mhz": 1095},
    "wifi24": {"label": "WiFi 2.4GHz", "low_mhz": 2400, "high_mhz": 2500},
    "wifi5": {"label": "WiFi 5GHz", "low_mhz": 5150, "high_mhz": 5850},
    "lora915": {"label": "LoRa 915MHz", "low_mhz": 900, "high_mhz": 930},
    "ism433": {"label": "433MHz ISM", "low_mhz": 420, "high_mhz": 440},
    "cellular": {"label": "Cellular", "low_mhz": 700, "high_mhz": 900},
    "gps_l1": {"label": "GPS L1", "low_mhz": 1573, "high_mhz": 1577},
    "bluetooth": {"label": "Bluetooth", "low_mhz": 2400, "high_mhz": 2485},
}

_sweep_proc = None
_sweep_lock = asyncio.Lock()


def _parse_sweep_line(line: str):
    """Parse one hackrf_sweep CSV line: date,time,hz_low,hz_high,hz_bin_width,num_samples,db,db,...

    hackrf_sweep retunes across the requested range in chunks and emits one
    CSV line per chunk/hop, not one line for the whole range — the (date,
    time) columns are shared by every hop belonging to the same sweep pass,
    which is how callers should group them back into one full-spectrum row.
    Returns (pass_key, points) so the caller can buffer by pass_key.
    """
    parts = line.strip().split(",")
    if len(parts) < 7:
        return None, []
    try:
        hz_low = float(parts[2])
        bin_width = float(parts[4])
        db_values = [float(v) for v in parts[6:] if v.strip()]
    except ValueError:
        return None, []
    pass_key = (parts[0], parts[1])
    points = [
        {"freq_mhz": round((hz_low + bin_width * i) / 1_000_000, 3), "power_db": v}
        for i, v in enumerate(db_values)
    ]
    return pass_key, points


def _round_step(value, step, lo, hi):
    value = max(lo, min(hi, value))
    return int(round(value / step) * step)


@router.get("/presets")
async def presets():
    return PRESETS


@router.get("/sweep/stream")
async def sweep_stream(
    request: Request,
    low_mhz: float = 87.5,
    high_mhz: float = 108,
    lna_gain: float | None = None,
    vga_gain: float | None = None,
    bin_width_hz: int | None = None,
    amp: bool = False,
):
    global _sweep_proc

    if not hackrf_tools_available():
        async def _err():
            yield f"data: {json.dumps({'error': 'hackrf_sweep not found on this system/container'})}\n\n"

        return StreamingResponse(_err(), media_type="text/event-stream")

    async with _sweep_lock:
        if _sweep_proc is not None:
            async def _busy():
                yield f"data: {json.dumps({'error': 'a sweep is already running'})}\n\n"

            return StreamingResponse(_busy(), media_type="text/event-stream")

        args = ["hackrf_sweep", "-f", f"{int(low_mhz)}:{int(high_mhz)}"]
        if lna_gain is not None:
            args += ["-l", str(_round_step(lna_gain, 8, 0, 40))]
        if vga_gain is not None:
            args += ["-g", str(_round_step(vga_gain, 2, 0, 62))]
        if bin_width_hz:
            args += ["-w", str(int(bin_width_hz))]
        if amp:
            args += ["-a", "1"]

        db = SessionLocal()
        try:
            proc = await asyncio.create_subprocess_exec(
                *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE
            )
            _sweep_proc = proc
            db.add(HardwareEvent(device="hackrf", event_type="sweep_start", message=" ".join(args)))
            db.commit()
        except FileNotFoundError as e:
            db.close()

            async def _missing():
                yield f"data: {json.dumps({'error': str(e)})}\n\n"

            return StreamingResponse(_missing(), media_type="text/event-stream")

    async def event_gen():
        global _sweep_proc
        got_data = False
        current_pass = None
        buffer = []
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    # hackrf_sweep can stall indefinitely waiting on USB bulk
                    # transfers (classic cause: usbfs_memory_mb too small on
                    # Linux — see Diagnostics) instead of exiting, printing
                    # "Couldn't transfer any data for one second" to stderr
                    # on repeat. A plain readline() would hang forever in
                    # that case with no error and no data ever reaching the
                    # client, so bound it and surface stderr if it trips.
                    line = await asyncio.wait_for(proc.stdout.readline(), timeout=5)
                except asyncio.TimeoutError:
                    try:
                        stderr = await asyncio.wait_for(proc.stderr.read(4096), timeout=0.5)
                    except asyncio.TimeoutError:
                        stderr = b""
                    detail = stderr.decode(errors="replace").strip()
                    yield (
                        "data: "
                        + json.dumps(
                            {
                                "error": detail
                                or "hackrf_sweep has produced no data for 5s — USB transfers are stalling. "
                                "On Linux this is almost always usbfs_memory_mb being too small. Try on the "
                                "HOST: sudo sh -c 'echo 1000 > /sys/module/usbcore/parameters/usbfs_memory_mb' "
                                "then retry. See Diagnostics for a permanent fix."
                            }
                        )
                        + "\n\n"
                    )
                    break
                if not line:
                    break
                pass_key, points = _parse_sweep_line(line.decode(errors="replace"))
                if not points:
                    continue
                if current_pass is not None and pass_key != current_pass and buffer:
                    buffer.sort(key=lambda p: p["freq_mhz"])
                    got_data = True
                    yield f"data: {json.dumps({'points': buffer})}\n\n"
                    buffer = []
                current_pass = pass_key
                buffer.extend(points)
            if buffer:
                buffer.sort(key=lambda p: p["freq_mhz"])
                got_data = True
                yield f"data: {json.dumps({'points': buffer})}\n\n"
            if not got_data:
                # hackrf_sweep exited (or produced no parseable output) without
                # ever sending a sweep line — almost always means no device is
                # actually attached/claimable, not a code error. Surface its
                # stderr instead of silently closing the stream, since a silent
                # close just makes EventSource auto-reconnect and retry forever.
                stderr = (await proc.stderr.read()).decode(errors="replace").strip()
                yield f"data: {json.dumps({'error': stderr or 'hackrf_sweep exited with no output — is a HackRF actually connected?'})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
            db.add(HardwareEvent(device="hackrf", event_type="error", message=str(e)))
            db.commit()
        finally:
            async with _sweep_lock:
                if _sweep_proc is not None:
                    _sweep_proc.kill()
                    await _sweep_proc.wait()
                    _sweep_proc = None
            db.add(HardwareEvent(device="hackrf", event_type="sweep_stop", message=""))
            db.commit()
            db.close()

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.post("/sweep/stop")
async def stop_sweep():
    global _sweep_proc
    async with _sweep_lock:
        if _sweep_proc is None:
            return {"ok": False, "detail": "no sweep running"}
        _sweep_proc.kill()
        await _sweep_proc.wait()
        _sweep_proc = None
    return {"ok": True}


@router.post("/captures", response_model=schemas.HackRFCaptureOut)
async def save_capture(payload: schemas.HackRFCaptureCreate, db: Session = Depends(get_db)):
    capture = HackRFCapture(
        label=payload.label,
        freq_low_mhz=payload.freq_low_mhz,
        freq_high_mhz=payload.freq_high_mhz,
        notes=payload.notes,
        data_json=json.dumps(payload.points),
    )
    db.add(capture)
    db.commit()
    db.refresh(capture)
    return capture


@router.get("/captures", response_model=list[schemas.HackRFCaptureOut])
async def list_captures(db: Session = Depends(get_db)):
    return db.query(HackRFCapture).order_by(HackRFCapture.created_at.desc()).all()


@router.delete("/captures/{capture_id}")
async def delete_capture(capture_id: int, db: Session = Depends(get_db)):
    capture = db.query(HackRFCapture).filter(HackRFCapture.id == capture_id).first()
    if not capture:
        raise HTTPException(status_code=404, detail="Capture not found")
    db.delete(capture)
    db.commit()
    return {"ok": True}


# --- PortaPack SD card file manager ---
#
# Implemented against a MOUNTED filesystem path, not a raw serial file
# protocol — Mayhem exposes the SD card as USB mass storage in "SD over
# USB" mode, which is the documented, reliable way to get arbitrary file
# access from a host. Point HACKRF_SD_MOUNT at wherever that block device
# ends up mounted (and bind-mount it into the backend container if running
# in Docker). The CDC-ACM serial console used for detection above does NOT
# expose a confirmed generic file-transfer protocol in public docs, so this
# deliberately doesn't invent one.

SD_MOUNT_PATH = os.getenv("HACKRF_SD_MOUNT", "/mnt/portapack")
STANDARD_FOLDERS = ["CAPTURES", "PLAYLIST", "SUBGHZ", "REPLAY", "ADSB"]
CAPTURE_EXTENSIONS = (".c16", ".c8")


def _sd_root():
    return os.path.realpath(SD_MOUNT_PATH)


def _safe_sd_path(rel_path: str) -> str:
    rel_path = (rel_path or "/").lstrip("/")
    root = _sd_root()
    full = os.path.realpath(os.path.join(root, rel_path))
    if full != root and not full.startswith(root + os.sep):
        raise HTTPException(status_code=400, detail="path escapes SD card root")
    return full


@router.get("/sdcard/status")
async def sdcard_status():
    return {"mounted": os.path.isdir(SD_MOUNT_PATH), "path": SD_MOUNT_PATH}


@router.get("/sdcard/list")
async def sdcard_list(path: str = "/"):
    if not os.path.isdir(SD_MOUNT_PATH):
        raise HTTPException(status_code=503, detail="SD card not mounted. See Diagnostics for setup info.")
    full = _safe_sd_path(path)
    if not os.path.isdir(full):
        raise HTTPException(status_code=404, detail="directory not found")
    entries = []
    for name in os.listdir(full):
        p = os.path.join(full, name)
        try:
            st = os.stat(p)
        except OSError:
            continue
        entries.append({"name": name, "is_dir": os.path.isdir(p), "size": st.st_size, "modified": st.st_mtime})
    entries.sort(key=lambda e: (not e["is_dir"], e["name"].lower()))
    return {"path": path, "entries": entries}


@router.post("/sdcard/init-folders")
async def sdcard_init_folders():
    if not os.path.isdir(SD_MOUNT_PATH):
        raise HTTPException(status_code=503, detail="SD card not mounted")
    created = []
    for folder in STANDARD_FOLDERS:
        p = os.path.join(SD_MOUNT_PATH, folder)
        if not os.path.isdir(p):
            os.makedirs(p)
            created.append(folder)
    return {"created": created, "folders": STANDARD_FOLDERS}


@router.post("/sdcard/mkdir")
async def sdcard_mkdir(path: str):
    if not os.path.isdir(SD_MOUNT_PATH):
        raise HTTPException(status_code=503, detail="SD card not mounted")
    os.makedirs(_safe_sd_path(path), exist_ok=True)
    return {"ok": True}


@router.get("/sdcard/download")
async def sdcard_download(path: str):
    full = _safe_sd_path(path)
    if not os.path.isfile(full):
        raise HTTPException(status_code=404, detail="file not found")
    return FileResponse(full, filename=os.path.basename(full))


@router.post("/sdcard/upload")
async def sdcard_upload(path: str = Form("/"), file: UploadFile = File(...)):
    if not os.path.isdir(SD_MOUNT_PATH):
        raise HTTPException(status_code=503, detail="SD card not mounted")
    full_dir = _safe_sd_path(path)
    os.makedirs(full_dir, exist_ok=True)
    dest = os.path.join(full_dir, file.filename)
    content = await file.read()
    with open(dest, "wb") as f:
        f.write(content)
    return {"ok": True, "path": os.path.relpath(dest, _sd_root())}


@router.delete("/sdcard/file")
async def sdcard_delete_file(path: str):
    full = _safe_sd_path(path)
    if not os.path.isfile(full):
        raise HTTPException(status_code=404, detail="file not found")
    os.remove(full)
    return {"ok": True}


@router.get("/sdcard/captures")
async def sdcard_capture_files(db: Session = Depends(get_db)):
    if not os.path.isdir(SD_MOUNT_PATH):
        return {"mounted": False, "files": []}
    notes_by_name = {n.filename: n.notes for n in db.query(HackRFCaptureFileNote).all()}
    files = []
    for root, _dirs, names in os.walk(SD_MOUNT_PATH):
        for name in names:
            if name.lower().endswith(CAPTURE_EXTENSIONS):
                full = os.path.join(root, name)
                try:
                    st = os.stat(full)
                except OSError:
                    continue
                files.append(
                    {
                        "name": name,
                        "path": os.path.relpath(full, SD_MOUNT_PATH),
                        "size": st.st_size,
                        "modified": st.st_mtime,
                        "notes": notes_by_name.get(name, ""),
                    }
                )
    files.sort(key=lambda f: f["modified"], reverse=True)
    return {"mounted": True, "files": files}


@router.post("/sdcard/captures/note", response_model=schemas.CaptureFileNoteOut)
async def set_capture_note(payload: schemas.CaptureFileNoteIn, db: Session = Depends(get_db)):
    note = db.query(HackRFCaptureFileNote).filter(HackRFCaptureFileNote.filename == payload.filename).first()
    if note:
        note.notes = payload.notes
    else:
        note = HackRFCaptureFileNote(filename=payload.filename, notes=payload.notes)
        db.add(note)
    db.commit()
    db.refresh(note)
    return note


# --- Mayhem app reference panel (static reference data, not remote launching) ---

MAYHEM_APPS = [
    {"category": "RX", "name": "Spectrum Analyzer", "description": "Wideband sweep view of signal power across a frequency range.", "freq_range": "1 MHz - 6 GHz", "use_case": "Finding active signals before drilling into a specific app."},
    {"category": "RX", "name": "Audio", "description": "Narrowband AM/FM/SSB audio receiver.", "freq_range": "Any", "use_case": "Listening to analog voice/audio transmissions."},
    {"category": "RX", "name": "ADS-B", "description": "Decodes aircraft transponder broadcasts.", "freq_range": "1090 MHz", "use_case": "Tracking nearby aircraft."},
    {"category": "RX", "name": "AIS", "description": "Decodes marine vessel tracking broadcasts.", "freq_range": "161.975 / 162.025 MHz", "use_case": "Tracking nearby ships."},
    {"category": "RX", "name": "POCSAG", "description": "Decodes pager network messages.", "freq_range": "Varies by region", "use_case": "Monitoring pager traffic."},
    {"category": "RX", "name": "APRS", "description": "Decodes Automatic Packet Reporting System ham radio packets.", "freq_range": "144.39 MHz (region-dependent)", "use_case": "Tracking ham radio APRS stations."},
    {"category": "RX", "name": "Radiosondes", "description": "Decodes weather balloon telemetry.", "freq_range": "400-406 MHz", "use_case": "Tracking weather balloon launches."},
    {"category": "RX", "name": "TPMS", "description": "Decodes vehicle tire pressure sensor broadcasts.", "freq_range": "315 / 433 MHz", "use_case": "Reading nearby vehicle TPMS data."},
    {"category": "RX", "name": "BLE Scanner", "description": "Scans for Bluetooth Low Energy advertisements.", "freq_range": "2.4 GHz", "use_case": "Discovering nearby BLE devices."},
    {"category": "RX", "name": "Nrf Rx", "description": "Receives Nordic nRF24-based wireless protocols.", "freq_range": "2.4 GHz", "use_case": "Sniffing nRF24 wireless peripherals."},
    {"category": "RX", "name": "SSTV", "description": "Decodes Slow-Scan TV analog images.", "freq_range": "HF/VHF (mode-dependent)", "use_case": "Receiving ham radio SSTV images."},
    {"category": "RX", "name": "Sigfox", "description": "Decodes Sigfox IoT network packets.", "freq_range": "868/902 MHz (region-dependent)", "use_case": "Monitoring Sigfox IoT traffic."},
    {"category": "RX", "name": "SubGhzD", "description": "Generic sub-GHz signal capture/decode.", "freq_range": "300-928 MHz", "use_case": "Capturing OOK/FSK remotes and sensors."},
    {"category": "RX", "name": "Weather", "description": "Decodes wireless weather station sensor broadcasts.", "freq_range": "433/868/915 MHz", "use_case": "Reading nearby wireless weather stations."},
    {"category": "RX", "name": "Recon", "description": "Automated scanner that sweeps a frequency list looking for activity.", "freq_range": "User-defined list", "use_case": "Unattended scanning of multiple known frequencies."},
    {"category": "RX", "name": "Looking Glass", "description": "Wideband waterfall/spectrum visualization.", "freq_range": "Wideband", "use_case": "Visual spectrum monitoring over time."},
    {"category": "TX", "name": "OOK", "description": "Transmits On-Off Keying signals (garage doors, simple remotes).", "freq_range": "300-928 MHz", "use_case": "Authorized testing of OOK-based remotes you own."},
    {"category": "TX", "name": "Replay", "description": "Replays a previously captured raw signal.", "freq_range": "Matches capture", "use_case": "Re-transmitting a captured signal for authorized testing."},
    {"category": "TX", "name": "FlipperTX", "description": "Transmits Flipper Zero .sub files.", "freq_range": "Matches .sub file header", "use_case": "Bridging Flipper Zero captures to HackRF's higher TX power."},
    {"category": "TX", "name": "BLE Spam", "description": "Sends spoofed/rapid BLE advertisement packets.", "freq_range": "2.4 GHz", "use_case": "Security research on BLE notification handling — authorized devices only."},
    {"category": "TX", "name": "Soundboard", "description": "Transmits pre-recorded audio clips over FM/AM.", "freq_range": "Any", "use_case": "Audio playback testing on your own receivers."},
    {"category": "TX", "name": "APRS TX", "description": "Transmits APRS packets.", "freq_range": "144.39 MHz (region-dependent)", "use_case": "Ham radio APRS beaconing (licensed operators)."},
    {"category": "TX", "name": "Morse", "description": "Transmits Morse code.", "freq_range": "User-defined", "use_case": "CW practice/testing (licensed operators)."},
    {"category": "TX", "name": "SSTV TX", "description": "Transmits Slow-Scan TV images.", "freq_range": "HF/VHF (mode-dependent)", "use_case": "Ham radio SSTV image transmission (licensed operators)."},
    {"category": "TX", "name": "GPS Sim", "description": "Simulates GPS satellite signals.", "freq_range": "1575.42 MHz (L1)", "use_case": "Closed-loop GPS receiver testing — RF-shielded environment only."},
    {"category": "TX", "name": "Tone", "description": "Transmits a continuous test tone/carrier.", "freq_range": "User-defined", "use_case": "RF test equipment calibration."},
    {"category": "TX", "name": "BHT Xy EP", "description": "Mayhem-specific transmit utility with limited public documentation.", "freq_range": "User-defined", "use_case": "See the Mayhem firmware wiki for current details."},
    {"category": "TX", "name": "RDS", "description": "Transmits Radio Data System metadata over FM.", "freq_range": "FM band", "use_case": "Testing RDS decoding on your own FM receivers."},
    {"category": "TX", "name": "POCSAG TX", "description": "Transmits pager protocol messages.", "freq_range": "Varies by region", "use_case": "Testing your own pager receivers."},
    {"category": "TX", "name": "Burger", "description": "General-purpose signal generator.", "freq_range": "User-defined", "use_case": "Custom waveform generation for RF testing."},
    {"category": "Tools", "name": "Frequency manager", "description": "Manage .freqman frequency list files.", "freq_range": "-", "use_case": "Organizing scanner/recon frequency lists."},
    {"category": "Tools", "name": "Signal gen", "description": "Basic signal generator utility.", "freq_range": "User-defined", "use_case": "Quick test signal output."},
    {"category": "Tools", "name": "File manager", "description": "Browse the SD card filesystem.", "freq_range": "-", "use_case": "Managing captures, playlists, and firmware files."},
    {"category": "Tools", "name": "Notepad", "description": "Simple on-device text notes.", "freq_range": "-", "use_case": "Jotting quick notes in the field."},
    {"category": "Tools", "name": "Clock", "description": "On-device clock display.", "freq_range": "-", "use_case": "Time reference."},
    {"category": "Tools", "name": "Converter", "description": "Unit/frequency conversion utility.", "freq_range": "-", "use_case": "Quick math while configuring captures."},
    {"category": "Tools", "name": "Antenna length calc", "description": "Calculates optimal antenna length for a target frequency.", "freq_range": "User-defined", "use_case": "Building/selecting antennas for a specific band."},
]


@router.get("/mayhem-apps")
async def mayhem_apps():
    return MAYHEM_APPS


# --- FlipperTX bridge ---


@router.get("/flipper-bridge/status")
async def flipper_bridge_status():
    port = find_port(FLIPPER_PORT_CANDIDATES)
    return {"flipper_connected": port is not None, "port": port}


@router.get("/flipper-bridge/sub-files")
async def flipper_bridge_sub_files(path: str = "/ext", db: Session = Depends(get_db)):
    port = find_port(FLIPPER_PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    found = []

    async def walk(p, depth):
        if depth > 3:
            return
        try:
            result = await flipper_routes.list_files(path=p, db=db)
        except HTTPException:
            return
        for entry in result.get("entries", []):
            full = f"{p.rstrip('/')}/{entry['name']}"
            if entry["type"] == "dir":
                await walk(full, depth + 1)
            elif entry["name"].lower().endswith(".sub"):
                found.append({"path": full, "name": entry["name"], "size": entry.get("size")})

    await walk(path, 0)
    return {"files": found}


@router.get("/flipper-bridge/sub-files/info")
async def flipper_bridge_sub_info(path: str, db: Session = Depends(get_db)):
    port = find_port(FLIPPER_PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    result = await flipper_routes.download_file(path=path, db=db)
    content = result.get("content", "")
    freq = re.search(r"Frequency:\s*(\d+)", content)
    preset = re.search(r"Preset:\s*(\S+)", content)
    protocol = re.search(r"Protocol:\s*(\S+)", content)
    return {
        "path": path,
        "frequency_hz": int(freq.group(1)) if freq else None,
        "preset": preset.group(1) if preset else None,
        "protocol": protocol.group(1) if protocol else None,
        "raw_header": "\n".join(content.splitlines()[:6]),
        "workflow": (
            "Copy this .sub file to the HackRF SD card's SUBGHZ folder, then use the FlipperTX app on the "
            "PortaPack to transmit it."
        ),
    }


# --- Signal capture journal ---


@router.get("/signals", response_model=list[schemas.SignalLogOut])
async def list_signals(search: str = "", tag: str = "", db: Session = Depends(get_db)):
    q = db.query(SignalLogEntry)
    if tag:
        q = q.filter(SignalLogEntry.tags.contains(tag))
    if search:
        like = f"%{search}%"
        q = q.filter((SignalLogEntry.description.ilike(like)) | (SignalLogEntry.notes.ilike(like)))
    return q.order_by(SignalLogEntry.logged_at.desc()).all()


@router.post("/signals", response_model=schemas.SignalLogOut)
async def create_signal(payload: schemas.SignalLogCreate, db: Session = Depends(get_db)):
    entry = SignalLogEntry(**payload.model_dump())
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry


@router.put("/signals/{signal_id}", response_model=schemas.SignalLogOut)
async def update_signal(signal_id: int, payload: schemas.SignalLogUpdate, db: Session = Depends(get_db)):
    entry = db.query(SignalLogEntry).filter(SignalLogEntry.id == signal_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="signal not found")
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(entry, field, value)
    db.commit()
    db.refresh(entry)
    return entry


@router.delete("/signals/{signal_id}")
async def delete_signal(signal_id: int, db: Session = Depends(get_db)):
    entry = db.query(SignalLogEntry).filter(SignalLogEntry.id == signal_id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="signal not found")
    db.delete(entry)
    db.commit()
    return {"ok": True}


@router.get("/signals/export")
async def export_signals(db: Session = Depends(get_db)):
    entries = db.query(SignalLogEntry).order_by(SignalLogEntry.logged_at.desc()).all()
    lines = ["# HQ Signal Log", ""]
    for e in entries:
        lines.append(f"## {e.frequency_mhz} MHz — {e.description or 'untitled'}")
        lines.append(f"- Logged: {e.logged_at}")
        lines.append(f"- Type: {e.signal_type}")
        if e.strength_db is not None:
            lines.append(f"- Strength: {e.strength_db} dB")
        if e.tags:
            lines.append(f"- Tags: {e.tags}")
        if e.notes:
            lines.append(f"\n{e.notes}")
        lines.append("")
    return PlainTextResponse("\n".join(lines), media_type="text/markdown")


@router.get("/events", response_model=list[schemas.HardwareEventOut])
async def list_events(db: Session = Depends(get_db)):
    return (
        db.query(HardwareEvent)
        .filter(HardwareEvent.device == "hackrf")
        .order_by(HardwareEvent.created_at.desc())
        .limit(100)
        .all()
    )
