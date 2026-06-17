from sqlalchemy import Column, Integer, String, Text, Float, DateTime
from sqlalchemy.sql import func
from database import Base


class HardwareEvent(Base):
    __tablename__ = "hardware_events"

    id = Column(Integer, primary_key=True, index=True)
    device = Column(String, nullable=False)  # "flipper" | "hackrf" | "cardputer"
    event_type = Column(String, nullable=False)  # connected/disconnected/action/error/...
    message = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class HackRFCapture(Base):
    __tablename__ = "hackrf_captures"

    id = Column(Integer, primary_key=True, index=True)
    label = Column(String, default="capture")
    freq_low_mhz = Column(Float, nullable=False)
    freq_high_mhz = Column(Float, nullable=False)
    notes = Column(Text, default="")
    data_json = Column(Text, default="[]")  # JSON list of {freq_mhz, power_db}
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class CardputerScript(Base):
    __tablename__ = "cardputer_scripts"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, default="main.py")
    content = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
