"""
------------------------------------------------------------------
 Title    |  Versions of a source: list, compare, trim, measure
 Ref      |  ROADMAP.md SR2 · docs/storage.md · knowledge.ts (SourceVersions)
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Everything about a source's earlier versions that is not
          |  reading a new one: the Versions list, the comparison of two
          |  versions, removing old versions to save space (the purge),
          |  and what the sources use on disk (GET /storage).
 How      |  A version is its record: v{N}.md, its pages, its original
          |  file. Nothing keeps an old version's chunks or vectors, so
          |  trimming a version only removes those files and marks the
          |  row `purged_at`; the row (date, hash, size) stays. The
          |  purge plan is a pure function (plan_purge) over a list of
          |  VersionInfo, so the rules are tested without a database.
 Note     |  Core owns the policy and schedule and names what an answer
          |  cites in `protect`; a purge without `protect` is refused.
          |  The current and a pending version are never removed.
------------------------------------------------------------------
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
from collections import OrderedDict
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from threading import Lock
from typing import Annotated, Any

from fastapi import APIRouter, File, Form, Query, UploadFile
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session

from .. import jobs
from ..db import sessions
from ..errors import AncileError
from ..ingest.extract import guess_mime
from ..obs import get_logger
from ..offsets import U16Map
from ..settings import get_settings
from . import diff as diff_mod
from . import repo
from .repo import S
from .tidy import BUSY_STATUSES, busy_reason, file_sha256

log = get_logger("versions")
router = APIRouter()

PURGE_LIST_MAX = 200
_CHUNK_ID = re.compile(r"^(?P<source>.+):(?P<version>\d+):(?P<ordinal>\d+)$")


def version_of_chunk_id(chunk_id: str) -> int | None:
    """The version a passage id names (`{source_id}:{version}:{ordinal}`); insight ids have none."""
    m = _CHUNK_ID.match(chunk_id or "")
    return int(m.group("version")) if m else None


# --- the purge plan (pure) -----------------------------------------------------------


@dataclass(frozen=True)
class VersionInfo:
    source_id: str
    version: int
    extracted_at: datetime
    size: int  # body_bytes + the original's bytes, as kept right now (0 once purged)
    current: bool = False
    pending: bool = False
    purged: bool = False

    @property
    def earlier(self) -> bool:
        return not (self.current or self.pending or self.purged)

    @property
    def key(self) -> tuple[str, int]:
        return (self.source_id, self.version)


@dataclass
class PurgePlan:
    remove: list[VersionInfo]
    held_by_protect: list[VersionInfo]
    held_by_keep_last: list[VersionInfo]
    earlier_before: int
    earlier_after: int
    over_budget: int


def plan_purge(
    versions: list[VersionInfo],
    *,
    keep_last: int | None,
    max_bytes: int | None,
    protect: set[tuple[str, int]],
) -> PurgePlan:
    """
    Which earlier versions to remove: oldest first, never the current or a pending one, never one in
    `protect`, never one of the newest `keep_last` earlier versions of its source. With `max_bytes`,
    stop as soon as what earlier versions use is within it; with only `keep_last`, remove every candidate.
    """
    earlier = [v for v in versions if v.earlier]
    before = sum(v.size for v in earlier)

    kept_by_rank: set[tuple[str, int]] = set()
    if keep_last is not None:
        by_source: dict[str, list[VersionInfo]] = {}
        for v in earlier:
            by_source.setdefault(v.source_id, []).append(v)
        for vs in by_source.values():
            for v in sorted(vs, key=lambda x: x.version, reverse=True)[:keep_last]:
                kept_by_rank.add(v.key)

    held_keep = [v for v in earlier if v.key in kept_by_rank]
    held_protect = [v for v in earlier if v.key in protect and v.key not in kept_by_rank]
    candidates = sorted(
        (v for v in earlier if v.key not in kept_by_rank and v.key not in protect),
        key=lambda v: (v.extracted_at, v.source_id, v.version),
    )

    remove: list[VersionInfo] = []
    after = before
    for v in candidates:
        if max_bytes is not None and after <= max_bytes:
            break
        remove.append(v)
        after -= v.size
    over = max(0, after - max_bytes) if max_bytes is not None else 0
    return PurgePlan(remove, held_protect, held_keep, before, after, over)


# --- reading the disk ----------------------------------------------------------------


def _size(path: Path | None) -> int | None:
    if path is None:
        return None
    try:
        return path.stat().st_size
    except OSError:
        return None


def load_versions(db: Session, source_id: str | None = None) -> list[dict[str, Any]]:
    """
    Every version row of live sources (or of one source), with the sizes of the files that exist right now.
    `body` is v{N}.md's size, `orig` the original's size or None when it is not kept. Missing sizes in the
    database are filled in and written back, so the list and the footer agree.
    """
    rows = (
        db.execute(
            text(
                f"SELECT v.source_id, v.version, v.extracted_at, v.extractor, v.chars, v.pages, v.filename, "
                f"v.mime, v.origin, v.restored_from, v.added_words, v.removed_words, v.purged_at, "
                f"v.body_bytes, v.bytes, s.current_version, s.pending_version "
                f"FROM {S}.source_versions v JOIN {S}.sources s ON s.id = v.source_id "
                f"WHERE s.deleted_at IS NULL AND (CAST(:sid AS text) IS NULL OR v.source_id = :sid) "
                f"ORDER BY v.source_id, v.version"
            ),
            {"sid": source_id},
        )
        .mappings()
        .all()
    )
    out: list[dict[str, Any]] = []
    for r in rows:
        d = dict(r)
        purged = d["purged_at"] is not None
        if purged:
            d["body"], d["orig"] = 0, None
        else:
            body = _size(repo.markdown_path(d["source_id"], d["version"]))
            orig = _size(repo.original_path(d["source_id"], d["version"]))
            d["body"], d["orig"] = body or 0, orig
            fill = {}
            if d["body_bytes"] is None and body is not None:
                fill["body_bytes"] = body
            if d["bytes"] is None and orig is not None:
                fill["bytes"] = orig
            if fill:
                sets = ", ".join(f"{k} = :{k}" for k in fill)
                db.execute(
                    text(f"UPDATE {S}.source_versions SET {sets} WHERE source_id = :s AND version = :v"),
                    {**fill, "s": d["source_id"], "v": d["version"]},
                )
        out.append(d)
    return out


def _info(d: dict[str, Any]) -> VersionInfo:
    return VersionInfo(
        source_id=d["source_id"],
        version=int(d["version"]),
        extracted_at=d["extracted_at"],
        size=int(d["body"]) + int(d["orig"] or 0),
        current=d["version"] == d["current_version"],
        pending=d["pending_version"] is not None and d["version"] == d["pending_version"],
        purged=d["purged_at"] is not None,
    )


# --- the list ------------------------------------------------------------------------


def version_json(d: dict[str, Any]) -> dict[str, Any]:
    info = _info(d)
    purged = info.purged
    return {
        "version": int(d["version"]),
        "current": info.current,
        "pending": info.pending,
        "extracted_at": d["extracted_at"].isoformat(),
        "filename": d["filename"],
        "mime": d["mime"],
        "extractor": d["extractor"],
        "origin": d["origin"] or "upload",
        "restored_from": d["restored_from"],
        "bytes": None if purged else d["orig"],
        "body_bytes": int(d["body_bytes"])
        if purged and d["body_bytes"] is not None
        else (int(d["body"]) if not purged else None),
        "pages": len(d["pages"] or []) or None,
        "chars": d["chars"],
        "added_words": d["added_words"],
        "removed_words": d["removed_words"],
        "has_original": (not purged) and d["orig"] is not None,
        "purged": purged,
    }


def list_versions(db: Session, source_id: str) -> dict[str, Any]:
    rows = load_versions(db, source_id)
    items = [version_json(d) for d in sorted(rows, key=lambda x: x["version"], reverse=True)]
    earlier = sum(_info(d).size for d in rows if _info(d).earlier)
    return {"items": items, "earlier_bytes": earlier}


@router.get("/sources/{source_id}/versions")
def get_versions(source_id: str, workspace_id: str | None = None) -> dict[str, Any]:
    with sessions().begin() as db:
        repo.get_source_row(db, source_id, workspace_id)
        return list_versions(db, source_id)


# --- one version's record --------------------------------------------------------------


def purged_error() -> AncileError:
    return AncileError(
        "source.version_purged",
        "That version was removed to save space",
        "Only its date and size are kept.",
        status=410,
        error_class="permanent",
    )


def get_version_row(db: Session, source_id: str, version: int) -> dict[str, Any]:
    """A version's row; request.not_found if there is none, source.version_purged if it was removed."""
    row = (
        db.execute(
            text(f"SELECT * FROM {S}.source_versions WHERE source_id = :s AND version = :v"),
            {"s": source_id, "v": version},
        )
        .mappings()
        .first()
    )
    if row is None:
        raise repo.not_found("version")
    if row["purged_at"] is not None:
        raise purged_error()
    return dict(row)


