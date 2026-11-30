"""knowledge schema v12: a version can come from an edit (S5)

Revision ID: 0012_edit_origin
Revises: 0011_bus_outbox
Create Date: 2026-11-14
"""

from alembic import op

revision = "0012_edit_origin"
down_revision = "0011_bus_outbox"
branch_labels = None
depends_on = None

S = "knowledge"


def upgrade() -> None:
    op.execute(f"ALTER TABLE {S}.source_versions DROP CONSTRAINT IF EXISTS source_versions_origin_check")
    op.execute(
        f"ALTER TABLE {S}.source_versions ADD CONSTRAINT source_versions_origin_check "
        f"CHECK (origin IN ('upload','replace','refetch','restore','paste','edit'))"
    )


def downgrade() -> None:
    op.execute(f"UPDATE {S}.source_versions SET origin = 'replace' WHERE origin = 'edit'")
    op.execute(f"ALTER TABLE {S}.source_versions DROP CONSTRAINT IF EXISTS source_versions_origin_check")
    op.execute(
        f"ALTER TABLE {S}.source_versions ADD CONSTRAINT source_versions_origin_check "
        f"CHECK (origin IN ('upload','replace','refetch','restore','paste'))"
    )
