from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class CTFEvent(Base):
    __tablename__ = "ctf_events"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    date = Column(DateTime, nullable=True)
    platform = Column(String, default="CTFtime")  # HTB / THM / CTFtime
    notes = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    challenges = relationship("Challenge", back_populates="ctf", cascade="all, delete-orphan")


class Challenge(Base):
    __tablename__ = "challenges"

    id = Column(Integer, primary_key=True, index=True)
    ctf_id = Column(Integer, ForeignKey("ctf_events.id"), nullable=False)
    name = Column(String, nullable=False)
    category = Column(String, default="misc")
    status = Column(String, default="unsolved")  # unsolved/in-progress/solved
    points = Column(Integer, default=0)
    notes = Column(Text, default="")

    ctf = relationship("CTFEvent", back_populates="challenges")
