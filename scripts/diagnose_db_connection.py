from __future__ import annotations

import os
import sys
from pathlib import Path

from dotenv import dotenv_values, load_dotenv
from sqlalchemy import create_engine, text


def _sanitize_url(url: str) -> str:
    if not url:
        return ""
    if "://" not in url:
        return url
    scheme, rest = url.split("://", 1)
    if "@" not in rest:
        return url
    creds, host = rest.split("@", 1)
    if ":" in creds:
        user = creds.split(":", 1)[0]
        return f"{scheme}://{user}:***@{host}"
    return f"{scheme}://***@{host}"


def main() -> int:
    project_root = Path(__file__).resolve().parents[1]
    env_file = project_root / "env.env"

    print(f"cwd: {Path.cwd()}")
    print(f"project_root: {project_root}")
    print(f"env.env exists: {env_file.exists()} ({env_file})")

    file_values = {}
    if env_file.exists():
        load_dotenv(env_file)
        try:
            file_values = dict(dotenv_values(env_file))
        except Exception:
            file_values = {}

    file_url = str(file_values.get("DATABASE_URL") or "").strip()
    env_url = (os.getenv("DATABASE_URL") or "").strip()
    url = file_url or env_url

    allow_writes = (os.getenv("ALLOW_DB_WRITES") or str(file_values.get("ALLOW_DB_WRITES") or "true")).strip().lower()

    print(f"ALLOW_DB_WRITES: {allow_writes}")
    print(f"DATABASE_URL present: {bool(url)}")
    if file_url:
        print("DATABASE_URL source: env.env")
        if env_url and env_url != file_url:
            print("WARNING: OS environment DATABASE_URL differs; env.env will be used by this repo.")
            print(f"- OS env:   {_sanitize_url(env_url)}")
            print(f"- env.env:  {_sanitize_url(file_url)}")
    else:
        print("DATABASE_URL source: OS environment")
    print(f"DATABASE_URL (sanitized): {_sanitize_url(url)}")

    if not url:
        print("ERROR: DATABASE_URL is not set. Create env.env from env.example or set DATABASE_URL in your shell before running.")
        return 2

    connect_args = {}
    if "pooler.supabase.com" in url:
        connect_args["prepare_threshold"] = None

    try:
        engine = create_engine(url, future=True, pool_pre_ping=True, connect_args=connect_args)
        with engine.connect() as conn:
            value = conn.execute(text("select 1")).scalar()
        print(f"DB OK: select 1 -> {value}")
        return 0
    except Exception as exc:
        print("DB ERROR:", repr(exc))
        return 3


if __name__ == "__main__":
    raise SystemExit(main())