# --- compare -------------------------------------------------------------------------

_DIFF_CACHE: OrderedDict[tuple[str, int, int, str, str], dict[str, Any]] = OrderedDict()
_DIFF_CACHE_MAX = 32
_diff_lock = Lock()


@router.get("/sources/{source_id}/diff")
def get_diff(
    source_id: str,
    from_: Annotated[int, Query(alias="from", ge=1)],
    to: Annotated[int, Query(ge=1)],
    workspace_id: str | None = None,
) -> dict[str, Any]:
    with sessions().begin() as db:
        repo.get_source_row(db, source_id, workspace_id)
        a = get_version_row(db, source_id, from_)
        b = get_version_row(db, source_id, to)
    key = (source_id, from_, to, str(a["content_hash"]), str(b["content_hash"]))
    with _diff_lock:
        hit = _DIFF_CACHE.get(key)
        if hit is not None:
            _DIFF_CACHE.move_to_end(key)
    if hit is None:
        try:
            a_md = repo.read_markdown(repo.markdown_path(source_id, from_))
            b_md = repo.read_markdown(repo.markdown_path(source_id, to))
        except OSError as e:
            raise purged_error() from e
        hit = diff_mod.compare(a_md, b_md)
        with _diff_lock:
            _DIFF_CACHE[key] = hit
            while len(_DIFF_CACHE) > _DIFF_CACHE_MAX:
                _DIFF_CACHE.popitem(last=False)
    return {"source_id": source_id, "from_version": from_, "to_version": to, **hit}


