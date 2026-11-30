"""knowledge schema v9: versions of a source you can replace, compare and trim (SR2)

- source_versions: what each version was made from and how big it is. filename/mime/bytes/file_sha256 describe the
  original file (bytes is null once it is removed), body_bytes the extracted text, origin how the version came
  to be, restored_from the earlier version "Use this version" copied, added_words/removed_words the change since
  the version before it, and purged_at when its text, pages and original were removed to save space (the row stays).
- sources.pending_file: what the version being read to replace the current one is made from
  ({filename, mime, bytes, sha256, origin, restored_from?}); kept while the pending version is.

The current version of each file source is backfilled from the source (its file name, type and size); older
versions did not record theirs. body_bytes stays null and is filled by the code the first time it is needed.

Revision ID: 0009_versions
Revises: 0008_embeddings
Create Date: 2026-10-22
"""

from alembic import op

revision = "0009_versions"
down_revision = "0008_embeddings"
branch_labels = None
depends_on = None

S = "knowledge"


def upgrade() -> None:
    op.execute(f"""
    ALTER TABLE {S}.source_versions
      ADD COLUMN IF NOT EXISTS file_sha256   text,
      ADD COLUMN IF NOT EXISTS filename      text,
      ADD COLUMN IF NOT EXISTS mime          text,
      ADD COLUMN IF NOT EXISTS bytes         bigint,
      ADD COLUMN IF NOT EXISTS body_bytes    bigint,
      ADD COLUMN IF NOT EXISTS origin        text NOT NULL DEFAULT 'upload',
      ADD COLUMN IF NOT EXISTS restored_from integer,
      ADD COLUMN IF NOT EXISTS added_words   integer,
      ADD COLUMN IF NOT EXISTS removed_words integer,
      ADD COLUMN IF NOT EXISTS purged_at     timestamptz""")
    op.execute(f"""
    ALTER TABLE {S}.source_versions DROP CONSTRAINT IF EXISTS source_versions_origin_check""")
    op.execute(f"""
    ALTER TABLE {S}.source_versions ADD CONSTRAINT source_versions_origin_check
      CHECK (origin IN ('upload','replace','refetch','restore','paste'))""")
    op.execute(f"ALTER TABLE {S}.sources ADD COLUMN IF NOT EXISTS pending_file jsonb")

    # The current version of a file source: its name, type and size are the source's. Others stay null.
    op.execute(f"""
    UPDATE {S}.source_versions v
       SET filename = s.uri, mime = s.mime, bytes = s.bytes, origin = 'upload'
      FROM {S}.sources s
     WHERE s.id = v.source_id AND s.kind = 'file' AND v.version = s.current_version
       AND v.filename IS NULL""")
    # A URL's versions came from fetching it; pasted text and threads from the text itself.
    op.execute(f"""
    UPDATE {S}.source_versions v
       SET origin = CASE WHEN s.kind = 'url' THEN 'refetch' ELSE 'paste' END
      FROM {S}.sources s
     WHERE s.id = v.source_id AND s.kind <> 'file'""")
    op.execute(f"""
    UPDATE {S}.source_versions v SET origin = 'upload' FROM {S}.sources s
     WHERE s.id = v.source_id AND s.kind = 'url' AND v.version = 1""")


def downgrade() -> None:
    op.execute(f"ALTER TABLE {S}.sources DROP COLUMN IF EXISTS pending_file")
    op.execute(f"ALTER TABLE {S}.source_versions DROP CONSTRAINT IF EXISTS source_versions_origin_check")
    op.execute(f"""
    ALTER TABLE {S}.source_versions
      DROP COLUMN IF EXISTS purged_at,
      DROP COLUMN IF EXISTS removed_words,
      DROP COLUMN IF EXISTS added_words,
      DROP COLUMN IF EXISTS restored_from,
      DROP COLUMN IF EXISTS origin,
      DROP COLUMN IF EXISTS body_bytes,
      DROP COLUMN IF EXISTS bytes,
      DROP COLUMN IF EXISTS mime,
      DROP COLUMN IF EXISTS filename,
      DROP COLUMN IF EXISTS file_sha256""")
