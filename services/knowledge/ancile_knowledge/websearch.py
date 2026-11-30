"""
------------------------------------------------------------------
 Title    |  Free web search (DDGS)
 Ref      |  docs/search.md (Free web search), ROADMAP WB3 (search
          |  rotator) · spec NW1 4b
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  A web search engine that needs no key and no set-up, for
          |  any model: the DDGS metasearch library (MIT) tries
          |  DuckDuckGo, Bing, Google, Brave, Mojeek and others in turn
          |  (backend "auto") and falls back on errors. Core's search
          |  layer asks for it as the engine `ddgs`.
 How      |  POST /kn/v1/websearch takes the query and gives back
          |  results, and, in `skipped`, every backend that throttled,
          |  showed a robot check or timed out, with its reason, so the
          |  search's diagnostics can say so. A robot check is never
          |  solved and never got round: that backend is skipped, and
          |  when every backend refuses, the state says `throttled` or
          |  `blocked` and Core rests the engine. Only the query leaves
          |  this computer (through Core's proxy when one is set); it is
          |  never logged. Calls run one at a time so the backends are
          |  not hit in a burst, and a timeout is retried once through
          |  resilience.
 Note     |  DDGS drops the failure of one backend into its own log
          |  rather than its result, so a handler on its logger reads
          |  the names back for the duration of one call. ddgs is
          |  pinned to an exact version in pyproject.toml; its
          |  backends change often, so a bump is a reviewed change.
------------------------------------------------------------------
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable
from typing import Any, Literal

from ddgs import DDGS
from ddgs.exceptions import DDGSException, RatelimitException, TimeoutException
from fastapi import APIRouter
from pydantic import BaseModel, Field

from .obs import get_logger
from .resilience import RetryableError, RetryPolicy, retry_sync

log = get_logger("websearch")

router = APIRouter()

Reason = Literal["rate_limit", "bot_check", "timeout", "error"]

# One search at a time: the backends are public pages, and a burst is how a robot check starts.
_LOCK = threading.Lock()
# Tests replace this so a retry does not wait.
_SLEEP: Callable[[float], None] = time.sleep

_BOT = re.compile(
    r"captcha|robot|anomal|unusual traffic|are you human|verify you|access denied|\b403\b", re.I
)
_RATE = re.compile(r"ratelimit|rate limit|too many requests|\b429\b|\b202\b|\b503\b", re.I)
_SLOW = re.compile(r"timed out|timeout", re.I)


class WebSearchRequest(BaseModel):
    query: str = Field(min_length=1, max_length=400)
    kind: Literal["general", "news"] = "general"
    max_results: int = Field(default=10, ge=1, le=30)
    safesearch: Literal["on", "moderate", "off"] = "moderate"
    region: str = Field(default="wt-wt", max_length=12)
    # Core's http proxy setting, when the person set one: every search goes through it.
    proxy: str | None = Field(default=None, max_length=500)
    timeout_s: float = Field(default=4.0, ge=1.0, le=10.0)


def classify(text: str, exc: BaseException | None = None) -> Reason:
    """The kind of refusal in a backend's failure. A robot check outranks a rate limit: it rests longer."""
    if _BOT.search(text):
        return "bot_check"
    if isinstance(exc, RatelimitException) or _RATE.search(text):
        return "rate_limit"
    if isinstance(exc, TimeoutException) or _SLOW.search(text):
        return "timeout"
    return "error"


_NOTE: dict[Reason, str] = {
    "rate_limit": "It asked us to slow down, so it was skipped.",
    "bot_check": "It showed a robot check, which is never solved, so it was skipped.",
    "timeout": "It did not answer in time, so it was skipped.",
    "error": "It did not answer, so it was skipped.",
}


class _Catcher(logging.Handler):
    """Reads DDGS's "Error in engine X: ..." lines for one call, so a skipped backend can be named."""

    def __init__(self) -> None:
        super().__init__(level=logging.INFO)
        self.skipped: dict[str, Reason] = {}

    def emit(self, record: logging.LogRecord) -> None:
        if record.msg != "Error in engine %s: %r" or not isinstance(record.args, tuple):
            return
        name, err = str(record.args[0]), record.args[1]
        exc = err if isinstance(err, BaseException) else None
        self.skipped.setdefault(name, classify(f"{type(err).__name__} {err}", exc))


