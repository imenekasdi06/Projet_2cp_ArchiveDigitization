"""PostgreSQL cutover baseline schema

Revision ID: 20260427_0001
Revises:
Create Date: 2026-04-27 00:00:00
"""

from __future__ import annotations

from alembic import op

from src.Database.models import Base


revision = "20260427_0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    op.execute('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"')
    Base.metadata.create_all(bind=bind)


def downgrade() -> None:
    bind = op.get_bind()
    Base.metadata.drop_all(bind=bind)
