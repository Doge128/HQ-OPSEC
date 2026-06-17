import os
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from database import Base, engine
from routes import notes, ctf, tools, commands, system, flipper, hackrf, cardputer, recon_ai, ai_engine

os.makedirs("./data", exist_ok=True)
Base.metadata.create_all(bind=engine)

app = FastAPI(title="HQ - Personal Cybersecurity Ops Dashboard")

origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:3000").split(",")

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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
