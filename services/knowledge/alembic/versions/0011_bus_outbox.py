"""knowledge schema v11: the outbox and inbox (IB1b)

- bus_outbox: what Knowledge tells everyone, written in the same transaction as the change it
  describes. Core's relay reads it (read only) in (txid, seq) order and passes it on; NOTIFY is
  only a doorbell. A topic that keeps the latest per key has one row per key (collapsing).
- bus_cursor: where Knowledge has got to in Core's stream (one row per stream).
- bus_inbox: the message ids Knowledge applied, in the same transaction as the effect.
- bus_parked: a message Knowledge failed on three times, until it is retried or dismissed.
- bus_counters: messages dropped because the outbox was full.

Revision ID: 0011_bus_outbox
Revises: 0010_recently_deleted
Create Date: 2026-11-07
"""

from alembic import op

revision = "0011_bus_outbox"
down_revision = "0010_recently_deleted"
branch_labels = None
depends_on = None

S = "knowledge"


def upgrade() -> None:
    op.execute(f"CREATE SEQUENCE IF NOT EXISTS {S}.bus_outbox_seq")
    op.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {S}.bus_outbox (
          seq          bigint PRIMARY KEY DEFAULT nextval('{S}.bus_outbox_seq'),
          txid         bigint NOT NULL DEFAULT (pg_current_xact_id()::text::bigint),
          id           text NOT NULL UNIQUE,
          topic        text NOT NULL,
          v            smallint NOT NULL,
          key          text,
          collapsing   boolean NOT NULL DEFAULT false,
          scope        jsonb NOT NULL DEFAULT '{{}}'::jsonb,
          privacy      text CHECK (privacy IN ('private', 'standard')),
          principal    text NOT NULL,
          trust        text NOT NULL,
          trace_id     text,
          cause        text,
          correlation  text,
          payload      jsonb NOT NULL,
          at           timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(f"CREATE INDEX IF NOT EXISTS bus_outbox_order ON {S}.bus_outbox (txid, seq)")
    op.execute(
        f"CREATE UNIQUE INDEX IF NOT EXISTS bus_outbox_collapse ON {S}.bus_outbox (topic, key) "
        f"WHERE collapsing"
    )
    op.execute(f"CREATE INDEX IF NOT EXISTS bus_outbox_at ON {S}.bus_outbox (at)")
    op.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {S}.bus_cursor (
          name        text PRIMARY KEY,
          cursor      text NOT NULL,
          updated_at  timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {S}.bus_inbox (
          consumer    text NOT NULL,
          message_id  text NOT NULL,
          applied_at  timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (consumer, message_id)
        )
        """
    )
    op.execute(f"CREATE INDEX IF NOT EXISTS bus_inbox_applied ON {S}.bus_inbox (applied_at)")
    op.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {S}.bus_parked (
          id          bigserial PRIMARY KEY,
          consumer    text NOT NULL,
          message_id  text NOT NULL,
          topic       text NOT NULL,
          error       text NOT NULL,
          attempts    integer NOT NULL,
          message     jsonb NOT NULL,
          state       text NOT NULL DEFAULT 'parked' CHECK (state IN ('parked', 'retried', 'dismissed')),
          parked_at   timestamptz NOT NULL DEFAULT now(),
          UNIQUE (consumer, message_id)
        )
        """
    )
    op.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {S}.bus_counters (
          name  text PRIMARY KEY,
          n     bigint NOT NULL DEFAULT 0
        )
        """
    )


def downgrade() -> None:
    for table in ("bus_counters", "bus_parked", "bus_inbox", "bus_cursor", "bus_outbox"):
        op.execute(f"DROP TABLE IF EXISTS {S}.{table}")
    op.execute(f"DROP SEQUENCE IF EXISTS {S}.bus_outbox_seq")
