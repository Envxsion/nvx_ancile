"""
------------------------------------------------------------------
 Title    |  Re-embedding in the background when the model changes
 Ref      |  alembic 0004_embed_index, 0008_embeddings · docs/configuration.md
          |  (Changing the embedding model) · spec SR4 (D2, D4, D5)
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Change the embedding model without a gap in search: the
          |  old model's vectors keep answering until every current
          |  passage has a vector from the new one, then search swaps
          |  to it in one step. The same loop fills vectors that are
          |  missing or out of date for the model search reads.
 How      |  knowledge.embed_index holds the active model (what search
          |  reads) and, during a re-embed, the target (the configured
          |  model). The worker calls
          |    check()  at start, every minute, and when Core pushes a
          |             new configuration: an active model is adopted
          |             on first run (the one with most vectors, else
          |             the configured one); a configured model that
          |             differs starts a re-embed; a paused one whose
          |             retry time has passed carries on
          |    step()   when no source is waiting: one batch of one
          |             source's passages without a current target
          |             vector is embedded and written (new ones
          |             inserted, stale ones overwritten in place,
          |             never deleted first); when none is left the
          |             active model becomes the target, the old
          |             vectors and their index are removed (except the
          |             local companion's)
          |  Status: idle · running · paused (a model it needs is not
          |  answering, or the licence lapsed: retry_at, reason; it
          |  carries on by itself) · failed (needs a person: the model
          |  is not in Ollama, the vectors are too large). cancel()
          |  returns to idle and keeps the vectors made so far for 14
          |  days (prune_orphans), so choosing the model again, or
          |  resume(), carries on from them. Progress (done of total) is
          |  recounted from the database after every batch, so a restart
          |  resumes where it stopped, and published as embed.progress
          |  (at most four a second) with embed.reindex.started.
          |  Backfill: when idle, step() also finds passages with no
          |  current vector under their home key (a source that
          |  finished while the embedder was down; a passage whose
          |  context line changed) and embeds them the same way; and it
          |  asks Core again about sources it last kept local.
          |  Home keys: with a primary model that leaves this computer,
          |  a source kept local lives under the local companion
          |  (ingest/homes.py). Without one, a single index.
          |  New sources ingested meanwhile are embedded with both
          |  models (pipeline.stage_embedding), so they are found
          |  before and after the swap.
 Note     |  Search embeds the query with the active model, loaded
          |  from the local cache or rebuilt from embed_models
          |  (embed.embedder_for_key). If it cannot be loaded, search
          |  degrades to text, as without any embedder. A refresh is
          |  not a re-embed: it keeps no state in embed_index beyond
          |  the in-memory timers below, so a restart simply looks
          |  again.
------------------------------------------------------------------
"""

from __future__ import annotations

import json
import threading
import time
from datetime import datetime
from typing import Any

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..core_client import BackgroundBusy, KeptLocal
from ..db import sessions
from ..errors import AncileError
from ..obs import get_logger
from ..settings import get_settings
from . import embed as embed_mod
from . import homes

log = get_logger("reembed")

S = "knowledge"
ACTIVE_TTL_S = 5.0
PAUSE_S = 60  # a paused job looks again after this
PRO_PAUSE_S = 300  # a lapsed licence is not fixed in a minute
KEEP_CANCELLED_DAYS = 14
BACKFILL_PROBE_S = 30.0  # how often an idle service looks for passages without a vector
RECHECK_PER_TICK = 3  # sources asked about again per backfill tick
EVENT_MIN_INTERVAL_S = 0.25  # embed.progress: at most four a second
CONTEXT_LINE_TOKENS = 40  # the title line and the model's sentences, about, on every passage

# Current passages: the ready version of a live source, children only (parents are never embedded).
_CURRENT = (
    f"FROM {S}.chunks c JOIN {S}.sources s ON s.id = c.source_id "
    f"WHERE s.deleted_at IS NULL AND c.version = s.current_version AND c.parent_id IS NOT NULL"
)

