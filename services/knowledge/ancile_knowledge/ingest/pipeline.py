"""
------------------------------------------------------------------
 Title    |  Ingestion pipeline
 Ref      |  DESIGN.md §3.2, §7.6 · ROADMAP.md Phase 3
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  queued → extracting → enriching → embedding → ready,
          |  with meaningful progress at every stage ("Extracting
          |  page 14 of 52") written to the outbox (bus.py) and rung on a doorbell.
 How      |  The source row's status is the checkpoint. Each stage is
          |  idempotent and keyed by (source_id, pending_version):
          |    extracting  writes v{n}.md and upserts source_versions
          |    enriching   deletes that version's chunks, re-cuts them,
          |                and replaces summary, tags and dedupe hints
          |                in one transaction
          |    embedding   embeds only chunks still missing a vector
          |                under the source's home model, batch by
          |                batch (ingest/homes.py: a source that stays
          |                on this computer never reaches a model that
          |                leaves it); an embedder that fails does not
          |                fail the source, it finishes "ready for
          |                keyword search" and the background backfill
          |                (reembed.py) fills the vectors later
          |    ready       promotes pending_version to current_version
          |                and drops older versions' chunks
          |  A crash anywhere resumes at the stage it died in, with no
          |  duplicate chunks (tests/test_pipeline_resume.py). The old
          |  version stays searchable until the new one is ready.
 Note     |  No model calls here in phase 3: blurbs come from the
          |  heading path, the summary is extractive, tags are TF-IDF.
          |  Tags and duplicate suggestions are automations with a
          |  switch and options (automations.py), read at the stage
          |  that uses them.
          |  TODO(phase-4): model-written insights and blurbs through
          |  core_client, and transformations after embedding.
------------------------------------------------------------------
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import shutil
import threading
import time
from dataclasses import dataclass
from typing import Any, Literal

from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session

from .. import automations, bus
from ..core_client import KeptLocal
from ..db import drop_index_sql, hnsw_index_sql, sessions, vec_cast
from ..errors import AncileError
from ..obs import get_logger
from ..settings import get_settings
from ..sources import dedupe, language, repo, tags
from ..sources import diff as diff_mod
from . import embed as embed_mod
from . import homes
from . import ocr as ocr_mod
from .chunk import ChunkConfig, chunk_markdown
from .enrich import (
    SUMMARY_MODEL,
    SUMMARY_TRANSFORMATION,
    blurb_for,
    embedding_text,
    extractive_summary,
)
from .extract import ExtractInput, extract

log = get_logger("pipeline")

S = "knowledge"
# S5: where an edited text source waits, inside its pending version's folder, until it has been read.
EDIT_TEXT_NAME = repo.EDIT_TEXT_NAME

Stage = Literal["queued", "extracting", "enriching", "embedding", "ready", "failed"]

STAGE_ORDER: tuple[Stage, ...] = ("queued", "extracting", "enriching", "embedding", "ready")

LEASE_S = 120
PROGRESS_MIN_INTERVAL_S = 0.25  # at most four progress events per second per source
MAX_ATTEMPTS = 2  # a stage that dies twice goes to failed (DESIGN.md §7.6)


@dataclass
class Progress:
    stage: Stage
    message: str
    done: int | None = None
    total: int | None = None

    def as_event(self, source_id: str, status: str | None = None) -> dict[str, object]:
        event: dict[str, object] = {
            "type": "source.progress",
            "source_id": source_id,
            "status": status or self.stage,
            "stage": self.stage,
            "message": self.message,
        }
        # The event contract has done/total optional, not nullable.
        if self.done is not None:
            event["done"] = self.done
        if self.total is not None:
            event["total"] = self.total
        return event

    def as_json(self) -> dict[str, object]:
        return {"stage": self.stage, "message": self.message, "done": self.done, "total": self.total}


def passages(n: int) -> str:
    return f"{n:,} passage" if n == 1 else f"{n:,} passages"


def next_stage(current: Stage) -> Stage:
    if current in ("ready", "failed"):
        return current
    i = STAGE_ORDER.index(current)
    return STAGE_ORDER[min(i + 1, len(STAGE_ORDER) - 1)]


# Suggestions shown when a stage fails, keyed by error code (DESIGN.md §7.6).
FAILURE_HINTS: dict[str, str] = {
    "extract.scanned_pdf": (
        "This PDF looks scanned. Turn on OCR in Settings → Sources, or choose Read with OCR on this source."
    ),
    "extract.ocr_unavailable": "Install RapidOCR or Tesseract on this computer, then retry.",
    "extract.engine_missing": "Install the missing extractor, or use the Docker image, then retry.",
    "extract.fetch_failed": "The page could not be fetched. Check the URL, or paste the text instead.",
    "embed.unavailable": "The embedding model is unavailable. Retry, or change the embedder in Settings.",
}


class WorkerStopping(Exception):
    """The service is shutting down: stop at a checkpoint and keep the lease's stage."""


