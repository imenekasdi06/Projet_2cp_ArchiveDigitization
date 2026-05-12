"""Add rank_periode to inscription_periode

Revision ID: 20260509_0002
Revises: ae26cf0ed154
Create Date: 2026-05-09 00:00:00
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect


# revision identifiers, used by Alembic.
revision = "20260509_0002"
down_revision = "ae26cf0ed154"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = inspect(bind)
    columns = {column["name"] for column in inspector.get_columns("inscription_periode")}
    if "rank_periode" not in columns:
        op.add_column("inscription_periode", sa.Column("rank_periode", sa.Integer(), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    inspector = inspect(bind)
    columns = {column["name"] for column in inspector.get_columns("inscription_periode")}
    if "rank_periode" in columns:
        op.drop_column("inscription_periode", "rank_periode")