_cache_lock = threading.Lock()
_active: tuple[float, str | None] | None = None

_wait_lock = threading.Lock()
_busy_until = 0.0  # monotonic: Core said the computer is busy (re-embed)
_backfill_until = 0.0  # monotonic: the backfill looks again after this
_backfilling = False
_last_event = 0.0


def _forget_active() -> None:
    global _active
    with _cache_lock:
        _active = None


def _reset_waits() -> None:
    """A check asks everything afresh: no waiting, no remembered verdicts."""
    global _busy_until, _backfill_until
    with _wait_lock:
        _busy_until = 0.0
        _backfill_until = 0.0
    homes.forget_verdicts()


def active_model_key() -> str | None:
    """The model whose vectors search reads; cached for a few seconds."""
    global _active
    now = time.monotonic()
    with _cache_lock:
        if _active is not None and now - _active[0] < ACTIVE_TTL_S:
            return _active[1]
    with sessions().begin() as db:
        raw = db.execute(text(f"SELECT active_model_key FROM {S}.embed_index WHERE id = 1")).scalar()
    key = str(raw) if raw is not None else None
    with _cache_lock:
        _active = (now, key)
    return key


def search_embedder(local_only: bool = False) -> embed_mod.Embedder | None:
    """
    The embedder for queries: the active model's, else (nothing adopted yet) the configured one.
    A reader that must stay on this computer gets a local model: the active one if it is local,
    else the local companion.
    """
    key = active_model_key()
    if local_only:
        if key is not None and embed_mod.is_local_key(key):
            return embed_mod.embedder_for_key(key)
        return embed_mod.try_get_local_embedder(download=False)
    if key is None:
        return embed_mod.try_get_embedder(download=False)
    return embed_mod.embedder_for_key(key)


def search_local_embedder() -> embed_mod.Embedder | None:
    """
    The local companion when an ordinary reader should also read its vectors, because sources kept
    local live under it only. None when there is no split, or the active model is the companion.
    """
    key = active_model_key()
    if key is None or not homes.split_for(key):
        return None
    if embed_mod.local_key() == key:
        return None
    return embed_mod.try_get_local_embedder(download=False)


def extra_ingest_embedders(configured: embed_mod.Embedder) -> list[embed_mod.Embedder]:
    """During a re-embed, new sources also get the active model's vectors, so search finds them now."""
    key = active_model_key()
    if key is None or key == configured.model_key:
        return []
    old = embed_mod.embedder_for_key(key)
    return [old] if old is not None else []


def _iso(v: datetime | None) -> str | None:
    return v.isoformat() if v else None


def _counts(db: Session, model_key: str) -> tuple[int, int]:
    """(current passages, those with a current vector under their home key for model_key)."""
    split = homes.split_for(model_key)
    row = db.execute(
        text(
            f"SELECT count(*), "
            f"coalesce(sum(CASE WHEN {homes.fresh_sql(split)} THEN 1 ELSE 0 END), 0) {_CURRENT}"
        ),
        homes.params(model_key, split),
    ).one()
    return int(row[0]), int(row[1])


def passage_counts() -> dict[str, int]:
    """GET /embeddings/counts: the current passages and their tokens, with room for the context line each."""
    with sessions().begin() as db:
        n, tokens = db.execute(text(f"SELECT count(*), coalesce(sum(c.tokens), 0) {_CURRENT}")).one()
    return {"passages": int(n), "tokens": int(tokens) + CONTEXT_LINE_TOKENS * int(n)}


