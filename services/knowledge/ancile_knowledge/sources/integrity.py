"""
------------------------------------------------------------------
 Title    |  Source integrity: cited passages and languages
 Ref      |  ROADMAP.md track G · packages/contracts/src/knowledge.ts
          |  (PassageCheckRequest, NotebookLanguages) · docs/sources.md
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  POST /passages/check  is each cited passage still what
          |                        it was: current, changed or removed?
          |  POST /passages/versions  which version of its source each
          |                        cited chunk is in (the storage limit
          |                        keeps those versions)
          |  GET  /notebooks/{id}/languages  the languages of a
          |                        notebook's sources, and whether the
          |                        embedder reads them all well. The
          |                        embedder is the one search uses now
          |                        (the active model: still the old one
          |                        while a switch is running), not the
          |                        environment's default.
 How      |  A passage is current when its chunk (or insight) is still
          |  in the source's current version with the same sha256, or
          |  when re-reading the source moved the same text to a new
          |  chunk. A deleted source (deleted_at set, or no row at all)
          |  is removed. Without a hash (citations older than track G),
          |  being in the current version is enough.
 Note     |  Read-only. Hashes are of the passage text exactly as
          |  search returned it (chunks.text, insights.content_md),
          |  UTF-8, hex: the same bytes Core hashed when it cited.
------------------------------------------------------------------
"""

from __future__ import annotations

import hashlib
import re
from typing import Annotated, Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..db import sessions
from ..ingest import embed as embed_mod
from ..ingest import reembed
from ..settings import get_settings
from . import language, repo
from .repo import S
from .versions import version_of_chunk_id

router = APIRouter()

State = Literal["current", "changed", "removed"]

# S1: a range the model read with its read_source tool is cited as `{source}:{version}:r{start}-{end}`
# (UTF-16 offsets into that version's text). It is current while the same range of the current version
# holds the same text.
_READ_REF = re.compile(r"^(?P<source>.+):(?P<version>\d+):r(?P<start>\d+)-(?P<end>\d+)$")

# The same expression in SQL, for "did this text move to another chunk?".
_SHA_SQL = "encode(sha256(convert_to({col}, 'UTF8')), 'hex')"


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


class PassageRef(BaseModel):
    ref: str = Field(min_length=1, max_length=200)
    source_id: str = Field(min_length=1, max_length=200)
    text_sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")] | None = None
    # SR2: the version the passage quoted; when absent it is read from the chunk id.
    version: int | None = Field(default=None, ge=1)


class PassageCheckBody(BaseModel):
    workspace_id: str = Field(min_length=1, max_length=200)
    items: list[PassageRef] = Field(max_length=500)


def _read_range(source_id: str, version: int, start: int, end: int) -> str | None:
    """The text at a UTF-16 range of one version, or None when that version's text is not on disk."""
    try:
        markdown = repo.read_markdown(repo.markdown_path(source_id, version))
    except OSError:
        return None
    units = markdown.encode("utf-16-le")
    return units[start * 2 : end * 2].decode("utf-16-le", errors="replace")


def _moved(db: Session, source_id: str, version: int, digest: str) -> bool:
    """The same text is still in the source, under another chunk or insight id."""
    hit = db.execute(
        text(
            f"SELECT 1 FROM {S}.chunks c WHERE c.source_id = :s AND c.version = :v "
            f"AND {_SHA_SQL.format(col='c.text')} = :h "
            f"UNION ALL SELECT 1 FROM {S}.insights i WHERE i.source_id = :s "
            f"AND {_SHA_SQL.format(col='i.content_md')} = :h LIMIT 1"
        ),
        {"s": source_id, "v": version, "h": digest},
    ).first()
    return hit is not None


