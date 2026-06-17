import json
import time
from pathlib import Path

from fastapi import APIRouter
import psutil

router = APIRouter(prefix="/api/system", tags=["system"])

# Written by a host-side poller (backend/scripts/gpu_stats_poller.py, run via
# a systemd --user service) since the backend's own Docker container has no
# GPU access. Treated as stale after STALE_SECONDS so a dead poller shows as
# "unavailable" rather than a frozen last reading.
GPU_STATS_PATH = Path(__file__).resolve().parent.parent / "gpu_stats.json"
STALE_SECONDS = 15


def _gpu_stats() -> dict:
    try:
        data = json.loads(GPU_STATS_PATH.read_text())
    except (FileNotFoundError, json.JSONDecodeError):
        return {"available": False}
    if time.time() - data.get("updated_at", 0) > STALE_SECONDS:
        return {"available": False}
    return data


@router.get("/stats")
async def system_stats():
    disk = psutil.disk_usage("/")
    mem = psutil.virtual_memory()
    return {
        "cpu_percent": psutil.cpu_percent(interval=0.2),
        "memory_percent": mem.percent,
        "memory_used_gb": round(mem.used / (1024 ** 3), 2),
        "memory_total_gb": round(mem.total / (1024 ** 3), 2),
        "disk_percent": disk.percent,
        "disk_used_gb": round(disk.used / (1024 ** 3), 2),
        "disk_total_gb": round(disk.total / (1024 ** 3), 2),
        "gpu": _gpu_stats(),
    }
