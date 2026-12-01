"""
------------------------------------------------------------------
 Title    |  Core client: every model call goes through the Gateway
 Ref      |  DESIGN.md §1.2 (D5), §4.2 · spec SR4 (D3, D4, D6)
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Knowledge never talks to a model provider directly (the
          |  local fastembed embedder aside). Chat and embeddings go
          |  to Core's internal OpenAI-compatible endpoints, so
          |  fallbacks, budgets, privacy and the "why" view cover them.
 How      |  httpx with the service token and propagated traceparent.
          |  Retries via resilience.retry; a breaker per Core.
          |    CoreClient      async, for request handlers
          |    CoreSyncClient  sync, for ingest, re-embed, search and
          |                    the chunk context job (retry_sync)
          |  Core's answers become one exception each, so callers
          |  decide what to do without reading status codes:
          |    KeptLocal         403 embed.kept_local: a notebook of
          |                      this source stays on this computer;
          |                      embed it with the local model (not
          |                      retried)
          |    BackgroundBusy    429 gateway.busy: the computer is not
          |                      quiet; wait retry_after_s
          |    ModelNotConfigured 503 model_not_configured: no local
          |                      model is ready for this task class
          |    embed.model_missing, embed.pro_needed, embed.budget,
          |    embed.unavailable (retryable) as AncileError
 Note     |  Every call carries metadata {purpose, notebook_ids,
          |  source_id, input_type, priority}: Core enforces privacy
          |  per call from notebook_ids and refuses a cloud embedder
          |  when it is empty. Texts are never logged.
------------------------------------------------------------------
"""

from __future__ import annotations

import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import httpx

from .errors import AncileError
from .obs import get_logger, outbound_headers
from .resilience import (
    CircuitBreaker,
    RetryableError,
    RetryPolicy,
    classify_status,
    retry,
    retry_sync,
)
from .settings import get_settings

log = get_logger("core_client")

EMBED_TIMEOUT_S = 30.0  # one batch of documents
QUERY_TIMEOUT_S = 8.0  # a search query: after this, search answers by keywords
CHAT_TIMEOUT_S = 60.0
DEFAULT_BUSY_RETRY_S = 30.0
# Three tries over a few seconds: an ingest stage is waiting, and a source that cannot be embedded
# finishes as "ready for keyword search" and is filled later, so there is no point in waiting longer.
SYNC_POLICY = RetryPolicy(base_ms=500, factor=2.0, cap_ms=4000, max_attempts=3)


class KeptLocal(AncileError):
    """Core refused a non-local model for this source: one of its notebooks stays on this computer."""

    def __init__(self, detail: str | None = None) -> None:
        super().__init__(
            "embed.kept_local",
            "This source stays on this computer",
            "It is embedded with the model on this computer instead.",
            status=403,
            retryable=False,
            error_class="policy",
            detail=detail,
        )


class BackgroundBusy(AncileError):
    """Core only admits background work when the computer is quiet; try again after retry_after_s."""

    def __init__(self, retry_after_s: float = DEFAULT_BUSY_RETRY_S) -> None:
        super().__init__(
            "gateway.busy",
            "The computer is busy",
            "Background work waits until it is quiet.",
            status=429,
            retryable=True,
            error_class="capacity",
        )
        self.retry_after_s = retry_after_s


class ModelNotConfigured(AncileError):
    """No local model is ready for this task class (the context job idles, silently)."""

    def __init__(self, detail: str | None = None) -> None:
        super().__init__(
            "model.not_configured",
            "No model is ready for this",
            "Add a local model in Settings → Models → Your models.",
            status=503,
            retryable=False,
            error_class="permanent",
            detail=detail,
        )


def unavailable(detail: str | None = None) -> AncileError:
    return AncileError(
        "embed.unavailable",
        "The embedding model is unavailable",
        "Retry, or change the embedder in Settings. Text search still works meanwhile.",
        status=503,
        retryable=True,
        error_class="transient",
        detail=detail,
    )


def model_missing(label: str) -> AncileError:
    return AncileError(
        "embed.model_missing",
        f"{label} is not available in Ollama",
        "Pull it in Settings → Models → Your models, then choose it again.",
        status=409,
        error_class="permanent",
    )


def pro_needed(label: str) -> AncileError:
    return AncileError(
        "embed.pro_needed",
        f"{label} needs a Pro licence",
        "Renew the licence, or choose a model that runs on this computer.",
        status=402,
        error_class="policy",
    )