class LeaseLost(Exception):
    """The source was deleted, or another worker took it over."""


def publish(db: Session, event: dict[str, object]) -> None:
    """Tell everyone, in the caller's transaction: an outbox row and a doorbell (bus.py)."""
    bus.enqueue(db, event)


class Reporter:
    """Persists progress, renews the lease, publishes source.progress; throttled."""

    def __init__(self, source_id: str, worker_id: str, stop: threading.Event | None = None) -> None:
        self.source_id = source_id
        self.worker_id = worker_id
        self.stop = stop
        self._last = 0.0

    def checkpoint(self) -> None:
        if self.stop is not None and self.stop.is_set():
            raise WorkerStopping()

    def __call__(
        self,
        stage: Stage,
        message: str,
        done: int | None = None,
        total: int | None = None,
        *,
        force: bool = False,
    ) -> None:
        self.checkpoint()
        now = time.monotonic()
        if not force and now - self._last < PROGRESS_MIN_INTERVAL_S:
            return
        self._last = now
        p = Progress(stage, message, done, total)
        with sessions().begin() as db:
            n = db.execute(
                text(
                    f"UPDATE {S}.sources SET progress = CAST(:p AS jsonb), "
                    f"lease_until = now() + make_interval(secs => :lease) "
                    f"WHERE id = :id AND lease_owner = :w AND deleted_at IS NULL"
                ),
                {"p": json.dumps(p.as_json()), "lease": LEASE_S, "id": self.source_id, "w": self.worker_id},
            ).rowcount
            if n == 0:
                raise LeaseLost(self.source_id)
            publish(db, p.as_event(self.source_id))


def _transition(
    db: Session,
    source_id: str,
    worker_id: str,
    status: Stage,
    progress: Progress,
    extra_sql: str = "",
    params: dict[str, Any] | None = None,
) -> None:
    """Move to the next stage in the same transaction as the stage's writes."""
    result = db.execute(
        text(
            # attempts = 1: this run is the first attempt at the new stage.
            f"UPDATE {S}.sources SET status = :status, progress = CAST(:p AS jsonb), attempts = 1, "
            f"updated_at = now(), lease_until = now() + make_interval(secs => :lease){extra_sql} "
            f"WHERE id = :id AND lease_owner = :w AND deleted_at IS NULL"
        ),
        {
            "status": status,
            "p": json.dumps(progress.as_json()),
            "lease": LEASE_S,
            "id": source_id,
            "w": worker_id,
            **(params or {}),
        },
    )
    # An UPDATE returns a cursor result, which carries the row count.
    n = result.rowcount if isinstance(result, CursorResult) else 0
    if n == 0:
        raise LeaseLost(source_id)
    publish(db, progress.as_event(source_id, status))


def _load(db: Session, source_id: str) -> dict[str, Any]:
    row = db.execute(text(f"SELECT * FROM {S}.sources WHERE id = :id"), {"id": source_id}).mappings().first()
    if row is None or row["deleted_at"] is not None:
        raise LeaseLost(source_id)
    return dict(row)


# --- stage: queued ------------------------------------------------------------------


def stage_queued(row: dict[str, Any], worker_id: str) -> None:
    with sessions().begin() as db:
        latest = db.execute(
            text(f"SELECT coalesce(max(version), 0) FROM {S}.source_versions WHERE source_id = :id"),
            {"id": row["id"]},
        ).scalar_one()
        version = row["pending_version"] or max(int(latest), int(row["current_version"])) + 1
        _transition(
            db,
            row["id"],
            worker_id,
            "extracting",
            Progress("extracting", "Starting extraction"),
            ", pending_version = :v",
            {"v": version},
        )


# --- stage: extracting ----------------------------------------------------------------


