import os
from datetime import datetime

import httpx
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from database import get_db
from models import AIConfig, AIConversation, AIMessage
import schemas
import ai_crypto

router = APIRouter(prefix="/api/ai", tags=["ai"])

DEFAULT_PROMPT_PATH = os.path.join(os.path.dirname(__file__), "..", "prompts", "hq_system.md")
HISTORY_LIMIT = 40  # messages of context sent to the model per request


def _read_default_prompt() -> str:
    try:
        with open(DEFAULT_PROMPT_PATH, "r") as f:
            return f.read()
    except FileNotFoundError:
        return "You are the AI core of HQ, a personal cybersecurity ops dashboard."


def _get_or_create_config(db: Session) -> AIConfig:
    config = db.query(AIConfig).filter(AIConfig.id == 1).first()
    if not config:
        config = AIConfig(id=1)
        db.add(config)
        db.commit()
        db.refresh(config)
    return config


def _effective_system_prompt(config: AIConfig) -> str:
    return config.system_prompt_override or _read_default_prompt()


async def _call_ollama(config: AIConfig, messages: list[dict], system_prompt: str) -> str:
    base_url = (config.base_url or "http://localhost:11434").rstrip("/")
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(
            f"{base_url}/api/chat",
            json={
                "model": config.model,
                "messages": [{"role": "system", "content": system_prompt}] + messages,
                "stream": False,
            },
        )
        resp.raise_for_status()
        data = resp.json()
        return data.get("message", {}).get("content", "")


async def _call_anthropic(config: AIConfig, messages: list[dict], system_prompt: str) -> str:
    import anthropic

    api_key = ai_crypto.decrypt(config.api_key_encrypted)
    if not api_key:
        raise HTTPException(400, "no Anthropic API key configured")
    client = anthropic.AsyncAnthropic(api_key=api_key)
    resp = await client.messages.create(
        model=config.model,
        max_tokens=2048,
        system=system_prompt,
        messages=[{"role": m["role"], "content": m["content"]} for m in messages],
    )
    return "".join(block.text for block in resp.content if getattr(block, "type", "") == "text")


async def _call_openai(config: AIConfig, messages: list[dict], system_prompt: str) -> str:
    import openai

    api_key = ai_crypto.decrypt(config.api_key_encrypted)
    if not api_key:
        raise HTTPException(400, "no API key configured")
    client = openai.AsyncOpenAI(api_key=api_key, base_url=config.base_url or None)
    resp = await client.chat.completions.create(
        model=config.model,
        messages=[{"role": "system", "content": system_prompt}] + messages,
    )
    return resp.choices[0].message.content or ""


async def _call_provider(config: AIConfig, messages: list[dict], system_prompt: str) -> str:
    if config.provider == "anthropic":
        return await _call_anthropic(config, messages, system_prompt)
    if config.provider == "openai":
        return await _call_openai(config, messages, system_prompt)
    return await _call_ollama(config, messages, system_prompt)


def _config_out(config: AIConfig) -> schemas.AIConfigOut:
    return schemas.AIConfigOut(
        provider=config.provider,
        model=config.model,
        base_url=config.base_url,
        has_api_key=bool(config.api_key_encrypted),
        system_prompt=_effective_system_prompt(config),
        updated_at=config.updated_at,
    )


@router.get("/config", response_model=schemas.AIConfigOut)
async def get_config(db: Session = Depends(get_db)):
    return _config_out(_get_or_create_config(db))


@router.post("/config", response_model=schemas.AIConfigOut)
async def update_config(payload: schemas.AIConfigUpdate, db: Session = Depends(get_db)):
    config = _get_or_create_config(db)
    if payload.provider is not None:
        if payload.provider not in ("ollama", "anthropic", "openai"):
            raise HTTPException(400, "provider must be ollama, anthropic, or openai")
        config.provider = payload.provider
    if payload.model is not None:
        config.model = payload.model
    if payload.base_url is not None:
        config.base_url = payload.base_url
    if payload.api_key is not None and payload.api_key != "":
        config.api_key_encrypted = ai_crypto.encrypt(payload.api_key)
    if payload.system_prompt_override is not None:
        config.system_prompt_override = payload.system_prompt_override or None
    db.commit()
    db.refresh(config)
    return _config_out(config)


@router.post("/system-prompt/reset", response_model=schemas.AIConfigOut)
async def reset_system_prompt(db: Session = Depends(get_db)):
    config = _get_or_create_config(db)
    config.system_prompt_override = None
    db.commit()
    db.refresh(config)
    return _config_out(config)


@router.get("/models")
async def list_models(db: Session = Depends(get_db)):
    config = _get_or_create_config(db)
    base_url = (config.base_url or "http://localhost:11434").rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(f"{base_url}/api/tags")
            resp.raise_for_status()
            data = resp.json()
            return {"models": [m.get("name") for m in data.get("models", [])]}
    except Exception as e:
        return {"models": [], "error": str(e)}


