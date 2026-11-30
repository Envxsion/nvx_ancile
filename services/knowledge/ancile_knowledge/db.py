"""
------------------------------------------------------------------
 Title    |  Database: the knowledge schema
 Ref      |  DESIGN.md §3.2
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  SQLAlchemy models for everything Knowledge owns. Only
          |  this service writes to schema "knowledge"; Core reads it
          |  through /kn/v1, never directly.
 Note     |  chunk_embeddings.embedding is an untyped pgvector column
          |  so several embedding models can coexist; each model gets
          |  its own partial HNSW index over a cast to its dimension
          |  (see hnsw_index_sql), which is what lets the embedder be
          |  swapped with a background re-embed and no downtime.
          |  Above 2,000 dimensions the cast is halfvec (pgvector 0.7+,
          |  indexes up to 4,000); vec_cast(dim) is the one place that
          |  says which, and the index and every query use it.
------------------------------------------------------------------
"""

from __future__ import annotations

import hashlib
import re
from datetime import date, datetime
from typing import Any

from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    Computed,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    SmallInteger,
    String,
    Text,
    create_engine,
    func,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, TSVECTOR
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from .errors import AncileError

SCHEMA = "knowledge"


class Base(DeclarativeBase):
    metadata = MetaData(schema=SCHEMA)


def _now() -> Any:
    return func.now()


class Source(Base):
    __tablename__ = "sources"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    workspace_id: Mapped[str] = mapped_column(String, index=True)
    kind: Mapped[str] = mapped_column(String)  # file|url|text|folder|thread|youtube|audio
    title: Mapped[str] = mapped_column(Text)
    uri: Mapped[str | None] = mapped_column(Text)
    mime: Mapped[str | None] = mapped_column(String)
    bytes: Mapped[int | None] = mapped_column(BigInteger)
    content_hash: Mapped[str | None] = mapped_column(String, index=True)
    status: Mapped[str] = mapped_column(String, default="queued")
    progress: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    error: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    tags: Mapped[list[str]] = mapped_column(ARRAY(String), default=list)
    topics: Mapped[dict[str, Any]] = mapped_column(JSONB, default=dict)
    fetched_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    stale_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    etag: Mapped[str | None] = mapped_column(String)
    last_modified: Mapped[str | None] = mapped_column(String)
    current_version: Mapped[int] = mapped_column(Integer, default=0)
    # 0002: the in-process worker (jobs.py) and staleness.
    pending_version: Mapped[int | None] = mapped_column(Integer)
    pending_file: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    lease_owner: Mapped[str | None] = mapped_column(String)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    stale: Mapped[bool] = mapped_column(Boolean, default=False)
    stale_checked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    title_auto: Mapped[bool] = mapped_column(Boolean, default=False)
    minhash: Mapped[list[int] | None] = mapped_column(JSONB)
    # 0008: the last verdict was "kept local" (a notebook of this source stays on this computer), so
    # when the primary embedding model is not local this source's home is the local model (SR4 D4).
    embed_local: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=_now(), onupdate=_now()
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # 0010: why it was deleted ('deleted' by a person, 'merged' away by a merge) and the notebooks it
    # was in, so Recently deleted can list it and Restore can link it back.
    deleted_reason: Mapped[str | None] = mapped_column(String)
    deleted_links: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)


class NotebookSource(Base):
    __tablename__ = "notebook_sources"
    notebook_id: Mapped[str] = mapped_column(String, primary_key=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"), primary_key=True)
    context_level: Mapped[str] = mapped_column(String, default="full")  # off|insights|full
    added_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())