# --- replace, cancel, use this version (SR2) -------------------------------------------


def _conflict(code: str, title: str, hint: str) -> AncileError:
    return AncileError(code, title, hint, status=409, error_class="permanent")


def _next_version(db: Session, source_id: str, row: dict[str, Any]) -> int:
    latest = db.execute(
        text(f"SELECT coalesce(max(version), 0) FROM {S}.source_versions WHERE source_id = :id"),
        {"id": source_id},
    ).scalar_one()
    return max(int(latest), int(row["current_version"]), int(row["pending_version"] or 0)) + 1


def _check_replaceable(row: dict[str, Any], kinds: tuple[str, ...] = ("file",)) -> None:
    if row["kind"] not in kinds and kinds != ("file",):
        raise _conflict(
            "source.edit_unsupported",
            "Only pasted text can be edited",
            "Files can be replaced, and a web page has Fetch again.",
        )
    if row["kind"] not in kinds:
        raise _conflict(
            "source.replace_unsupported",
            "Only files can be replaced",
            "A web page has Fetch again; pasted text can be added again.",
        )
    if row["status"] in repo.ACTIVE:
        raise _conflict(
            "source.busy",
            "This source is still being read",
            "Wait until it is ready or has failed, then replace the file.",
        )


def _current_sha(db: Session, source_id: str, current: int) -> str | None:
    """SHA-256 of the current version's original; computed once for versions from before it was recorded."""
    sha = db.execute(
        text(f"SELECT file_sha256 FROM {S}.source_versions WHERE source_id = :id AND version = :v"),
        {"id": source_id, "v": current},
    ).scalar_one_or_none()
    if sha:
        return str(sha)
    path = repo.original_path(source_id, current)
    if path is None:
        return None
    sha = file_sha256(path)
    db.execute(
        text(f"UPDATE {S}.source_versions SET file_sha256 = :h WHERE source_id = :id AND version = :v"),
        {"h": sha, "id": source_id, "v": current},
    )
    return str(sha)


