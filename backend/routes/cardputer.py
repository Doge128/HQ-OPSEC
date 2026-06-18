import asyncio
import csv
import io
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time

import serial
import serial.tools.list_ports
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from database import SessionLocal, get_db
from models import (
    CardputerFlashHistory,
    CardputerScript,
    CardputerTerminalLog,
    CardputerWardriving,
    HardwareEvent,
)
import schemas
from serial_utils import find_port

router = APIRouter(prefix="/api/cardputer", tags=["cardputer"])

# M5Stack Cardputer (ESP32-S3), native USB CDC-ACM. Per
# backend/docs/cardputer_research.md: enumerates as /dev/ttyACM* (no
# confirmed single PID to filter on — VID 303a is Espressif's but PID
# varies per firmware build), and several community firmwares can run on
# it (M5Launcher, Porkchop, Bruce, Evil-M5Project, stock/MicroPython).
# Only Bruce has a documented serial command protocol. Everything else is
# "unknown" over serial alone — see _detect_firmware() below.
PORT_CANDIDATES = [
    os.getenv("CARDPUTER_PORT", "/dev/ttyACM0"),
    "/dev/ttyACM1",
    "/dev/ttyUSB0",
]
BAUD = 115200
ESPRESSIF_USB_VID = "303a"


def _log(db: Session, event_type: str, message: str = ""):
    db.add(HardwareEvent(device="cardputer", event_type=event_type, message=message))
    db.commit()


def _log_terminal(db: Session, direction: str, content: str):
    db.add(CardputerTerminalLog(direction=direction, content=content))
    db.commit()


# --- Firmware detection ---


def _probe_bruce(port: str, timeout: float = 1.5):
    """Send Bruce's documented `info`/`uptime` commands and look for a sane reply.

    Bruce is the only firmware in the supported set with a documented
    serial command protocol (115200 8N1). Reply schema isn't fully
    documented, so this just checks for *any* non-empty, printable reply
    to a known command — good enough to say "this looks like Bruce"
    without overclaiming.
    """
    try:
        with serial.Serial(port, BAUD, timeout=timeout) as ser:
            ser.reset_input_buffer()
            ser.write(b"info\r\n")
            time.sleep(0.3)
            reply = ser.read(512)
            if not reply:
                ser.write(b"uptime\r\n")
                time.sleep(0.3)
                reply = ser.read(512)
            text = reply.decode(errors="replace").strip()
            if text and any(c.isalnum() for c in text):
                return text
    except Exception:
        pass
    return None


def _probe_micropython(port: str, timeout: float = 1.5):
    """Ctrl-C then check for the MicroPython `>>>` REPL prompt."""
    try:
        with serial.Serial(port, BAUD, timeout=timeout) as ser:
            ser.reset_input_buffer()
            ser.write(b"\x03")  # Ctrl-C: interrupt any running program
            time.sleep(0.3)
            ser.write(b"\r\n")
            time.sleep(0.2)
            reply = ser.read(512).decode(errors="replace")
            if ">>>" in reply:
                return reply.strip()
    except Exception:
        pass
    return None


def _detect_firmware(port: str):
    """Best-effort firmware identification. Returns (firmware, detail).

    Per the research doc, only Bruce and MicroPython give any positive
    serial signal. Anything else is honestly reported as "unknown" rather
    than guessed.
    """
    bruce_reply = _probe_bruce(port)
    if bruce_reply:
        return "bruce", bruce_reply
    mp_reply = _probe_micropython(port)
    if mp_reply:
        return "micropython", mp_reply
    return "unknown", "No documented banner/protocol responded (M5Launcher, Porkchop, Evil-M5Project, and stock firmware have no known serial identification signal)."


def _scan_serial_candidates():
    present = {p.device for p in serial.tools.list_ports.comports()}
    return [c for c in PORT_CANDIDATES if c in present]