def status() -> dict[str, Any]:
    """GET /embeddings: the active and configured models, the re-embed's progress, what is waiting."""
    from . import context

    configured = embed_mod.try_get_embedder(download=False)
    waiting = 0
    with sessions().begin() as db:
        row = db.execute(text(f"SELECT * FROM {S}.embed_index WHERE id = 1")).mappings().first()
        r = dict(row) if row else {}
        active = r.get("active_model_key")
        if active:
            total_now, done_now = _counts(db, str(active))
            waiting = total_now - done_now
    total, done = int(r.get("total") or 0), int(r.get("done") or 0)
    state = r.get("status", "idle")
    return {
        "active_model_key": active,
        "configured_model_key": configured.model_key if configured else None,
        "local_model_key": embed_mod.local_key(),
        "reembed": {
            "status": state,
            "target_model_key": r.get("target_model_key"),
            "total": total,
            "done": done,
            "percent": round(100 * done / total) if total else (100 if state == "idle" else 0),
            "error": r.get("error"),
            "reason": r.get("reason"),
            "retry_at": _iso(r.get("retry_at")),
            "started_at": _iso(r.get("started_at")),
            "finished_at": _iso(r.get("finished_at")),
            "updated_at": _iso(r.get("updated_at")),
            "cancelled_at": _iso(r.get("cancelled_at")),
        },
        "waiting": waiting,
        "context": context.status(),
    }


# ---- events ---------------------------------------------------------------------------------


def _publish(db: Session, event: dict[str, object]) -> None:
    from .pipeline import publish

    publish(db, event)


def _progress_event(
    status_: str, target: str | None, done: int, total: int, reason: str | None
) -> dict[str, object]:
    percent = round(100 * done / total) if total else (100 if status_ == "idle" else 0)
    return {
        "type": "embed.progress",
        "status": status_,
        "target_model_key": target,
        "done": done,
        "total": total,
        "percent": percent,
        "reason": reason,
    }


def _emit_progress(
    status_: str, target: str | None, done: int, total: int, reason: str | None = None, *, force: bool = False
) -> None:
    """embed.progress, at most four a second unless the state itself changed."""
    global _last_event
    now = time.monotonic()
    with _wait_lock:
        if not force and now - _last_event < EVENT_MIN_INTERVAL_S:
            return
        _last_event = now
    try:
        with sessions().begin() as db:
            _publish(db, _progress_event(status_, target, done, total, reason))
    except Exception as exc:  # an event is a convenience; never stop the job for one
        log.debug("embed.progress not published", error=type(exc).__name__)


# ---- the state machine ----------------------------------------------------------------------


def check(*, download: bool = True, restart_failed: bool = False) -> dict[str, Any]:
    """
    Adopt an active model, and start (or cancel, or carry on with) a re-embed when the configured
    one differs. A failed job is only started again when asked to (restart_failed): it needs a
    person. A cancelled one stays stopped until the model is chosen again or resume() is called.
    """
    configured = embed_mod.try_get_embedder(download=download)
    _reset_waits()
    # Look first, without a lock: a row lock is a write (it marks the row and goes to the log), and this runs
    # every minute for as long as Knowledge is open. When the model in use is the one configured and nothing
    # is running, there is nothing to adopt, start or cancel (EF1: no writes at rest).
    with sessions().begin() as db:
        seen = (
            db.execute(
                text(f"SELECT active_model_key, status, target_model_key FROM {S}.embed_index WHERE id = 1")
            )
            .mappings()
            .first()
        )
    if (
        seen is not None
        and seen["active_model_key"] is not None
        and (
            configured is None
            or (
                configured.model_key == seen["active_model_key"]
                and seen["status"] == "idle"
                and seen["target_model_key"] is None
            )
        )
    ):
        _forget_active()
        return status()
    with sessions().begin() as db:
        row = db.execute(text(f"SELECT * FROM {S}.embed_index WHERE id = 1 FOR UPDATE")).mappings().first()
        if row is None:  # the migration seeds it; recreate if someone removed it
            db.execute(text(f"INSERT INTO {S}.embed_index (id) VALUES (1) ON CONFLICT (id) DO NOTHING"))
            row = db.execute(text(f"SELECT * FROM {S}.embed_index WHERE id = 1 FOR UPDATE")).mappings().one()
        active = row["active_model_key"]
        if active is None:
            # First run: keep whatever vectors exist, so an upgrade never goes blind.
            most = db.execute(
                text(
                    f"SELECT model_key FROM {S}.chunk_embeddings GROUP BY model_key "
                    f"ORDER BY count(*) DESC, model_key LIMIT 1"
                )
            ).scalar()
            active = most or (configured.model_key if configured else None)
            if active is not None:
                db.execute(
                    text(
                        f"UPDATE {S}.embed_index SET active_model_key = :a, updated_at = now() WHERE id = 1"
                    ),
                    {"a": active},
                )
                log.info("embedding model adopted", model=active)
        state, target = row["status"], row["target_model_key"]
        if configured is None:
            pass  # nothing to move to; search keeps the active model
        elif configured.model_key == active:
            if state != "idle" or target is not None:
                _go_idle(db, row, "re-embed cancelled: the configured model is the active one")
        elif state == "running" and target == configured.model_key:
            pass
        elif state == "paused" and target == configured.model_key:
            db.execute(
                text(
                    f"UPDATE {S}.embed_index SET status = 'running', reason = NULL, retry_at = NULL, "
                    f"error = NULL, updated_at = now() WHERE id = 1 "
                    f"AND (retry_at IS NULL OR retry_at <= now())"
                )
            )
        elif state == "failed" and target == configured.model_key and not restart_failed:
            pass
        elif (
            state == "idle"
            and row["cancelled_at"] is not None
            and row["cancelled_key"] == configured.model_key
        ):
            pass  # stopped on purpose: choose the model again, or resume()
        else:
            _start(db, configured.model_key, active)
    _forget_active()
    return status()


