"""knowledge schema v8: embeddings through the gateway, and chunk context (SR4)

- embed_index: config (the KnowledgeEmbedConfig Core last pushed), reason and retry_at (why a job
  is paused or failed, and when a paused one looks again), cancelled_at and cancelled_key (a cancelled
  re-embed keeps its vectors for 14 days), and the status CHECK now allows 'paused'.
- embed_models: how to rebuild the embedder behind a stored model_key (gw/...), and whether it
  runs on this computer.
- chunks.context_model / context_rev: the model-written line that situates a passage, which model
  wrote it ('skipped' when it could not), and how often it changed. chunk_embeddings.context_rev
  is the revision a vector was made from; a lower one is stale and is re-made in place.
- chunks_context_todo: the passages the chunk context job still has to write a line for.
- sources.embed_local: the last verdict for this source was "kept local".
- context_usage: passages the chunk context job wrote a line for, per UTC day (the daily limit).

Every new column has a default, so nothing is backfilled and no table is rewritten.

Revision ID: 0008_embeddings
Revises: 0007_ocr
Create Date: 2026-10-22
"""

from alembic import op

revision = "0008_embeddings"
down_revision = "0007_ocr"
branch_labels = None
depends_on = None

S = "knowledge"


def upgrade() -> None:
    op.execute(f"""
    ALTER TABLE {S}.embed_index
      ADD COLUMN IF NOT EXISTS config        jsonb,
      ADD COLUMN IF NOT EXISTS reason        text,
      ADD COLUMN IF NOT EXISTS retry_at      timestamptz,
      ADD COLUMN IF NOT EXISTS cancelled_at  timestamptz,
      ADD COLUMN IF NOT EXISTS cancelled_key text""")
    # 0004 declared the CHECK inline, so Postgres named it embed_index_status_check.
    op.execute(f"ALTER TABLE {S}.embed_index DROP CONSTRAINT IF EXISTS embed_index_status_check")
    op.execute(f"""
    ALTER TABLE {S}.embed_index ADD CONSTRAINT embed_index_status_check
      CHECK (status IN ('idle','running','paused','failed'))""")

    op.execute(f"""
    CREATE TABLE IF NOT EXISTS {S}.embed_models (
      model_key      text PRIMARY KEY,
      model_id       text NOT NULL,
      via            text NOT NULL,
      provider_model text NOT NULL,
      display_name   text,
      dim            integer NOT NULL,
      local          boolean NOT NULL,
      multilingual   boolean NOT NULL DEFAULT false,
      probed_at      timestamptz NOT NULL DEFAULT now()
    )""")

    op.execute(f"ALTER TABLE {S}.chunks ADD COLUMN IF NOT EXISTS context_model text")
    op.execute(f"ALTER TABLE {S}.chunks ADD COLUMN IF NOT EXISTS context_rev smallint NOT NULL DEFAULT 0")
    op.execute(
        f"ALTER TABLE {S}.chunk_embeddings ADD COLUMN IF NOT EXISTS context_rev smallint NOT NULL DEFAULT 0"
    )
    op.execute(
        f"CREATE INDEX IF NOT EXISTS chunks_context_todo ON {S}.chunks (source_id, ordinal) "
        f"WHERE context_model IS NULL AND parent_id IS NOT NULL"
    )

    op.execute(f"ALTER TABLE {S}.sources ADD COLUMN IF NOT EXISTS embed_local boolean NOT NULL DEFAULT false")

    op.execute(f"""
    CREATE TABLE IF NOT EXISTS {S}.context_usage (
      day      date PRIMARY KEY,
      passages integer NOT NULL DEFAULT 0
    )""")


def downgrade() -> None:
    op.execute(f"DROP TABLE IF EXISTS {S}.context_usage")
    op.execute(f"ALTER TABLE {S}.sources DROP COLUMN IF EXISTS embed_local")
    op.execute(f"DROP INDEX IF EXISTS {S}.chunks_context_todo")
    op.execute(f"ALTER TABLE {S}.chunk_embeddings DROP COLUMN IF EXISTS context_rev")
    op.execute(f"ALTER TABLE {S}.chunks DROP COLUMN IF EXISTS context_rev")
    op.execute(f"ALTER TABLE {S}.chunks DROP COLUMN IF EXISTS context_model")
    op.execute(f"DROP TABLE IF EXISTS {S}.embed_models")
    # A paused job cannot exist under the old CHECK: it goes back to idle, and the old model keeps answering.
    op.execute(f"UPDATE {S}.embed_index SET status = 'idle', target_model_key = NULL WHERE status = 'paused'")
    op.execute(f"ALTER TABLE {S}.embed_index DROP CONSTRAINT IF EXISTS embed_index_status_check")
    op.execute(f"""
    ALTER TABLE {S}.embed_index ADD CONSTRAINT embed_index_status_check
      CHECK (status IN ('idle','running','failed'))""")
    op.execute(f"""
    ALTER TABLE {S}.embed_index
      DROP COLUMN IF EXISTS cancelled_key,
      DROP COLUMN IF EXISTS cancelled_at,
      DROP COLUMN IF EXISTS retry_at,
      DROP COLUMN IF EXISTS reason,
      DROP COLUMN IF EXISTS config""")