def _extract_input(row: dict[str, Any]) -> ExtractInput:
    kind = row["kind"]
    if kind in ("text", "thread"):
        pending = row.get("pending_file") or {}
        if pending.get("origin") in ("edit", "restore") and row.get("pending_version"):
            # S5: an edit (or going back to an earlier text) waits in its own version folder until it is read.
            held = repo.version_dir(row["id"], int(row["pending_version"])) / EDIT_TEXT_NAME
            return ExtractInput(kind=kind, text=repo.read_markdown(held))
        return ExtractInput(kind=kind, text=repo.read_markdown(repo.input_path(row["id"])))
    if kind == "url":
        refetch = row["current_version"] > 0
        return ExtractInput(
            kind="url",
            url=row["uri"],
            etag=row["etag"] if refetch else None,
            last_modified=row["last_modified"] if refetch else None,
        )
    if kind == "file":
        pending = row.get("pending_file") or None
        if pending and row.get("pending_version"):
            # A replace: the file saved for the pending version, with the name and type it came with.
            path = repo.original_path(row["id"], int(row["pending_version"]))
            name, mime = pending.get("filename"), pending.get("mime")
        else:
            # A plain re-read (a retry, OCR): the current version's own original, not the oldest file.
            want = int(row["current_version"]) or int(row.get("pending_version") or 1)
            path = repo.original_path(row["id"], want)
            name, mime = row["uri"], row["mime"]
        if path is None:
            raise AncileError(
                "extract.original_missing",
                "The uploaded file is missing",
                "Upload the file again.",
                status=422,
                error_class="permanent",
            )
        return ExtractInput(kind="file", path=path, filename=name or path.name, mime=mime)
    raise AncileError(
        "extract.unsupported",
        "This kind of source cannot be read yet",
        "Add it as a file, URL or text.",
        status=422,
        error_class="permanent",
    )


def _sha256_file(path: Any) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _clear_suggestions(db: Session, source_id: str) -> None:
    """This source's open suggestions were about the content it is replacing."""
    db.execute(
        text(f"DELETE FROM {S}.source_relations WHERE a_id = :id AND status = 'suggested'"), {"id": source_id}
    )


def _record_duplicates(
    db: Session,
    row: dict[str, Any],
    digest: str,
    sig: list[int],
    near: float = dedupe.NEAR_DUPLICATE,
    replace: bool = False,
) -> None:
    _clear_suggestions(db, row["id"])
    pool_rows = db.execute(
        text(
            f"SELECT id, content_hash, minhash, uri, title, kind FROM {S}.sources "
            f"WHERE workspace_id = :ws AND id <> :id AND deleted_at IS NULL "
            f"AND content_hash IS NOT NULL AND minhash IS NOT NULL"
        ),
        {"ws": row["workspace_id"], "id": row["id"]},
    ).mappings()
    new = dedupe.Candidate(row["id"], digest, sig, row["uri"], None if row["title_auto"] else row["title"])
    pool = []
    same_uri: list[str] = []
    for p in pool_rows:
        if len(p["minhash"] or []) != len(sig):
            continue
        pool.append(dedupe.Candidate(p["id"], p["content_hash"], list(p["minhash"]), p["uri"], p["title"]))
        if (
            row["kind"] == "url"
            and p["kind"] == "url"
            and p["uri"] == row["uri"]
            and p["content_hash"] != digest
        ):
            same_uri.append(p["id"])
    matches = dedupe.find_matches(new, pool, near)
    if replace:  # a replaced file is not a newer version of some other source
        matches = [m for m in matches if m.kind != "new_version"]
        same_uri = []
    seen = {m.other_id for m in matches}
    for other in same_uri:  # same URL, different content: a newer version of that page
        if other not in seen:
            other_sig = next(c.sig for c in pool if c.id == other)
            matches.append(dedupe.Match(other, "new_version", dedupe.similarity(sig, other_sig)))
    for m in matches[:3]:
        db.execute(
            text(
                f"INSERT INTO {S}.source_relations (a_id, b_id, kind, score, status) "
                f"SELECT :a, :b, :kind, :score, 'suggested' WHERE NOT EXISTS ("
                f"  SELECT 1 FROM {S}.source_relations WHERE a_id = :b AND b_id = :a) "
                f"ON CONFLICT (a_id, b_id) DO UPDATE SET kind = EXCLUDED.kind, score = EXCLUDED.score "
                f"WHERE {S}.source_relations.status = 'suggested'"
            ),
            {"a": row["id"], "b": m.other_id, "kind": m.kind, "score": m.score},
        )


