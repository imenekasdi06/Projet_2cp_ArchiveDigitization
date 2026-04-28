from __future__ import annotations

import os
from logging.config import fileConfig
from pathlib import Path

from alembic import context
from dotenv import dotenv_values, load_dotenv
from sqlalchemy import engine_from_config, pool

from src.Database.models import Base

PROJECT_ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = PROJECT_ROOT / "env.env"
load_dotenv(ENV_FILE)


config = context.config

if config.config_file_name is not None:
    fileConfig(config.config_file_name)


target_metadata = Base.metadata


def _database_url() -> str:
    file_url = ""
    if ENV_FILE.exists():
        try:
            file_url = str(dotenv_values(ENV_FILE).get("DATABASE_URL") or "").strip()
        except Exception:
            file_url = ""

    url = file_url or os.getenv("DATABASE_URL", "").strip()
    if not url:
        raise RuntimeError(
            "DATABASE_URL is required for Alembic migrations. "
            "Create env.env locally (copy env.example -> env.env) OR set DATABASE_URL in your shell before running Alembic. "
            "Example: postgresql+psycopg://user:password@host:5432/projet"
        )
    return url


def run_migrations_offline() -> None:
    context.configure(
        url=_database_url(),
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
        compare_type=True,
    )

    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    section = config.get_section(config.config_ini_section) or {}
    db_url = _database_url()
    section["sqlalchemy.url"] = db_url
    connect_args = {}
    if "pooler.supabase.com" in db_url:
        connect_args["prepare_threshold"] = None

    connectable = engine_from_config(
        section,
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        future=True,
        connect_args=connect_args,
    )

    with connectable.connect() as connection:
        context.configure(connection=connection, target_metadata=target_metadata, compare_type=True)

        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