def _queue(db: Session, source_id: str, version: int, pending: dict[str, Any], message: str) -> bool:
    result = db.execute(
        text(
            f"UPDATE {S}.sources SET pending_version = :v, pending_file = CAST(:pf AS jsonb), "
            f"status = 'queued', attempts = 0, error = NULL, lease_owner = NULL, lease_until = NULL, "
            f"progress = CAST(:p AS jsonb), updated_at = now() "
            f"WHERE id = :id AND deleted_at IS NULL AND NOT (status = ANY(:active))"
        ),
        {
            "v": version,
            "pf": json.dumps(pending),
            "p": json.dumps({"stage": "queued", "message": message}),
            "id": source_id,
            "active": list(repo.ACTIVE),
        },
    )
    return isinstance(result, CursorResult) and result.rowcount > 0


def _unchanged(source_id: str, message: str) -> dict[str, Any]:
    with sessions().begin() as db:
        row = repo.get_source_row(db, source_id)
    return {"unchanged": True, "message": message, "source": repo.serialize(row)}


@router.post("/sources/{source_id}/replace")
def replace_file(
    source_id: str,
    file: Annotated[UploadFile, File()],
    workspace_id: Annotated[str | None, Form()] = None,
    ws: Annotated[str | None, Query(alias="workspace_id")] = None,
) -> dict[str, Any]:
    """Read a new file for a source; it becomes the current version once it is ready."""
    with sessions().begin() as db:
        row = repo.get_source_row(db, source_id, workspace_id or ws)
        _check_replaceable(row)
        n = _next_version(db, source_id, row)
    settings = get_settings()
    limit = settings.max_upload_mb * 1024 * 1024
    name = repo.safe_filename(file.filename)
    vdir = repo.version_dir(source_id, n)
    vdir.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    size = 0
    try:
        with open(vdir / name, "wb") as out:
            while chunk := file.file.read(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise AncileError(
                        "source.too_large",
                        f"{name} is larger than the {settings.max_upload_mb} MB limit",
                        "Split it, or raise KNOWLEDGE_MAX_UPLOAD_MB in Settings → Sources.",
                        status=413,
                        error_class="permanent",
                    )
                digest.update(chunk)
                out.write(chunk)
    except BaseException:
        shutil.rmtree(vdir, ignore_errors=True)
        raise
    if size == 0:
        shutil.rmtree(vdir, ignore_errors=True)
        raise AncileError(
            "request.invalid",
            "The uploaded file is empty",
            "Choose the file again.",
            status=422,
            error_class="permanent",
        )
    sha = digest.hexdigest()
    current = int(row["current_version"])
    with sessions().begin() as db:
        same = current > 0 and _current_sha(db, source_id, current) == sha
    if same:
        shutil.rmtree(vdir, ignore_errors=True)
        return _unchanged(source_id, f"No changes found. The file is the same as version {current}.")
    pending = {
        "filename": file.filename or name,
        "mime": guess_mime(file.filename, file.content_type),
        "bytes": size,
        "sha256": sha,
        "origin": "replace",
    }
    with sessions().begin() as db:
        queued = _queue(db, source_id, n, pending, "Waiting to read the new file")
        out_row = repo.get_source_row(db, source_id)
    if not queued:
        shutil.rmtree(vdir, ignore_errors=True)
        raise _conflict(
            "source.busy", "This source is still being read", "Wait until it is ready, then replace the file."
        )
    jobs.wake_worker()
    return {"unchanged": False, "message": None, "source": repo.serialize(out_row)}


class EditBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str
    workspace_id: str | None = None


@router.post("/sources/{source_id}/edit")
def edit_text(source_id: str, body: EditBody) -> dict[str, Any]:
    """S5: new text for a pasted-text source. It becomes the current version once it is read."""
    new_text = body.text
    if not new_text.strip():
        raise AncileError(
            "request.invalid",
            "The text is empty",
            "Write something, or delete the source if you no longer need it.",
            status=422,
            error_class="permanent",
        )
    with sessions().begin() as db:
        row = repo.get_source_row(db, source_id, body.workspace_id)
        _check_replaceable(row, ("text",))
        n = _next_version(db, source_id, row)
    current = int(row["current_version"])
    if current > 0:
        try:
            if repo.read_markdown(repo.markdown_path(source_id, current)) == new_text:
                return _unchanged(source_id, f"No changes found. The text is the same as version {current}.")
        except OSError:
            pass  # the current text is gone; the edit goes ahead and restores it
    vdir = repo.version_dir(source_id, n)
    vdir.mkdir(parents=True, exist_ok=True)
    data = new_text.encode("utf-8")
    try:
        repo.write_atomic(vdir / repo.EDIT_TEXT_NAME, new_text)
    except BaseException:
        shutil.rmtree(vdir, ignore_errors=True)
        raise
    pending = {
        "filename": None,
        "mime": "text/markdown",
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "origin": "edit",
    }
    with sessions().begin() as db:
        queued = _queue(db, source_id, n, pending, "Waiting to read the edited text")
        out_row = repo.get_source_row(db, source_id)
    if not queued:
        shutil.rmtree(vdir, ignore_errors=True)
        raise _conflict(
            "source.busy", "This source is still being read", "Wait until it is ready, then save your edit."
        )
    jobs.wake_worker()
    return {"unchanged": False, "message": None, "source": repo.serialize(out_row)}


@router.post("/sources/{source_id}/versions/{version}/use")
def use_version(source_id: str, version: int, workspace_id: str | None = None) -> dict[str, Any]:
    """Make an earlier version's file the current one again, as a new version (restored_from)."""
    with sessions().begin() as db:
        row = repo.get_source_row(db, source_id, workspace_id)
        _check_replaceable(row, ("file", "text"))
        if version == int(row["current_version"]):
            raise _conflict(
                "source.version_current", "That is already the current version", "Pick an earlier version."
            )
        rec = (
            db.execute(
                text(f"SELECT * FROM {S}.source_versions WHERE source_id = :s AND version = :v"),
                {"s": source_id, "v": version},
            )
            .mappings()
            .first()
        )
        if rec is None:
            raise repo.not_found("version")
        is_text = row["kind"] == "text"
        if is_text:
            md = repo.markdown_path(source_id, version)
            src = md if rec["purged_at"] is None and md.exists() else None
        else:
            src = repo.original_path(source_id, version) if rec["purged_at"] is None else None
        if src is None:
            raise _conflict(
                "source.version_original_missing",
                "The original of that version was removed to save space",
                "Replace the file with a copy of it instead.",
            )
        n = _next_version(db, source_id, row)
    vdir = repo.version_dir(source_id, n)
    vdir.mkdir(parents=True, exist_ok=True)
    try:
        shutil.copy2(src, vdir / (repo.EDIT_TEXT_NAME if is_text else src.name))
    except OSError:
        shutil.rmtree(vdir, ignore_errors=True)
        raise
    pending = {
        "filename": rec["filename"] or src.name,
        "mime": rec["mime"],
        "bytes": src.stat().st_size,
        "sha256": rec["file_sha256"] or file_sha256(src),
        "origin": "restore",
        "restored_from": version,
    }
    with sessions().begin() as db:
        queued = _queue(db, source_id, n, pending, f"Waiting to read version {version} again")
        out_row = repo.get_source_row(db, source_id)
    if not queued:
        shutil.rmtree(vdir, ignore_errors=True)
        raise _conflict(
            "source.busy", "This source is still being read", "Wait until it is ready, then try again."
        )
    jobs.wake_worker()
    return {"unchanged": False, "message": None, "source": repo.serialize(out_row)}


@router.post("/sources/{source_id}/replace/cancel")
def cancel_replace(source_id: str, workspace_id: str | None = None) -> dict[str, Any]:
    """Stop reading the pending version and forget it; the current version carries on."""
    with sessions().begin() as db:
        row = repo.get_source_row(db, source_id, workspace_id)
        pending = row["pending_version"]
        if pending is None or int(row["current_version"]) <= 0:
            raise _conflict(
                "source.not_replacing",
                "Nothing is being read to replace this source",
                "There is no pending version to cancel.",
            )
        # The lease goes too, so the worker's next write finds it lost and stops.
        db.execute(
            text(
                f"UPDATE {S}.sources SET status = 'ready', pending_version = NULL, pending_file = NULL, "
                f"error = NULL, lease_owner = NULL, lease_until = NULL, attempts = 0, progress = '{{}}', "
                f"updated_at = now() WHERE id = :id"
            ),
            {"id": source_id},
        )
        db.execute(
            text(f"DELETE FROM {S}.chunks WHERE source_id = :id AND version = :v"),
            {"id": source_id, "v": pending},
        )
        db.execute(
            text(f"DELETE FROM {S}.source_versions WHERE source_id = :id AND version = :v"),
            {"id": source_id, "v": pending},
        )
        out = repo.serialize(repo.get_source_row(db, source_id))
    shutil.rmtree(repo.version_dir(source_id, int(pending)), ignore_errors=True)
    repo.markdown_path(source_id, int(pending)).unlink(missing_ok=True)
    return out


# --- purge ---------------------------------------------------------------------------


class ProtectBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: str = Field(min_length=1, max_length=200)
    versions: list[int] = Field(max_length=2000)


class PurgeBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    keep_last: int | None = Field(default=None, ge=0, le=1000)
    max_bytes: int | None = Field(default=None, ge=0)
    # Required, even empty: a caller that forgets the citations must be refused, not obeyed.
    protect: list[ProtectBody] = Field(max_length=50_000)
    dry_run: bool = False

    @model_validator(mode="after")
    def _needs_a_rule(self) -> PurgeBody:
        if self.keep_last is None and self.max_bytes is None:
            raise ValueError("send keep_last, max_bytes, or both")
        return self


def _remove_files(source_id: str, version: int) -> None:
    """Unlink a version's text and original. A file that is already gone is fine."""
    repo.markdown_path(source_id, version).unlink(missing_ok=True)
    flat = repo.original_path(source_id, version)
    vdir = repo.version_dir(source_id, version)
    if flat is not None and vdir not in flat.parents:
        flat.unlink(missing_ok=True)
    shutil.rmtree(vdir, ignore_errors=True)


def _count(vs: list[VersionInfo]) -> tuple[int, int]:
    return len(vs), sum(v.size for v in vs)


def purge_versions(body: PurgeBody) -> dict[str, Any]:
    with sessions().begin() as db:
        reason = busy_reason(db) if not body.dry_run else None
        if reason:
            raise AncileError(
                "maintenance.busy",
                "Earlier versions can't be removed while sources are being read",
                f"Wait until {reason}, then try again. Nothing was changed.",
                status=409,
                error_class="transient",
                retryable=True,
            )
        infos = [_info(d) for d in load_versions(db)]
    protect = {(p.source_id, v) for p in body.protect for v in p.versions}
    plan = plan_purge(infos, keep_last=body.keep_last, max_bytes=body.max_bytes, protect=protect)

    done = plan.remove
    if not body.dry_run:
        done = []
        for v in plan.remove:
            try:
                _remove_files(v.source_id, v.version)
            except OSError as e:
                log.warning(
                    "could not remove a version", source_id=v.source_id, version=v.version, error=str(e)
                )
                continue
            done.append(v)
        with sessions().begin() as db:
            for v in done:
                db.execute(
                    text(
                        f"UPDATE {S}.source_versions SET purged_at = now(), pages = '[]'::jsonb "
                        f"WHERE source_id = :s AND version = :v"
                    ),
                    {"s": v.source_id, "v": v.version},
                )
    n, nbytes = _count(done)
    after = plan.earlier_before - nbytes
    pc, pb = _count(plan.held_by_protect)
    kc, kb = _count(plan.held_by_keep_last)
    over = max(0, after - body.max_bytes) if body.max_bytes is not None else 0
    if not body.dry_run and done:
        log.info("earlier versions removed", count=n, bytes=nbytes)
    return {
        "dry_run": body.dry_run,
        "removed": {
            "count": n,
            "bytes": nbytes,
            "versions": [
                {"source_id": v.source_id, "version": v.version, "bytes": v.size}
                for v in done[:PURGE_LIST_MAX]
            ],
        },
        "held_by_protect_count": pc,
        "held_by_protect_bytes": pb,
        "held_by_keep_last_count": kc,
        "held_by_keep_last_bytes": kb,
        "earlier_bytes_before": plan.earlier_before,
        "earlier_bytes_after": after,
        "max_bytes": body.max_bytes,
        "over_budget_bytes": over,
    }


@router.post("/maintenance/versions/purge")
def purge_route(body: PurgeBody) -> dict[str, Any]:
    """Remove earlier versions' text and originals, oldest first, sparing what `protect` names (SR2)."""
    return purge_versions(body)


# --- storage -------------------------------------------------------------------------


def _walk(path: Path) -> tuple[int, int]:
    """(files, bytes) under a directory; unreadable entries count as nothing."""
    files = total = 0
    for p in path.rglob("*"):
        try:
            if p.is_file():
                files += 1
                total += p.stat().st_size
        except OSError:
            continue
    return files, total


def storage_usage() -> dict[str, Any]:
    with sessions().begin() as db:
        infos = [_info(d) for d in load_versions(db)]
        deleted = [
            r[0] for r in db.execute(text(f"SELECT id FROM {S}.sources WHERE deleted_at IS NOT NULL")).all()
        ]
        try:
            db_bytes: int | None = int(
                db.execute(
                    text(
                        "SELECT coalesce(sum(pg_total_relation_size(c.oid)), 0) FROM pg_class c "
                        "JOIN pg_namespace n ON n.oid = c.relnamespace "
                        "WHERE n.nspname = :ns AND c.relkind = 'r'"
                    ),
                    {"ns": S},
                ).scalar_one()
            )
        except Exception:
            db_bytes = None
    cur_n, cur_b = _count([v for v in infos if v.current])
    old_n, old_b = _count([v for v in infos if v.earlier])
    del_n = del_b = 0
    for sid in deleted:
        try:
            n, b = _walk(repo.source_dir(sid))
        except AncileError:
            continue
        del_n += n
        del_b += b
    return {
        "current_versions": {"count": cur_n, "bytes": cur_b},
        "earlier_versions": {"count": old_n, "bytes": old_b},
        "deleted_sources": {"count": del_n, "bytes": del_b},
        "database_bytes": db_bytes,
        "measured_at": datetime.now(UTC).isoformat(),
    }


@router.get("/storage")
def storage_route() -> dict[str, Any]:
    return storage_usage()


__all__ = [
    "BUSY_STATUSES",
    "U16Map",
    "VersionInfo",
    "plan_purge",
    "router",
    "version_of_chunk_id",
]
