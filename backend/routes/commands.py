import asyncio
from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from database import get_db
from models import CommandHistory
import schemas

router = APIRouter(prefix="/api/commands", tags=["commands"])

TIMEOUT_SECONDS = 120


@router.get("", response_model=list[schemas.CommandOut])
async def list_history(db: Session = Depends(get_db)):
    return db.query(CommandHistory).order_by(CommandHistory.ran_at.desc()).limit(100).all()


@router.post("/run", response_model=schemas.CommandOut)
async def run_command(payload: schemas.CommandRun, db: Session = Depends(get_db)):
    proc = await asyncio.create_subprocess_shell(
        payload.command,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.STDOUT,
    )
    try:
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=TIMEOUT_SECONDS)
        exit_code = proc.returncode
        output = stdout.decode(errors="replace")
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        exit_code = -1
        output = f"[command timed out after {TIMEOUT_SECONDS}s and was killed]"

    entry = CommandHistory(command=payload.command, output=output, exit_code=exit_code)
    db.add(entry)
    db.commit()
    db.refresh(entry)
    return entry
