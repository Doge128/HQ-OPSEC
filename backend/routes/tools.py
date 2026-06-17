from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from datetime import datetime, timezone

from database import get_db
from models import Tool
import schemas

router = APIRouter(prefix="/api/tools", tags=["tools"])

DEFAULT_TOOLS = [
    {"name": "Flipper Zero", "emoji": "🐬"},
    {"name": "HackRF H4M", "emoji": "📡"},
    {"name": "Cardputer", "emoji": "⌨️"},
    {"name": "Hackberry Pi CM5", "emoji": "🍇"},
    {"name": "O.MG Plug", "emoji": "🔌"},
]


def ensure_defaults(db: Session):
    existing = {t.name for t in db.query(Tool.name).all()}
    for t in DEFAULT_TOOLS:
        if t["name"] not in existing:
            db.add(Tool(name=t["name"], emoji=t["emoji"], online=False))
    db.commit()


@router.get("", response_model=list[schemas.ToolOut])
async def list_tools(db: Session = Depends(get_db)):
    ensure_defaults(db)
    return db.query(Tool).order_by(Tool.name).all()


@router.put("/{tool_id}", response_model=schemas.ToolOut)
async def update_tool(tool_id: int, update: schemas.ToolUpdate, db: Session = Depends(get_db)):
    tool = db.query(Tool).filter(Tool.id == tool_id).first()
    if not tool:
        raise HTTPException(status_code=404, detail="Tool not found")
    data = update.model_dump(exclude_unset=True)
    touch = data.pop("touch_last_used", False)
    for field, value in data.items():
        setattr(tool, field, value)
    if touch:
        tool.last_used = datetime.now(timezone.utc)
    db.commit()
    db.refresh(tool)
    return tool