def check_passages(body: PassageCheckBody) -> list[dict[str, Any]]:
    source_ids = sorted({i.source_id for i in body.items})
    refs = sorted({i.ref for i in body.items})
    out: list[dict[str, Any]] = []
    with sessions().begin() as db:
        sources = {
            r["id"]: r
            for r in db.execute(
                text(
                    f"SELECT id, title, current_version, deleted_at FROM {S}.sources "
                    f"WHERE workspace_id = :ws AND id = ANY(:ids)"
                ),
                {"ws": body.workspace_id, "ids": source_ids},
            ).mappings()
        }
        chunks = {
            r["id"]: r
            for r in db.execute(
                text(f"SELECT id, source_id, version, text FROM {S}.chunks WHERE id = ANY(:ids)"),
                {"ids": refs},
            ).mappings()
        }
        insights = {
            r["id"]: r
            for r in db.execute(
                text(f"SELECT id, source_id, content_md FROM {S}.insights WHERE id = ANY(:ids)"),
                {"ids": refs},
            ).mappings()
        }
        stored = {
            (r["source_id"], r["version"]): r["purged_at"]
            for r in db.execute(
                text(
                    f"SELECT source_id, version, purged_at FROM {S}.source_versions "
                    f"WHERE source_id = ANY(:ids)"
                ),
                {"ids": source_ids},
            ).mappings()
        }
        for item in body.items:
            src = sources.get(item.source_id)
            state: State
            if src is None or src["deleted_at"] is not None:
                state = "removed"
            else:
                chunk = chunks.get(item.ref)
                ins = insights.get(item.ref)
                held: str | None = None  # the text under this id in the current version, if any
                read = _READ_REF.match(item.ref)
                if read is not None and read.group("source") == item.source_id:
                    held = _read_range(
                        item.source_id,
                        int(src["current_version"] or 0),
                        int(read.group("start")),
                        int(read.group("end")),
                    )
                elif (
                    chunk is not None
                    and chunk["source_id"] == item.source_id
                    and chunk["version"] == src["current_version"]
                ):
                    held = chunk["text"]
                elif ins is not None and ins["source_id"] == item.source_id:
                    held = ins["content_md"]
                same = held is not None and (item.text_sha256 is None or sha256(held) == item.text_sha256)
                state = "current" if same else "changed"
                if (
                    state == "changed"
                    and item.text_sha256 is not None
                    and _moved(db, item.source_id, int(src["current_version"] or 0), item.text_sha256)
                ):
                    state = "current"
            cited = item.version if item.version is not None else version_of_chunk_id(item.ref)
            kept = (
                src is not None
                and cited is not None
                and (item.source_id, cited) in stored
                and stored[(item.source_id, cited)] is None
                and repo.markdown_path(item.source_id, cited).is_file()
            )
            out.append(
                {
                    "ref": item.ref,
                    "source_id": item.source_id,
                    "state": state,
                    "cited_version": cited,
                    "current_version": int(src["current_version"] or 0) if src is not None else None,
                    "version_kept": bool(kept),
                    "source_title": src["title"] if src is not None else None,
                    "deleted_at": (
                        src["deleted_at"].isoformat() if src is not None and src["deleted_at"] else None
                    ),
                }
            )
    return out


@router.post("/passages/check")
def passages_check(body: PassageCheckBody) -> dict[str, Any]:
    return {"items": check_passages(body)}


class PassageVersionsBody(BaseModel):
    workspace_id: str = Field(min_length=1, max_length=200)
    refs: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(max_length=500)


@router.post("/passages/versions")
def passages_versions(body: PassageVersionsBody) -> dict[str, Any]:
    """Which version of its source each cited chunk is in (Core keeps those from the versions purge)."""
    if not body.refs:
        return {"items": []}
    with sessions().begin() as db:
        rows = db.execute(
            text(
                f"SELECT c.id, c.source_id, c.version FROM {S}.chunks c "
                f"JOIN {S}.sources s ON s.id = c.source_id "
                f"WHERE s.workspace_id = :ws AND c.id = ANY(:refs)"
            ),
            {"ws": body.workspace_id, "refs": body.refs},
        ).all()
    return {"items": [{"ref": r[0], "source_id": r[1], "version": int(r[2])} for r in rows]}


@router.get("/notebooks/{notebook_id}/languages")
def notebook_languages(notebook_id: str, workspace_id: str | None = None) -> dict[str, Any]:
    params: dict[str, Any] = {"nb": notebook_id}
    ws = ""
    if workspace_id is not None:
        ws = " AND s.workspace_id = :ws"
        params["ws"] = workspace_id
    with sessions().begin() as db:
        rows = db.execute(
            text(
                f"SELECT s.language, count(*) AS n FROM {S}.notebook_sources ns "
                f"JOIN {S}.sources s ON s.id = ns.source_id "
                f"WHERE ns.notebook_id = :nb AND ns.context_level <> 'off' AND s.deleted_at IS NULL "
                f"AND s.status = 'ready' AND s.language IS NOT NULL{ws} "
                f"GROUP BY s.language ORDER BY count(*) DESC, s.language"
            ),
            params,
        ).all()
    settings = get_settings()
    active = reembed.active_model_key()
    if active is not None:
        model, multilingual = embed_mod.key_name(active)
    else:  # nothing adopted yet: the model that will be, from Core's configuration or the environment
        spec = embed_mod.effective_config().primary
        model = spec.provider_model if spec.via == "fastembed" else spec.name
        multilingual = spec.multilingual or language.is_multilingual(model)
    return {
        "languages": [{"code": str(lang), "sources": int(n)} for lang, n in rows],
        "mixed": len(rows) > 1,
        "embedder": {"model": model, "multilingual": multilingual},
        "multilingual_option": None if multilingual else settings.multilingual_embed_model,
    }
