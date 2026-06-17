#!/usr/bin/env python3
"""Runs on the HOST (not in Docker) — the backend container has no GPU
access, so this polls `nvidia-smi` here and drops a JSON snapshot into the
bind-mounted backend directory for the API to read. See
backend/routes/system.py and systemd/hq-gpu-poller.service."""
import json
import subprocess
import time
from pathlib import Path

OUT_PATH = Path(__file__).resolve().parent.parent / "gpu_stats.json"
INTERVAL_SECONDS = 3

QUERY_FIELDS = [
    "name",
    "utilization.gpu",
    "utilization.memory",
    "memory.used",
    "memory.total",
    "temperature.gpu",
    "power.draw",
]


def poll_once() -> dict:
    result = subprocess.run(
        ["nvidia-smi", f"--query-gpu={','.join(QUERY_FIELDS)}", "--format=csv,noheader,nounits"],
        capture_output=True,
        text=True,
        timeout=10,
    )
    line = result.stdout.strip().splitlines()[0]
    name, gpu_util, mem_util, mem_used, mem_total, temp, power = [p.strip() for p in line.split(",")]
    return {
        "available": True,
        "name": name,
        "gpu_percent": float(gpu_util),
        "memory_percent": round(float(mem_used) / float(mem_total) * 100, 1),
        "memory_used_mb": float(mem_used),
        "memory_total_mb": float(mem_total),
        "temperature_c": float(temp),
        "power_draw_w": float(power),
        "updated_at": time.time(),
    }


def main():
    while True:
        try:
            data = poll_once()
        except Exception as e:
            data = {"available": False, "error": str(e), "updated_at": time.time()}
        tmp_path = OUT_PATH.with_suffix(".json.tmp")
        tmp_path.write_text(json.dumps(data))
        tmp_path.replace(OUT_PATH)  # atomic, avoids the API reading a half-written file
        time.sleep(INTERVAL_SECONDS)


if __name__ == "__main__":
    main()
