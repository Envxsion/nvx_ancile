"""
------------------------------------------------------------------
 Title    |  Chunk context: a model-written line that situates a passage
 Ref      |  spec SR4 (D6) · prompts/knowledge/contextual-blurb.md
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Contextual retrieval. Every passage already carries the
          |  "title › heading" line (enrich.blurb_for). In quiet
          |  moments a small model on this computer adds one or two
          |  sentences saying what the document is and what the passage
          |  is about, which helps both keyword and meaning search find
          |  it. The line is index text only: nothing returns it to a
          |  caller as a passage.
 How      |  The worker's last step (jobs.Worker._main: after claim,
          |  re-embed and maintenance, so it starves none) calls step()
          |  for one batch of up to 8 passages of one source, newest
          |  source first, through Core's chat endpoint on the
          |  knowledge.context task class with metadata.priority
          |  "background". Core admits it only when the computer is
          |  quiet, and only to a model on this computer.
          |    chunks.context_blurb  title line, newline, the model's
          |                          text, in all at most 400 characters
          |    chunks.context_model  the model Core used, or 'skipped'
          |                          when it gave nothing usable (so it
          |                          is not tried forever)
          |    chunks.context_rev    +1 in the same UPDATE: vectors made
          |                          from the old line are stale and
          |                          the backfill re-makes them in place
          |    tsv                   regenerates by itself
          |  States (status().state): off (the chunk_context automation
          |  is off) · working · waiting (Core said busy, or could not
          |  be reached) · no_model (no local model is ready, or Core
          |  refused: idle for 10 minutes, silently) · limit (per_day
          |  passages written today, UTC; carries on tomorrow) · done.
 Note     |  A failed passage never fails ingestion: ingestion does not
          |  call this. A passage the model could not answer is
          |  skipped, not retried.
------------------------------------------------------------------
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from sqlalchemy import text

from .. import automations
from ..core_client import BackgroundBusy, ModelNotConfigured, sync_client
from ..db import sessions
from ..errors import AncileError
from ..obs import get_logger
from ..settings import get_settings
from ..sources import repo
from . import homes
from .chunk import outline
from .enrich import blurb_for

log = get_logger("context")

S = "knowledge"
TASK_CLASS = "knowledge.context"
PROMPT_FILE = "contextual-blurb.md"
BATCH = 8
MAX_BLURB = 400  # the whole line: title › heading, a newline, and the model's sentences
MAX_TITLE_LINE = 160
OUTLINE_CHARS = 2000
MAX_TOKENS = 200
SKIPPED = "skipped"
NO_MODEL_BACKOFF_S = 600.0
ERROR_BACKOFF_S = 60.0
IDLE_PROBE_S = 30.0  # nothing to do: look again after this
LIMIT_PROBE_S = 60.0

_lock = threading.Lock()
_state = "waiting"
_not_before = 0.0  # monotonic: step() does nothing before this
_template: str | None = None


# ---- the prompt -----------------------------------------------------------------------------


def prompts_dir() -> Path:
    """KNOWLEDGE_PROMPTS_DIR, else ./prompts, else the checkout this code runs from, else /app/prompts."""
    candidates: list[Path] = []
    configured = get_settings().prompts_dir
    if configured is not None:
        candidates.append(configured)
    candidates += [
        Path.cwd() / "prompts",
        Path(__file__).resolve().parents[4] / "prompts",
        Path("/app/prompts"),
    ]
    for candidate in candidates:
        if (candidate / "knowledge" / PROMPT_FILE).is_file():
            return candidate
    raise AncileError(
        "context.prompt_missing",
        "The prompt for passage context is missing",
        "Set KNOWLEDGE_PROMPTS_DIR to the folder that holds knowledge/contextual-blurb.md.",
        status=500,
        error_class="permanent",
    )


def load_template() -> str:
    """The prompt body from prompts/knowledge/contextual-blurb.md, without its front matter."""
    global _template
    if _template is None:
        raw = (prompts_dir() / "knowledge" / PROMPT_FILE).read_text(encoding="utf-8").replace("\r\n", "\n")
        if raw.startswith("---\n"):
            end = raw.find("\n---\n", 4)
            raw = raw[end + 5 :] if end != -1 else raw
        _template = raw.strip()
    return _template


_VARIABLE = re.compile(r"\{\{\s*(\w+)\s*\}\}")


def render(template: str, **values: str) -> str:
    """Fill {{name}} in one pass, so a document that contains "{{chunk}}" cannot rewrite the prompt."""
    return _VARIABLE.sub(lambda m: values.get(m.group(1), m.group(0)), template)


def document_outline(title: str, markdown: str, cap: int = OUTLINE_CHARS) -> str:
    """The source title and its headings, indented by level, whole lines only, at most `cap` characters."""
    lines = [title.strip()]
    for h in outline(markdown):
        level = h["level"]
        depth = max(0, (level if isinstance(level, int) else 1) - 1)
        lines.append(f"{'  ' * depth}- {h['title']}")
    out: list[str] = []
    used = 0
    for line in lines:
        used += len(line) + 1
        if used > cap and out:
            break
        out.append(line[:cap])
    return "\n".join(out)


# ---- the line itself ------------------------------------------------------------------------


def _cut(value: str, room: int) -> str:
    """At most `room` characters, ending at a word and an ellipsis when it had to be cut."""
    if len(value) <= room:
        return value
    head = value[: max(1, room - 1)]
    if " " in head:
        head = head.rsplit(" ", 1)[0]
    return head.rstrip(" ,;:.") + "…"


def compose_blurb(title: str, heading_path: list[str], model_text: str) -> str | None:
    """
    The "title › heading" line, then what the model said: newlines collapsed, the whole at most 400
    characters. None when the model said nothing usable (the passage is skipped, never given a bare line).
    """
    extra = re.sub(r"\s+", " ", model_text).strip().strip("\"'").strip()
    if not extra:
        return None
    line = _cut(blurb_for(title, heading_path), MAX_TITLE_LINE)
    if not line:
        return _cut(extra, MAX_BLURB)
    return f"{line}\n{_cut(extra, MAX_BLURB - len(line) - 1)}"


# ---- state ----------------------------------------------------------------------------------


def _set(state: str, wait_s: float = 0.0) -> None:
    global _state, _not_before
    with _lock:
        if state != _state:
            log.debug("chunk context", state=state)
        _state = state
        _not_before = time.monotonic() + wait_s if wait_s else 0.0


def due_in_s() -> float | None:
    """Seconds until step() will do anything; None when it has no wait of its own (it is free to run now)."""
    with _lock:
        if _not_before <= 0.0:
            return None
        return max(0.0, _not_before - time.monotonic())


def nudge() -> None:
    """New passages arrived: look for work now instead of at the next probe."""
    global _not_before
    with _lock:
        _not_before = 0.0


def reset() -> None:
    """Forget the runtime state (tests)."""
    global _state, _not_before, _template
    with _lock:
        _state, _not_before, _template = "waiting", 0.0, None


def _used_today(db: Any) -> int:
    return int(
        db.execute(
            text(
                f"SELECT coalesce(max(passages), 0) FROM {S}.context_usage "
                f"WHERE day = (now() AT TIME ZONE 'UTC')::date"
            )
        ).scalar_one()
    )


def remaining_today(per_day: int) -> int:
    """Passages the limit still allows today (UTC)."""
    with sessions().begin() as db:
        return per_day - _used_today(db)


def status() -> dict[str, Any]:
    """The chunk context part of GET /embeddings (EmbeddingStatus.context)."""
    cfg = automations.current().chunk_context
    with sessions().begin() as db:
        total, done = db.execute(
            text(
                f"SELECT count(*), count(c.context_model) FROM {S}.chunks c "
                f"JOIN {S}.sources s ON s.id = c.source_id AND c.version = s.current_version "
                f"WHERE s.deleted_at IS NULL AND s.status = 'ready' AND c.parent_id IS NOT NULL"
            )
        ).one()
        today = _used_today(db)
    with _lock:
        runtime = _state
    if not cfg.enabled:
        state = "off"
    elif int(total) == int(done):
        state = "done"
    elif today >= cfg.per_day:
        state = "limit"
    else:
        state = runtime if runtime in ("working", "waiting", "no_model") else "waiting"
    return {
        "enabled": cfg.enabled,
        "state": state,
        "done": int(done),
        "total": int(total),
        "today": today,
        "per_day": cfg.per_day,
    }


# ---- one batch ------------------------------------------------------------------------------


@dataclass(frozen=True)
class Passage:
    id: str
    text: str
    heading_path: list[str]


@dataclass(frozen=True)
class Batch:
    source_id: str
    title: str
    version: int
    notebook_ids: tuple[str, ...]
    passages: list[Passage]


def next_batch(limit: int) -> Batch | None:
    """Up to `limit` passages of the newest-updated ready source that still has some without a line."""
    with sessions().begin() as db:
        src = db.execute(
            text(
                f"SELECT s.id, s.title, s.current_version FROM {S}.sources s "
                f"WHERE s.deleted_at IS NULL AND s.status = 'ready' AND s.current_version > 0 "
                f"AND EXISTS (SELECT 1 FROM {S}.chunks c WHERE c.source_id = s.id "
                f"  AND c.version = s.current_version AND c.context_model IS NULL "
                f"  AND c.parent_id IS NOT NULL) "
                f"ORDER BY s.updated_at DESC, s.id LIMIT 1"
            )
        ).first()
        if src is None:
            return None
        rows = db.execute(
            text(
                f"SELECT c.id, c.text, c.heading_path FROM {S}.chunks c "
                f"WHERE c.source_id = :sid AND c.version = :v AND c.context_model IS NULL "
                f"AND c.parent_id IS NOT NULL ORDER BY c.ordinal LIMIT :n"
            ),
            {"sid": src[0], "v": src[2], "n": limit},
        ).all()
        notebooks = homes.notebook_ids(db, str(src[0]))
    return Batch(
        str(src[0]),
        str(src[1]),
        int(src[2]),
        notebooks,
        [Passage(str(r[0]), str(r[1]), list(r[2] or [])) for r in rows],
    )


def _outline_for(batch: Batch) -> str:
    try:
        markdown = repo.read_markdown(repo.markdown_path(batch.source_id, batch.version))
    except OSError:
        markdown = ""  # the original is gone: the title alone still situates the passage
    return document_outline(batch.title, markdown)


def _store(passage_id: str, blurb: str | None, model: str) -> None:
    """The new line, or 'skipped'; and one more passage counted against today's limit."""
    with sessions().begin() as db:
        if blurb is None:
            db.execute(
                text(f"UPDATE {S}.chunks SET context_model = :m WHERE id = :id AND context_model IS NULL"),
                {"m": SKIPPED, "id": passage_id},
            )
        else:
            db.execute(
                text(
                    f"UPDATE {S}.chunks SET context_blurb = :b, context_model = :m, "
                    f"context_rev = context_rev + 1 WHERE id = :id AND context_model IS NULL"
                ),
                {"b": blurb, "m": model, "id": passage_id},
            )
        db.execute(
            text(
                f"INSERT INTO {S}.context_usage (day, passages) VALUES ((now() AT TIME ZONE 'UTC')::date, 1) "
                f"ON CONFLICT (day) DO UPDATE SET passages = {S}.context_usage.passages + 1"
            )
        )


