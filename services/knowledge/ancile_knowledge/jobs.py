"""
------------------------------------------------------------------
 Title    |  Background jobs: the in-process ingestion worker
 Ref      |  DESIGN.md §7.6 · ROADMAP.md Phase 3
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Durable, retryable ingestion on Postgres with no extra
          |  process (the product is a desktop app) and no Redis: the
          |  sources table is the queue (DESIGN.md D2).
 How      |  A DB-claim loop, not Procrastinate. One worker thread
          |  with its own event loop, started and stopped by the
          |  FastAPI lifespan, so CPU-heavy stages (PDF text, chunking,
          |  ONNX embedding) never block the API's loop.
          |    claim   UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP
          |            LOCKED) sets a lease (lease_owner, lease_until)
          |            and counts the attempt
          |    run     ingest.pipeline.run_source; every progress
          |            report renews the lease
          |    fail    an AncileError marks the source failed with its
          |            code, title and hint; a crash is retried once,
          |            then fails (a stage that dies twice is failed)
          |    resume  at startup, leases left by a previous process
          |            are released, so stuck sources continue at the
          |            stage they reached; elsewhere an expired lease
          |            is simply claimable again
          |  The same loop runs maintenance: the stale-URL sweep every
          |  KNOWLEDGE_STALE_CHECK_HOURS while the stale_sources
          |  automation is on (automations.py), removal of embedding
          |  models nothing uses any more, and a background
          |  re-embed when the embedding model changes
          |  (ingest/reembed.py: a check every minute, one batch
          |  whenever no source waits; the same step fills vectors a
          |  source is still missing). Last in the loop, so it starves
          |  nothing, comes the chunk context job: one batch of
          |  model-written passage lines when the computer is quiet
          |  (ingest/context.py, the chunk_context automation).
 Note     |  Why not Procrastinate: its worker needs psycopg's async
          |  connection, which cannot run on Windows' default Proactor
          |  event loop (uvicorn's choice there), and this queue needs
          |  per-source stage checkpoints anyway. Releasing all leases
          |  at startup assumes one Knowledge process per database,
          |  which holds for the desktop app.
          |  TODO(phase-5): heartbeat-based recovery for several
          |  Knowledge replicas; concurrency > 1; dead letters in Health.
------------------------------------------------------------------
"""

from __future__ import annotations

import asyncio
import json
import secrets
import threading
import time
from typing import Any

import structlog
from sqlalchemy import text

from . import automations
from .db import sessions
from .errors import AncileError
from .ingest import context, pipeline, reembed
from .obs import SERVICE, get_logger, new_span_id, new_trace_id
from .settings import get_settings

log = get_logger("jobs")

S = "knowledge"
QUEUES = ("ingest", "embed", "maintenance")  # kept for callers of the old module
# Nothing is waiting: the longest the worker sleeps. Every route that queues a source wakes it at once
# (wake_worker), so this only bounds how late a check it owes itself (a retry, a re-embed, a probe) can be.
IDLE_MAX_S = 30.0
# The least it sleeps between two passes, so a lease that has just lapsed cannot spin the loop.
IDLE_MIN_S = 1.0
RETRY_BACKOFF_S = 15
REEMBED_CHECK_S = 60


_CLAIMABLE = (
    f"FROM {S}.sources WHERE deleted_at IS NULL "
    f"AND status IN ('queued','extracting','enriching','embedding') "
    f"AND (lease_until IS NULL OR lease_until < now())"
)


def claim(worker_id: str) -> dict[str, Any] | None:
    # Look first, with a read: an UPDATE that finds no row is still a write statement to the database,
    # and an idle worker used to send one every two seconds (EF1: no writes at rest).
    with sessions().begin() as db:
        if db.execute(text(f"SELECT 1 {_CLAIMABLE} LIMIT 1")).first() is None:
            return None
    with sessions().begin() as db:
        row = (
            db.execute(
                text(
                    f"UPDATE {S}.sources s SET lease_owner = :w, "
                    f"lease_until = now() + make_interval(secs => :lease), attempts = s.attempts + 1 "
                    f"WHERE s.id = (SELECT id FROM {S}.sources WHERE deleted_at IS NULL "
                    f"  AND status IN ('queued','extracting','enriching','embedding') "
                    f"  AND (lease_until IS NULL OR lease_until < now()) "
                    f"  ORDER BY created_at, id LIMIT 1 FOR UPDATE SKIP LOCKED) "
                    f"RETURNING s.id, s.status, s.attempts"
                ),
                {"w": worker_id, "lease": pipeline.LEASE_S},
            )
            .mappings()
            .first()
        )
    return dict(row) if row else None


def next_lease_due_s() -> float | None:
    """Seconds until a source that is waiting out a lease (a retry) can be claimed; None when none is."""
    with sessions().begin() as db:
        due = db.execute(
            text(
                f"SELECT extract(epoch FROM min(lease_until) - now()) FROM {S}.sources "
                f"WHERE deleted_at IS NULL AND status IN ('queued','extracting','enriching','embedding') "
                f"AND lease_until >= now()"
            )
        ).scalar_one()
    return None if due is None else max(0.0, float(due))


