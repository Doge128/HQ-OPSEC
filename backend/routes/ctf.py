from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import CTFEvent, Challenge
import schemas

router = APIRouter(prefix="/api/ctf", tags=["ctf"])


@router.get("", response_model=list[schemas.CTFOut])
async def list_ctfs(db: Session = Depends(get_db)):
    return db.query(CTFEvent).order_by(CTFEvent.date.desc()).all()


@router.post("", response_model=schemas.CTFOut)
async def create_ctf(ctf: schemas.CTFCreate, db: Session = Depends(get_db)):
    db_ctf = CTFEvent(**ctf.model_dump())
    db.add(db_ctf)
    db.commit()
    db.refresh(db_ctf)
    return db_ctf


@router.get("/{ctf_id}", response_model=schemas.CTFOut)
async def get_ctf(ctf_id: int, db: Session = Depends(get_db)):
    ctf = db.query(CTFEvent).filter(CTFEvent.id == ctf_id).first()
    if not ctf:
        raise HTTPException(status_code=404, detail="CTF not found")
    return ctf


@router.put("/{ctf_id}", response_model=schemas.CTFOut)
async def update_ctf(ctf_id: int, update: schemas.CTFUpdate, db: Session = Depends(get_db)):
    ctf = db.query(CTFEvent).filter(CTFEvent.id == ctf_id).first()
    if not ctf:
        raise HTTPException(status_code=404, detail="CTF not found")
    for field, value in update.model_dump(exclude_unset=True).items():
        setattr(ctf, field, value)
    db.commit()
    db.refresh(ctf)
    return ctf


@router.delete("/{ctf_id}")
async def delete_ctf(ctf_id: int, db: Session = Depends(get_db)):
    ctf = db.query(CTFEvent).filter(CTFEvent.id == ctf_id).first()
    if not ctf:
        raise HTTPException(status_code=404, detail="CTF not found")
    db.delete(ctf)
    db.commit()
    return {"ok": True}


@router.post("/{ctf_id}/challenges", response_model=schemas.ChallengeOut)
async def add_challenge(ctf_id: int, challenge: schemas.ChallengeCreate, db: Session = Depends(get_db)):
    ctf = db.query(CTFEvent).filter(CTFEvent.id == ctf_id).first()
    if not ctf:
        raise HTTPException(status_code=404, detail="CTF not found")
    db_challenge = Challenge(ctf_id=ctf_id, **challenge.model_dump())
    db.add(db_challenge)
    db.commit()
    db.refresh(db_challenge)
    return db_challenge


@router.put("/challenges/{challenge_id}", response_model=schemas.ChallengeOut)
async def update_challenge(challenge_id: int, update: schemas.ChallengeUpdate, db: Session = Depends(get_db)):
    challenge = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not challenge:
        raise HTTPException(status_code=404, detail="Challenge not found")
    for field, value in update.model_dump(exclude_unset=True).items():
        setattr(challenge, field, value)
    db.commit()
    db.refresh(challenge)
    return challenge


@router.delete("/challenges/{challenge_id}")
async def delete_challenge(challenge_id: int, db: Session = Depends(get_db)):
    challenge = db.query(Challenge).filter(Challenge.id == challenge_id).first()
    if not challenge:
        raise HTTPException(status_code=404, detail="Challenge not found")
    db.delete(challenge)
    db.commit()
    return {"ok": True}