async def stage_extracting(row: dict[str, Any], report: Reporter) -> None:
    settings = get_settings()
    version = int(row["pending_version"])
    report("extracting", "Reading the source", force=True)

    def on_progress(done: int | None, total: int | None, message: str) -> None:
        report("extracting", message, done, total)

    # SR1: OCR when the setting is on or this source asked for it; only pages with no text are read.
    plan = None
    if row["kind"] == "file":
        ocr_settings = ocr_mod.load()
        if ocr_settings.enabled or row.get("ocr"):
            plan = ocr_mod.OcrPlan(ocr_settings.language, repo.source_dir(row["id"]) / "ocr")

    doc = await extract(
        _extract_input(row),
        allow_private=settings.allow_private_urls,
        max_fetch_bytes=settings.max_fetch_mb * 1024 * 1024,
        on_progress=on_progress,
        ocr=plan,
    )
    report.checkpoint()
    is_url = row["kind"] == "url"
    url_meta = ", fetched_at = now(), etag = :etag, last_modified = :lm, stale = false, stale_after = NULL"
    url_params = {"etag": doc.etag, "lm": doc.last_modified}

    pending_file = row.get("pending_file") or {}
    current = int(row["current_version"])
    # A replaced or restored file is the same only when its text is the same, byte for byte.
    is_replace = (
        row["kind"] == "file" and current > 0 and pending_file.get("origin") in ("replace", "restore")
    )
    same_text = False
    if is_replace and doc.markdown:
        try:
            same_text = repo.read_markdown(repo.markdown_path(row["id"], current)) == doc.markdown
        except OSError:
            same_text = False
    unchanged = (
        doc.not_modified
        or same_text
        or (
            not is_replace
            and current > 0
            and bool(doc.markdown)
            and dedupe.content_hash(doc.markdown) == row["content_hash"]
        )
    )
    if unchanged:
        if row["kind"] in ("file", "text") and row.get("pending_version") and pending_file:
            shutil.rmtree(repo.version_dir(row["id"], int(row["pending_version"])), ignore_errors=True)
        with sessions().begin() as db:
            db.execute(
                text(
                    f"DELETE FROM {S}.source_versions "
                    f"WHERE source_id = :id AND version = :v AND version <> :c"
                ),
                {"id": row["id"], "v": version, "c": current},
            )
            _transition(
                db,
                row["id"],
                report.worker_id,
                "ready",
                Progress("ready", f"No changes found. The text matches version {current}."),
                ", pending_version = NULL, pending_file = NULL, error = NULL"
                + (url_meta if is_url else ""),
                url_params if is_url else {},
            )
        return

    markdown = doc.markdown
    if not markdown.strip():
        raise AncileError(
            "extract.empty",
            "No text was found in this source",
            "Check the source has readable text. For scans, turn on OCR in Settings → Sources, "
            "or choose Read with OCR on this source.",
            status=422,
            error_class="permanent",
        )
    digest = dedupe.content_hash(markdown)
    sig = dedupe.signature(markdown)
    lang = language.detect(markdown)
    path = repo.markdown_path(row["id"], version)
    repo.write_atomic(path, markdown)
    pages = [p.as_dict() for p in doc.pages]

    # SR2: what this version was made from, and how its words differ from the one before it.
    is_file = row["kind"] == "file"
    file_path = repo.original_path(row["id"], version if pending_file else (current or version))
    origin = pending_file.get("origin") or (
        "refetch" if is_url and current > 0 else "paste" if row["kind"] in ("text", "thread") else "upload"
    )
    facts: dict[str, Any] = {
        "filename": (pending_file.get("filename") or row["uri"]) if is_file else None,
        "vmime": (pending_file.get("mime") or doc.mime or row["mime"]) if is_file else doc.mime,
        "fbytes": file_path.stat().st_size if is_file and file_path is not None else None,
        "sha": (pending_file.get("sha256") or _sha256_file(file_path))
        if is_file and file_path is not None
        else None,
        "origin": origin,
        "restored_from": pending_file.get("restored_from"),
        "body_bytes": len(markdown.encode("utf-8")),
        "added": None,
        "removed": None,
    }
    if current > 0:
        try:
            before = repo.read_markdown(repo.markdown_path(row["id"], current))
            change = await asyncio.to_thread(diff_mod.word_change, before, markdown)
        except OSError:
            change = None
        if change is not None:
            facts["added"], facts["removed"] = change

    with sessions().begin() as db:
        db.execute(
            text(
                f"INSERT INTO {S}.source_versions "
                f"(source_id, version, markdown_path, extractor, content_hash, pages, chars, filename, mime, "
                f"bytes, file_sha256, body_bytes, origin, restored_from, added_words, removed_words) "
                f"VALUES (:id, :v, :path, :engine, :hash, CAST(:pages AS jsonb), :chars, :filename, :vmime, "
                f":fbytes, :sha, :body_bytes, :origin, :restored_from, :added, :removed) "
                f"ON CONFLICT (source_id, version) DO UPDATE SET markdown_path = EXCLUDED.markdown_path, "
                f"extractor = EXCLUDED.extractor, content_hash = EXCLUDED.content_hash, "
                f"pages = EXCLUDED.pages, chars = EXCLUDED.chars, extracted_at = now(), "
                f"filename = EXCLUDED.filename, mime = EXCLUDED.mime, bytes = EXCLUDED.bytes, "
                f"file_sha256 = EXCLUDED.file_sha256, body_bytes = EXCLUDED.body_bytes, "
                f"origin = EXCLUDED.origin, restored_from = EXCLUDED.restored_from, "
                f"added_words = EXCLUDED.added_words, removed_words = EXCLUDED.removed_words, "
                f"purged_at = NULL"
            ),
            {
                "id": row["id"],
                "v": version,
                "path": str(path),
                "engine": doc.engine,
                "hash": digest,
                "pages": json.dumps(pages),
                "chars": len(markdown),
                **facts,
            },
        )
        title = (doc.title or "").strip()[:400]
        # The duplicate_sources automation. Off: no new suggestions, but the hash and
        # signature are still stored (refetch, stale checks and notebook merges compare
        # them, and detection sees this source again once it is switched back on).
        dup = automations.current().duplicate_sources
        if dup.enabled:
            _record_duplicates(
                db,
                row | {"title": title if (row["title_auto"] and title) else row["title"]},
                digest,
                sig,
                dup.near_threshold,
                replace=is_replace,
            )
        else:
            _clear_suggestions(db, row["id"])
        page_note = f" from {len(pages):,} pages" if pages else ""
        _transition(
            db,
            row["id"],
            report.worker_id,
            "enriching",
            Progress("enriching", f"Extracted {len(markdown):,} characters{page_note}"),
            ", content_hash = :hash, minhash = CAST(:sig AS jsonb), mime = coalesce(mime, :mime)"
            ", title = CASE WHEN title_auto AND :title <> '' THEN :title ELSE title END"
            ", language = CASE WHEN language_edited THEN language ELSE :lang END"
            + (url_meta if is_url else ""),
            {
                "hash": digest,
                "sig": json.dumps(sig),
                "mime": doc.mime,
                "title": title,
                "lang": lang,
                **url_params,
            },
        )