def _go_idle(db: Session, row: Any, why: str) -> None:
    """Back to idle with no target; whatever the target had made is kept for 14 days."""
    target = row["target_model_key"]
    db.execute(
        text(
            f"UPDATE {S}.embed_index SET status = 'idle', target_model_key = NULL, error = NULL, "
            f"reason = NULL, retry_at = NULL, "
            f"cancelled_at = CASE WHEN CAST(:t AS text) IS NULL THEN cancelled_at ELSE now() END, "
            f"cancelled_key = CASE WHEN CAST(:t AS text) IS NULL THEN cancelled_key "
            f"ELSE CAST(:t AS text) END, "
            f"updated_at = now() WHERE id = 1"
        ),
        {"t": target},
    )
    _publish(
        db,
        _progress_event("idle", None, int(row["done"] or 0), int(row["total"] or 0), None),
    )
    log.info(why, model=row["active_model_key"])


def _start(db: Session, target: str, active: str | None) -> None:
    total, done = _counts(db, target)
    db.execute(
        text(
            f"UPDATE {S}.embed_index SET target_model_key = :t, status = 'running', total = :total, "
            f"done = :done, error = NULL, reason = NULL, retry_at = NULL, started_at = now(), "
            f"finished_at = NULL, cancelled_at = NULL, cancelled_key = NULL, updated_at = now() "
            f"WHERE id = 1"
        ),
        {"t": target, "total": total, "done": done},
    )
    _publish(db, {"type": "embed.reindex.started", "target_model_key": target, "total": total})
    _publish(db, _progress_event("running", target, done, total, None))
    log.info("re-embed started", source_model=active, target_model=target, total=total)


def config_pushed(
    old: embed_mod.KnowledgeEmbedConfig | None, new: embed_mod.KnowledgeEmbedConfig
) -> dict[str, Any]:
    """
    Core pushed a configuration (PUT /embeddings/config). A different primary model is a new choice:
    it ends a cancel, and a paused job looks again at once. The same one again does not undo a
    cancel (Core pushes at every start); a failed job is started again, because choosing a model
    after fixing what failed (pulling it in Ollama) is how a person retries.
    """
    before = embed_mod.spec_key((old or embed_mod.default_config()).primary)
    changed = before != embed_mod.spec_key(new.primary)
    with sessions().begin() as db:
        if changed:
            db.execute(
                text(f"UPDATE {S}.embed_index SET cancelled_at = NULL, cancelled_key = NULL WHERE id = 1")
            )
        db.execute(text(f"UPDATE {S}.embed_index SET retry_at = now() WHERE id = 1 AND status = 'paused'"))
    _forget_active()
    return check(download=True, restart_failed=True)