def budget_reached(label: str) -> AncileError:
    return AncileError(
        "embed.budget",
        f"The monthly limit is reached for {label}",
        "Raise the limit in Settings → Models → Spend and limits, "
        "or choose a model that runs on this computer.",
        status=402,
        retryable=True,
        error_class="capacity",
    )


def _rejected(status: int, detail: str) -> AncileError:
    return AncileError(
        "core.rejected",
        "Core refused the request",
        "Check ANCILE_SERVICE_TOKEN matches on both services, then retry.",
        status=502,
        error_class="permanent",
        detail=f"HTTP {status}: {detail}"[:300],
    )


def _error_parts(r: httpx.Response) -> tuple[str, str, str]:
    """(code, type, message) of Core's error body. OpenAI-shaped and Ancile-shaped bodies both read."""
    try:
        body = r.json()
    except ValueError:
        return "", "", ""
    err = body.get("error") if isinstance(body, dict) else None
    if isinstance(err, str):
        return "", "", err
    if not isinstance(err, dict):
        return "", "", ""
    message = err.get("message") or err.get("title") or err.get("detail")
    return str(err.get("code") or ""), str(err.get("type") or ""), str(message or "")


def _retry_after(r: httpx.Response) -> float | None:
    raw = r.headers.get("retry-after")
    try:
        return float(raw) if raw else None
    except ValueError:
        return None


def map_failure(r: httpx.Response, label: str) -> Exception:
    """
    The exception for a non-2xx answer from Core. A RetryableError is for the retry loop
    (it becomes embed.unavailable when the tries run out); everything else is final.
    """
    status = r.status_code
    code, kind, message = _error_parts(r)
    if status == 403 and code == "embed.kept_local":
        return KeptLocal(message or None)
    if status == 429 and code == "gateway.busy":
        return BackgroundBusy(_retry_after(r) or DEFAULT_BUSY_RETRY_S)
    if status in (404, 409) and code == "embed.model_missing":
        return model_missing(label)
    if status == 402:
        return pro_needed(label) if code == "pro.feature_required" else budget_reached(label)
    if status == 503 and kind == "model_not_configured":
        return ModelNotConfigured(message or None)
    if status == 429 or status >= 500:
        return RetryableError(f"core returned {status}", classify_status(status), _retry_after(r))
    return _rejected(status, message or code or "no detail")


@dataclass(frozen=True)
class ChatResult:
    text: str
    model: str | None
    # OpenAI's word for why it stopped: stop, length, tool_calls, content_filter. None when Core did not say.
    finish_reason: str | None = None