# --- stage: enriching ---------------------------------------------------------------


def _page_for(pages: list[dict[str, int]], pos: int) -> int | None:
    page = None
    for p in pages:
        if p["char_start"] <= pos:
            page = p["page"]
        else:
            break
    return page


def chunk_config() -> ChunkConfig:
    s = get_settings()
    return ChunkConfig(
        max_tokens=s.chunk_tokens,
        overlap_tokens=s.chunk_overlap,
        parent_max_tokens=max(2048, s.chunk_tokens * 4),
    )


def stage_enriching(row: dict[str, Any], report: Reporter) -> None:
    version = int(row["pending_version"])
    with sessions().begin() as db:
        ver = (
            db.execute(
                text(
                    f"SELECT markdown_path, pages FROM {S}.source_versions "
                    f"WHERE source_id = :id AND version = :v"
                ),
                {"id": row["id"], "v": version},
            )
            .mappings()
            .first()
        )
    if ver is None:  # extraction never finished for this version: start it again
        with sessions().begin() as db:
            _transition(db, row["id"], report.worker_id, "extracting", Progress("extracting", "Re-reading"))
        return
    markdown = repo.read_markdown(repo.markdown_path(row["id"], version))
    pages: list[dict[str, int]] = list(ver["pages"] or [])
    report("enriching", "Cutting passages", force=True)
    result = chunk_markdown(markdown, chunk_config())
    n_children = len(result.children)
    report("enriching", f"Cutting {passages(n_children)}", 0, n_children)

    title = row["title"]
    prefix = f"{row['id']}:{version}:"
    parent_ids = {p.ordinal: f"{prefix}{p.ordinal}" for p in result.parents}
    contextual = get_settings().contextual_chunks

    def chunk_row(c: Any, parent_id: str | None) -> dict[str, Any]:
        return {
            "id": f"{prefix}{c.ordinal}",
            "source_id": row["id"],
            "version": version,
            "ordinal": c.ordinal,
            "parent_id": parent_id,
            "text": c.text,
            "blurb": blurb_for(title, c.heading_path) if contextual else None,
            "heading_path": c.heading_path,
            "page": _page_for(pages, c.char_start),
            "char_start": c.char_start,
            "char_end": c.char_end,
            "tokens": c.tokens,
        }

    parents = [chunk_row(p, None) for p in result.parents]
    children = [
        chunk_row(c, parent_ids[c.parent_ordinal] if c.parent_ordinal is not None else None)
        for c in result.children
    ]

    summary = extractive_summary(markdown)
    counts = tags.terms(markdown, title)
    insert = text(
        f"INSERT INTO {S}.chunks (id, source_id, version, ordinal, parent_id, text, context_blurb, "
        f"heading_path, page, char_start, char_end, tokens) VALUES (:id, :source_id, :version, :ordinal, "
        f":parent_id, :text, :blurb, :heading_path, :page, :char_start, :char_end, :tokens)"
    )
    with sessions().begin() as db:
        # Idempotent: this version's chunks (and their embeddings) are replaced wholesale.
        # Children cascade from their parents; embeddings cascade from chunks.
        db.execute(
            text(f"DELETE FROM {S}.chunks WHERE source_id = :id AND version = :v"),
            {"id": row["id"], "v": version},
        )
        if parents:
            db.execute(insert, parents)
        if children:
            db.execute(insert, children)

        db.execute(
            text(f"DELETE FROM {S}.insights WHERE source_id = :id AND transformation_id = :t"),
            {"id": row["id"], "t": SUMMARY_TRANSFORMATION},
        )
        if summary:
            db.execute(
                text(
                    f"INSERT INTO {S}.insights (id, source_id, transformation_id, content_md, model_id) "
                    f"VALUES (:iid, :id, :t, :c, :m)"
                ),
                {
                    "iid": f"ins_{row['id']}_summary",
                    "id": row["id"],
                    "t": SUMMARY_TRANSFORMATION,
                    "c": summary,
                    "m": SUMMARY_MODEL,
                },
            )

        topics = dict(row.get("topics") or {})
        # Top terms are kept whatever the switch: they are the other sources' document frequencies.
        top = tags.top_terms(counts)
        # Machine-managed tags: never set by a person, or a person cleared them.
        auto = topics.get("tags_auto", True) or not row.get("tags")
        new_tags = list(row.get("tags") or [])
        tagging = automations.current().auto_tag_sources
        # The auto_tag_sources automation. Off: nothing is added or replaced, so a
        # source keeps the tags it has (a person's, or ones picked before).
        if auto and tagging.enabled:
            df, n_docs = _doc_freq(db, row)
            new_tags = tags.pick_tags(counts, df, n_docs, k=tagging.max_tags)
        topics.update({"terms": top, "tags_auto": auto})

        _transition(
            db,
            row["id"],
            report.worker_id,
            "embedding",
            Progress("embedding", f"Embedding {passages(n_children)}", 0, n_children),
            ", tags = :tags, topics = CAST(:topics AS jsonb)",
            {"tags": new_tags, "topics": json.dumps(topics)},
        )


