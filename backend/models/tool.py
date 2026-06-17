from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime
from database import Base


class Tool(Base):
    __tablename__ = "tools"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, unique=True)
    emoji = Column(String, default="🔧")
    online = Column(Boolean, default=False)
    last_used = Column(DateTime, nullable=True)
    notes = Column(Text, default="")
