"""Symmetric encryption for API keys stored in the ai_config table.

The key is generated on first use and persisted in the same data volume as
the SQLite DB (./data, the `hq-data` Docker volume), so it survives
container rebuilds but never leaves the host/Pi running the backend.
"""
import os
from cryptography.fernet import Fernet

_KEY_PATH = os.path.join(os.getenv("DATA_DIR", "./data"), "ai_secret.key")
_fernet: Fernet | None = None


def _load_fernet() -> Fernet:
    global _fernet
    if _fernet is not None:
        return _fernet
    os.makedirs(os.path.dirname(_KEY_PATH) or ".", exist_ok=True)
    if os.path.exists(_KEY_PATH):
        with open(_KEY_PATH, "rb") as f:
            key = f.read()
    else:
        key = Fernet.generate_key()
        with open(_KEY_PATH, "wb") as f:
            f.write(key)
    _fernet = Fernet(key)
    return _fernet


def encrypt(value: str) -> str:
    if not value:
        return ""
    return _load_fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    if not value:
        return ""
    try:
        return _load_fernet().decrypt(value.encode()).decode()
    except Exception:
        return ""