class SourceVersion(Base):
    __tablename__ = "source_versions"
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"), primary_key=True)
    version: Mapped[int] = mapped_column(Integer, primary_key=True)
    markdown_path: Mapped[str] = mapped_column(Text)
    extractor: Mapped[str] = mapped_column(String)
    extracted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())
    content_hash: Mapped[str] = mapped_column(String)
    pages: Mapped[list[dict[str, int]]] = mapped_column(JSONB, default=list)
    chars: Mapped[int | None] = mapped_column(Integer)
    # SR2 (migration 0009): what the version was made from, how big it is, and when it was removed.
    file_sha256: Mapped[str | None] = mapped_column(String)
    filename: Mapped[str | None] = mapped_column(Text)
    mime: Mapped[str | None] = mapped_column(String)
    bytes: Mapped[int | None] = mapped_column(BigInteger)
    body_bytes: Mapped[int | None] = mapped_column(BigInteger)
    origin: Mapped[str] = mapped_column(String, server_default="upload")
    restored_from: Mapped[int | None] = mapped_column(Integer)
    added_words: Mapped[int | None] = mapped_column(Integer)
    removed_words: Mapped[int | None] = mapped_column(Integer)
    purged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Chunk(Base):
    __tablename__ = "chunks"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer)
    ordinal: Mapped[int] = mapped_column(Integer)
    parent_id: Mapped[str | None] = mapped_column(String)
    text: Mapped[str] = mapped_column(Text)
    context_blurb: Mapped[str | None] = mapped_column(Text)
    heading_path: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    page: Mapped[int | None] = mapped_column(Integer)
    char_start: Mapped[int] = mapped_column(Integer)
    char_end: Mapped[int] = mapped_column(Integer)
    bbox: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    tokens: Mapped[int] = mapped_column(Integer)
    # 0008, the chunk context job (ingest/context.py): which model wrote the line in context_blurb
    # ('skipped' when it could not), and how many times it has changed, so a vector made from an
    # older line is known to be stale.
    context_model: Mapped[str | None] = mapped_column(Text)
    context_rev: Mapped[int] = mapped_column(SmallInteger, default=0, server_default="0")
    # Blurb + text, so BM25-style matching benefits from contextual enrichment too.
    tsv: Mapped[Any] = mapped_column(
        TSVECTOR,
        Computed("to_tsvector('english', coalesce(context_blurb, '') || ' ' || text)", persisted=True),
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())

    __table_args__ = (
        Index("chunks_tsv_gin", "tsv", postgresql_using="gin"),
        Index("chunks_source_version_ordinal", "source_id", "version", "ordinal", unique=True),
    )


class ChunkEmbedding(Base):
    __tablename__ = "chunk_embeddings"
    chunk_id: Mapped[str] = mapped_column(ForeignKey("chunks.id", ondelete="CASCADE"), primary_key=True)
    model_key: Mapped[str] = mapped_column(String, primary_key=True)
    embedding: Mapped[Any] = mapped_column(Vector())
    # 0008: the chunk's context_rev when this vector was made; lower than the chunk's means stale.
    context_rev: Mapped[int] = mapped_column(SmallInteger, default=0, server_default="0")


class EmbedIndex(Base):
    """One row: the model search reads, and the background re-embed (0004, ingest/reembed.py)."""

    __tablename__ = "embed_index"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    active_model_key: Mapped[str | None] = mapped_column(String)
    target_model_key: Mapped[str | None] = mapped_column(String)
    status: Mapped[str] = mapped_column(String, default="idle")  # idle|running|paused|failed
    total: Mapped[int] = mapped_column(Integer, default=0)
    done: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())
    # 0008 (SR4): the KnowledgeEmbedConfig Core last pushed; why a job is paused or failed and when a
    # paused one looks again; and the last cancel (its vectors are kept for 14 days).
    config: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    reason: Mapped[str | None] = mapped_column(Text)
    retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    cancelled_key: Mapped[str | None] = mapped_column(Text)


class EmbedModel(Base):
    """How to rebuild the embedder behind a stored model_key, and whether it stays on this computer (0008)."""

    __tablename__ = "embed_models"
    model_key: Mapped[str] = mapped_column(Text, primary_key=True)
    model_id: Mapped[str] = mapped_column(Text)
    via: Mapped[str] = mapped_column(Text)  # fastembed|gateway
    provider_model: Mapped[str] = mapped_column(Text)
    display_name: Mapped[str | None] = mapped_column(Text)
    dim: Mapped[int] = mapped_column(Integer)
    local: Mapped[bool] = mapped_column(Boolean)
    multilingual: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    probed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())


class ContextUsage(Base):
    """Passages the chunk context job has written lines for, per UTC day (0008; the daily limit)."""

    __tablename__ = "context_usage"
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    passages: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class AutomationSettings(Base):
    """One row: the last automation settings Core sent (0005, automations.py); none means defaults."""

    __tablename__ = "automation_settings"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    settings: Mapped[dict[str, Any]] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())


class Insight(Base):
    __tablename__ = "insights"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"), index=True)
    transformation_id: Mapped[str] = mapped_column(String)
    content_md: Mapped[str] = mapped_column(Text)
    model_id: Mapped[str] = mapped_column(String)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())


class Transformation(Base):
    __tablename__ = "transformations"
    id: Mapped[str] = mapped_column(String, primary_key=True)
    name: Mapped[str] = mapped_column(String, unique=True)
    prompt_path: Mapped[str] = mapped_column(Text)
    apply_on_ingest: Mapped[bool] = mapped_column(Boolean, default=False)
    model_task_class: Mapped[str] = mapped_column(String, default="utility")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())


