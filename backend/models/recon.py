from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class ReconSession(Base):
    __tablename__ = "recon_sessions"

    id = Column(Integer, primary_key=True, index=True)
    target = Column(String, nullable=False)
    tools_used = Column(String, default="")  # comma-separated tool names
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    results = relationship(
        "ReconResult", back_populates="session", cascade="all, delete-orphan"
    )


class ReconResult(Base):
    __tablename__ = "recon_results"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(Integer, ForeignKey("recon_sessions.id"), nullable=False)
    tool = Column(String, nullable=False)
    raw_output = Column(Text, default="")
    exit_code = Column(Integer, default=0)
    timestamp = Column(DateTime(timezone=True), server_default=func.now())

    session = relationship("ReconSession", back_populates="results")