def _doc_freq(db: Session, row: dict[str, Any]) -> tuple[dict[str, int], int]:
    """Per term, how many other sources in the workspace have it among their top terms; and n_docs."""
    others = (
        db.execute(
            text(
                f"SELECT topics->'terms' AS terms FROM {S}.sources "
                f"WHERE workspace_id = :ws AND id <> :id "
                f"AND deleted_at IS NULL AND topics ? 'terms'"
            ),
            {"ws": row["workspace_id"], "id": row["id"]},
        )
        .scalars()
        .all()
    )
    df: dict[str, int] = {}
    for t in others:
        for term in t or {}:
            df[term] = df.get(term, 0) + 1
    return df, len(others) + 1


# --- stage: embedding ---------------------------------------------------------------

_indexed: set[str] = set()
_index_lock = threading.Lock()


def ensure_vector_index(model_key: str, dim: int) -> None:
    """CREATE INDEX CONCURRENTLY cannot run in a transaction: autocommit, once per model."""
    if model_key in _indexed:
        return
    vec_cast(dim)  # embed.dimension_unsupported (above 4,000), before anything is written
    with _index_lock:
        if model_key in _indexed:
            return
        from ..db import get_engine

        try:
            eng = get_engine(get_settings().sqlalchemy_url)
            with eng.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text("SET lock_timeout = '10s'"))
                conn.execute(text(hnsw_index_sql(model_key, dim)))
            _indexed.add(model_key)
        except Exception as exc:  # search still works without it, only slower
            log.warning("vector index not created", model=model_key, error=type(exc).__name__)


def forget_gateway_indexes() -> None:
    """
    Drop every gateway model's HNSW index and forget that they were made (throwaway databases only).
    An index outlives the rows it covers; a model that comes back with another size, which tests do
    all the time, would otherwise meet its old index and refuse the new vectors.
    """
    from ..db import SCHEMA, get_engine

    with _index_lock:
        _indexed.clear()
        eng = get_engine(get_settings().sqlalchemy_url)
        with eng.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
            names = [
                r[0]
                for r in conn.execute(
                    text("SELECT indexname FROM pg_indexes WHERE schemaname = :s AND indexname LIKE :p"),
                    {"s": SCHEMA, "p": r"chunk\_emb\_hnsw\_gw\_%"},
                )
            ]
            for name in names:
                conn.execute(text(f"DROP INDEX IF EXISTS {SCHEMA}.{name}"))


def drop_vector_index(model_key: str) -> None:
    """Drop a model's HNSW index once its vectors are gone (autocommit, like creation)."""
    from ..db import get_engine

    with _index_lock:
        _indexed.discard(model_key)
        try:
            eng = get_engine(get_settings().sqlalchemy_url)
            with eng.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text("SET lock_timeout = '10s'"))
                conn.execute(text(drop_index_sql(model_key)))
        except Exception as exc:  # an index left behind costs disk, nothing else
            log.warning("vector index not dropped", model=model_key, error=type(exc).__name__)


