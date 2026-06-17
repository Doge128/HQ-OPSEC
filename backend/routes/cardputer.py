import asyncio
import os
import time

import serial
from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from sqlalchemy.orm import Session

from database import get_db
from models import HardwareEvent, CardputerScript
import schemas
from serial_utils import find_port

router = APIRouter(prefix="/api/cardputer", tags=["cardputer"])

# M5Stack Cardputer (ESP32-S3) running MicroPython, native USB CDC-ACM.
# Flashing uses the MicroPython raw-REPL protocol (Ctrl-A / Ctrl-D) to
# write a file on-device. Not yet tested against real hardware in this
# environment — verify against your device and adjust timings if needed.
PORT_CANDIDATES = [os.getenv("CARDPUTER_PORT", "/dev/ttyACM1")]
BAUD = 115200


def _log(db: Session, event_type: str, message: str = ""):
    db.add(HardwareEvent(device="cardputer", event_type=event_type, message=message))
    db.commit()


def _probe(port: str, timeout: float = 2):
    with serial.Serial(port, BAUD, timeout=timeout) as ser:
        ser.write(b"\r\n")
        time.sleep(0.2)
        return ser.read_all().decode(errors="replace")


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


@router.get("/status")
async def status(db: Session = Depends(get_db)):
    port = find_port(PORT_CANDIDATES)
    if not port:
        return {"connected": False, "port": None}
    try:
        await asyncio.to_thread(_probe, port)
        _log(db, "connected", f"detected on {port}")
        return {"connected": True, "port": port}
    except Exception as e:
        _log(db, "error", str(e))
        return {"connected": False, "port": port, "error": str(e)}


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
        _log(db, "action", f"flashed {script.name}")
        return {"ok": True, "response": response}
    except Exception as e:
        _log(db, "error", f"flash {script.name}: {e}")
        raise HTTPException(status_code=500, detail=str(e))


@router.websocket("/ws/monitor")
async def monitor_ws(websocket: WebSocket):
    await websocket.accept()
    port = find_port(PORT_CANDIDATES)
    if not port:
        await websocket.send_json({"error": "Cardputer not connected"})
        await websocket.close()
        return

    ser = None
    try:
        ser = serial.Serial(port, BAUD, timeout=0.5)
        while True:
            line = await asyncio.to_thread(ser.readline)
            if line:
                await websocket.send_json({"line": line.decode(errors="replace").rstrip()})
            else:
                await asyncio.sleep(0.05)
    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_json({"error": str(e)})
        except Exception:
            pass
    finally:
        if ser is not None:
            ser.close()


@router.get("/events", response_model=list[schemas.HardwareEventOut])
async def list_events(db: Session = Depends(get_db)):
    return (
        db.query(HardwareEvent)
        .filter(HardwareEvent.device == "cardputer")
        .order_by(HardwareEvent.created_at.desc())
        .limit(100)
        .all()
    )
