"""Add note_de_stage to inscription

Revision ID: ae26cf0ed154
Revises: 20260427_0001
Create Date: 2026-05-04 17:36:32.349995
"""
from __future__ import annotations

from alembic import op
import sqlalchemy as sa



# revision identifiers, used by Alembic.
revision = 'ae26cf0ed154'
down_revision = '20260427_0001'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('inscription', sa.Column('note_de_stage', sa.Float(), nullable=True))


def downgrade() -> None:
    op.drop_column('inscription', 'note_de_stage')