def cancel() -> dict[str, Any]:
    """Stop a re-embed. Search keeps the active model; what the target made so far is kept for 14 days."""
    with sessions().begin() as db:
        row = db.execute(text(f"SELECT * FROM {S}.embed_index WHERE id = 1 FOR UPDATE")).mappings().first()
        if row is not None and row["target_model_key"] is not None:
            _go_idle(db, row, "re-embed cancelled")
    _forget_active()
    return status()


def resume() -> dict[str, Any]:
    """Start the configured model again after a cancel, or a failure that has been put right."""
    with sessions().begin() as db:
        db.execute(text(f"UPDATE {S}.embed_index SET cancelled_at = NULL, cancelled_key = NULL WHERE id = 1"))
        db.execute(text(f"UPDATE {S}.embed_index SET retry_at = now() WHERE id = 1 AND status = 'paused'"))
    return check(download=True, restart_failed=True)


def _reason_for(err: AncileError) -> str:
    """A short code for why a job stopped; the Cockpit words it."""
    return {
        "embed.pro_needed": "pro_needed",
        "embed.model_missing": "model_missing",
        "embed.budget": "budget",
        "embed.unavailable": "unavailable",
        "dependency.unavailable": "unavailable",
    }.get(err.code, err.code.removeprefix("embed."))


def _stop(err: AncileError, state: str, retry_s: int | None) -> None:
    """Record why a running job stopped: paused (looks again after retry_s) or failed (needs a person)."""
    stored = {"code": err.code, "title": err.title, "hint": err.hint}
    reason = _reason_for(err)
    retry_sql = "now() + make_interval(secs => :s)" if retry_s is not None else "NULL"
    with sessions().begin() as db:
        row = (
            db.execute(
                text(
                    f"UPDATE {S}.embed_index SET status = :st, error = CAST(:e AS jsonb), reason = :r, "
                    f"retry_at = {retry_sql}, updated_at = now() WHERE id = 1 AND status = 'running' "
                    f"RETURNING target_model_key, done, total"
                ),
                {"st": state, "e": json.dumps(stored), "r": reason, "s": retry_s},
            )
            .mappings()
            .first()
        )
        if row is not None:
            _publish(
                db,
                _progress_event(state, row["target_model_key"], int(row["done"]), int(row["total"]), reason),
            )
    log.warning("re-embed " + state, code=err.code, reason=reason)


def _on_error(err: AncileError) -> None:
    if err.code == "embed.pro_needed":
        _stop(err, "paused", PRO_PAUSE_S)
    elif err.retryable:
        _stop(err, "paused", PAUSE_S)
    else:
        _stop(err, "failed", None)


def _swap(target: str) -> None:
    """Every current passage has a target vector: search moves to it, and the old vectors go."""
    with sessions().begin() as db:
        old = db.execute(
            text(f"SELECT active_model_key FROM {S}.embed_index WHERE id = 1 FOR UPDATE")
        ).scalar()
        db.execute(
            text(
                f"UPDATE {S}.embed_index SET active_model_key = :t, target_model_key = NULL, "
                f"status = 'idle', done = total, error = NULL, reason = NULL, retry_at = NULL, "
                f"cancelled_at = NULL, cancelled_key = NULL, finished_at = now(), updated_at = now() "
                f"WHERE id = 1"
            ),
            {"t": target},
        )
        total = db.execute(text(f"SELECT total FROM {S}.embed_index WHERE id = 1")).scalar_one()
        _publish(db, _progress_event("idle", None, int(total), int(total), None))
    _forget_active()
    log.info("re-embed finished: search now uses the new model", source_model=old, target_model=target)
    # The local companion stays: sources kept on this computer live under it.
    if old and old != target and old != embed_mod.local_key():
        _remove_model(str(old))


