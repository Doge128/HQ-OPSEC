from pydantic import BaseModel
from typing import Optional
from datetime import datetime


class NoteCreate(BaseModel):
    title: str = "Untitled"
    content: str = ""
    tags: str = ""
    pinned: bool = False


class NoteUpdate(BaseModel):
    title: Optional[str] = None
    content: Optional[str] = None
    tags: Optional[str] = None
    pinned: Optional[bool] = None


class NoteOut(BaseModel):
    id: int
    title: str
    content: str
    tags: str
    pinned: bool
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class ChallengeCreate(BaseModel):
    name: str
    category: str = "misc"
    status: str = "unsolved"
    points: int = 0
    notes: str = ""


class ChallengeUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    status: Optional[str] = None
    points: Optional[int] = None
    notes: Optional[str] = None


class ChallengeOut(BaseModel):
    id: int
    ctf_id: int
    name: str
    category: str
    status: str
    points: int
    notes: str

    class Config:
        from_attributes = True


class CTFCreate(BaseModel):
    name: str
    date: Optional[datetime] = None
    platform: str = "CTFtime"
    notes: str = ""


class CTFUpdate(BaseModel):
    name: Optional[str] = None
    date: Optional[datetime] = None
    platform: Optional[str] = None
    notes: Optional[str] = None


class CTFOut(BaseModel):
    id: int
    name: str
    date: Optional[datetime]
    platform: str
    notes: str
    created_at: datetime
    challenges: list[ChallengeOut] = []

    class Config:
        from_attributes = True


class ToolUpdate(BaseModel):
    online: Optional[bool] = None
    notes: Optional[str] = None
    touch_last_used: Optional[bool] = False


class ToolOut(BaseModel):
    id: int
    name: str
    emoji: str
    online: bool
    last_used: Optional[datetime]
    notes: str

    class Config:
        from_attributes = True


class CommandRun(BaseModel):
    command: str


class CommandOut(BaseModel):
    id: int
    command: str
    output: str
    exit_code: int
    ran_at: datetime

    class Config:
        from_attributes = True


# --- Hardware (Phase 2) ---


class HardwareEventOut(BaseModel):
    id: int
    device: str
    event_type: str
    message: str
    created_at: datetime

    class Config:
        from_attributes = True


class FlipperUpload(BaseModel):
    path: str
    content: str


class HackRFCaptureCreate(BaseModel):
    label: str = "capture"
    freq_low_mhz: float
    freq_high_mhz: float
    notes: str = ""
    points: list[dict] = []


class HackRFCaptureOut(BaseModel):
    id: int
    label: str
    freq_low_mhz: float
    freq_high_mhz: float
    notes: str
    data_json: str
    created_at: datetime

    class Config:
        from_attributes = True


class SignalLogCreate(BaseModel):
    frequency_mhz: float
    description: str = ""
    signal_type: str = "unknown"
    strength_db: Optional[float] = None
    notes: str = ""
    tags: str = ""


class SignalLogUpdate(BaseModel):
    frequency_mhz: Optional[float] = None
    description: Optional[str] = None
    signal_type: Optional[str] = None
    strength_db: Optional[float] = None
    notes: Optional[str] = None
    tags: Optional[str] = None


class SignalLogOut(BaseModel):
    id: int
    frequency_mhz: float
    description: str
    signal_type: str
    strength_db: Optional[float]
    notes: str
    tags: str
    logged_at: datetime

    class Config:
        from_attributes = True


class CaptureFileNoteIn(BaseModel):
    filename: str
    notes: str = ""


class CaptureFileNoteOut(BaseModel):
    id: int
    filename: str
    notes: str
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


class CardputerScriptCreate(BaseModel):
    name: str = "main.py"
    content: str = ""
    tags: str = ""


class CardputerScriptUpdate(BaseModel):
    name: Optional[str] = None
    content: Optional[str] = None
    tags: Optional[str] = None


class CardputerScriptOut(BaseModel):
    id: int
    name: str
    content: str
    tags: str = ""
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True


# --- Cardputer: terminal ---


class TerminalSendIn(BaseModel):
    command: str


class TerminalLogOut(BaseModel):
    id: int
    direction: str
    content: str
    timestamp: datetime

    class Config:
        from_attributes = True


# --- Cardputer: flashing ---


class FlashHistoryOut(BaseModel):
    id: int
    firmware_name: str
    port: str
    result: str
    timestamp: datetime
    log_excerpt: str

    class Config:
        from_attributes = True


# --- Cardputer: Porkchop wardriving ---


class WardrivingCaptureIn(BaseModel):
    ssid: str = ""
    bssid: str
    signal: Optional[int] = None
    encryption: str = ""
    lat: Optional[float] = None
    lng: Optional[float] = None
    firmware_source: str = "unknown"


class WardrivingCaptureOut(BaseModel):
    id: int
    ssid: str
    bssid: str
    signal: Optional[int]
    encryption: str
    lat: Optional[float]
    lng: Optional[float]
    timestamp: datetime
    firmware_source: str

    class Config:
        from_attributes = True


# --- AI Recon Assistant ---


class ReconRun(BaseModel):
    target: str
    tools: list[str] = []
    nmap_flags: str = "-sV"
    dig_record_type: str = "A"


class ReconResultOut(BaseModel):
    id: int
    tool: str
    raw_output: str
    exit_code: int
    timestamp: datetime

    class Config:
        from_attributes = True


class ReconSessionOut(BaseModel):
    id: int
    target: str
    tools_used: str
    created_at: datetime
    results: list[ReconResultOut] = []

    class Config:
        from_attributes = True


class AIConfigUpdate(BaseModel):
    provider: Optional[str] = None
    model: Optional[str] = None
    base_url: Optional[str] = None
    api_key: Optional[str] = None
    system_prompt_override: Optional[str] = None


class AIConfigOut(BaseModel):
    provider: str
    model: str
    base_url: str
    has_api_key: bool
    system_prompt: str
    updated_at: Optional[datetime] = None


class ChatMessageIn(BaseModel):
    session_id: str
    message: str


class ChatMessageOut(BaseModel):
    role: str
    content: str
    timestamp: datetime

    class Config:
        from_attributes = True


class AnalyzeReconRequest(BaseModel):
    recon_session_id: int
    chat_session_id: str = "default"


class ConversationOut(BaseModel):
    id: int
    session_id: str
    created_at: Optional[datetime] = None
    title: str