def _finish(db: Session, row: dict[str, Any], worker_id: str, version: int, message: str) -> None:
    held = repo.version_dir(row["id"], version) / EDIT_TEXT_NAME
    origin = (row.get("pending_file") or {}).get("origin")
    if row["kind"] == "text" and origin in ("edit", "restore") and held.exists():
        # The edited text is now the one a re-read starts from; the held copy is no longer needed.
        repo.write_atomic(repo.input_path(row["id"]), repo.read_markdown(held))
        shutil.rmtree(repo.version_dir(row["id"], version), ignore_errors=True)
    db.execute(
        text(f"DELETE FROM {S}.chunks WHERE source_id = :id AND version <> :v"),
        {"id": row["id"], "v": version},
    )
    extra = ", current_version = :v, pending_version = NULL, pending_file = NULL, error = NULL"
    params: dict[str, Any] = {"v": version}
    ver = (
        db.execute(
            text(
                f"SELECT filename, mime, bytes, added_words, removed_words FROM {S}.source_versions "
                f"WHERE source_id = :id AND version = :v"
            ),
            {"id": row["id"], "v": version},
        )
        .mappings()
        .first()
    )
    if ver is not None and row["kind"] == "file" and ver["filename"]:
        # A replaced file can be another name and type; the source follows its current version.
        extra += ", uri = :uri, mime = coalesce(:vmime, mime), bytes = coalesce(:vbytes, bytes)"
        params |= {"uri": ver["filename"], "vmime": ver["mime"], "vbytes": ver["bytes"]}
    _transition(db, row["id"], worker_id, "ready", Progress("ready", message), extra, params)
    previous = int(row["current_version"] or 0)
    if previous > 0 and previous != version:
        publish(
            db,
            {
                "type": "source.version.replaced",
                "source_id": row["id"],
                "from_version": previous,
                "to_version": version,
                "added_words": ver["added_words"] if ver is not None else None,
                "removed_words": ver["removed_words"] if ver is not None else None,
            },
        )


def stage_embedding(row: dict[str, Any], report: Reporter) -> None:
    version = int(row["pending_version"])
    with sessions().begin() as db:
        total = db.execute(
            text(
                f"SELECT count(*) FROM {S}.chunks "
                f"WHERE source_id = :id AND version = :v AND parent_id IS NOT NULL"
            ),
            {"id": row["id"], "v": version},
        ).scalar_one()
    if total == 0:
        with sessions().begin() as db:
            _finish(db, row, report.worker_id, version, "Ready")
        return
    try:
        primary = embed_mod.get_embedder(download=True)
        embedders, ctx = _plan(row["id"], primary)
    except AncileError as exc:
        # Keyword search still works: finish as ready, say what is missing, and let the backfill fill it.
        log.warning("embedding skipped", source_id=row["id"], code=exc.code)
        with sessions().begin() as db:
            _finish(db, row, report.worker_id, version, KEYWORD_ONLY.format(model=_primary_name()))
        return
    batch_size = get_settings().embed_batch
    report("embedding", f"Embedding {passages(total)}", 0, total, force=True)
    failed: embed_mod.Embedder | None = None
    for i, current in enumerate(embedders):
        try:
            _embed_version(row["id"], version, current, batch_size, report if i == 0 else None, total, ctx)
        except KeptLocal:
            # Core: a notebook of this source stays on this computer. The local model takes over.
            homes.mark_kept_local(row["id"])
            if i == 0 and homes.split_for(primary.model_key):
                try:
                    local = embed_mod.get_local_embedder(download=True)
                    if local.model_key != current.model_key:
                        _embed_version(row["id"], version, local, batch_size, report, total, ctx)
                except AncileError as exc:
                    log.warning("embedding skipped", source_id=row["id"], code=exc.code)
                    failed = failed or current
        except AncileError as exc:
            # Batches already committed stay; the backfill carries on from there.
            log.warning("embedding stopped", source_id=row["id"], model=current.model_key, code=exc.code)
            failed = failed or current
    message = (
        KEYWORD_ONLY.format(model=embed_mod.display_name(failed))
        if failed is not None
        else f"Ready · {passages(total)}"
    )
    with sessions().begin() as db:
        _finish(db, row, report.worker_id, version, message)


KEYWORD_ONLY = "Ready for keyword search. Meaning search resumes when {model} answers."


def _primary_name() -> str:
    """The configured model's name, without loading it (for "resumes when ... answers")."""
    return embed_mod.configured_name()


