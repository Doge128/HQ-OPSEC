import asyncio
import base64
import io
import json
import os
import queue
import re
import threading

import serial
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from database import get_db
from models import HardwareEvent
import schemas
from serial_utils import find_port

router = APIRouter(prefix="/api/flipper", tags=["flipper"])

# Live screen mirroring + remote input over Flipper's protobuf RPC protocol
# (https://github.com/flipperdevices/flipperzero-protobuf), distinct from the
# plain-text CLI used above. Implemented against the flipperzero-protobuf
# PyPI package rather than hand-rolled protobuf framing. Optional import so a
# missing/failed dependency can't take down the rest of the Flipper routes.
try:
    from flipperzero_protobuf.flipper_proto import FlipperProto
    from flipperzero_protobuf.flipperzero_protobuf_compiled import gui_pb2
    from PIL import Image

    _SCREEN_DEPS_AVAILABLE = True
except Exception:
    FlipperProto = None
    gui_pb2 = None
    Image = None
    _SCREEN_DEPS_AVAILABLE = False

SCREEN_WIDTH = 128
SCREEN_HEIGHT = 64
SCREEN_SCALE = 3

# Flipper Zero exposes a text CLI over USB CDC-ACM at 115200 baud.
# Protocol implemented per https://docs.flipper.net/zero/development/cli
# (storage list / storage read / storage write). Not yet tested against
# real hardware in this environment — verify timings/parsing against an
# actual device and adjust PROMPT/timeouts if needed.
PORT_CANDIDATES = [os.getenv("FLIPPER_PORT", "/dev/ttyACM0")]
BAUD = 115200
PROMPT = ">: "

# Closing a CDC-ACM serial connection drops line control signals, which the
# Flipper reads as a USB disconnect/reconnect. Opening a fresh connection per
# request was causing the device to visibly flap and occasionally garbling a
# CLI exchange mid-reconnect, so a single connection is kept open and reused
# across requests, guarded by a lock to serialize access.
_serial_lock = threading.Lock()
_serial_conn: serial.Serial | None = None
_serial_port: str | None = None


def _get_serial(port: str, timeout: float) -> serial.Serial:
    global _serial_conn, _serial_port
    if _serial_conn is not None and _serial_conn.is_open and _serial_port == port:
        _serial_conn.timeout = timeout
        return _serial_conn
    if _serial_conn is not None:
        try:
            _serial_conn.close()
        except Exception:
            pass
    _serial_conn = serial.Serial(port, BAUD, timeout=timeout)
    _serial_port = port
    return _serial_conn


def _reset_serial():
    global _serial_conn, _serial_port
    if _serial_conn is not None:
        try:
            _serial_conn.close()
        except Exception:
            pass
    _serial_conn = None
    _serial_port = None


def _log(db: Session, event_type: str, message: str = ""):
    db.add(HardwareEvent(device="flipper", event_type=event_type, message=message))
    db.commit()


def _run_cli(port: str, command: str, timeout: float = 5) -> str:
    with _serial_lock:
        try:
            ser = _get_serial(port, timeout)
            ser.reset_input_buffer()
            ser.write(b"\r\n")
            ser.read_until(PROMPT.encode())
            ser.write((command + "\r\n").encode())
            raw = ser.read_until(PROMPT.encode(), size=65536)
        except Exception:
            _reset_serial()
            raise
        text = raw.decode(errors="replace")
        if text.startswith(command):
            text = text[len(command):]
        if text.endswith(PROMPT):
            text = text[: -len(PROMPT)]
        return text.strip("\r\n")


def _write_file(port: str, path: str, content: str, timeout: float = 5):
    with _serial_lock:
        try:
            ser = _get_serial(port, timeout)
            ser.reset_input_buffer()
            ser.write(b"\r\n")
            ser.read_until(PROMPT.encode())
            ser.write((f"storage write {path}\r\n").encode())
            ser.write(content.encode())
            ser.write(b"\x03")  # Ctrl+C signals end of write
            ser.read_until(PROMPT.encode(), size=65536)
        except Exception:
            _reset_serial()
            raise