class SourceRelation(Base):
    __tablename__ = "source_relations"
    a_id: Mapped[str] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"), primary_key=True)
    b_id: Mapped[str] = mapped_column(ForeignKey("sources.id", ondelete="CASCADE"), primary_key=True)
    kind: Mapped[str] = mapped_column(String)  # duplicate|near_duplicate|new_version
    score: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String, default="suggested")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=_now())


# --- Per-model vector indexes -------------------------------------------------

_MODEL_KEY = re.compile(r"^[A-Za-z0-9._/-]{1,120}$")


# pgvector indexes `vector` up to 2,000 dimensions and `halfvec` (16-bit floats) up to 4,000.
MAX_VECTOR_DIM = 2000
MAX_HALFVEC_DIM = 4000


def vec_cast(dim: int) -> str:
    """
    The pgvector type the index and every query cast to: vector(N), or halfvec(N) above 2,000
    dimensions. Raises embed.dimension_unsupported above 4,000, which no index can cover.
    """
    if dim < 1:
        raise ValueError(f"unsupported dimension: {dim}")
    if dim > MAX_HALFVEC_DIM:
        raise AncileError(
            "embed.dimension_unsupported",
            "That model's vectors are too large to index",
            "Choose a model with 4,000 dimensions or fewer.",
            status=422,
            error_class="permanent",
            detail=f"{dim} dimensions",
        )
    return f"vector({dim})" if dim <= MAX_VECTOR_DIM else f"halfvec({dim})"


def vec_ops(dim: int) -> str:
    return "vector_cosine_ops" if dim <= MAX_VECTOR_DIM else "halfvec_cosine_ops"


def index_name_for(model_key: str) -> str:
    """
    chunk_emb_hnsw_<slug>. A key whose slug fits in 40 characters keeps the name it has always had
    (so existing indexes are reused); gateway keys (gw/...) are new, and a key whose slug was cut,
    get a short stable hash of the whole key, so two long keys that start the same cannot share an index.
    """
    full = re.sub(r"[^a-z0-9]+", "_", model_key.lower()).strip("_")
    if len(full) <= 40 and not model_key.startswith("gw/"):
        return f"chunk_emb_hnsw_{full}"
    digest = hashlib.sha1(model_key.encode(), usedforsecurity=False).hexdigest()[:8]
    # 15 + 38 + 1 + 8 = 62, inside Postgres' 63-byte identifier limit.
    return f"chunk_emb_hnsw_{full[:38].rstrip('_')}_{digest}"


def _checked_key(model_key: str) -> str:
    if not _MODEL_KEY.match(model_key):
        raise ValueError(f"unsafe model key: {model_key!r}")
    return model_key.replace("'", "''")


def hnsw_index_sql(model_key: str, dim: int) -> str:
    """
    The partial-index pattern: one HNSW index per embedding model over a cast
    to that model's dimension. Queries must use the same cast and predicate:

        ORDER BY embedding::vector(384) <=> :q  ... WHERE model_key = :key

    (halfvec(N) above 2,000 dimensions: see vec_cast.)
    """
    literal = _checked_key(model_key)
    if not 1 <= dim <= 16000:
        raise ValueError(f"unsupported dimension: {dim}")
    cast = vec_cast(dim)
    return (
        f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {index_name_for(model_key)} "
        f"ON {SCHEMA}.chunk_embeddings USING hnsw ((embedding::{cast}) {vec_ops(dim)}) "
        f"WHERE model_key = '{literal}'"
    )


def drop_index_sql(model_key: str) -> str:
    """Drop a model's HNSW index (autocommit, like creation). The name is derived, never user text."""
    _checked_key(model_key)
    return f"DROP INDEX CONCURRENTLY IF EXISTS {SCHEMA}.{index_name_for(model_key)}"


_engine: Engine | None = None


def get_engine(url: str) -> Engine:
    global _engine
    if _engine is None:
        # connect_timeout: a down database must fail /ready in seconds, not hang it.
        _engine = create_engine(
            url, pool_pre_ping=True, pool_size=5, max_overflow=5, connect_args={"connect_timeout": 3}
        )
    return _engine


def session_factory(url: str) -> sessionmaker[Any]:
    return sessionmaker(get_engine(url), expire_on_commit=False)


_sessions: sessionmaker[Any] | None = None


def sessions() -> sessionmaker[Any]:
    """The process-wide session factory for the configured database."""
    global _sessions
    if _sessions is None:
        from .settings import get_settings

        _sessions = session_factory(get_settings().sqlalchemy_url)
    return _sessions


def reset_engine() -> None:
    """Drop pooled connections (tests switch databases; shutdown frees them)."""
    global _engine, _sessions
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _sessions = None
