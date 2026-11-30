"""knowledge schema v10: Recently deleted (NB2)

- sources.deleted_reason: why a source has deleted_at ('deleted' by a person, 'merged' away by a
  merge). Only 'deleted' sources are listed in Recently deleted; a merge has its own undo.
  Older rows have none; Core classifies those by their tombstone.
- sources.deleted_links: the notebooks the source was in and at which context level, written in the
  same transaction that removes its notebook_sources rows, so Restore can link it back.

Revision ID: 0010_recently_deleted
Revises: 0009_versions
Create Date: 2026-10-22
"""

from alembic import op

revision = "0010_recently_deleted"
down_revision = "0009_versions"
branch_labels = None
depends_on = None

S = "knowledge"


def upgrade() -> None:
    op.execute(f"ALTER TABLE {S}.sources ADD COLUMN IF NOT EXISTS deleted_reason text")
    op.execute(f"ALTER TABLE {S}.sources ADD COLUMN IF NOT EXISTS deleted_links jsonb")
    op.execute(
        f"CREATE INDEX IF NOT EXISTS sources_deleted ON {S}.sources (workspace_id, deleted_at) "
        f"WHERE deleted_at IS NOT NULL"
    )


def downgrade() -> None:
    op.execute(f"DROP INDEX IF EXISTS {S}.sources_deleted")
    op.execute(f"ALTER TABLE {S}.sources DROP COLUMN IF EXISTS deleted_links")
    op.execute(f"ALTER TABLE {S}.sources DROP COLUMN IF EXISTS deleted_reason")