def release(source_id: str, worker_id: str, delay_s: float = 0) -> None:
    with sessions().begin() as db:
        db.execute(
            text(
                f"UPDATE {S}.sources SET lease_owner = NULL, "
                f"lease_until = CASE WHEN :d > 0 THEN now() + make_interval(secs => :d) ELSE NULL END "
                f"WHERE id = :id AND lease_owner = :w"
            ),
            {"id": source_id, "w": worker_id, "d": delay_s},
        )


def mark_failed(source_id: str, worker_id: str | None, err: AncileError, stage: str) -> None:
    hint = pipeline.FAILURE_HINTS.get(err.code, err.hint)
    stored = {"code": err.code, "title": err.title, "hint": hint, "stage": stage, "detail": err.detail}
    with sessions().begin() as db:
        # SR2: a replace or fetch that fails on a source that already has a version leaves the source
        # ready on that version; the pending file is kept so Try again reads the same file.
        row = db.execute(
            text(
                f"UPDATE {S}.sources SET "
                f"status = CASE WHEN current_version > 0 AND pending_version IS NOT NULL "
                f"THEN 'ready' ELSE 'failed' END, "
                f"attempts = CASE WHEN current_version > 0 AND pending_version IS NOT NULL THEN 0 "
                f"ELSE attempts END, "
                f"error = CAST(:e AS jsonb), progress = '{{}}', "
                f"lease_owner = NULL, lease_until = NULL, updated_at = now() "
                f"WHERE id = :id AND (CAST(:w AS text) IS NULL OR lease_owner = :w) AND deleted_at IS NULL "
                f"RETURNING status"
            ),
            {"id": source_id, "w": worker_id, "e": json.dumps(stored)},
        ).first()
        if row is not None:
            status = str(row[0])
            shown: pipeline.Stage = "ready" if status == "ready" else "failed"
            pipeline.publish(db, pipeline.Progress(shown, err.title).as_event(source_id, status))
    log.warning("source failed", source_id=source_id, stage=stage, code=err.code)


def crashed(detail: str) -> AncileError:
    return AncileError(
        "ingest.crashed",
        "Ingestion stopped unexpectedly",
        "Retry. If it stops again, open Settings → Health → Logs and filter by this source.",
        status=500,
        error_class="bug",
        detail=detail,
    )


def recover_leases() -> int:
    """Release leases from a previous process so its sources resume now."""
    with sessions().begin() as db:
        return int(
            db.execute(
                text(
                    f"UPDATE {S}.sources SET lease_owner = NULL, lease_until = NULL "
                    f"WHERE lease_owner IS NOT NULL AND deleted_at IS NULL"
                )
            ).rowcount
        )


async def process(claimed: dict[str, Any], worker_id: str, stop: threading.Event | None = None) -> str | None:
    """Run one claimed source; record failures. Returns the final status, if known."""
    source_id = claimed["id"]
    # One trace per ingestion run, so its log lines can be followed together.
    structlog.contextvars.bind_contextvars(
        trace_id=new_trace_id(), span_id=new_span_id(), source_id=source_id
    )
    try:
        return await _process(claimed, worker_id, stop)
    finally:
        structlog.contextvars.unbind_contextvars("trace_id", "span_id", "source_id")


async def _process(claimed: dict[str, Any], worker_id: str, stop: threading.Event | None) -> str | None:
    source_id, stage = claimed["id"], claimed["status"]
    if claimed["attempts"] > pipeline.MAX_ATTEMPTS:
        mark_failed(
            source_id, worker_id, crashed(f"stage {stage} stopped {pipeline.MAX_ATTEMPTS} times"), stage
        )
        return "failed"
    try:
        status = await pipeline.run_source(source_id, worker_id, stop)
        release(source_id, worker_id)
        return status
    except pipeline.WorkerStopping:
        release(source_id, worker_id)
        return None
    except pipeline.LeaseLost:
        return None
    except AncileError as err:
        current, attempts = _status(source_id, stage)
        if err.retryable and attempts < pipeline.MAX_ATTEMPTS:
            log.info("stage will retry", source_id=source_id, stage=current, code=err.code)
            release(source_id, worker_id, RETRY_BACKOFF_S)
            return None
        mark_failed(source_id, worker_id, err, current)
        return "failed"
    except Exception as exc:
        current, attempts = _status(source_id, stage)
        log.exception("stage crashed", source_id=source_id, stage=current)
        if attempts < pipeline.MAX_ATTEMPTS:
            release(source_id, worker_id, RETRY_BACKOFF_S)
            return None
        mark_failed(source_id, worker_id, crashed(type(exc).__name__), current)
        return "failed"


