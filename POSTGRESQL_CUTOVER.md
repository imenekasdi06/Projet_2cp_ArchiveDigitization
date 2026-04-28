# PostgreSQL Full Cutover Guide

This repository is now configured for PostgreSQL as the primary database.

## 1) Why this helps your team

Using a shared PostgreSQL instance removes the main merge-conflict source from Git:
- No more binary DB conflicts on `database.db`
- No more JSONL queue conflicts for pending matricules/conflicts
- Database changes are done via Alembic migration files (text), which are merge-friendly

## 2) Required environment variable

Set `DATABASE_URL` before starting the backend or running migrations.

Recommended (team-friendly):
- Copy `env.example` -> `env.env`
- Set `DATABASE_URL=...` in `env.env`

Note: `env.env` is intentionally gitignored so secrets are not committed.

PowerShell (current session):

```powershell
$env:DATABASE_URL = "postgresql+psycopg://app_user:strong_password@127.0.0.1:5432/projet"
```

Persistent for your user:

```powershell
setx DATABASE_URL "postgresql+psycopg://app_user:strong_password@127.0.0.1:5432/projet"
```

Restart terminal after `setx`.

## 3) Install dependencies

```powershell
pip install -r requirements1.txt
```

## 4) Apply schema migrations

```powershell
python -m alembic upgrade head
```

Quick connectivity check:

```powershell
python scripts/diagnose_db_connection.py
```

## 5) Migrate existing local data (SQLite + JSONL)

```powershell
python scripts/migrate_sqlite_to_postgres.py \
  --sqlite-db src/Database/database.db \
  --pending-jsonl tmp/pending_matricules.jsonl \
  --conflicts-jsonl tmp/matricule_conflicts.jsonl
```

If `DATABASE_URL` is not set, pass `--postgres-url` explicitly.

## 6) Run backend

```powershell
python -m uvicorn src.Backend.api:app --reload
```

## 7) Team recommendations (private setup)

1. Use one shared private PostgreSQL instance (local network, VPN, or private cloud).
2. Keep only code and migrations in Git.
3. Never commit runtime DB/data artifacts (`.db`, JSONL queues, upload/extraction outputs).
4. Run `alembic upgrade head` after pulling new changes.
5. Use one shared staging DB for integration and optional per-developer DB/schema for isolated experiments.

## 8) Rollback strategy

If needed, keep old `src/Database/database.db` and JSONL files as backup while validating PostgreSQL.
They are no longer source of truth after cutover.
