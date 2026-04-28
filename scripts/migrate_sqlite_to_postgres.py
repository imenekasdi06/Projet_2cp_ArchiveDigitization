from __future__ import annotations

import argparse
import json
import os
import sqlite3
from datetime import datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from dotenv import load_dotenv
from sqlalchemy import create_engine, text
from sqlalchemy.dialects.postgresql import insert as pg_insert

from src.Database.models import Base

PROJECT_ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = PROJECT_ROOT / "env.env"
load_dotenv(ENV_FILE)


CORE_TABLE_ORDER = [
    "programme",
    "annee_universitaire",
    "etudiant",
    "formation",
    "groupe",
    "periode_programme",
    "matiere",
    "module",
    "inscription",
    "inscription_periode",
    "resultat",
    "variation_nom",
    "recherche_name_log",
]

EXTRA_TABLES = ["pending_matricule", "matricule_conflict"]


def _connect_sqlite(path: Path) -> sqlite3.Connection:
    conn = sqlite3.connect(path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def _read_jsonl(path: Path) -> list[dict[str, Any]]:
    if not path.exists() or not path.is_file():
        return []

    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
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


def _safe_dict(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    return {}


def _safe_list(value: Any) -> list[Any]:
    if isinstance(value, list):
        return value
    return []


def _safe_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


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


def _truncate_target(conn, table_names: list[str]) -> None:
    if not table_names:
        return
    names = ", ".join(f'"{name}"' for name in table_names)
    conn.execute(text(f"TRUNCATE TABLE {names} RESTART IDENTITY CASCADE"))


def _copy_core_tables(sqlite_conn: sqlite3.Connection, pg_conn) -> dict[str, int]:
    counts: dict[str, int] = {}

    for table_name in CORE_TABLE_ORDER:
        sqlite_rows = sqlite_conn.execute(f"SELECT * FROM {table_name} ORDER BY id").fetchall()
        payload = [dict(row) for row in sqlite_rows]
        if payload:
            pg_conn.execute(Base.metadata.tables[table_name].insert(), payload)
        counts[table_name] = len(payload)

    return counts


def _copy_pending_cases(pending_jsonl: Path, pg_conn) -> int:
    rows = _read_jsonl(pending_jsonl)
    if not rows:
        return 0

    payload: list[dict[str, Any]] = []
    for row in rows:
        payload.append(
            {
                "case_id": str(row.get("case_id") or uuid4().hex),
                "status": str(row.get("status") or "pending"),
                "student_id": _safe_int(row.get("student_id")),
                "nom": str(row.get("nom") or "").strip(),
                "prenom": str(row.get("prenom") or "").strip(),
                "annee_univ": (str(row.get("annee_univ")).strip() if row.get("annee_univ") is not None else None),
                "generated_matricule": str(row.get("generated_matricule") or "").strip(),
                "source": _safe_dict(row.get("source")),
                "alternative_generated_matricules": _safe_list(row.get("alternative_generated_matricules")),
                "merged_duplicate_case_ids": _safe_list(row.get("merged_duplicate_case_ids")),
                "resolved_matricule": (str(row.get("resolved_matricule")).strip() if row.get("resolved_matricule") is not None else None),
                "created_at": _parse_datetime(row.get("created_at")),
                "resolved_at": _parse_datetime(row.get("resolved_at")),
            }
        )

    table = Base.metadata.tables["pending_matricule"]
    stmt = pg_insert(table).values(payload)
    stmt = stmt.on_conflict_do_nothing(index_elements=["case_id"]).returning(table.c.id)
    result = pg_conn.execute(stmt)
    return sum(1 for _ in result)


def _copy_conflicts(conflicts_jsonl: Path, pg_conn) -> int:
    rows = _read_jsonl(conflicts_jsonl)
    if not rows:
        return 0

    payload: list[dict[str, Any]] = []
    for row in rows:
        payload.append(
            {
                "conflict_id": str(row.get("conflict_id") or uuid4().hex),
                "created_at": _parse_datetime(row.get("created_at")),
                "status": str(row.get("status") or "open"),
                "reason": str(row.get("reason") or "unknown"),
                "provided_matricule": str(row.get("provided_matricule") or "").strip(),
                "candidate_student_id": _safe_int(row.get("candidate_student_id")),
                "owner_student_id": _safe_int(row.get("owner_student_id")),
                "candidate_student_snapshot": _safe_dict(row.get("candidate_student")),
                "owner_student_snapshot": _safe_dict(row.get("owner_student")),
                "context": _safe_dict(row.get("context")),
                "resolution": _safe_dict(row.get("resolution")) if row.get("resolution") is not None else None,
                "resolved_at": _parse_datetime(row.get("resolved_at")),
            }
        )

    table = Base.metadata.tables["matricule_conflict"]
    stmt = pg_insert(table).values(payload)
    stmt = stmt.on_conflict_do_nothing(index_elements=["conflict_id"]).returning(table.c.id)
    result = pg_conn.execute(stmt)
    return sum(1 for _ in result)


def _reset_sequences(pg_conn) -> None:
    all_tables = CORE_TABLE_ORDER + EXTRA_TABLES
    for table_name in all_tables:
        sql = f"""
        SELECT setval(
            pg_get_serial_sequence('{table_name}', 'id'),
            COALESCE((SELECT MAX(id) FROM {table_name}), 1),
            (SELECT COUNT(*) > 0 FROM {table_name})
        )
        """
        pg_conn.execute(text(sql))


def _build_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Migrate project data from SQLite + JSONL files to PostgreSQL."
    )
    parser.add_argument(
        "--sqlite-db",
        default="src/Database/database.db",
        help="Path to the source SQLite database file.",
    )
    parser.add_argument(
        "--pending-jsonl",
        default="tmp/pending_matricules.jsonl",
        help="Path to pending matricules JSONL file.",
    )
    parser.add_argument(
        "--conflicts-jsonl",
        default="tmp/matricule_conflicts.jsonl",
        help="Path to conflicts JSONL file.",
    )
    parser.add_argument(
        "--postgres-url",
        default="",
        help="PostgreSQL SQLAlchemy URL. If omitted, uses DATABASE_URL env var.",
    )
    parser.add_argument(
        "--no-truncate",
        action="store_true",
        help="Do not truncate destination tables before migration.",
    )
    return parser.parse_args()


def main() -> None:
    args = _build_args()

    sqlite_path = Path(args.sqlite_db).resolve()
    if not sqlite_path.exists():
        raise FileNotFoundError(f"SQLite source database not found: {sqlite_path}")

    postgres_url = str(args.postgres_url or os.getenv("DATABASE_URL") or "").strip()
    if not postgres_url:
        raise RuntimeError("PostgreSQL URL is required. Pass --postgres-url or set DATABASE_URL.")

    if postgres_url.lower().startswith("sqlite"):
        raise RuntimeError("--postgres-url must point to PostgreSQL, not SQLite.")

    pending_path = Path(args.pending_jsonl).resolve()
    conflicts_path = Path(args.conflicts_jsonl).resolve()

    sqlite_conn = _connect_sqlite(sqlite_path)
    connect_args: dict[str, Any] = {}
    if "pooler.supabase.com" in postgres_url:
        connect_args["prepare_threshold"] = None
    pg_engine = create_engine(postgres_url, future=True, pool_pre_ping=True, connect_args=connect_args)

    try:
        Base.metadata.create_all(bind=pg_engine)

        with pg_engine.begin() as pg_conn:
            if not args.no_truncate:
                _truncate_target(pg_conn, list(reversed(CORE_TABLE_ORDER + EXTRA_TABLES)))

            core_counts = _copy_core_tables(sqlite_conn, pg_conn)
            pending_count = _copy_pending_cases(pending_path, pg_conn)
            conflict_count = _copy_conflicts(conflicts_path, pg_conn)
            _reset_sequences(pg_conn)

        print("Migration completed successfully.")
        print("Core table rows inserted:")
        for name in CORE_TABLE_ORDER:
            print(f"  - {name}: {core_counts.get(name, 0)}")
        print(f"Pending matricule rows inserted: {pending_count}")
        print(f"Matricule conflict rows inserted: {conflict_count}")
    finally:
        sqlite_conn.close()
        pg_engine.dispose()


if __name__ == "__main__":
    main()
