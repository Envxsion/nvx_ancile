"""
------------------------------------------------------------------
 Title    |  Home keys: which model's vectors a source lives under
 Ref      |  spec SR4 (D4) · alembic 0008 (sources.embed_local)
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  When the primary embedding model leaves this computer, a
          |  source that is private (or linked to nothing) must never
          |  reach it. Such a source lives under the local companion's
          |  model; every other source lives under the primary's.
 How      |  split_for(key)   whether a model key leaves this computer
          |                   (the configuration says so, or the key
          |                   was made by a model that does)
          |  sources.embed_local  the last verdict: true = kept local.
          |                   A source's home key is the local
          |                   companion's when it is set, else the
          |                   target model's. Without a split there is
          |                   one index and the flag means nothing.
          |  Core decides, per call, from the notebook ids Knowledge
          |  sends: KeptLocal on a call sets the flag and is
          |  remembered for 60 s in memory, so a source being embedded
          |  in batches asks once. A source linked to no notebook is
          |  kept local without asking. The backfill (reembed.py) asks
          |  again for flagged sources once the verdict is old, and
          |  clears the flag when Core now allows it.
 Note     |  Aliases in the SQL: c = chunks, s = sources.
------------------------------------------------------------------
"""

from __future__ import annotations

import threading
import time

from sqlalchemy import text
from sqlalchemy.orm import Session

from ..db import sessions
from ..obs import get_logger
from . import embed as embed_mod

log = get_logger("homes")

S = "knowledge"
VERDICT_S = 60.0

_lock = threading.Lock()
_verdicts: dict[str, tuple[float, bool]] = {}


def split_for(model_key: str | None) -> bool:
    """Whether vectors toward this model can leave this computer (kept-local sources then need a home)."""
    if embed_mod.split_mode():
        return True
    return model_key is not None and not embed_mod.is_local_key(model_key)


def remember_verdict(source_id: str, kept_local: bool) -> None:
    with _lock:
        _verdicts[source_id] = (time.monotonic() + VERDICT_S, kept_local)


def verdict(source_id: str) -> bool | None:
    """Core's last answer for this source if it is under a minute old: True kept local, False allowed."""
    with _lock:
        held = _verdicts.get(source_id)
        if held is None:
            return None
        if held[0] < time.monotonic():
            del _verdicts[source_id]
            return None
        return held[1]


def forget_verdicts() -> None:
    """Ask Core afresh (a scope changed, or tests)."""
    with _lock:
        _verdicts.clear()


def home_sql(split: bool) -> str:
    """The model_key a passage vector lives under: `:tk` (the target), or `:lk` for a kept-local source."""
    return "CASE WHEN s.embed_local THEN :lk ELSE :tk END" if split else ":tk"


def fresh_sql(split: bool) -> str:
    """True when a passage has a vector under its home key made from its current context line."""
    return (
        f"EXISTS (SELECT 1 FROM {S}.chunk_embeddings e WHERE e.chunk_id = c.id "
        f"AND e.model_key = {home_sql(split)} AND e.context_rev >= c.context_rev)"
    )


def params(target: str, split: bool) -> dict[str, str]:
    out = {"tk": target}
    if split:
        out["lk"] = embed_mod.local_key()
    return out


def notebook_ids(db: Session, source_id: str) -> tuple[str, ...]:
    rows = db.execute(
        text(f"SELECT notebook_id FROM {S}.notebook_sources WHERE source_id = :id ORDER BY notebook_id"),
        {"id": source_id},
    ).scalars()
    return tuple(str(r) for r in rows)


def source_state(db: Session, source_id: str) -> tuple[bool, tuple[str, ...]]:
    """(kept local at the last verdict, every notebook the source is linked to)."""
    flag = db.execute(text(f"SELECT embed_local FROM {S}.sources WHERE id = :id"), {"id": source_id}).scalar()
    local = bool(flag) or verdict(source_id) is True
    return local, notebook_ids(db, source_id)


def set_embed_local(source_id: str, value: bool) -> None:
    with sessions().begin() as db:
        db.execute(
            text(f"UPDATE {S}.sources SET embed_local = :v WHERE id = :id AND embed_local <> :v"),
            {"id": source_id, "v": value},
        )
    remember_verdict(source_id, value)


def mark_kept_local(source_id: str) -> None:
    """Core said this source stays on this computer: its home is the local model from now on."""
    set_embed_local(source_id, True)
    log.info("source kept local", source_id=source_id)
