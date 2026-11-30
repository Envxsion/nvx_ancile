"""
The synchronous Core client (core_client.CoreSyncClient): every answer Core can give to an embedding
or chat call becomes one exception the callers can act on, retries follow resilience.retry_sync,
and nothing here touches a network (httpx.MockTransport) or a database.
"""

from __future__ import annotations

import json
from collections.abc import Callable
from typing import Any

import httpx
import pytest

from ancile_knowledge.core_client import (
    SYNC_POLICY,
    BackgroundBusy,
    CoreSyncClient,
    KeptLocal,
    ModelNotConfigured,
)
from ancile_knowledge.errors import AncileError

META = {"purpose": "knowledge", "notebook_ids": "nb1", "source_id": "src1", "input_type": "document"}

Handler = Callable[[httpx.Request], httpx.Response]


def make(handler: Handler) -> tuple[CoreSyncClient, list[float], list[httpx.Request]]:
    """A client wired to a handler; the sleeps it asked for, and the requests it made."""
    sleeps: list[float] = []
    seen: list[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client = CoreSyncClient(
        "http://core.test/internal/v1/",
        "service-token",
        transport=httpx.MockTransport(record),
        sleep=sleeps.append,
    )
    return client, sleeps, seen


def error(status: int, code: str, kind: str = "error", **headers: str) -> httpx.Response:
    body = {"error": {"message": f"{code} happened", "type": kind, "code": code}}
    return httpx.Response(status, json=body, headers=headers)


def vectors(request: httpx.Request) -> httpx.Response:
    texts = json.loads(request.content)["input"]
    rows = [{"index": i, "embedding": [float(i), 1.0, 0.5]} for i in range(len(texts))]
    return httpx.Response(200, json={"data": list(reversed(rows)), "usage": {"prompt_tokens": 3}})


# --- what is sent ----------------------------------------------------------------------------


def test_embed_sends_the_model_texts_metadata_and_credentials_and_returns_vectors_in_order() -> None:
    client, sleeps, seen = make(vectors)
    out = client.embed("ollama/bge-m3", ["a", "b", "c"], META)
    assert out == [[0.0, 1.0, 0.5], [1.0, 1.0, 0.5], [2.0, 1.0, 0.5]]  # Core may answer in any order
    assert sleeps == [] and len(seen) == 1
    request = seen[0]
    assert str(request.url) == "http://core.test/internal/v1/openai/embeddings"
    assert request.headers["authorization"] == "Bearer service-token"
    assert request.headers["traceparent"].startswith("00-")
    assert json.loads(request.content) == {
        "model": "ollama/bge-m3",
        "input": ["a", "b", "c"],
        "metadata": META,
    }


def test_a_query_embed_can_ask_for_a_shorter_wait_and_one_try() -> None:
    client, sleeps, seen = make(lambda r: error(503, "embed.unavailable"))
    with pytest.raises(AncileError) as info:
        client.embed("ollama/bge-m3", ["q"], META, timeout_s=8.0, attempts=1)
    assert info.value.code == "embed.unavailable" and info.value.retryable
    assert len(seen) == 1 and sleeps == []
    assert seen[0].extensions["timeout"]["read"] == 8.0


def test_chat_sends_the_task_class_and_returns_text_and_the_model_that_answered() -> None:
    def chat(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["model"] == "task:knowledge.context" and body["max_tokens"] == 200
        assert body["metadata"]["priority"] == "background"
        reply = {
            "model": "ollama/qwen3:0.6b",
            "choices": [{"message": {"role": "assistant", "content": "Hi."}}],
        }
        return httpx.Response(200, json=reply)

    client, _, seen = make(chat)
    messages = [{"role": "user", "content": "situate this"}]
    meta = {"purpose": "knowledge", "priority": "background", "notebook_ids": "", "source_id": "s"}
    result = client.chat_result(messages, "knowledge.context", meta, 200)
    assert (result.text, result.model) == ("Hi.", "ollama/qwen3:0.6b")
    assert client.chat(messages, "knowledge.context", meta, 200) == "Hi."
    assert str(seen[0].url).endswith("/openai/chat/completions")


# --- what Core answers -------------------------------------------------------------------------


def test_kept_local_is_its_own_exception_and_is_not_retried() -> None:
    client, sleeps, seen = make(lambda r: error(403, "embed.kept_local"))
    with pytest.raises(KeptLocal) as info:
        client.embed("openai/text-embedding-3-small", ["a"], META)
    assert info.value.code == "embed.kept_local" and not info.value.retryable and info.value.status == 403
    assert len(seen) == 1 and sleeps == []


@pytest.mark.parametrize("status", [404, 409])
def test_a_model_missing_from_ollama_is_a_permanent_error_that_says_what_to_do(status: int) -> None:
    client, _, seen = make(lambda r: error(status, "embed.model_missing"))
    with pytest.raises(AncileError) as info:
        client.embed("ollama/bge-m3", ["a"], META, label="bge-m3")
    err = info.value
    assert err.code == "embed.model_missing" and err.status == 409 and err.error_class == "permanent"
    assert err.title == "bge-m3 is not available in Ollama"
    assert err.hint == "Pull it in Settings → Models → Your models, then choose it again."
    assert not err.retryable and len(seen) == 1


def test_the_label_defaults_to_the_model_name_without_its_provider() -> None:
    client, _, _ = make(lambda r: error(404, "embed.model_missing"))
    with pytest.raises(AncileError) as info:
        client.embed("ollama/bge-m3", ["a"], META)
    assert info.value.title == "bge-m3 is not available in Ollama"


def test_a_lapsed_licence_and_a_spend_cap_are_different_errors() -> None:
    client, _, seen = make(lambda r: error(402, "pro.feature_required"))
    with pytest.raises(AncileError) as info:
        client.embed("voyage/voyage-3", ["a"], META)
    assert info.value.code == "embed.pro_needed" and info.value.status == 402 and not info.value.retryable
    assert len(seen) == 1

    client, _, _ = make(lambda r: error(402, "budget.exceeded"))
    with pytest.raises(AncileError) as info:
        client.embed("voyage/voyage-3", ["a"], META)
    assert info.value.code == "embed.budget" and info.value.retryable


def test_busy_carries_the_wait_core_asked_for_and_is_not_retried() -> None:
    client, sleeps, seen = make(lambda r: error(429, "gateway.busy", **{"retry-after": "12"}))
    with pytest.raises(BackgroundBusy) as info:
        client.chat([{"role": "user", "content": "x"}], "knowledge.context", {}, 200)
    assert info.value.retry_after_s == 12.0 and info.value.retryable
    assert len(seen) == 1 and sleeps == []

    client, _, _ = make(lambda r: error(429, "gateway.busy"))
    with pytest.raises(BackgroundBusy) as info:
        client.embed("m", ["a"], META)
    assert info.value.retry_after_s == 30.0


def test_no_local_model_ready_is_its_own_exception() -> None:
    client, sleeps, seen = make(lambda r: error(503, "gateway.unavailable", "model_not_configured"))
    with pytest.raises(ModelNotConfigured):
        client.chat([{"role": "user", "content": "x"}], "knowledge.context", {}, 200)
    assert len(seen) == 1 and sleeps == []


@pytest.mark.parametrize("status", [500, 502, 503])
def test_a_fault_is_retried_with_backoff_then_becomes_embed_unavailable(status: int) -> None:
    client, sleeps, seen = make(lambda r: error(status, "gateway.error"))
    with pytest.raises(AncileError) as info:
        client.embed("ollama/bge-m3", ["a"], META)
    err = info.value
    assert err.code == "embed.unavailable" and err.status == 503 and err.retryable
    assert err.error_class == "transient"
    assert err.hint == "Retry, or change the embedder in Settings. Text search still works meanwhile."
    assert len(seen) == SYNC_POLICY.max_attempts and len(sleeps) == SYNC_POLICY.max_attempts - 1


def test_a_429_that_is_not_busy_honours_retry_after() -> None:
    client, sleeps, seen = make(lambda r: error(429, "rate_limited", **{"retry-after": "2"}))
    with pytest.raises(AncileError) as info:
        client.embed("m", ["a"], META)
    assert info.value.code == "embed.unavailable"
    assert sleeps == [2.0, 2.0] and len(seen) == 3


def test_a_connection_that_fails_is_retried_and_then_embed_unavailable() -> None:
    def refuse(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)

    client, sleeps, seen = make(refuse)
    with pytest.raises(AncileError) as info:
        client.embed("m", ["a"], META)
    assert info.value.code == "embed.unavailable" and len(seen) == 3 and len(sleeps) == 2


def test_a_recovery_between_tries_succeeds() -> None:
    answers = iter([error(503, "x"), error(503, "x"), None])

    def flaky(request: httpx.Request) -> httpx.Response:
        nxt = next(answers)
        return nxt if nxt is not None else vectors(request)

    client, sleeps, seen = make(flaky)
    assert client.embed("m", ["a"], META) == [[0.0, 1.0, 0.5]]
    assert len(seen) == 3 and len(sleeps) == 2


@pytest.mark.parametrize("status", [400, 401, 403, 422])
def test_other_refusals_are_permanent_and_not_retried(status: int) -> None:
    client, sleeps, seen = make(lambda r: error(status, "something.else"))
    with pytest.raises(AncileError) as info:
        client.embed("m", ["a"], META)
    assert info.value.code == "core.rejected" and info.value.error_class == "permanent"
    assert not info.value.retryable and len(seen) == 1 and sleeps == []


def test_a_wrong_number_of_vectors_is_a_bad_response() -> None:
    client, _, _ = make(lambda r: httpx.Response(200, json={"data": [{"index": 0, "embedding": [1.0]}]}))
    with pytest.raises(AncileError) as info:
        client.embed("m", ["a", "b"], META)
    assert info.value.code == "embed.bad_response"


def test_an_answer_that_is_not_json_is_a_bad_response_not_a_crash() -> None:
    client, _, _ = make(lambda r: httpx.Response(200, content=b"<html>not json</html>"))
    with pytest.raises(AncileError) as info:
        client.embed("m", ["a"], META)
    assert info.value.code == "embed.bad_response"


def test_an_error_body_in_ancile_shape_is_read_too() -> None:
    def ancile_shaped(request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, json={"error": {"code": "embed.kept_local", "title": "Kept local"}})

    client, _, _ = make(ancile_shaped)
    with pytest.raises(KeptLocal):
        client.embed("m", ["a"], META)


def test_the_breaker_stops_calling_a_core_that_keeps_failing() -> None:
    calls: list[Any] = []

    def down(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return error(503, "gateway.error")

    client, _, _ = make(down)
    for _ in range(2):  # 3 tries, then 2 more: five failures in a row opens it
        with pytest.raises(AncileError):
            client.embed("m", ["a"], META)
    asked = len(calls)
    with pytest.raises(AncileError) as info:
        client.embed("m", ["a"], META)
    assert info.value.code == "embed.unavailable" and len(calls) == asked


def test_a_refusal_does_not_count_against_core() -> None:
    client, _, seen = make(lambda r: error(403, "embed.kept_local"))
    for _ in range(12):
        with pytest.raises(KeptLocal):
            client.embed("m", ["a"], META)
    assert len(seen) == 12  # a Core that answers "no" is a healthy Core
