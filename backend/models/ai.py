from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func
from database import Base


class AIConfig(Base):
    """Singleton-ish row (we always use id=1) holding the active AI provider config."""

    __tablename__ = "ai_config"

    id = Column(Integer, primary_key=True, index=True)
    provider = Column(String, default="ollama")  # ollama | anthropic | openai
    model = Column(String, default="maternion/lfm2:8b-a1b")
    base_url = Column(String, default="http://localhost:11434")
    api_key_encrypted = Column(Text, default="")
    system_prompt_override = Column(Text, nullable=True)
    updated_at = Column(DateTime(timezone=True), onupdate=func.now(), server_default=func.now())


class AIConversation(Base):
    __tablename__ = "ai_conversations"

    id = Column(Integer, primary_key=True, index=True)
    session_id = Column(String, nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    messages = relationship(
        "AIMessage", back_populates="conversation", cascade="all, delete-orphan"
    )


class AIMessage(Base):
    __tablename__ = "ai_messages"

    id = Column(Integer, primary_key=True, index=True)
    conversation_id = Column(Integer, ForeignKey("ai_conversations.id"), nullable=False)
    role = Column(String, nullable=False)  # user | assistant | system
    content = Column(Text, default="")
    timestamp = Column(DateTime(timezone=True), server_default=func.now())

    conversation = relationship("AIConversation", back_populates="messages")