def _parse_storage_list(raw: str):
    entries = []
    for line in raw.splitlines():
        line = line.strip()
        match = re.match(r"\[(D|F)\]\s+(.+?)(?:\s+(\d+)\s*B?)?$", line)
        if match:
            kind, name, size = match.groups()
            entries.append({
                "type": "dir" if kind == "D" else "file",
                "name": name,
                "size": int(size) if size else None,
            })
    return entries


@router.get("/status")
async def status(db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        return {"connected": False, "port": None}
    try:
        await asyncio.to_thread(_run_cli, port, "device_info", 3)
        _log(db, "connected", f"detected on {port}")
        return {"connected": True, "port": port}
    except Exception as e:
        _log(db, "error", str(e))
        return {"connected": False, "port": port, "error": str(e)}


@router.get("/files")
async def list_files(path: str = "/ext", db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        raw = await asyncio.to_thread(_run_cli, port, f"storage list {path}")
        return {"path": path, "entries": _parse_storage_list(raw)}
    except Exception as e:
        _log(db, "error", f"list {path}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/files/download")
async def download_file(path: str, db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        raw = await asyncio.to_thread(_run_cli, port, f"storage read {path}", 10)
        size_match = re.search(r"Size:\s*(\d+)", raw)
        content = raw.split("\n", 1)[1] if "\n" in raw else ""
        _log(db, "action", f"download {path}")
        return {
            "path": path,
            "size": int(size_match.group(1)) if size_match else None,
            "content": content,
        }
    except Exception as e:
        _log(db, "error", f"download {path}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/files/upload")
async def upload_file(payload: schemas.FlipperUpload, db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        await asyncio.to_thread(_write_file, port, payload.path, payload.content)
        _log(db, "action", f"upload {payload.path} ({len(payload.content)} bytes)")
        return {"ok": True, "path": payload.path}
    except Exception as e:
        _log(db, "error", f"upload {payload.path}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


def _parse_kv(raw: str) -> dict:
    info = {}
    for line in raw.splitlines():
        line = line.strip()
        if ":" not in line:
            continue
        k, v = line.split(":", 1)
        k, v = k.strip(), v.strip()
        if k:
            info[k] = v
    return info


@router.get("/info")
async def device_info(db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        device_raw = await asyncio.to_thread(_run_cli, port, "info device", 5)
        power_raw = await asyncio.to_thread(_run_cli, port, "info power", 5)
        return {"device": _parse_kv(device_raw), "power": _parse_kv(power_raw)}
    except Exception as e:
        _log(db, "error", f"info: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/vibro")
async def vibro(on: bool, db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        await asyncio.to_thread(_run_cli, port, f"vibro {1 if on else 0}", 3)
        _log(db, "action", f"vibro {'on' if on else 'off'}")
        return {"ok": True}
    except Exception as e:
        _log(db, "error", f"vibro: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/led")
async def led(r: int = 0, g: int = 0, b: int = 0, bl: int = 0, db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        for comp, val in (("r", r), ("g", g), ("b", b), ("bl", bl)):
            await asyncio.to_thread(_run_cli, port, f"led {comp} {max(0, min(255, val))}", 3)
        _log(db, "action", f"led r={r} g={g} b={b} bl={bl}")
        return {"ok": True}
    except Exception as e:
        _log(db, "error", f"led: {e}")
        raise HTTPException(status_code=500, detail=str(e))


GPIO_PINS = ["pa7", "pa6", "pa4", "pb3", "pb2", "pc3", "pc1", "pc0"]


@router.get("/gpio/pins")
async def gpio_pins():
    return {"pins": GPIO_PINS}


@router.post("/gpio/mode")
async def gpio_mode(pin: str, output: bool, db: Session = Depends(get_db)):
    if pin not in GPIO_PINS:
        raise HTTPException(status_code=400, detail="unknown pin")
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        await asyncio.to_thread(_run_cli, port, f"gpio mode {pin} {1 if output else 0}", 3)
        _log(db, "action", f"gpio mode {pin} {'output' if output else 'input'}")
        return {"ok": True}
    except Exception as e:
        _log(db, "error", f"gpio mode {pin}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/gpio/set")
async def gpio_set(pin: str, high: bool, db: Session = Depends(get_db)):
    if pin not in GPIO_PINS:
        raise HTTPException(status_code=400, detail="unknown pin")
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        await asyncio.to_thread(_run_cli, port, f"gpio set {pin} {1 if high else 0}", 3)
        _log(db, "action", f"gpio set {pin}={'high' if high else 'low'}")
        return {"ok": True}
    except Exception as e:
        _log(db, "error", f"gpio set {pin}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/gpio/read")
async def gpio_read(pin: str, db: Session = Depends(get_db)):
    if pin not in GPIO_PINS:
        raise HTTPException(status_code=400, detail="unknown pin")
    port = find_port(PORT_CANDIDATES)
    if not port:
        raise HTTPException(status_code=503, detail="Flipper not connected")
    try:
        raw = await asyncio.to_thread(_run_cli, port, f"gpio read {pin}", 3)
        return {"pin": pin, "raw": raw}
    except Exception as e:
        _log(db, "error", f"gpio read {pin}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


def _encode_screen_frame(data: bytes) -> str:
    """Decode the 1024-byte 1bpp framebuffer into a PNG data URL.

    Assumes SSD1306/u8g2-style page-tiled layout (8 vertical pages of 128
    bytes, LSB = top row of the page) since that's the common convention for
    this class of monochrome display. Unverified against a real Flipper
    screen — if the rendered image comes out mirrored/rotated/garbled, this
    bit-unpacking assumption is the first thing to revisit.
    """
    img = Image.new("L", (SCREEN_WIDTH, SCREEN_HEIGHT), 255)
    px = img.load()
    pages = SCREEN_HEIGHT // 8
    for page in range(pages):
        row_offset = page * SCREEN_WIDTH
        for x in range(SCREEN_WIDTH):
            idx = row_offset + x
            if idx >= len(data):
                continue
            byte = data[idx]
            for bit in range(8):
                y = page * 8 + bit
                if y < SCREEN_HEIGHT and (byte >> bit) & 1:
                    px[x, y] = 0
    if SCREEN_SCALE > 1:
        img = img.resize((SCREEN_WIDTH * SCREEN_SCALE, SCREEN_HEIGHT * SCREEN_SCALE), Image.NEAREST)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def _send_input_raw(proto, key: str, itype: str):
    cmd_data = gui_pb2.SendInputEventRequest()
    cmd_data.key = getattr(gui_pb2, key)
    cmd_data.type = getattr(gui_pb2, itype)
    # Fire-and-forget: a dedicated reader thread owns all serial reads for
    # the duration of the session (see _screen_session_worker), so we must
    # not also block here waiting for the ack or the two reads would race
    # on the same serial connection.
    proto._rpc_send(cmd_data, "gui_send_input_event_request")


def _screen_session_worker(port: str, frame_q: queue.Queue, cmd_q: queue.Queue, stop_event: threading.Event, error_box: dict, interval: float = 0.2):
    proto = None
    try:
        with _serial_lock:
            # RPC mode needs exclusive ownership of the port and a fresh CLI
            # prompt to issue `start_rpc_session` against.
            _reset_serial()
            proto = FlipperProto(serial_port=port)
            # Doubles as the frame poll rate and the max latency before a
            # queued button press actually gets written to the device.
            proto._serial.timeout = interval
            proto.rpc_gui_start_screen_stream()

        while not stop_event.is_set():
            try:
                data = proto._rpc_read_any()
            except Exception as e:
                error_box["error"] = str(e)
                break

            while True:
                try:
                    key, itype = cmd_q.get_nowait()
                except queue.Empty:
                    break
                try:
                    _send_input_raw(proto, key, itype)
                except Exception:
                    pass

            if data.WhichOneof("content") == "gui_screen_frame":
                png = _encode_screen_frame(data.gui_screen_frame.data)
                try:
                    frame_q.put_nowait(png)
                except queue.Full:
                    try:
                        frame_q.get_nowait()
                    except queue.Empty:
                        pass
                    frame_q.put_nowait(png)

        if proto is not None:
            try:
                proto._rpc_send(gui_pb2.StopScreenStreamRequest(), "gui_stop_screen_stream_request")
            except Exception:
                pass
            try:
                proto._serial.close()
            except Exception:
                pass
    except Exception as e:
        error_box["error"] = str(e)
    finally:
        frame_q.put(None)  # sentinel: session ended (error or normal stop)


def _queue_get_blocking(q: queue.Queue, stop_event: threading.Event, poll: float = 0.5):
    while not stop_event.is_set():
        try:
            return q.get(timeout=poll)
        except queue.Empty:
            continue
    return None


@router.websocket("/ws/screen")
async def ws_screen(websocket: WebSocket, interval: float = 0.2):
    await websocket.accept()
    interval = max(0.05, min(2.0, interval))

    if not _SCREEN_DEPS_AVAILABLE:
        await websocket.send_json({
            "type": "error",
            "message": "Screen streaming requires the flipperzero-protobuf and Pillow packages — rebuild the backend image.",
        })
        await websocket.close()
        return

    port = find_port(PORT_CANDIDATES)
    if not port:
        await websocket.send_json({"type": "error", "message": "Flipper not connected"})
        await websocket.close()
        return

    frame_q: queue.Queue = queue.Queue(maxsize=2)
    cmd_q: queue.Queue = queue.Queue()
    stop_event = threading.Event()
    error_box: dict = {}

    worker = threading.Thread(
        target=_screen_session_worker,
        args=(port, frame_q, cmd_q, stop_event, error_box, interval),
        daemon=True,
    )
    worker.start()

    try:
        while True:
            recv_task = asyncio.create_task(websocket.receive_text())
            frame_task = asyncio.create_task(asyncio.to_thread(_queue_get_blocking, frame_q, stop_event))
            done, pending = await asyncio.wait({recv_task, frame_task}, return_when=asyncio.FIRST_COMPLETED)
            for task in pending:
                task.cancel()

            if recv_task in done:
                try:
                    raw = recv_task.result()
                except WebSocketDisconnect:
                    break
                try:
                    msg = json.loads(raw)
                except Exception:
                    msg = {}
                key = msg.get("key")
                action = msg.get("action")
                if action == "tap" and key:
                    itype = "LONG" if msg.get("long") else "SHORT"
                    for step in ("PRESS", itype, "RELEASE"):
                        cmd_q.put((key, step))
                elif action == "press" and key:
                    cmd_q.put((key, "PRESS"))
                elif action == "release" and key:
                    itype = "LONG" if msg.get("long") else "SHORT"
                    cmd_q.put((key, itype))
                    cmd_q.put((key, "RELEASE"))

            if frame_task in done:
                frame = frame_task.result()
                if frame is None:
                    if error_box.get("error"):
                        await websocket.send_json({"type": "error", "message": error_box["error"]})
                    break
                await websocket.send_json({"type": "frame", "image": frame})
    except WebSocketDisconnect:
        pass
    finally:
        stop_event.set()
        worker.join(timeout=3)


@router.get("/events", response_model=list[schemas.HardwareEventOut])
async def list_events(db: Session = Depends(get_db)):
    return (
        db.query(HardwareEvent)
        .filter(HardwareEvent.device == "flipper")
        .order_by(HardwareEvent.created_at.desc())
        .limit(100)
        .all()
    )