def _remove_model(model_key: str) -> int:
    """Delete one model's vectors (in slices, so no long lock) and its HNSW index."""
    from .pipeline import drop_vector_index

    removed = 0
    while True:
        with sessions().begin() as db:
            n = db.execute(
                text(
                    f"DELETE FROM {S}.chunk_embeddings WHERE ctid IN ("
                    f"SELECT ctid FROM {S}.chunk_embeddings WHERE model_key = :k LIMIT 5000)"
                ),
                {"k": model_key},
            ).rowcount
        removed += int(n)
        if int(n) < 5000:
            break
    drop_vector_index(model_key)
    log.info("old vectors removed", model=model_key, count=removed)
    return removed


def prune_orphans() -> int:
    """
    Remove vectors of models that nothing uses: not the active model, the target, the local
    companion, nor one whose re-embed was cancelled in the last 14 days (so choosing it again
    carries on). Returns how many models were removed. Does nothing before a
    model has been adopted: until then no key is known to be an orphan.
    """
    with sessions().begin() as db:
        row = db.execute(text(f"SELECT * FROM {S}.embed_index WHERE id = 1")).mappings().first()
        if row is None or row["active_model_key"] is None:
            return 0
        keep = {str(row["active_model_key"]), embed_mod.local_key()}
        if row["target_model_key"]:
            keep.add(str(row["target_model_key"]))
        recent = db.execute(
            text(
                f"SELECT cancelled_key FROM {S}.embed_index WHERE id = 1 AND cancelled_key IS NOT NULL "
                f"AND cancelled_at > now() - make_interval(days => :d)"
            ),
            {"d": KEEP_CANCELLED_DAYS},
        ).scalar()
        if recent:
            keep.add(str(recent))
        keys = [
            str(k)
            for k in db.execute(
                text(f"SELECT DISTINCT model_key FROM {S}.chunk_embeddings WHERE model_key <> ALL(:keep)"),
                {"keep": sorted(keep)},
            ).scalars()
        ]
    for key in keys:
        _remove_model(key)
    return len(keys)


# ---- one batch ------------------------------------------------------------------------------


def _fill_once(target: str, embedder: embed_mod.Embedder, n: int) -> bool:
    """
    Embed up to n passages of one source towards `target`: passages with no current vector under
    their home key (a new one inserted, a stale one overwritten in place). True when something was
    done, False when nothing is left. Raises AncileError when an embedder cannot be reached and
    BackgroundBusy when Core wants the computer left alone.
    """
    from .enrich import embedding_text
    from .pipeline import ensure_vector_index, write_vectors

    split = homes.split_for(target)
    base = homes.params(target, split)
    missing = f"NOT {homes.fresh_sql(split)}"
    with sessions().begin() as db:
        first = db.execute(
            text(f"SELECT c.source_id, s.embed_local {_CURRENT} AND {missing} ORDER BY c.source_id LIMIT 1"),
            base,
        ).first()
        if first is None:
            return False
        sid, flag = str(first[0]), bool(first[1])
        rows = db.execute(
            text(
                f"SELECT c.id, c.context_blurb, c.text, c.context_rev {_CURRENT} "
                f"AND c.source_id = :sid AND {missing} ORDER BY c.ordinal LIMIT :n"
            ),
            {**base, "sid": sid, "n": n},
        ).all()
        notebooks = homes.notebook_ids(db, sid)
    if not rows:
        return True  # raced with another writer: look again
    if split and not flag and (not notebooks or homes.verdict(sid) is True):
        homes.mark_kept_local(sid)  # linked to nothing, or Core said so a moment ago: it stays here
        return True
    use = embedder
    expected = target
    if split and flag:
        use = embed_mod.get_local_embedder(download=True)
        expected = embed_mod.local_key()
    if use.model_key != expected:
        raise AncileError(
            "embed.model_mismatch",
            "The embedding model changed while a batch was being made",
            "Retry. If it keeps happening, check Settings → Health → Logs for this trace id.",
            status=409,
            retryable=True,
            error_class="transient",
        )
    ctx = embed_mod.EmbedContext(source_id=sid, notebook_ids=notebooks, priority="background")
    try:
        vectors = embed_mod.embed_documents(use, [embedding_text(b, t) for _, b, t, _ in rows], ctx)
    except KeptLocal:
        homes.mark_kept_local(sid)
        return True
    ensure_vector_index(use.model_key, len(vectors[0]))
    with sessions().begin() as db:
        write_vectors(
            db,
            use.model_key,
            [(cid, int(rev), vec) for (cid, _, _, rev), vec in zip(rows, vectors, strict=True)],
        )
    return True