@router.get("/status")
async def status(db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        return {"connected": False, "port": None, "baud": BAUD, "firmware": None}
    try:
        firmware, detail = await asyncio.to_thread(_detect_firmware, port)
        return {
            "connected": True,
            "port": port,
            "baud": BAUD,
            "firmware": firmware,
            "detail": detail,
        }
    except Exception as e:
        return {"connected": False, "port": port, "baud": BAUD, "firmware": None, "error": str(e)}


@router.post("/connect")
async def connect(db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Cardputer not detected. Check the Diagnostics tab.")
    firmware, detail = await asyncio.to_thread(_detect_firmware, port)
    _log(db, "connected", f"port={port} firmware={firmware}")
    return {"connected": True, "port": port, "baud": BAUD, "firmware": firmware, "detail": detail}


@router.post("/disconnect")
async def disconnect(db: Session = Depends(get_db)):
    # Detection/terminal helpers below all open-and-close per call rather
    # than holding a persistent handle, so there's no live connection
    # object to tear down here — this just logs the manual disconnect.
    _log(db, "disconnected", "manual disconnect")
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
        return {"check": "Espressif device visible in lsusb", "passed": False, "detail": str(e), "fix": "Run `lsusb` manually."}
    if ESPRESSIF_USB_VID in out.lower():
        return {
            "check": "Espressif device visible in lsusb",
            "passed": True,
            "detail": f"Found a device with vendor ID {ESPRESSIF_USB_VID}.",
            "fix": "",
        }
    return {
        "check": "Espressif device visible in lsusb",
        "passed": False,
        "detail": f"No device with vendor ID {ESPRESSIF_USB_VID} found. Note: PID varies by firmware build, so this only checks VID.",
        "fix": "Check the USB cable/port, ensure the Cardputer is powered on, and that USB passthrough is enabled in docker-compose.yml (backend.devices) if checking from inside the container.",
    }


def _check_serial_ports():
    found = _scan_serial_candidates()
    if found:
        return {"check": "Serial device present", "passed": True, "detail": f"Found: {', '.join(found)}", "fix": ""}
    return {
        "check": "Serial device present",
        "passed": False,
        "detail": f"None of {PORT_CANDIDATES} are present.",
        "fix": "Ensure the Cardputer is plugged in via a data-capable USB-C cable (not charge-only), and check `ls /dev/ttyACM*`.",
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
        "fix": "Run `sudo usermod -aG dialout $USER`, then fully log out and back in. (The backend will never run this for you.)",
    }


def _check_esptool():
    if shutil.which("esptool.py") is not None or shutil.which("esptool") is not None:
        return {"check": "esptool on PATH", "passed": True, "detail": "esptool found on PATH.", "fix": ""}
    try:
        out = subprocess.run(["pip", "show", "esptool"], capture_output=True, text=True, timeout=5)
        if out.returncode == 0:
            return {
                "check": "esptool on PATH",
                "passed": True,
                "detail": "esptool installed as a pip package (but its console script isn't on PATH — invoking via `python -m esptool` may be needed).",
                "fix": "",
            }
    except Exception:
        pass
    return {
        "check": "esptool on PATH",
        "passed": False,
        "detail": "esptool.py/esptool not found on PATH and `pip show esptool` did not confirm it's installed.",
        "fix": "Install with `pip install esptool`.",
    }


def _check_pyserial():
    try:
        import serial as _s  # noqa: F401

        return {"check": "pyserial importable", "passed": True, "detail": f"pyserial version {_s.__version__}", "fix": ""}
    except Exception as e:
        return {
            "check": "pyserial importable",
            "passed": False,
            "detail": str(e),
            "fix": "Install with `pip install pyserial`.",
        }


@router.get("/diagnose")
async def diagnose():
    checks = await asyncio.to_thread(
        lambda: [
            _check_lsusb(),
            _check_serial_ports(),
            _check_dialout(),
            _check_esptool(),
            _check_pyserial(),
        ]
    )
    return {
        "checks": checks,
        "container_note": (
            "This backend runs inside a Docker container by default. USB/group checks above reflect the "
            "CONTAINER's view, not necessarily the host's. USB device passthrough must be enabled in "
            "docker-compose.yml (backend.devices) for the container to see the Cardputer at all."
        ),
    }


# --- Serial terminal ---


def _terminal_send(port: str, command: str, timeout: float = 2):
    with serial.Serial(port, BAUD, timeout=timeout) as ser:
        ser.reset_input_buffer()
        ser.write((command + "\r\n").encode())
        time.sleep(0.3)
        return ser.read_all().decode(errors="replace")


@router.post("/terminal/send")
async def terminal_send(payload: schemas.TerminalSendIn, db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Cardputer not connected")
    try:
        _log_terminal(db, "sent", payload.command)
        reply = await asyncio.to_thread(_terminal_send, port, payload.command)
        if reply:
            _log_terminal(db, "received", reply)
        return {"ok": True, "reply": reply}
    except Exception as e:
        _log(db, "error", f"terminal send: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/terminal/history", response_model=list[schemas.TerminalLogOut])
async def terminal_history(db: Session = Depends(get_db)):
    return (
        db.query(CardputerTerminalLog)
        .order_by(CardputerTerminalLog.timestamp.desc())
        .limit(500)
        .all()
    )


@router.get("/terminal/stream")
async def terminal_stream(request: Request):
    """SSE stream of live serial output from the Cardputer.

    Opens its own serial handle for the duration of the stream (separate
    from the request/response style helpers above) and reads with a
    bounded timeout per iteration so a silent device never hangs the
    stream forever without feedback.
    """
    port = find_port(PORT_CANDIDATES)
    if not port:
        async def _err():
            yield f"data: {json.dumps({'error': 'Cardputer not connected'})}\n\n"

        return StreamingResponse(_err(), media_type="text/event-stream")

    async def event_gen():
        db = SessionLocal()
        ser = None
        try:
            ser = await asyncio.to_thread(serial.Serial, port, BAUD, timeout=1)
            idle_iters = 0
            while True:
                if await request.is_disconnected():
                    break
                try:
                    line = await asyncio.wait_for(asyncio.to_thread(ser.readline), timeout=5)
                except asyncio.TimeoutError:
                    # No data for 5s straight — not necessarily an error
                    # (many of these firmwares are silent over serial
                    # unless asked), but surface it so the client knows
                    # the stream is still alive rather than just stalled.
                    yield f"data: {json.dumps({'idle': True})}\n\n"
                    idle_iters += 1
                    continue
                if not line:
                    idle_iters += 1
                    if idle_iters > 600:
                        break
                    continue
                idle_iters = 0
                text = line.decode(errors="replace").rstrip()
                db.add(CardputerTerminalLog(direction="received", content=text))
                db.commit()
                yield f"data: {json.dumps({'line': text})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
        finally:
            if ser is not None:
                try:
                    ser.close()
                except Exception:
                    pass
            db.close()

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


# --- MicroPython script manager ---


def _flash_script(port: str, filename: str, content: str, timeout: float = 5):
    with serial.Serial(port, BAUD, timeout=timeout) as ser:
        ser.write(b"\x03")  # interrupt any running program
        time.sleep(0.2)
        ser.read_all()
        ser.write(b"\x01")  # enter raw REPL
        time.sleep(0.2)
        ser.read_all()

        code = f"f = open({filename!r}, 'w')\nf.write({content!r})\nf.close()\n"
        ser.write(code.encode())
        ser.write(b"\x04")  # execute
        time.sleep(0.5)
        response = ser.read_all().decode(errors="replace")
        ser.write(b"\x02")  # back to friendly REPL
        return response


@router.get("/scripts", response_model=list[schemas.CardputerScriptOut])
async def list_scripts(db: Session = Depends(get_db)):
    return db.query(CardputerScript).order_by(CardputerScript.updated_at.desc()).all()


@router.post("/scripts", response_model=schemas.CardputerScriptOut)
async def create_script(script: schemas.CardputerScriptCreate, db: Session = Depends(get_db)):
    db_script = CardputerScript(**script.model_dump())
    db.add(db_script)
    db.commit()
    db.refresh(db_script)
    return db_script


@router.put("/scripts/{script_id}", response_model=schemas.CardputerScriptOut)
async def update_script(script_id: int, update: schemas.CardputerScriptUpdate, db: Session = Depends(get_db)):
    script = db.query(CardputerScript).filter(CardputerScript.id == script_id).first()
    if not script:
        raise HTTPException(status_code=404, detail="Script not found")
    for field, value in update.model_dump(exclude_unset=True).items():
        setattr(script, field, value)
    db.commit()
    db.refresh(script)
    return script


@router.delete("/scripts/{script_id}")
async def delete_script(script_id: int, db: Session = Depends(get_db)):
    script = db.query(CardputerScript).filter(CardputerScript.id == script_id).first()
    if not script:
        raise HTTPException(status_code=404, detail="Script not found")
    db.delete(script)
    db.commit()
    return {"ok": True}


@router.post("/scripts/{script_id}/flash")
async def flash_script(script_id: int, db: Session = Depends(get_db)):
    script = db.query(CardputerScript).filter(CardputerScript.id == script_id).first()
    if not script:
        raise HTTPException(status_code=404, detail="Script not found")
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Cardputer not connected")
    try:
        response = await asyncio.to_thread(_flash_script, port, script.name, script.content)
        _log(db, "action", f"flashed script {script.name}")
        return {"ok": True, "response": response}
    except Exception as e:
        _log(db, "error", f"flash script {script.name}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


# --- Firmware flasher (esptool) ---

_flash_state_lock = threading.Lock()
_flash_proc = None  # type: asyncio.subprocess.Process | None
_flash_info = {"firmware_name": None, "port": None}


@router.post("/flash")
async def flash_firmware(file: UploadFile = File(...), db: Session = Depends(get_db)):
    global _flash_proc

    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Cardputer not connected")

    with _flash_state_lock:
        if _flash_proc is not None:
            raise HTTPException(status_code=409, detail="A flash is already in progress")

    if shutil.which("esptool.py") is None and shutil.which("esptool") is None:
        raise HTTPException(status_code=503, detail="esptool not found on PATH. See Diagnostics.")

    esptool_bin = shutil.which("esptool.py") or shutil.which("esptool")

    tmp_dir = tempfile.mkdtemp(prefix="cardputer_flash_")
    tmp_path = os.path.join(tmp_dir, file.filename or "firmware.bin")
    content = await file.read()
    with open(tmp_path, "wb") as f:
        f.write(content)

    # ESP32-S3 uses offset 0x0 for a pre-merged single-binary image (NOT
    # 0x1000 like the original ESP32 — see research doc §2).
    args = [
        esptool_bin,
        "--chip", "esp32s3",
        "--port", port,
        "--baud", "460800",
        "write_flash", "-z", "0x0", tmp_path,
    ]

    proc = await asyncio.create_subprocess_exec(
        *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
    )
    with _flash_state_lock:
        _flash_proc = proc
        _flash_info["firmware_name"] = file.filename
        _flash_info["port"] = port

    _log(db, "action", f"flash start: {file.filename} -> {port}")

    return {"ok": True, "firmware_name": file.filename, "port": port}


@router.get("/flash/status")
async def flash_status(request: Request):
    """SSE stream of esptool stdout/stderr as it runs.

    Reads against the global subprocess started by POST /flash. Port
    disappearance/reappearance during the flash (CDC re-enumerating) is
    expected behavior per the research doc, not an error — esptool's own
    output is what's streamed, so its retries/resets show up naturally.
    """
    global _flash_proc

    with _flash_state_lock:
        proc = _flash_proc
        firmware_name = _flash_info.get("firmware_name")
        port = _flash_info.get("port")

    if proc is None:
        async def _none():
            yield f"data: {json.dumps({'error': 'no flash in progress'})}\n\n"

        return StreamingResponse(_none(), media_type="text/event-stream")

    async def event_gen():
        global _flash_proc
        db = SessionLocal()
        log_lines = []
        result = "failed"
        try:
            while True:
                if await request.is_disconnected():
                    break
                try:
                    line = await asyncio.wait_for(proc.stdout.readline(), timeout=30)
                except asyncio.TimeoutError:
                    yield f"data: {json.dumps({'error': 'esptool produced no output for 30s — it may be stalled waiting for the device to enter bootloader mode. Try holding G0 while pressing RST.'})}\n\n"
                    continue
                if not line:
                    break
                text = line.decode(errors="replace").rstrip()
                log_lines.append(text)
                yield f"data: {json.dumps({'line': text})}\n\n"

            returncode = await proc.wait()
            result = "success" if returncode == 0 else "failed"
            yield f"data: {json.dumps({'done': True, 'result': result, 'returncode': returncode})}\n\n"
        except Exception as e:
            yield f"data: {json.dumps({'error': str(e)})}\n\n"
        finally:
            excerpt = "\n".join(log_lines[-100:])
            db.add(
                CardputerFlashHistory(
                    firmware_name=firmware_name or "",
                    port=port or "",
                    result=result,
                    log_excerpt=excerpt,
                )
            )
            db.add(HardwareEvent(device="cardputer", event_type="flash_complete", message=f"{firmware_name} -> {result}"))
            db.commit()
            db.close()
            with _flash_state_lock:
                _flash_proc = None
                _flash_info["firmware_name"] = None
                _flash_info["port"] = None

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})


@router.get("/flash/history", response_model=list[schemas.FlashHistoryOut])
async def flash_history(db: Session = Depends(get_db)):
    return (
        db.query(CardputerFlashHistory)
        .order_by(CardputerFlashHistory.timestamp.desc())
        .limit(100)
        .all()
    )


# --- Porkchop wardriving ---
#
# Porkchop has NO documented serial command/output protocol (research doc
# §4/§7) — wardriving results live on-device as WiGLE-format CSV files.
# Until that format (or a live-serial variant of it) is reverse-engineered,
# this ingestion endpoint is the integration point: rows can be POSTed in
# here (manually, or by a future script that parses an exported CSV/SD
# card pull) and they'll show up in the captures list / WiGLE export below.

WIGLE_METADATA_ROW = "WigleWifi-1.6,appRelease=1.0,model=Cardputer,release=1.0,device=Cardputer,display=cardputer,board=esp32s3,brand=M5Stack"
WIGLE_HEADER = [
    "MAC", "SSID", "AuthMode", "FirstSeen", "Channel", "Frequency", "RSSI",
    "CurrentLatitude", "CurrentLongitude", "AltitudeMeters", "AccuracyMeters",
    "RCOIs", "MfgrId", "Type",
]


@router.get("/porkchop/captures", response_model=list[schemas.WardrivingCaptureOut])
async def list_wardriving_captures(
    min_signal: int | None = None,
    encryption: str | None = None,
    db: Session = Depends(get_db),
):
    q = db.query(CardputerWardriving)
    if min_signal is not None:
        q = q.filter(CardputerWardriving.signal >= min_signal)
    if encryption:
        q = q.filter(CardputerWardriving.encryption.ilike(f"%{encryption}%"))
    return q.order_by(CardputerWardriving.timestamp.desc()).all()


@router.post("/porkchop/captures", response_model=list[schemas.WardrivingCaptureOut])
async def ingest_wardriving_captures(
    payload: list[schemas.WardrivingCaptureIn], db: Session = Depends(get_db)
):
    rows = []
    for item in payload:
        row = CardputerWardriving(**item.model_dump())
        db.add(row)
        rows.append(row)
    db.commit()
    for row in rows:
        db.refresh(row)
    _log(db, "action", f"ingested {len(rows)} wardriving row(s)")
    return rows


@router.get("/porkchop/wigle-export")
async def wigle_export(db: Session = Depends(get_db)):
    rows = db.query(CardputerWardriving).order_by(CardputerWardriving.timestamp.asc()).all()

    buf = io.StringIO()
    buf.write(WIGLE_METADATA_ROW + "\r\n")
    writer = csv.writer(buf, lineterminator="\r\n")
    writer.writerow(WIGLE_HEADER)
    for r in rows:
        first_seen = r.timestamp.strftime("%Y-%m-%d %H:%M:%S") if r.timestamp else ""
        writer.writerow([
            r.bssid or "",
            r.ssid or "",
            r.encryption or "",
            first_seen,
            "",  # Channel — not tracked in this model; left blank rather than guessed
            "",  # Frequency — same
            r.signal if r.signal is not None else "",
            r.lat if r.lat is not None else "",
            r.lng if r.lng is not None else "",
            "",  # AltitudeMeters
            "",  # AccuracyMeters
            "",  # RCOIs
            "",  # MfgrId
            "WIFI",
        ])

    csv_data = buf.getvalue()
    return StreamingResponse(
        iter([csv_data]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=cardputer_wardriving.wigle.csv"},
    )


# --- Activity log ---


@router.get("/events", response_model=list[schemas.HardwareEventOut])
async def list_events(db: Session = Depends(get_db)):
    return (
        db.query(HardwareEvent)
        .filter(HardwareEvent.device == "cardputer")
        .order_by(HardwareEvent.created_at.desc())
        .limit(100)
        .all()
    )