class CoreSyncClient:
    """Synchronous calls to Core's internal OpenAI-compatible endpoints."""

    def __init__(
        self,
        base_url: str,
        token: str,
        *,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
        policy: RetryPolicy = SYNC_POLICY,
    ) -> None:
        self._base = base_url.rstrip("/")
        self._token = token
        self._http = httpx.Client(timeout=EMBED_TIMEOUT_S, transport=transport)
        self._sleep = sleep
        self._policy = policy
        self.breaker = CircuitBreaker(target="core")

    def close(self) -> None:
        self._http.close()

    def _post(
        self, path: str, body: dict[str, Any], *, timeout_s: float, label: str, attempts: int | None
    ) -> dict[str, Any]:
        if not self.breaker.allow():
            raise unavailable("core circuit open")

        def call() -> dict[str, Any]:
            headers = {"authorization": f"Bearer {self._token}", **outbound_headers()}
            try:
                r = self._http.post(f"{self._base}{path}", json=body, headers=headers, timeout=timeout_s)
            except httpx.TransportError as exc:
                self.breaker.record(False)
                raise RetryableError(type(exc).__name__) from exc
            if r.status_code >= 400:
                failure = map_failure(r, label)
                # A refusal is Core answering; only an overload or a fault counts against it.
                self.breaker.record(not isinstance(failure, RetryableError))
                raise failure
            self.breaker.record(True)
            try:
                data: object = r.json()
            except ValueError:
                data = None
            if not isinstance(data, dict):
                raise AncileError(
                    "embed.bad_response",
                    "Core answered in an unexpected shape",
                    "Check that Core and Knowledge are the same version, then retry.",
                    status=502,
                    error_class="permanent",
                )
            return data

        policy = (
            self._policy
            if attempts is None
            else RetryPolicy(self._policy.base_ms, self._policy.factor, self._policy.cap_ms, attempts)
        )
        try:
            return retry_sync(call, target="core", policy=policy, sleep=self._sleep)
        except AncileError as exc:
            if exc.code == "dependency.unavailable":
                raise unavailable(f"core: {exc.error_class}") from exc
            raise

    def embed(
        self,
        model: str,
        texts: list[str],
        metadata: dict[str, str],
        *,
        timeout_s: float = EMBED_TIMEOUT_S,
        attempts: int | None = None,
        label: str | None = None,
    ) -> list[list[float]]:
        """One vector per text, in order. At most 256 texts per call (the caller batches)."""
        data = self._post(
            "/openai/embeddings",
            {"model": model, "input": texts, "metadata": metadata},
            timeout_s=timeout_s,
            label=label or model.split("/", 1)[-1],
            attempts=attempts,
        )
        rows = data.get("data")
        if not isinstance(rows, list) or len(rows) != len(texts):
            raise AncileError(
                "embed.bad_response",
                "Core returned the wrong number of vectors",
                "Retry. If it keeps happening, check Settings → Health → Logs for this trace id.",
                status=502,
                error_class="permanent",
            )
        ordered = sorted(rows, key=lambda d: int(d.get("index", 0)))
        return [[float(x) for x in d["embedding"]] for d in ordered]

    def chat_result(
        self,
        messages: list[dict[str, Any]],
        task_class: str,
        metadata: dict[str, str],
        max_tokens: int = 200,
        *,
        timeout_s: float = CHAT_TIMEOUT_S,
        model: str | None = None,
    ) -> ChatResult:
        """Model is a task class; Core's router resolves it to a chain. A `model` id is asked first."""
        data = self._post(
            "/openai/chat/completions",
            {
                "model": model or f"task:{task_class}",
                "messages": messages,
                "max_tokens": max_tokens,
                "metadata": metadata,
            },
            timeout_s=timeout_s,
            label=model or task_class,
            attempts=None,
        )
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError):
            content = None
        model = data.get("model")
        try:
            finish = data["choices"][0].get("finish_reason")
        except (KeyError, IndexError, TypeError, AttributeError):
            finish = None
        return ChatResult(str(content or ""), str(model) if model else None, str(finish) if finish else None)

    def chat(
        self,
        messages: list[dict[str, Any]],
        task_class: str,
        metadata: dict[str, str],
        max_tokens: int = 200,
    ) -> str:
        return self.chat_result(messages, task_class, metadata, max_tokens).text


_sync: CoreSyncClient | None = None
_sync_lock = threading.Lock()


def sync_client() -> CoreSyncClient:
    """The process-wide synchronous client, built from the settings on first use."""
    global _sync
    with _sync_lock:
        if _sync is None:
            s = get_settings()
            _sync = CoreSyncClient(s.core_internal_url, s.service_token)
        return _sync


def set_sync_client(client: CoreSyncClient | None) -> None:
    """Use this client for the process (tests). None restores the default."""
    global _sync
    with _sync_lock:
        _sync = client


class CoreClient:
    def __init__(self, base_url: str, token: str, timeout_s: float = 60) -> None:
        self._base = base_url.rstrip("/")
        self._token = token
        self._http = httpx.AsyncClient(timeout=timeout_s)
        self.breaker = CircuitBreaker(target="core")

    async def close(self) -> None:
        await self._http.aclose()

    async def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        if not self.breaker.allow():
            raise RetryableError("core circuit open", "capacity")

        async def call() -> dict[str, Any]:
            headers = {"authorization": f"Bearer {self._token}", **outbound_headers()}
            try:
                r = await self._http.post(f"{self._base}{path}", json=body, headers=headers)
            except httpx.TransportError as exc:
                self.breaker.record(False)
                raise RetryableError(str(exc)) from exc
            if r.status_code >= 400:
                cls = classify_status(r.status_code)
                self.breaker.record(cls not in ("transient", "capacity"))
                retry_after = r.headers.get("retry-after")
                raise RetryableError(
                    f"core returned {r.status_code}", cls, float(retry_after) if retry_after else None
                )
            self.breaker.record(True)
            data: dict[str, Any] = r.json()
            return data

        return await retry(call, target="core")

    async def chat(self, messages: list[dict[str, Any]], *, task_class: str = "utility", **extra: Any) -> str:
        """Model is a task class; Core's router resolves it to a fallback chain."""
        body = {"model": f"task:{task_class}", "messages": messages, **extra}
        data = await self._post("/openai/chat/completions", body)
        return str(data["choices"][0]["message"]["content"])

    async def embeddings(self, model: str, texts: list[str]) -> list[list[float]]:
        data = await self._post("/openai/embeddings", {"model": model, "input": texts})
        return [list(map(float, d["embedding"])) for d in data["data"]]
