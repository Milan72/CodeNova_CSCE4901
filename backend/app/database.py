"""Shared database configuration and request-scoped sessions."""

import os
from collections.abc import Generator
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import DateTime, Engine, create_engine, event, make_url
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.types import TypeDecorator


class Base(DeclarativeBase):
    """Shared declarative base for application models."""


class UTCDateTime(TypeDecorator[datetime]):
    """Store canonical UTC in SQLite and return timezone-aware Python values."""

    impl = DateTime
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is None:
            return None
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("A timezone-aware datetime is required")
        return value.astimezone(timezone.utc).replace(tzinfo=None)

    def process_result_value(self, value, dialect):
        return value.replace(tzinfo=timezone.utc) if value is not None else None


def create_db_engine() -> Engine:
    """Read DATABASE_URL, defaulting to a SQLite file inside backend/."""
    default_path = Path(__file__).resolve().parents[1] / "code_nova.db"
    url = make_url(os.getenv("DATABASE_URL", f"sqlite:///{default_path}"))
    connect_args = (
        {"check_same_thread": False, "timeout": 5}
        if url.get_backend_name() == "sqlite" else {}
    )
    db_engine = create_engine(url, connect_args=connect_args, hide_parameters=True)
    if url.get_backend_name() == "sqlite":
        @event.listens_for(db_engine, "connect")
        def enable_foreign_keys(connection, connection_record):
            # Python 3.12+ exposes autocommit; older versions use legacy mode.
            previous = getattr(connection, "autocommit", None)
            if previous is not None:
                connection.autocommit = True
            try:
                cursor = connection.cursor()
                try:
                    cursor.execute("PRAGMA foreign_keys=ON")
                finally:
                    cursor.close()
            finally:
                if previous is not None:
                    connection.autocommit = previous
    return db_engine


engine = create_db_engine()
SessionLocal = sessionmaker(bind=engine)


def get_db() -> Generator[Session, None, None]:
    """Yield a session for FastAPI Depends(get_db), closing it on every exit."""
    with SessionLocal() as session:
        yield session
