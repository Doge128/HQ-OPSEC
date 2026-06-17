import asyncio
import json
import shutil

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from database import get_db, SessionLocal
from models import HardwareEvent, HackRFCapture
import schemas

router = APIRouter(prefix="/api/hackrf", tags=["hackrf"])

PRESETS = {
    "fm": {"label": "FM Radio", "low_mhz": 87.0, "high_mhz": 108.0},
    "wifi24": {"label": "WiFi 2.4GHz", "low_mhz": 2400.0, "high_mhz": 2483.0},
    "433": {"label": "433MHz ISM", "low_mhz": 433.0, "high_mhz": 434.0},
    "915": {"label": "915MHz ISM", "low_mhz": 902.0, "high_mhz": 928.0},
}

# Guards the single global sweep subprocess. Only one sweep at a time.
_sweep_proc = None
_sweep_proc_lock = asyncio.Lock()


def hackrf_available() -> bool:
    return shutil.which("hackrf_sweep") is not None


def _parse_sweep_line(line: str):
    """Parse one hackrf_sweep CSV line into spectrum points.

    Format: date,time,hz_low,hz_high,hz_bin_width,num_samples,db,db,db,...
    """
    parts = line.strip().split(",")
    if len(parts) < 7:
        return []
    try:
        hz_low = float(parts[2])
        bin_width = float(parts[4])
        db_values = [float(v) for v in parts[6:] if v.strip()]
    except ValueError:
        return []
    return [
        {"freq_mhz": round((hz_low + bin_width * i) / 1_000_000, 3), "power_db": v}
        for i, v in enumerate(db_values)
    ]


@router.get("/status")
async def status():
    return {"available": hackrf_available()}


@router.get("/presets")
async def presets():
    return PRESETS


@router.websocket("/ws/sweep")
async def sweep_ws(websocket: WebSocket, low_mhz: float = 87.0, high_mhz: float = 108.0):
    global _sweep_proc
    await websocket.accept()

    if not hackrf_available():
        await websocket.send_json({"error": "hackrf_sweep not found on this system/container"})
        await websocket.close()
        return

    async with _sweep_proc_lock:
        if _sweep_proc is not None:
            await websocket.send_json({"error": "a sweep is already running"})
            await websocket.close()
            return

        db = SessionLocal()
        try:
            proc = await asyncio.create_subprocess_exec(
                "hackrf_sweep",
                "-f",
                f"{int(low_mhz)}:{int(high_mhz)}",
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            _sweep_proc = proc
            db.add(HardwareEvent(device="hackrf", event_type="sweep_start", message=f"{low_mhz}-{high_mhz} MHz"))
            db.commit()
        except FileNotFoundError as e:
            await websocket.send_json({"error": str(e)})
            await websocket.close()
            db.close()
            return

    try:
        while True:
            line = await proc.stdout.readline()
            if not line:
                break
            points = _parse_sweep_line(line.decode(errors="replace"))
            if points:
                await websocket.send_json({"points": points})
    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_json({"error": str(e)})
        except Exception:
            pass
        db.add(HardwareEvent(device="hackrf", event_type="error", message=str(e)))
        db.commit()
    finally:
        async with _sweep_proc_lock:
            if _sweep_proc is not None:
                _sweep_proc.kill()
                await _sweep_proc.wait()
                _sweep_proc = None
        db.add(HardwareEvent(device="hackrf", event_type="sweep_stop", message=""))
        db.commit()
        db.close()


@router.post("/sweep/stop")
async def stop_sweep():
    global _sweep_proc
    async with _sweep_proc_lock:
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


@router.get("/events", response_model=list[schemas.HardwareEventOut])
async def list_events(db: Session = Depends(get_db)):
    return (
        db.query(HardwareEvent)
        .filter(HardwareEvent.device == "hackrf")
        .order_by(HardwareEvent.created_at.desc())
        .limit(100)
        .all()
    )
