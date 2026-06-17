import asyncio
import shlex
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import ReconSession, ReconResult
import schemas

router = APIRouter(prefix="/api/recon", tags=["recon-ai"])

TOOL_TIMEOUT_SECONDS = 90


async def _run_exec(tool: str, target: str, argv: list[str]) -> dict:
    """Run a recon tool via argv (never a shell string) so user-supplied target/flags
    can't be used for shell injection."""
    try:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        try:
            stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=TOOL_TIMEOUT_SECONDS)
            exit_code = proc.returncode
            output = stdout.decode(errors="replace")
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            exit_code = -1
            output = f"[{tool} timed out after {TOOL_TIMEOUT_SECONDS}s and was killed]"
    except FileNotFoundError:
        exit_code = -1
        output = f"[{tool} is not installed in this container]"

    return {
        "tool": tool,
        "target": target,
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "raw_output": output,
        "exit_code": exit_code,
    }


async def nmap_scan(target: str, flags: str = "-sV") -> dict:
    argv = ["nmap", *shlex.split(flags), target]
    return await _run_exec("nmap", target, argv)


async def whatweb_scan(target: str) -> dict:
    argv = ["whatweb", target]
    return await _run_exec("whatweb", target, argv)


async def whois_lookup(target: str) -> dict:
    argv = ["whois", target]
    return await _run_exec("whois", target, argv)


async def dig_lookup(target: str, record_type: str = "A") -> dict:
    argv = ["dig", target, record_type, "+noall", "+answer"]
    return await _run_exec("dig", target, argv)


TOOL_RUNNERS = {
    "nmap": nmap_scan,
    "whatweb": whatweb_scan,
    "whois": whois_lookup,
    "dig": dig_lookup,
}


@router.post("/run", response_model=schemas.ReconSessionOut)
async def run_recon(payload: schemas.ReconRun, db: Session = Depends(get_db)):
    if not payload.target.strip():
        raise HTTPException(400, "target is required")
    tools = [t for t in payload.tools if t in TOOL_RUNNERS]
    if not tools:
        raise HTTPException(400, "no valid tools selected")

    session = ReconSession(target=payload.target, tools_used=",".join(tools))
    db.add(session)
    db.commit()
    db.refresh(session)

    for tool in tools:
        if tool == "nmap":
            result = await nmap_scan(payload.target, payload.nmap_flags or "-sV")
        elif tool == "dig":
            result = await dig_lookup(payload.target, payload.dig_record_type or "A")
        else:
            result = await TOOL_RUNNERS[tool](payload.target)

        db.add(
            ReconResult(
                session_id=session.id,
                tool=result["tool"],
                raw_output=result["raw_output"],
                exit_code=result["exit_code"],
            )
        )
    db.commit()
    db.refresh(session)
    return session


@router.get("/sessions", response_model=list[schemas.ReconSessionOut])
async def list_sessions(db: Session = Depends(get_db)):
    return db.query(ReconSession).order_by(ReconSession.created_at.desc()).limit(50).all()


@router.get("/sessions/{session_id}", response_model=schemas.ReconSessionOut)
async def get_session(session_id: int, db: Session = Depends(get_db)):
    session = db.query(ReconSession).filter(ReconSession.id == session_id).first()
    if not session:
        raise HTTPException(404, "session not found")
    return session
