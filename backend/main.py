import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from database import Base, engine
from local_guard import OriginGuard
from routes import notes, ctf, tools, commands, system, flipper, hackrf, cardputer, recon_ai, ai_engine

os.makedirs("./data", exist_ok=True)
Base.metadata.create_all(bind=engine)

app = FastAPI(title="HQ - Personal Cybersecurity Ops Dashboard")

def _env_list(name: str, default: str) -> list[str]:
    return [v.strip() for v in os.getenv(name, default).split(",") if v.strip()]


origins = _env_list("CORS_ORIGINS", "http://localhost:5173")
allowed_hosts = _env_list("ALLOWED_HOSTS", "localhost,127.0.0.1")

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# Added last so they run first. See local_guard.py for why both are needed.
app.add_middleware(OriginGuard, allowed_origins=origins)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)

app.include_router(notes.router)
app.include_router(ctf.router)
app.include_router(tools.router)
app.include_router(commands.router)
app.include_router(system.router)
app.include_router(flipper.router)
app.include_router(hackrf.router)
app.include_router(cardputer.router)
app.include_router(recon_ai.router)
app.include_router(ai_engine.router)


@app.get("/api/health")
async def health():
    return {"status": "ok"}