def step(batch: int | None = None) -> bool:
    """Embed one batch for a running re-embed, else for the backfill. True when there may be more to do."""
    global _busy_until
    with sessions().begin() as db:
        row = (
            db.execute(text(f"SELECT status, target_model_key FROM {S}.embed_index WHERE id = 1"))
            .mappings()
            .first()
        )
    if row is None:
        return False
    state = row["status"]
    if state == "paused" and _resume_if_due():
        state = "running"
    if state != "running" or not row["target_model_key"]:
        return _backfill()
    if time.monotonic() < _busy_until:
        return False
    target = str(row["target_model_key"])
    try:
        embedder = embed_mod.get_embedder(download=True)
    except AncileError as err:
        _on_error(err)
        return False
    if embedder.model_key != target:
        check(download=False)  # the configuration moved on: start again towards the new one
        return True
    try:
        more = _fill_once(target, embedder, batch or get_settings().embed_batch)
    except BackgroundBusy as busy:
        with _wait_lock:
            _busy_until = time.monotonic() + busy.retry_after_s
        return False
    except AncileError as err:
        _on_error(err)
        return False
    if not more:
        _swap(target)
        return False
    with sessions().begin() as db:
        total, done = _counts(db, target)
        db.execute(
            text(
                f"UPDATE {S}.embed_index SET total = :total, done = :done, updated_at = now() "
                f"WHERE id = 1 AND status = 'running' AND target_model_key = :t"
            ),
            {"total": total, "done": done, "t": target},
        )
    _emit_progress("running", target, done, total)
    log.info("re-embed progress", target_model=target, done=done, total=total)
    return True


def _resume_if_due() -> bool:
    """A paused job whose time has come goes back to running."""
    with sessions().begin() as db:
        n = db.execute(
            text(
                f"UPDATE {S}.embed_index SET status = 'running', reason = NULL, retry_at = NULL, "
                f"error = NULL, updated_at = now() WHERE id = 1 AND status = 'paused' "
                f"AND (retry_at IS NULL OR retry_at <= now())"
            )
        ).rowcount
    return bool(n)


# ---- backfill -------------------------------------------------------------------------------


def _backfill() -> bool:
    """
    Fill passages that have no current vector for the model search reads: a source that finished
    while the embedder was down, or one whose context line changed. Looks every BACKFILL_PROBE_S
    when it found nothing, so an idle service costs next to nothing. True when it did a batch.
    """
    global _backfill_until
    now = time.monotonic()
    if now < _backfill_until:
        return False
    active = active_model_key()
    if active is None:
        return False
    embedder = embed_mod.embedder_for_key(active)
    if embedder is None:
        _wait_backfill(PAUSE_S)
        return False
    try:
        did = _fill_once(active, embedder, get_settings().embed_batch)
        if not did and homes.split_for(active) and not embed_mod.is_local(embedder):
            did = _recheck_kept_local(embedder)
    except BackgroundBusy as busy:
        _wait_backfill(busy.retry_after_s)
        return False
    except AncileError as err:
        log.info("backfill waits", code=err.code, model=active)
        _wait_backfill(PAUSE_S)
        return False
    if did:
        _announce_backfill(active)
        return True
    _wait_backfill(BACKFILL_PROBE_S)
    return False


def _wait_backfill(seconds: float) -> None:
    global _backfill_until
    with _wait_lock:
        _backfill_until = time.monotonic() + seconds
    _end_backfill()


