from sqlalchemy import Column, Integer, String, Text, DateTime
from sqlalchemy.sql import func
from database import Base


class CommandHistory(Base):
    __tablename__ = "command_history"

    id = Column(Integer, primary_key=True, index=True)
    command = Column(Text, nullable=False)
    output = Column(Text, default="")
    exit_code = Column(Integer, default=0)
    ran_at = Column(DateTime(timezone=True), server_default=func.now())
