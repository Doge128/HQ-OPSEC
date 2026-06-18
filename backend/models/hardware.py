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


class SignalLogEntry(Base):
    __tablename__ = "signal_log_entries"

    id = Column(Integer, primary_key=True, index=True)
    frequency_mhz = Column(Float, nullable=False)
    description = Column(String, default="")
    signal_type = Column(String, default="unknown")
    strength_db = Column(Float, nullable=True)
    notes = Column(Text, default="")
    tags = Column(String, default="")  # comma-separated, e.g. "adsb,interesting"
    logged_at = Column(DateTime(timezone=True), server_default=func.now())


class HackRFCaptureFileNote(Base):
    """Notes for .C16/.C8 capture files living on the PortaPack's SD card.

    Keyed by filename rather than a foreign key, since the SD card's
    filesystem (not this DB) is the source of truth for the files themselves.
    """
    __tablename__ = "hackrf_capture_file_notes"

    id = Column(Integer, primary_key=True, index=True)
    filename = Column(String, nullable=False, unique=True)
    notes = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class CardputerScript(Base):
    __tablename__ = "cardputer_scripts"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, default="main.py")
    content = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