@router.post("/test-connection")
async def test_connection(payload: schemas.AIConfigUpdate, db: Session = Depends(get_db)):
    config = _get_or_create_config(db)
    # Build a throwaway config object from the payload without saving, so the
    # user can test settings before committing them.
    trial = AIConfig(
        provider=payload.provider or config.provider,
        model=payload.model or config.model,
        base_url=payload.base_url if payload.base_url is not None else config.base_url,
        api_key_encrypted=(
            ai_crypto.encrypt(payload.api_key) if payload.api_key else config.api_key_encrypted
        ),
    )
    try:
        reply = await _call_provider(
            trial, [{"role": "user", "content": "Reply with just the word OK."}], "You are a connection test."
        )
        return {"ok": True, "detail": reply[:200]}
    except Exception as e:
        return {"ok": False, "detail": str(e)}


def _get_or_create_conversation(db: Session, session_id: str) -> AIConversation:
    convo = db.query(AIConversation).filter(AIConversation.session_id == session_id).first()
    if not convo:
        convo = AIConversation(session_id=session_id)
        db.add(convo)
        db.commit()
        db.refresh(convo)
    return convo


@router.get("/chat/{session_id}/history", response_model=list[schemas.ChatMessageOut])
async def chat_history(session_id: str, db: Session = Depends(get_db)):
    convo = db.query(AIConversation).filter(AIConversation.session_id == session_id).first()
    if not convo:
        return []
    return (
        db.query(AIMessage)
        .filter(AIMessage.conversation_id == convo.id)
        .order_by(AIMessage.timestamp.asc())
        .all()
    )


@router.get("/conversations", response_model=list[schemas.ConversationOut])
async def list_conversations(db: Session = Depends(get_db)):
    convos = db.query(AIConversation).order_by(AIConversation.created_at.desc()).all()
    out = []
    for c in convos:
        first_user_msg = (
            db.query(AIMessage)
            .filter(AIMessage.conversation_id == c.id, AIMessage.role == "user")
            .order_by(AIMessage.timestamp.asc())
            .first()
        )
        title = (first_user_msg.content[:40] if first_user_msg else "New chat")
        out.append(
            schemas.ConversationOut(
                id=c.id, session_id=c.session_id, created_at=c.created_at, title=title
            )
        )
    return out


@router.delete("/conversations/{conversation_id}")
async def delete_conversation(conversation_id: int, db: Session = Depends(get_db)):
    convo = db.query(AIConversation).filter(AIConversation.id == conversation_id).first()
    if not convo:
        raise HTTPException(404, "conversation not found")
    db.delete(convo)
    db.commit()
    return {"ok": True}


@router.post("/chat", response_model=schemas.ChatMessageOut)
async def chat(payload: schemas.ChatMessageIn, db: Session = Depends(get_db)):
    config = _get_or_create_config(db)
    convo = _get_or_create_conversation(db, payload.session_id)

    db.add(AIMessage(conversation_id=convo.id, role="user", content=payload.message))
    db.commit()

    history = (
        db.query(AIMessage)
        .filter(AIMessage.conversation_id == convo.id)
        .order_by(AIMessage.timestamp.desc())
        .limit(HISTORY_LIMIT)
        .all()
    )
    history.reverse()
    messages = [{"role": m.role, "content": m.content} for m in history]

    try:
        reply_text = await _call_provider(config, messages, _effective_system_prompt(config))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI provider error: {e}")

    reply = AIMessage(conversation_id=convo.id, role="assistant", content=reply_text)
    db.add(reply)
    db.commit()
    db.refresh(reply)
    return reply


@router.post("/analyze-recon", response_model=schemas.ChatMessageOut)
async def analyze_recon(payload: schemas.AnalyzeReconRequest, db: Session = Depends(get_db)):
    from models import ReconSession

    recon_session = db.query(ReconSession).filter(ReconSession.id == payload.recon_session_id).first()
    if not recon_session:
        raise HTTPException(404, "recon session not found")

    config = _get_or_create_config(db)
    convo = _get_or_create_conversation(db, payload.chat_session_id)

    dump_parts = [f"Recon session #{recon_session.id} — target: {recon_session.target}\n"]
    for result in recon_session.results:
        dump_parts.append(f"--- {result.tool} (exit code {result.exit_code}) ---\n{result.raw_output}\n")
    dump = "\n".join(dump_parts)

    user_message = (
        "Analyze the following reconnaissance results and respond using the "
        "Summary / Open Attack Surface / Recommended Next Steps / Potential "
        f"Vulnerabilities format.\n\n{dump}"
    )
    db.add(AIMessage(conversation_id=convo.id, role="user", content=user_message))
    db.commit()

    history = (
        db.query(AIMessage)
        .filter(AIMessage.conversation_id == convo.id)
        .order_by(AIMessage.timestamp.desc())
        .limit(HISTORY_LIMIT)
        .all()
    )
    history.reverse()
    messages = [{"role": m.role, "content": m.content} for m in history]

    try:
        reply_text = await _call_provider(config, messages, _effective_system_prompt(config))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(502, f"AI provider error: {e}")

    reply = AIMessage(conversation_id=convo.id, role="assistant", content=reply_text)
    db.add(reply)
    db.commit()
    db.refresh(reply)
    return reply