def _announce_backfill(active: str) -> None:
    global _backfilling
    with sessions().begin() as db:
        total, done = _counts(db, active)
    with _wait_lock:
        began = not _backfilling
        _backfilling = True
    if began:
        with sessions().begin() as db:
            _publish(db, {"type": "embed.reindex.started", "target_model_key": active, "total": total - done})
    _emit_progress("running", active, done, total, None, force=began)


def _end_backfill() -> None:
    """The backfill has nothing left (or is waiting): say idle once."""
    global _backfilling
    with _wait_lock:
        was = _backfilling
        _backfilling = False
    if was:
        _emit_progress("idle", None, 0, 0, None, force=True)


def _recheck_kept_local(embedder: embed_mod.Embedder) -> bool:
    """
    Ask Core again about sources last answered "kept local", a few at a time, oldest answer first.
    The first passage of each goes to the primary model: if Core now allows it the vector is kept,
    the flag is cleared, and the backfill fills the rest. True when a source was let go.
    """
    from .enrich import embedding_text
    from .pipeline import ensure_vector_index, write_vectors

    with sessions().begin() as db:
        ids = [
            str(i)
            for i in db.execute(
                text(
                    f"SELECT s.id FROM {S}.sources s WHERE s.embed_local AND s.deleted_at IS NULL "
                    f"AND s.current_version > 0 ORDER BY s.updated_at, s.id LIMIT 200"
                )
            ).scalars()
        ]
    asked, released = 0, False
    for sid in ids:
        if asked >= RECHECK_PER_TICK:
            break
        if homes.verdict(sid) is not None:
            continue
        with sessions().begin() as db:
            notebooks = homes.notebook_ids(db, sid)
            first = db.execute(
                text(
                    f"SELECT c.id, c.context_blurb, c.text, c.context_rev FROM {S}.chunks c "
                    f"JOIN {S}.sources s ON s.id = c.source_id AND c.version = s.current_version "
                    f"WHERE c.source_id = :sid AND c.parent_id IS NOT NULL ORDER BY c.ordinal LIMIT 1"
                ),
                {"sid": sid},
            ).first()
        if first is None or not notebooks:
            homes.remember_verdict(sid, True)  # nothing to ask about
            continue
        asked += 1
        ctx = embed_mod.EmbedContext(source_id=sid, notebook_ids=notebooks, priority="background")
        try:
            vectors = embed_mod.embed_documents(embedder, [embedding_text(first[1], first[2])], ctx)
        except KeptLocal:
            homes.remember_verdict(sid, True)
            continue
        ensure_vector_index(embedder.model_key, len(vectors[0]))
        with sessions().begin() as db:
            write_vectors(db, embedder.model_key, [(first[0], int(first[3]), vectors[0])])
        homes.set_embed_local(sid, False)
        log.info("source no longer kept local", source_id=sid)
        released = True
    return released


def reset_index() -> None:
    """Forget the active model, the pushed configuration and any re-embed (throwaway databases only)."""
    global _backfilling
    with sessions().begin() as db:
        db.execute(
            text(
                f"UPDATE {S}.embed_index SET active_model_key = NULL, target_model_key = NULL, "
                f"status = 'idle', total = 0, done = 0, error = NULL, started_at = NULL, "
                f"finished_at = NULL, config = NULL, reason = NULL, retry_at = NULL, "
                f"cancelled_at = NULL, cancelled_key = NULL, updated_at = now() WHERE id = 1"
            )
        )
        db.execute(text(f"DELETE FROM {S}.embed_models"))
        db.execute(text(f"DELETE FROM {S}.context_usage"))
    from .pipeline import forget_gateway_indexes

    forget_gateway_indexes()
    _forget_active()
    embed_mod.forget_config()
    _reset_waits()
    with _wait_lock:
        _backfilling = False


def run(limit: int = 1_000_000) -> int:
    """Run a re-embed to the end in this thread (tests, evals, the CLI). Returns the batches done."""
    n = 0
    while n < limit and step():
        n += 1
    return n
