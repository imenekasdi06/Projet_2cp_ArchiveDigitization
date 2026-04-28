import json
import logging
import os
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Iterator
from uuid import uuid4

from dotenv import dotenv_values, load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.engine.url import make_url
from sqlalchemy.orm import Session, sessionmaker

from src.Database.models import Base, MatriculeConflictCase, PendingMatriculeCase


logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
ENV_FILE = PROJECT_ROOT / "env.env"
load_dotenv(ENV_FILE)

LEGACY_PENDING_FILE = PROJECT_ROOT / "tmp" / "pending_matricules.jsonl"
LEGACY_CONFLICTS_FILE = PROJECT_ROOT / "tmp" / "matricule_conflicts.jsonl"


def _sanitize_database_url(url: str) -> str:
    raw = str(url or "").strip()
    if not raw:
        return ""
    try:
        return make_url(raw).render_as_string(hide_password=True)
    except Exception:
        return "<invalid DATABASE_URL>"


def _read_database_url_from_env_file() -> str:
    if not ENV_FILE.exists():
        return ""
    try:
        values = dotenv_values(ENV_FILE)
    except Exception:
        return ""
    return str(values.get("DATABASE_URL") or "").strip()


def get_database_url() -> str:
    # IMPORTANT: In this repo, env.env is the local source of truth.
    # Some developers may have an old DATABASE_URL set in their OS env.
    # If env.env contains DATABASE_URL, we always prefer it.
    file_url = _read_database_url_from_env_file()
    env_url = os.getenv("DATABASE_URL", "").strip()

    if file_url:
        if env_url and env_url != file_url:
            logger.warning(
                "DATABASE_URL differs between OS environment and env.env; using env.env value (%s).",
                _sanitize_database_url(file_url),
            )
        url = file_url
    else:
        url = env_url

    if not url:
        raise RuntimeError(
            "DATABASE_URL is required for PostgreSQL cutover. "
            "This repo loads it from env.env (which is gitignored), so each developer must create env.env locally "
            "(copy env.example -> env.env) OR set DATABASE_URL in the environment before launching the API. "
            "Example: postgresql+psycopg://user:password@host:5432/projet"
        )
    if url.lower().startswith("sqlite"):
        raise RuntimeError("SQLite is no longer supported in this branch. Provide a PostgreSQL DATABASE_URL.")
    return url


def create_database_engine(database_url: str | None = None):
    target_url = (database_url or get_database_url()).strip()
    connect_args: dict[str, Any] = {}
    # Supabase pooler (PgBouncer transaction mode) is incompatible with
    # psycopg prepared statements across pooled transactions.
    if "pooler.supabase.com" in target_url:
        connect_args["prepare_threshold"] = None
    return create_engine(target_url, future=True, pool_pre_ping=True, connect_args=connect_args)


def create_session_factory(db_engine):
    return sessionmaker(autocommit=False, autoflush=False, bind=db_engine, future=True)


engine = create_database_engine()
SessionLocal = create_session_factory(engine)


def _parse_datetime(value: Any) -> datetime | None:
    raw = str(value or "").strip()
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        return datetime.fromisoformat(raw)
    except ValueError:
        return None


def _load_jsonl_rows(file_path: Path) -> list[dict[str, Any]]:
    if not file_path.exists() or not file_path.is_file():
        return []

    rows: list[dict[str, Any]] = []
    with file_path.open("r", encoding="utf-8") as handle:
        for line in handle:
            raw = line.strip()
            if not raw:
                continue
            try:
                item = json.loads(raw)
            except json.JSONDecodeError:
                continue
            if isinstance(item, dict):
                rows.append(item)
    return rows


def _safe_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _safe_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    return {}


def _safe_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    return []


def _bootstrap_pending_cases_from_legacy_file(session: Session) -> int:
    if session.query(PendingMatriculeCase.id).first() is not None:
        return 0

    rows = _load_jsonl_rows(LEGACY_PENDING_FILE)
    if not rows:
        return 0

    inserted = 0
    for row in rows:
        session.add(
            PendingMatriculeCase(
                case_id=str(row.get("case_id") or uuid4().hex),
                status=str(row.get("status") or "pending"),
                student_id=_safe_int(row.get("student_id")),
                nom=str(row.get("nom") or "").strip(),
                prenom=str(row.get("prenom") or "").strip(),
                annee_univ=(str(row.get("annee_univ")).strip() if row.get("annee_univ") is not None else None),
                generated_matricule=str(row.get("generated_matricule") or "").strip(),
                source=_safe_dict(row.get("source")),
                alternative_generated_matricules=_safe_list(row.get("alternative_generated_matricules")),
                merged_duplicate_case_ids=_safe_list(row.get("merged_duplicate_case_ids")),
                resolved_matricule=(str(row.get("resolved_matricule")).strip() if row.get("resolved_matricule") is not None else None),
                created_at=_parse_datetime(row.get("created_at")),
                resolved_at=_parse_datetime(row.get("resolved_at")),
            )
        )
        inserted += 1

    session.flush()
    return inserted


def _bootstrap_conflicts_from_legacy_file(session: Session) -> int:
    if session.query(MatriculeConflictCase.id).first() is not None:
        return 0

    rows = _load_jsonl_rows(LEGACY_CONFLICTS_FILE)
    if not rows:
        return 0

    inserted = 0
    for row in rows:
        session.add(
            MatriculeConflictCase(
                conflict_id=str(row.get("conflict_id") or uuid4().hex),
                created_at=_parse_datetime(row.get("created_at")),
                status=str(row.get("status") or "open"),
                reason=str(row.get("reason") or "unknown"),
                provided_matricule=str(row.get("provided_matricule") or "").strip(),
                candidate_student_id=_safe_int(row.get("candidate_student_id")),
                owner_student_id=_safe_int(row.get("owner_student_id")),
                candidate_student_snapshot=_safe_dict(row.get("candidate_student")),
                owner_student_snapshot=_safe_dict(row.get("owner_student")),
                context=_safe_dict(row.get("context")),
                resolution=_safe_dict(row.get("resolution")) if row.get("resolution") is not None else None,
                resolved_at=_parse_datetime(row.get("resolved_at")),
            )
        )
        inserted += 1

    session.flush()
    return inserted


def init_database() -> None:
    try:
        with engine.connect() as conn:
            conn.execute(text("select 1"))
    except Exception as exc:
        logger.exception(
            "Database connection failed (DATABASE_URL=%s): %s",
            _sanitize_database_url(get_database_url()),
            exc,
        )
        raise

    Base.metadata.create_all(bind=engine)

    with get_session() as session:
        pending_inserted = _bootstrap_pending_cases_from_legacy_file(session)
        conflicts_inserted = _bootstrap_conflicts_from_legacy_file(session)

    if pending_inserted:
        logger.info("Bootstrapped %s pending matricule rows from legacy JSONL", pending_inserted)
    if conflicts_inserted:
        logger.info("Bootstrapped %s matricule conflict rows from legacy JSONL", conflicts_inserted)


@contextmanager
def get_session() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_db() -> Iterator[Session]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