def _ddgs_loggers() -> list[logging.Logger]:
    return [logging.getLogger("ddgs"), logging.getLogger("ddgs.ddgs")]


def _run_once(req: WebSearchRequest, catcher: _Catcher) -> list[dict[str, Any]]:
    """One DDGS call. A timeout raises RetryableError (retried once); the caller reads the rest."""
    client = DDGS(proxy=req.proxy, timeout=max(1, round(req.timeout_s)))
    try:
        if req.kind == "news":
            return list(
                client.news(
                    req.query,
                    region=req.region,
                    safesearch=req.safesearch,
                    max_results=req.max_results,
                    backend="auto",
                )
            )
        return list(
            client.text(
                req.query,
                region=req.region,
                safesearch=req.safesearch,
                max_results=req.max_results,
                backend="auto",
            )
        )
    except TimeoutException as exc:
        # Only a pure timeout (no backend named a refusal) is worth another go.
        if not catcher.skipped or all(r == "timeout" for r in catcher.skipped.values()):
            raise RetryableError(str(exc), "transient") from exc
        raise


def _result(kind: str, raw: dict[str, Any]) -> dict[str, Any] | None:
    url = raw.get("href") or raw.get("url")
    if not isinstance(url, str) or not re.match(r"^https?://\S+$", url.strip()):
        return None
    published = raw.get("date")
    return {
        "url": url.strip()[:2000],
        "title": str(raw.get("title") or "")[:300],
        "snippet": str(raw.get("body") or "")[:400],
        "published": published if kind == "news" and isinstance(published, str) else None,
        "source": str(raw["source"])[:120] if isinstance(raw.get("source"), str) else None,
    }


def web_search(req: WebSearchRequest) -> dict[str, Any]:
    """Run the search; never raises for a refusal (that is a `state`), only for a bug."""
    started = time.monotonic()
    catcher = _Catcher()
    loggers = _ddgs_loggers()
    saved = [(lg.level, lg.propagate) for lg in loggers]
    state: str
    raw: list[dict[str, Any]] = []
    why = ""
    with _LOCK:
        for lg in loggers:
            lg.setLevel(logging.INFO)
            lg.propagate = False
            lg.addHandler(catcher)
        try:
            raw = retry_sync(
                lambda: _run_once(req, catcher),
                target="ddgs",
                policy=RetryPolicy(base_ms=300, cap_ms=600, max_attempts=2),
                deadline=started + req.timeout_s + 2,
                sleep=_SLEEP,
            )
            state = "ok"
        except RatelimitException as exc:
            state, why = "throttled", str(exc)
        except DDGSException as exc:
            text = f"{type(exc).__name__} {exc}"
            if "no results found" in text.lower() and not catcher.skipped:
                state = "empty"
            else:
                reason = classify(text, exc)
                state = {"bot_check": "blocked", "rate_limit": "throttled"}.get(reason, "unavailable")
                why = str(exc)
        except Exception as exc:  # AncileError from retry_sync, or a library bug: say so, do not guess
            state, why = "unavailable", str(exc)
            log.warning("ddgs.failed", error=type(exc).__name__)
        finally:
            for lg, (level, propagate) in zip(loggers, saved, strict=True):
                lg.removeHandler(catcher)
                lg.setLevel(level)
                lg.propagate = propagate

    results = [r for x in raw if (r := _result(req.kind, x))][: req.max_results]
    if state == "ok" and not results:
        state = "empty"
    skipped = [
        {"backend": name, "reason": reason, "note": _NOTE[reason]} for name, reason in catcher.skipped.items()
    ]
    # Every backend refused: say which kind of refusal decides the rest.
    if state == "unavailable" and skipped:
        kinds = {s["reason"] for s in skipped}
        state = "blocked" if "bot_check" in kinds else "throttled" if "rate_limit" in kinds else state
    log.info("ddgs.done", state=state, count=len(results), skipped=len(skipped))
    return {
        "state": state,
        "results": results,
        "skipped": skipped,
        "note": why[:200] if why and state not in ("ok", "empty") else None,
        "ms": int((time.monotonic() - started) * 1000),
    }


@router.post("/websearch")
def websearch(body: WebSearchRequest) -> dict[str, Any]:
    return web_search(body)