def step() -> bool:
    """
    One batch. True when passages were written (the worker comes straight back), False when there is
    nothing to do now: the automation is off, the limit is reached, Core is busy or has no model, or
    every passage has its line. It never raises for the model being away.
    """
    with _lock:
        if time.monotonic() < _not_before:
            return False
    cfg = automations.current().chunk_context
    if not cfg.enabled:
        _set("off", IDLE_PROBE_S)
        return False
    remaining = remaining_today(cfg.per_day)
    if remaining <= 0:
        _set("limit", LIMIT_PROBE_S)
        return False
    batch = next_batch(min(BATCH, remaining))
    if batch is None or not batch.passages:
        _set("done", IDLE_PROBE_S)
        return False
    try:
        template = load_template()
        document = _outline_for(batch)
        client = sync_client()
        metadata = {
            "purpose": "knowledge",
            "priority": "background",
            "source_id": batch.source_id,
            "notebook_ids": ",".join(batch.notebook_ids),
        }
        written = 0
        for p in batch.passages:
            blurb: str | None
            try:
                prompt = render(template, document_title=batch.title, document_outline=document, chunk=p.text)
                messages = [{"role": "user", "content": prompt}]
                result = client.chat_result(messages, TASK_CLASS, metadata, MAX_TOKENS)
                blurb, model = compose_blurb(batch.title, p.heading_path, result.text), result.model
            except AncileError:
                raise
            except Exception as exc:  # a passage this model cannot handle is skipped, not tried forever
                log.warning("passage skipped", error=type(exc).__name__)
                blurb, model = None, None
            _store(p.id, blurb, (model or TASK_CLASS) if blurb is not None else SKIPPED)
            written += 1
    except BackgroundBusy as busy:
        _set("waiting", busy.retry_after_s)
        return False
    except ModelNotConfigured:
        _set("no_model", NO_MODEL_BACKOFF_S)
        return False
    except AncileError as err:
        if err.retryable:
            _set("waiting", ERROR_BACKOFF_S)
        else:
            _set("no_model", NO_MODEL_BACKOFF_S)
        return False
    _set("working")
    return written > 0