def _plan(
    source_id: str, primary: embed_mod.Embedder
) -> tuple[list[embed_mod.Embedder], embed_mod.EmbedContext]:
    """
    The embedders this source's passages get, and what Core is told about them. A source that stays
    on this computer (or is linked to nothing) only ever meets the local companion. Anything else gets
    the primary model and, while a re-embed is moving search, the model search still reads, so the
    source is found before and after the swap.
    """
    from . import reembed

    with sessions().begin() as db:
        kept_local, notebooks = homes.source_state(db, source_id)
    ctx = embed_mod.EmbedContext(source_id=source_id, notebook_ids=notebooks, priority="foreground")
    if homes.split_for(primary.model_key):
        if not kept_local and not notebooks:
            homes.mark_kept_local(source_id)
            kept_local = True
        if kept_local:
            return [embed_mod.get_local_embedder(download=True)], ctx
    return [primary, *reembed.extra_ingest_embedders(primary)], ctx


UPSERT_VECTOR = (
    f"INSERT INTO {S}.chunk_embeddings (chunk_id, model_key, embedding, context_rev) "
    f"VALUES (:cid, :mk, CAST(:vec AS vector), :rev) "
    f"ON CONFLICT (chunk_id, model_key) DO UPDATE SET embedding = EXCLUDED.embedding, "
    f"context_rev = EXCLUDED.context_rev WHERE {S}.chunk_embeddings.context_rev <= EXCLUDED.context_rev"
)


def write_vectors(db: Session, model_key: str, rows: list[tuple[str, int, list[float]]]) -> None:
    """Add vectors and overwrite stale ones in place, never an old one over a new. rows: (id, rev, vector)."""
    db.execute(
        text(UPSERT_VECTOR),
        [{"cid": cid, "mk": model_key, "vec": vec_literal(vec), "rev": rev} for cid, rev, vec in rows],
    )


def _embed_version(
    source_id: str,
    version: int,
    embedder: embed_mod.Embedder,
    batch_size: int,
    report: Reporter | None,
    total: int,
    ctx: embed_mod.EmbedContext | None = None,
) -> None:
    """Embed every child passage of this version that has no vector from this model yet."""
    while True:
        with sessions().begin() as db:
            todo = db.execute(
                text(
                    f"SELECT c.id, c.context_blurb, c.text, c.context_rev FROM {S}.chunks c "
                    f"WHERE c.source_id = :id "
                    f"AND c.version = :v AND c.parent_id IS NOT NULL AND NOT EXISTS ("
                    f"  SELECT 1 FROM {S}.chunk_embeddings e WHERE e.chunk_id = c.id AND e.model_key = :mk) "
                    f"ORDER BY c.ordinal LIMIT :n"
                ),
                {"id": source_id, "v": version, "mk": embedder.model_key, "n": batch_size},
            ).all()
        if not todo:
            return
        vectors = embed_mod.embed_documents(embedder, [embedding_text(b, t) for _, b, t, _ in todo], ctx)
        ensure_vector_index(embedder.model_key, len(vectors[0]))
        with sessions().begin() as db:
            write_vectors(
                db,
                embedder.model_key,
                [(cid, int(rev), vec) for (cid, _, _, rev), vec in zip(todo, vectors, strict=True)],
            )
            done = db.execute(
                text(
                    f"SELECT count(*) FROM {S}.chunk_embeddings e JOIN {S}.chunks c ON c.id = e.chunk_id "
                    f"WHERE c.source_id = :id AND c.version = :v AND e.model_key = :mk"
                ),
                {"id": source_id, "v": version, "mk": embedder.model_key},
            ).scalar_one()
        if report is not None:
            pct = round(100 * done / total)
            report("embedding", f"Embedding {passages(total)} · {pct}%", int(done), int(total))


def vec_literal(vec: list[float]) -> str:
    return "[" + ",".join(f"{x:.7g}" for x in vec) + "]"


# --- driver -------------------------------------------------------------------------


async def run_source(source_id: str, worker_id: str, stop: threading.Event | None = None) -> str:
    """
    Drive one claimed source through its remaining stages. Returns the final
    status. Raises AncileError for a stage failure (the worker records it),
    WorkerStopping at a checkpoint during shutdown, LeaseLost if the source
    went away.
    """
    report = Reporter(source_id, worker_id, stop)
    while True:
        report.checkpoint()
        with sessions().begin() as db:
            row = _load(db, source_id)
        status = row["status"]
        log.info("stage", source_id=source_id, stage=status, version=row["pending_version"])
        if status == "queued":
            stage_queued(row, worker_id)
        elif status == "extracting":
            await stage_extracting(row, report)
        elif status == "enriching":
            stage_enriching(row, report)
        elif status == "embedding":
            stage_embedding(row, report)
        else:
            return str(status)