def _status(source_id: str, fallback: str) -> tuple[str, int]:
    """The stage the source reached and how many attempts that stage has had."""
    with sessions().begin() as db:
        row = db.execute(
            text(f"SELECT status, attempts FROM {S}.sources WHERE id = :id"), {"id": source_id}
        ).first()
    return (str(row[0]), int(row[1])) if row else (fallback, pipeline.MAX_ATTEMPTS)


async def drain(worker_id: str | None = None, *, limit: int = 1000) -> int:
    """Process claimable sources until none is left (tests, evals, CLI)."""
    worker_id = worker_id or f"drain-{secrets.token_hex(4)}"
    n = 0
    while n < limit:
        claimed = claim(worker_id)
        if claimed is None:
            break
        await process(claimed, worker_id)
        n += 1
    return n


class Worker:
    """The in-process worker thread. start() and stop() come from the lifespan."""

    def __init__(self) -> None:
        self.id = f"kn-{secrets.token_hex(6)}"
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._thread: threading.Thread | None = None
        self._next_maintenance = time.monotonic() + 60
        # At start, then every minute: has the configured embedding model changed?
        self._next_reembed_check = 0.0
        self.running = False

    def start(self) -> None:
        if self._thread is not None:
            return
        self._thread = threading.Thread(target=self._run, name="knowledge-worker", daemon=True)
        self._thread.start()

    def wake(self) -> None:
        self._wake.set()

    def stop(self, timeout_s: float = 10) -> None:
        self._stop.set()
        self._wake.set()
        if self._thread is not None:
            self._thread.join(timeout_s)
            self._thread = None

    def _run(self) -> None:
        # A new thread starts with empty context: bind what every log line carries.
        structlog.contextvars.bind_contextvars(service=SERVICE)
        asyncio.run(self._main())

    async def _main(self) -> None:
        self.running = True
        recovered = False
        while not self._stop.is_set():
            try:
                if not recovered:
                    n = recover_leases()
                    recovered = True
                    if n:
                        log.info("resuming sources", count=n)
                claimed = claim(self.id)
                if claimed is not None:
                    await process(claimed, self.id, self._stop)
                    context.nudge()  # new passages may be waiting for their context line
                    continue
                if time.monotonic() >= self._next_reembed_check:
                    self._next_reembed_check = time.monotonic() + REEMBED_CHECK_S
                    await asyncio.to_thread(reembed.check)
                # Sources first; a re-embed takes one batch at a time between them.
                if await asyncio.to_thread(reembed.step):
                    continue
                if time.monotonic() >= self._next_maintenance:
                    await self._maintenance()
                # A quiet moment: one batch of passage context. Last, so it starves nothing.
                if await asyncio.to_thread(context.step):
                    continue
            except Exception:
                # The database may be down; keep the worker alive and try again.
                log.exception("worker loop error")
                self._wake.wait(5)
                self._wake.clear()
                continue
            self._wake.wait(self._safe_idle_wait())
            self._wake.clear()
        self.running = False

    def idle_wait_s(self) -> float:
        """
        How long to sleep with nothing to do: until the soonest of a source's retry wait, the next check
        for a changed embedding model, the next maintenance and the chunk context probe, at most
        IDLE_MAX_S. A source queued by a route ends the sleep at once (wake()), so none of this is a poll.
        """
        now = time.monotonic()
        due = [IDLE_MAX_S, self._next_reembed_check - now, self._next_maintenance - now]
        context_due = context.due_in_s()
        if context_due is not None:
            due.append(context_due)
        lease_due = next_lease_due_s()
        if lease_due is not None:
            due.append(lease_due + 0.5)
        return max(IDLE_MIN_S, min(due))

    def _safe_idle_wait(self) -> float:
        try:
            return self.idle_wait_s()
        except Exception:
            # The database may be down: look again soon, as the loop's error path does.
            return 5.0

    async def _maintenance(self) -> None:
        from .sources import stale

        self._next_maintenance = time.monotonic() + get_settings().stale_check_hours * 3600
        try:
            pruned = await asyncio.to_thread(reembed.prune_orphans)
            if pruned:
                log.info("unused embedding models removed", count=pruned)
        except Exception:
            log.exception("embedding prune failed")
        try:
            # Read when the sweep is due, so switching it on or off applies from the next one.
            if not automations.current().stale_sources.enabled:
                log.info("stale sweep skipped: the stale_sources automation is off")
                return
            result = await stale.sweep()
            log.info("stale sweep", **result)
        except Exception:
            log.exception("stale sweep failed")


_worker: Worker | None = None


def get_worker() -> Worker | None:
    return _worker


def start_worker() -> Worker:
    global _worker
    if _worker is None:
        _worker = Worker()
        _worker.start()
    return _worker


def stop_worker() -> None:
    global _worker
    if _worker is not None:
        _worker.stop()
        _worker = None


def wake_worker() -> None:
    if _worker is not None:
        _worker.wake()
