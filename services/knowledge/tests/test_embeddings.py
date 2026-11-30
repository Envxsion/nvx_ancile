"""
SR4, embeddings through the gateway, against a real Postgres and a fake Core (httpx.MockTransport):
a switch between models of different sizes while search keeps the old one, Ollama stopping in the
middle of a batch, permanent and licence failures, cancel and carry on, the backfill, stale vectors
re-made in place, private sources that never reach a model that leaves the computer, and the
routes Core calls. Nothing here touches a real model or the network.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from ancile_knowledge import core_client
from ancile_knowledge.core_client import CoreSyncClient
from ancile_knowledge.db import index_name_for, sessions
from ancile_knowledge.ingest import embed, homes, pipeline, reembed
from ancile_knowledge.main import create_app
from ancile_knowledge.search.service import Query, search
from ancile_knowledge.settings import get_settings
from tests.conftest import AUTH, add_text_source, drain

pytestmark = pytest.mark.usefixtures("kdb")

WS = "ws"
OLD = "test/hash-64"
NEW = "gw/ollama/bge-m3"
CLOUD = "gw/openai/text-embedding-3-small"
LOCAL_KEY = "test/hash-32"

DOCS = {
    "Pump manual": "# Pump manual\n\nThe ZX-4410 pump must be primed before first use. "
    "Open valve V2 and fill the housing.\n\n## Faults\n\nError code E-17 means the impeller is blocked.",
    "Owls": "# Owls\n\nOwls are nocturnal birds of prey. They hunt small mammals at night "
    "and swallow their prey whole.",
    "Sourdough": "# Sourdough\n\nA sourdough starter is a culture of wild yeast. Feed it flour and "
    "water daily and keep it warm.",
}

# Many short passages, so a batch of one is a small step.
LONG = "# Field notes\n\n" + "\n\n".join(
    f"## Site {i}\n\nObservation {i}: the heron waded at dawn near reed bed {i}, and the water "
    f"temperature was {10 + i} degrees. Notes continue with detail {i * 7} and the tide table."
    for i in range(14)
)


# --- a fake Core ---------------------------------------------------------------------------------------


def _error(status: int, code: str, kind: str = "error", **headers: str) -> httpx.Response:
    return httpx.Response(
        status, json={"error": {"message": code, "type": kind, "code": code}}, headers=headers
    )


class FakeCore:
    """Core's /openai/embeddings and /openai/chat/completions, with the rules Knowledge relies on."""

    def __init__(self) -> None:
        self.dims: dict[str, int] = {}
        self.now = 0.0  # the circuit breaker's clock: a test moves it to let a cool-down pass
        self.default_dim = 64
        self.cloud: set[str] = set()  # models that leave this computer: Core checks the notebooks
        self.private: set[str] = set()  # notebooks that stay on this computer
        self.missing: set[str] = set()  # not pulled in Ollama
        self.down = False
        self.fail_after: int | None = None  # embedding calls that still work before it goes down
        self.pro_lapsed = False
        self.busy = False
        self.no_model = False
        self.chat_text = "A periscope view of the pump."
        self.chat_model = "ollama/qwen3:0.6b"
        self.embed_calls: list[dict[str, Any]] = []
        self.refused: list[dict[str, Any]] = []
        self.chat_calls: list[dict[str, Any]] = []

    def texts(self) -> int:
        return sum(len(c["input"]) for c in self.embed_calls)

    def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if request.url.path.endswith("/openai/chat/completions"):
            return self._chat(body)
        return self._embed(body)

    def _embed(self, body: dict[str, Any]) -> httpx.Response:
        model, meta = body["model"], body["metadata"]
        if self.down:
            return _error(503, "embed.unavailable")
        if model in self.missing:
            return _error(404, "embed.model_missing")
        if model in self.cloud:
            if self.pro_lapsed:
                return _error(402, "pro.feature_required")
            ids = [n for n in meta["notebook_ids"].split(",") if n]
            if not ids or self.private.intersection(ids):
                self.refused.append({"model": model, "metadata": meta})
                return _error(403, "embed.kept_local")
        if self.fail_after is not None:
            if self.fail_after <= 0:
                return _error(503, "embed.unavailable")
            self.fail_after -= 1
        self.embed_calls.append({"model": model, "input": body["input"], "metadata": meta})
        vecs = embed.HashEmbedder(self.dims.get(model, self.default_dim)).embed(body["input"])
        return httpx.Response(200, json={"data": [{"index": i, "embedding": v} for i, v in enumerate(vecs)]})

    def _chat(self, body: dict[str, Any]) -> httpx.Response:
        self.chat_calls.append(body)
        if self.no_model:
            return _error(503, "gateway.unavailable", "model_not_configured")
        if self.busy:
            return _error(429, "gateway.busy", **{"retry-after": "30"})
        reply = {"model": self.chat_model, "choices": [{"message": {"content": self.chat_text}}]}
        return httpx.Response(200, json=reply)


def install(core: FakeCore) -> FakeCore:
    client = CoreSyncClient(
        "http://core.test/internal/v1",
        "tok",
        transport=httpx.MockTransport(core.handler),
        sleep=lambda s: None,
    )
    client.breaker.clock = lambda: core.now
    core_client.set_sync_client(client)
    return core


def gw(
    model_id: str = "ollama/bge-m3", name: str = "BGE M3", *, dim: int | None = None, local: bool = True
) -> dict[str, Any]:
    return {
        "model_id": model_id,
        "via": "gateway",
        "provider_model": model_id.split("/", 1)[1],
        "display_name": name,
        "dim": dim,
        "local": local,
        "multilingual": True,
        "max_tokens": None,
    }


LOCAL_SPEC: dict[str, Any] = {
    "model_id": "local/test-hash",
    "via": "fastembed",
    "provider_model": "test-hash",
    "display_name": "Test hash",
    "dim": None,
    "local": True,
    "multilingual": False,
    "max_tokens": None,
}


def push(primary: dict[str, Any], local: dict[str, Any] | None = None) -> dict[str, Any]:
    """What Core's PUT /embeddings/config does: store the configuration, then look at once."""
    cfg = embed.parse_config(
        {"primary": primary, "local": local or (primary if primary["local"] else LOCAL_SPEC)}
    )
    old, new = embed.store_config(cfg)
    return reembed.config_pushed(old, new)


# --- helpers -------------------------------------------------------------------------------------------


def scalar(query: str, **params: Any) -> Any:
    with sessions().begin() as db:
        return db.execute(text(query), params).scalar()


def vectors(key: str) -> int:
    return int(scalar("SELECT count(*) FROM knowledge.chunk_embeddings WHERE model_key = :k", k=key))


def children() -> int:
    return int(
        scalar(
            "SELECT count(*) FROM knowledge.chunks c JOIN knowledge.sources s ON s.id = c.source_id "
            "WHERE s.deleted_at IS NULL AND c.version = s.current_version AND c.parent_id IS NOT NULL"
        )
    )


def dims(key: str) -> set[int]:
    with sessions().begin() as db:
        rows = db.execute(
            text(
                "SELECT DISTINCT vector_dims(embedding) FROM knowledge.chunk_embeddings WHERE model_key = :k"
            ),
            {"k": key},
        )
        return {int(r[0]) for r in rows}


def index_exists(key: str) -> bool:
    return bool(
        scalar(
            "SELECT count(*) FROM pg_indexes WHERE schemaname = 'knowledge' AND indexname = :n",
            n=index_name_for(key),
        )
    )


def vector_search(query: str, **kw: Any) -> dict[str, Any]:
    return search(Query(workspace_id=WS, query=query, k=5, mode="vector", **kw))


def ingest_docs(
    notebooks: dict[str, str] | None = None, docs: dict[str, str] | None = None
) -> dict[str, str]:
    ids = {t: add_text_source(WS, t, body, notebooks) for t, body in (docs or DOCS).items()}
    drain()
    return ids


def old_model_ingested(dim: int = 64) -> dict[str, str]:
    """Documents embedded with the old (local, in-process) model and adopted as the one search reads."""
    embed.set_embedder(embed.HashEmbedder(dim))
    ids = ingest_docs()
    reembed.check(download=False)
    assert reembed.active_model_key() == f"test/hash-{dim}"
    return ids


@pytest.fixture
def core() -> FakeCore:
    return install(FakeCore())


@pytest.fixture
def events(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    seen: list[dict[str, Any]] = []
    real = pipeline.publish

    def spy(db: Any, event: dict[str, object]) -> None:
        seen.append(dict(event))
        real(db, event)

    monkeypatch.setattr(pipeline, "publish", spy)
    return seen


def only(events: list[dict[str, Any]], kind: str) -> list[dict[str, Any]]:
    return [e for e in events if e["type"] == kind]


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(create_app(), raise_server_exceptions=False) as c:
        yield c


# --- a switch to a model of another size -----------------------------------------------------------------


def test_384_and_1024_dimensions_coexist_while_search_keeps_the_old_model_until_the_new_one_is_complete(
    core: FakeCore, events: list[dict[str, Any]]
) -> None:
    old = "test/hash-384"
    ids = old_model_ingested(384)
    n = children()
    assert dims(old) == {384} and index_exists(old)

    core.dims = {"ollama/bge-m3": 1024}
    embed.set_embedder(None)
    st = push(gw(dim=1024))  # a pushed change starts the job at once
    assert st["reembed"]["status"] == "running" and st["reembed"]["target_model_key"] == NEW
    assert st["reembed"]["total"] == n and st["reembed"]["done"] == 0
    assert st["active_model_key"] == old and st["configured_model_key"] == NEW
    started = only(events, "embed.reindex.started")
    assert started == [{"type": "embed.reindex.started", "target_model_key": NEW, "total": n}]

    assert reembed.step(batch=2) is True
    assert dims(old) == {384} and dims(NEW) == {1024}  # side by side, each in its own size
    res = vector_search("impeller blocked")
    assert res["embedder"] == old and res["hits"][0]["source_id"] == ids["Pump manual"]
    assert 1 <= reembed.status()["reembed"]["done"] <= 2  # a batch is one source's passages

    reembed.run()
    st = reembed.status()
    assert (
        st["active_model_key"] == NEW
        and st["reembed"]["status"] == "idle"
        and st["reembed"]["percent"] == 100
    )
    assert st["waiting"] == 0
    assert vectors(old) == 0 and vectors(NEW) == n
    assert not index_exists(old), "the old model's index goes with its vectors"
    assert index_exists(NEW)
    res = vector_search("impeller blocked")
    assert (
        res["embedder"] == NEW and res["hits"][0]["source_id"] == ids["Pump manual"] and res["note"] is None
    )
    # Core was told whose text this was, and that it is background work.
    meta = core.embed_calls[0]["metadata"]
    assert (
        meta["purpose"] == "knowledge"
        and meta["priority"] == "background"
        and meta["input_type"] == "document"
    )
    assert meta["source_id"].startswith("src_")
    assert any(c["metadata"]["input_type"] == "query" for c in core.embed_calls)


def test_the_events_a_switch_publishes_match_the_contract(
    core: FakeCore, events: list[dict[str, Any]]
) -> None:
    old_model_ingested()
    embed.set_embedder(None)
    push(gw(dim=128))
    core.dims = {"ollama/bge-m3": 128}
    reembed.run()
    progress = only(events, "embed.progress")
    for e in progress:
        assert set(e) == {"type", "status", "target_model_key", "done", "total", "percent", "reason"}
        assert e["status"] in {"idle", "running", "paused", "failed"}
    assert progress[0]["status"] == "running" and progress[0]["target_model_key"] == NEW
    assert progress[-1]["status"] == "idle" and progress[-1]["percent"] == 100
    assert progress[-1]["done"] == progress[-1]["total"] == children()


def test_dimensions_above_2000_use_halfvec_and_a_model_too_large_to_index_is_refused(core: FakeCore) -> None:
    if not scalar("SELECT count(*) FROM pg_type WHERE typname = 'halfvec'"):
        pytest.skip("halfvec needs pgvector 0.7 or later")
    core.dims = {"ollama/big": 2100, "ollama/huge": 4100}
    embed.set_embedder(None)
    push(gw("ollama/big", "Big", dim=2100))
    ids = ingest_docs()
    key = "gw/ollama/big"
    assert vectors(key) == children() and dims(key) == {2100}
    indexdef = scalar(
        "SELECT indexdef FROM pg_indexes WHERE schemaname = 'knowledge' AND indexname = :n",
        n=index_name_for(key),
    )
    assert "halfvec(2100)" in indexdef and "halfvec_cosine_ops" in indexdef
    res = vector_search("impeller blocked")
    assert res["embedder"] == key and res["hits"][0]["source_id"] == ids["Pump manual"]

    # A model whose size is learnt at the first batch, and is too large: the switch stops for a person.
    st = push(gw("ollama/huge", "Huge", dim=None))
    assert st["reembed"]["status"] == "running"
    assert reembed.step() is False
    job = reembed.status()["reembed"]
    assert job["status"] == "failed" and job["reason"] == "dimension_unsupported"
    assert job["error"]["code"] == "embed.dimension_unsupported"
    assert job["error"]["hint"] == "Choose a model with 4,000 dimensions or fewer."
    assert reembed.active_model_key() == key and vector_search("impeller blocked")["embedder"] == key


# --- Ollama stops, comes back; things that need a person -----------------------------------------------


def test_ollama_stopping_mid_batch_pauses_the_job_and_it_resumes_with_nothing_doubled_or_missing(
    core: FakeCore, events: list[dict[str, Any]]
) -> None:
    ids = old_model_ingested()
    n = children()
    embed.set_embedder(None)
    core.dims = {"ollama/bge-m3": 128}
    core.fail_after = 2  # two batches get through, then Ollama is off
    push(gw(dim=128))
    assert reembed.step(batch=1) is True and reembed.step(batch=1) is True
    assert reembed.step(batch=1) is False  # the third batch finds Ollama gone

    job = reembed.status()["reembed"]
    assert job["status"] == "paused" and job["reason"] == "unavailable" and job["done"] == 2
    assert job["error"]["code"] == "embed.unavailable" and job["retry_at"] is not None
    assert reembed.active_model_key() == OLD
    assert vector_search("impeller blocked")["embedder"] == OLD  # search never noticed
    paused = [e for e in only(events, "embed.progress") if e["status"] == "paused"]
    assert paused and paused[-1]["reason"] == "unavailable" and paused[-1]["done"] == 2

    # The minute check does not hurry it before its time.
    assert reembed.check()["reembed"]["status"] == "paused"
    assert reembed.step() is False

    core.fail_after = None  # Ollama is back, and the minute is up
    with sessions().begin() as db:
        db.execute(
            text("UPDATE knowledge.embed_index SET retry_at = now() - interval '1 second' WHERE id = 1")
        )
    assert reembed.check()["reembed"]["status"] == "running"
    reembed.run()

    st = reembed.status()
    assert st["active_model_key"] == NEW and st["reembed"]["status"] == "idle" and st["waiting"] == 0
    assert vectors(NEW) == n  # every passage once: the primary key allows no doubles, the count no gaps
    assert (
        scalar("SELECT count(DISTINCT chunk_id) FROM knowledge.chunk_embeddings WHERE model_key = :k", k=NEW)
        == n
    )
    assert vector_search("impeller blocked")["hits"][0]["source_id"] == ids["Pump manual"]


def test_a_model_that_is_not_in_ollama_fails_the_job_until_someone_chooses_it_again(core: FakeCore) -> None:
    old_model_ingested()
    n = children()
    embed.set_embedder(None)
    core.dims = {"ollama/bge-m3": 128}
    core.missing = {"ollama/bge-m3"}
    push(gw(dim=128))
    assert reembed.step() is False
    job = reembed.status()["reembed"]
    assert job["status"] == "failed" and job["reason"] == "model_missing" and job["retry_at"] is None
    assert job["error"] == {
        "code": "embed.model_missing",
        "title": "BGE M3 is not available in Ollama",
        "hint": "Pull it in Settings → Models → Your models, then choose it again.",
    }
    # It needs a person: the minute check leaves it, and search keeps the old model.
    assert reembed.check()["reembed"]["status"] == "failed"
    assert reembed.step() is False and vector_search("impeller blocked")["embedder"] == OLD

    core.missing.clear()  # pulled; choosing it again (the same configuration pushed again) tries again
    assert push(gw(dim=128))["reembed"]["status"] == "running"
    reembed.run()
    assert reembed.active_model_key() == NEW and vectors(NEW) == n


def test_a_lapsed_licence_pauses_the_job_for_longer_and_search_keeps_the_old_model(core: FakeCore) -> None:
    old_model_ingested()
    embed.set_embedder(None)
    core.cloud = {"openai/text-embedding-3-small"}
    core.pro_lapsed = True
    spec = gw("openai/text-embedding-3-small", "OpenAI small", dim=64, local=False)
    # Linked sources, so Core would accept them: the licence is what stops it.
    with sessions().begin() as db:
        for sid in db.execute(text("SELECT id FROM knowledge.sources")).scalars().all():
            db.execute(
                text("INSERT INTO knowledge.notebook_sources (notebook_id, source_id) VALUES ('nb_pub', :s)"),
                {"s": sid},
            )
    push(spec)
    assert reembed.step() is False
    job = reembed.status()["reembed"]
    assert job["status"] == "paused" and job["reason"] == "pro_needed"
    assert job["error"]["code"] == "embed.pro_needed"
    assert scalar("SELECT retry_at > now() + interval '200 seconds' FROM knowledge.embed_index WHERE id = 1")
    assert vector_search("impeller blocked")["embedder"] == OLD


# --- cancel, resume, and what is kept ------------------------------------------------------------------


def own_local() -> dict[str, Any]:
    """A local companion that is not the primary model, so the primary's vectors can be pruned."""
    embed.set_local_embedder(embed.HashEmbedder(32))
    return LOCAL_SPEC


def test_cancel_keeps_what_was_made_and_choosing_the_model_again_carries_on_from_it(core: FakeCore) -> None:
    old_model_ingested()
    n = children()
    embed.set_embedder(None)
    core.dims = {"ollama/bge-m3": 128}
    push(gw(dim=128), own_local())
    assert reembed.step(batch=1) and reembed.step(batch=1)
    assert vectors(NEW) == 2

    st = reembed.cancel()
    job = st["reembed"]
    assert job["status"] == "idle" and job["target_model_key"] is None and job["cancelled_at"] is not None
    assert job["done"] == 2 and job["percent"] == round(100 * 2 / n)  # "Stopped at 14%"
    assert st["active_model_key"] == OLD and vectors(NEW) == 2

    # Stopped on purpose: the minute check and the same configuration pushed again leave it stopped.
    assert reembed.check()["reembed"]["status"] == "idle"
    assert push(gw(dim=128), LOCAL_SPEC)["reembed"]["status"] == "idle"
    assert reembed.prune_orphans() == 0 and vectors(NEW) == 2  # kept for 14 days
    assert vector_search("impeller blocked")["embedder"] == OLD

    core.embed_calls.clear()
    st = reembed.resume()
    assert st["reembed"]["status"] == "running" and st["reembed"]["done"] == 2  # recounted, not restarted
    reembed.run()
    assert core.texts() == n - 2  # only what was missing was embedded
    assert reembed.active_model_key() == NEW and vectors(NEW) == n


def test_choosing_a_different_model_ends_a_cancel(core: FakeCore) -> None:
    old_model_ingested()
    embed.set_embedder(None)
    push(gw(dim=64))
    reembed.step(batch=1)
    reembed.cancel()
    st = push(gw("ollama/other", "Other", dim=64))
    assert st["reembed"]["status"] == "running" and st["reembed"]["target_model_key"] == "gw/ollama/other"


def test_going_back_to_the_active_model_cancels_and_keeps_the_vectors_made(core: FakeCore) -> None:
    old_model_ingested()
    embed.set_embedder(None)
    push(gw(dim=64))
    reembed.step(batch=1)
    embed.set_embedder(embed.HashEmbedder(64))  # the configured model is the active one again
    st = reembed.check(download=False)
    assert st["reembed"]["status"] == "idle" and st["reembed"]["target_model_key"] is None
    assert vectors(NEW) == 1


def test_vectors_of_a_cancelled_switch_are_removed_after_14_days_with_their_index(core: FakeCore) -> None:
    old_model_ingested()
    embed.set_embedder(None)
    push(gw(dim=64), own_local())
    reembed.step(batch=1)
    assert index_exists(NEW)
    reembed.cancel()
    assert reembed.prune_orphans() == 0  # cancelled a moment ago: kept
    with sessions().begin() as db:
        db.execute(
            text("UPDATE knowledge.embed_index SET cancelled_at = now() - interval '15 days' WHERE id = 1")
        )
    assert reembed.prune_orphans() == 1
    assert vectors(NEW) == 0 and not index_exists(NEW)
    assert vectors(OLD) == children()  # the active model is never touched


def test_prune_removes_models_nothing_uses_but_never_the_active_or_local_one_and_never_before_adoption() -> (
    None
):
    embed.set_embedder(embed.HashEmbedder(64))
    ingest_docs()
    stray = "test/hash-99"
    with sessions().begin() as db:
        db.execute(
            text(
                "INSERT INTO knowledge.chunk_embeddings (chunk_id, model_key, embedding) "
                "SELECT id, :k, CAST('[1,2,3]' AS vector) FROM knowledge.chunks WHERE parent_id IS NOT NULL"
            ),
            {"k": stray},
        )
    assert reembed.prune_orphans() == 0 and vectors(stray) > 0  # nothing adopted yet: nothing is an orphan
    reembed.check(download=False)
    assert reembed.prune_orphans() == 1
    assert vectors(stray) == 0 and vectors(OLD) == children()


# --- the backfill ---------------------------------------------------------------------------------------


def test_a_source_that_finished_while_the_embedder_was_down_is_ready_for_keywords_and_filled_later(
    core: FakeCore,
) -> None:
    embed.set_embedder(None)
    core.dims = {"ollama/bge-m3": 128}
    push(gw(dim=128))
    core.down = True
    ids = ingest_docs()
    n = children()
    assert n > 0 and vectors(NEW) == 0
    with sessions().begin() as db:
        rows = db.execute(text("SELECT status, progress->>'message' FROM knowledge.sources")).all()
    assert {r[0] for r in rows} == {"ready"}  # not failed, not retried
    assert {r[1] for r in rows} == {"Ready for keyword search. Meaning search resumes when BGE M3 answers."}
    # Keyword search works at once; meaning search says why it is off.
    res = search(Query(workspace_id=WS, query="impeller blocked", k=5))
    assert res["mode"] == "text" and res["note"] == "embedder_unavailable"
    assert res["hits"][0]["source_id"] == ids["Pump manual"]

    reembed.check()
    assert reembed.active_model_key() == NEW
    assert reembed.step() is False  # Ollama is still off: it waits quietly
    st = reembed.status()
    assert st["waiting"] == n and st["reembed"]["status"] == "idle"

    core.down = False
    core.now += 31  # the failed calls opened the breaker; its cool-down passes, then a check asks again
    reembed.check()
    reembed.run()
    assert reembed.status()["waiting"] == 0 and vectors(NEW) == n
    res = search(Query(workspace_id=WS, query="impeller blocked", k=5))
    assert res["mode"] == "hybrid" and res["note"] is None and res["embedder"] == NEW


def test_a_batch_that_fails_half_way_at_ingest_keeps_what_was_embedded(
    core: FakeCore, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "chunk_tokens", 64)
    monkeypatch.setattr(get_settings(), "chunk_overlap", 8)
    monkeypatch.setattr(get_settings(), "embed_batch", 2)
    embed.set_embedder(None)
    core.dims = {"ollama/bge-m3": 128}
    push(gw(dim=128))
    core.fail_after = 2  # two batches of two passages, then Ollama goes
    sid = add_text_source(WS, "Field notes", LONG)
    drain()
    n = children()
    assert vectors(NEW) == 4 and n > 4
    assert scalar("SELECT status FROM knowledge.sources WHERE id = :i", i=sid) == "ready"
    core.fail_after = None
    reembed.check()
    reembed.run()
    assert vectors(NEW) == n


def test_a_changed_context_line_is_re_embedded_in_place_and_a_search_between_batches_never_loses_the_hit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(get_settings(), "chunk_tokens", 64)
    monkeypatch.setattr(get_settings(), "chunk_overlap", 8)
    monkeypatch.setattr(get_settings(), "embed_batch", 2)
    embed.set_embedder(embed.HashEmbedder(64))
    sid = add_text_source(WS, "Field notes", LONG)
    drain()
    reembed.check(download=False)
    n = children()
    assert n >= 8 and vectors(OLD) == n

    before = {r[0]: r[1] for r in _vector_rows(OLD)}
    # What the context job does to every passage: a new line, and the revision up by one.
    with sessions().begin() as db:
        db.execute(
            text(
                "UPDATE knowledge.chunks SET context_blurb = 'Field notes about a periscope and the tide', "
                "context_model = 'ollama/qwen3:0.6b', context_rev = context_rev + 1 "
                "WHERE parent_id IS NOT NULL"
            )
        )
    assert reembed.status()["waiting"] == n  # the old vectors are stale until the backfill has re-made them

    batches = 0
    while True:
        did = reembed.step()
        assert vectors(OLD) == n, "overwritten in place: a passage is never without its vector"
        res = vector_search("heron waded near reed bed 3", source_ids=[sid])
        assert res["hits"], "the hit is there between batches"
        if not did:
            break
        batches += 1
    assert batches == -(-n // 2)
    after = {r[0]: r[1] for r in _vector_rows(OLD)}
    assert after.keys() == before.keys() and all(after[k] != before[k] for k in after)
    assert scalar("SELECT count(*) FROM knowledge.chunk_embeddings WHERE context_rev <> 1") == 0
    assert reembed.status()["waiting"] == 0


def _vector_rows(key: str) -> list[tuple[str, str]]:
    with sessions().begin() as db:
        return [
            (str(r[0]), str(r[1]))
            for r in db.execute(
                text("SELECT chunk_id, embedding::text FROM knowledge.chunk_embeddings WHERE model_key = :k"),
                {"k": key},
            )
        ]


def test_an_older_vector_never_overwrites_a_newer_one() -> None:
    embed.set_embedder(embed.HashEmbedder(64))
    ingest_docs()
    cid = scalar("SELECT id FROM knowledge.chunks WHERE parent_id IS NOT NULL ORDER BY id LIMIT 1")
    with sessions().begin() as db:
        pipeline.write_vectors(db, OLD, [(cid, 2, [0.5] * 64)])
        pipeline.write_vectors(db, OLD, [(cid, 1, [0.25] * 64)])  # a slow writer with the older line
    row = scalar(
        "SELECT context_rev FROM knowledge.chunk_embeddings WHERE chunk_id = :c AND model_key = :k",
        c=cid,
        k=OLD,
    )
    assert row == 2


# --- private sources and a model that leaves the computer ---------------------------------------------------


def cloud_setup(core: FakeCore) -> None:
    core.cloud = {"openai/text-embedding-3-small"}
    core.private = {"nb_private"}
    core.dims = {"openai/text-embedding-3-small": 64}
    embed.set_embedder(None)
    embed.set_local_embedder(embed.HashEmbedder(32))
    push(gw("openai/text-embedding-3-small", "OpenAI small", dim=64, local=False), LOCAL_SPEC)
    assert reembed.active_model_key() == CLOUD and embed.split_mode()


def flag(source_id: str) -> bool:
    return bool(scalar("SELECT embed_local FROM knowledge.sources WHERE id = :i", i=source_id))


def keys_of(source_id: str) -> set[str]:
    with sessions().begin() as db:
        rows = db.execute(
            text(
                "SELECT DISTINCT e.model_key FROM knowledge.chunk_embeddings e "
                "JOIN knowledge.chunks c ON c.id = e.chunk_id WHERE c.source_id = :i"
            ),
            {"i": source_id},
        )
        return {str(r[0]) for r in rows}


def test_private_and_unlinked_sources_never_reach_a_model_that_leaves_the_computer(core: FakeCore) -> None:
    cloud_setup(core)
    pub = add_text_source(WS, "Pump manual", DOCS["Pump manual"], {"nb_pub": "full"})
    priv = add_text_source(WS, "Owls", DOCS["Owls"], {"nb_private": "full"})
    shared = add_text_source(WS, "Sourdough", DOCS["Sourdough"], {"nb_pub": "full", "nb_private": "full"})
    loose = add_text_source(WS, "Loose notes", "# Loose\n\nA note linked to no notebook at all, about tides.")
    drain()

    assert keys_of(pub) == {CLOUD} and not flag(pub)
    # Private wins: a source in any kept-local notebook lives under the local model.
    for sid in (priv, shared, loose):
        assert keys_of(sid) == {LOCAL_KEY} and flag(sid)
    # Core never saw the text of the private ones: its refusals carry the ids, and nothing was embedded.
    assert {c["metadata"]["source_id"] for c in core.embed_calls} == {pub}
    assert {c["metadata"]["source_id"] for c in core.refused} == {priv, shared}
    sent = [c for c in core.embed_calls + core.refused if c["metadata"]["source_id"] == loose]
    assert sent == [], "a source linked to no notebook is kept local without asking"
    meta = core.embed_calls[0]["metadata"]
    assert (
        meta["notebook_ids"] == "nb_pub"
        and meta["priority"] == "foreground"
        and meta["input_type"] == "document"
    )
    refused = next(c for c in core.refused if c["metadata"]["source_id"] == shared)
    assert refused["metadata"]["notebook_ids"] == "nb_private,nb_pub"


def test_an_ordinary_reader_also_finds_a_shared_source_through_the_local_vectors(core: FakeCore) -> None:
    cloud_setup(core)
    pub = add_text_source(WS, "Pump manual", DOCS["Pump manual"], {"nb_pub": "full"})
    shared = add_text_source(WS, "Sourdough", DOCS["Sourdough"], {"nb_pub": "full", "nb_private": "full"})
    drain()
    assert keys_of(shared) == {LOCAL_KEY}

    res = vector_search("sourdough starter wild yeast flour", notebook_id="nb_pub")
    assert res["embedder"] == CLOUD and res["note"] is None
    by_source = {h["source_id"]: h for h in res["hits"]}
    assert set(by_source) == {
        pub,
        shared,
    }  # the shared one is there, found by the vectors made on this computer
    assert by_source[shared]["ranks"]["vector"] == 1 and set(by_source[shared]["ranks"]) == {"vector", "text"}
    assert by_source[pub]["ranks"]["vector"] is not None
    # The query went to the model that leaves the computer with the notebook it reads.
    query = [c for c in core.embed_calls if c["metadata"]["input_type"] == "query"][-1]
    assert query["metadata"]["notebook_ids"] == "nb_pub" and "source_id" not in query["metadata"]


def test_a_local_only_reader_embeds_the_query_here_and_never_calls_the_model_that_leaves(
    core: FakeCore,
) -> None:
    cloud_setup(core)
    add_text_source(WS, "Pump manual", DOCS["Pump manual"], {"nb_pub": "full"})
    priv = add_text_source(WS, "Owls", DOCS["Owls"], {"nb_private": "full"})
    only_pub = add_text_source(
        WS, "Notes", "# Notes\n\nThe harbour tide table for March.", {"nb_open": "full"}
    )
    drain()
    calls, refused = len(core.embed_calls), len(core.refused)

    res = vector_search("which birds hunt at night", notebook_id="nb_private", local_only=True)
    assert res["embedder"] == LOCAL_KEY and res["hits"][0]["source_id"] == priv and res["note"] is None
    assert (len(core.embed_calls), len(core.refused)) == (calls, refused), "Core was not asked at all"

    # A notebook of ordinary sources has no vectors made here: the answer says so, and keywords still work.
    res = vector_search("harbour tide table", notebook_id="nb_open", local_only=True)
    assert res["hits"] == [] and res["note"] == "kept_local"
    res = search(Query(workspace_id=WS, query="harbour tide table", notebook_id="nb_open", local_only=True))
    assert res["hits"][0]["source_id"] == only_pub and res["note"] is None
    assert (len(core.embed_calls), len(core.refused)) == (calls, refused)


def test_a_workspace_wide_search_cannot_use_a_model_that_leaves_so_it_reads_what_was_made_here(
    core: FakeCore,
) -> None:
    cloud_setup(core)
    add_text_source(WS, "Pump manual", DOCS["Pump manual"], {"nb_pub": "full"})
    priv = add_text_source(WS, "Owls", DOCS["Owls"], {"nb_private": "full"})
    drain()
    res = vector_search("which birds hunt at night")  # no notebook: Core refuses the query's trip
    assert res["embedder"] == LOCAL_KEY and res["hits"][0]["source_id"] == priv
    assert core.refused[-1]["metadata"]["notebook_ids"] == ""


def test_core_letting_a_source_go_clears_its_flag_and_the_primary_model_takes_over(core: FakeCore) -> None:
    cloud_setup(core)
    sid = add_text_source(WS, "Owls", DOCS["Owls"], {"nb_private": "full"})
    drain()
    assert flag(sid) and keys_of(sid) == {LOCAL_KEY}
    n = children()

    # While Core still says no, asking again changes nothing (and a verdict is remembered for a minute).
    reembed.check()
    assert reembed.step() is False and flag(sid)

    core.private.clear()  # the notebook is no longer private
    reembed.check()  # asks afresh
    reembed.run()
    assert not flag(sid) and keys_of(sid) == {LOCAL_KEY, CLOUD}
    assert vectors(CLOUD) == n


def test_a_verdict_is_remembered_for_a_minute_so_a_source_embedded_in_batches_asks_once(
    core: FakeCore, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "chunk_tokens", 64)
    monkeypatch.setattr(get_settings(), "chunk_overlap", 8)
    monkeypatch.setattr(get_settings(), "embed_batch", 2)
    cloud_setup(core)
    sid = add_text_source(WS, "Field notes", LONG, {"nb_private": "full"})
    drain()
    assert len(core.refused) == 1 and keys_of(sid) == {LOCAL_KEY} and vectors(LOCAL_KEY) == children()
    assert homes.verdict(sid) is True


# --- search notes ---------------------------------------------------------------------------------------


def test_a_model_that_stops_answering_degrades_search_to_keywords_and_says_why(core: FakeCore) -> None:
    embed.set_embedder(None)
    core.dims = {"ollama/bge-m3": 128}
    push(gw(dim=128))
    ids = ingest_docs()
    assert search(Query(workspace_id=WS, query="impeller blocked", k=5))["note"] is None

    core.down = True
    for mode in ("hybrid", "vector"):
        res = search(Query(workspace_id=WS, query="impeller blocked", k=5, mode=mode))
        assert res["mode"] == "text" and res["embedder"] is None and res["note"] == "embedder_unavailable"
    res = search(Query(workspace_id=WS, query="impeller blocked", k=5))
    assert res["hits"][0]["source_id"] == ids["Pump manual"]
    assert search(Query(workspace_id=WS, query="impeller blocked", k=5, mode="text"))["note"] is None


# --- the routes Core calls ------------------------------------------------------------------------------


def test_the_configuration_is_pushed_read_back_validated_and_starts_the_switch(
    client: TestClient, core: FakeCore
) -> None:
    old_model_ingested()
    n = children()
    embed.set_embedder(None)
    assert client.get("/kn/v1/embeddings/config", headers=AUTH).json() == {"config": None}
    assert client.get("/kn/v1/embeddings/config").status_code == 401

    body = {"primary": gw(dim=128), "local": gw(dim=128)}
    r = client.put("/kn/v1/embeddings/config", json=body, headers=AUTH)
    assert r.status_code == 200 and r.json() == {"config": body}
    assert client.get("/kn/v1/embeddings/config", headers=AUTH).json() == {"config": body}
    assert (
        scalar("SELECT config->'primary'->>'model_id' FROM knowledge.embed_index WHERE id = 1")
        == "ollama/bge-m3"
    )
    embed.forget_config()  # a restart reads the database
    assert client.get("/kn/v1/embeddings/config", headers=AUTH).json() == {"config": body}

    st = client.get("/kn/v1/embeddings", headers=AUTH).json()
    assert {
        "active_model_key",
        "configured_model_key",
        "local_model_key",
        "reembed",
        "waiting",
        "context",
    } <= set(st)
    assert (
        st["active_model_key"] == OLD and st["configured_model_key"] == NEW and st["local_model_key"] == NEW
    )
    job = st["reembed"]
    assert job["status"] == "running" and job["target_model_key"] == NEW and job["total"] == n
    assert {"reason", "retry_at", "percent", "error", "started_at", "finished_at", "updated_at"} <= set(job)
    assert st["waiting"] == 0
    assert set(st["context"]) == {"enabled", "state", "done", "total", "today", "per_day"}

    for bad, code, status in (
        ({"primary": gw()}, "request.invalid", 400),
        ({"primary": gw(), "local": gw(local=False), "x": 1}, "request.invalid", 400),
        ({"primary": gw(dim=4500), "local": LOCAL_SPEC}, "embed.dimension_unsupported", 422),
    ):
        r = client.put("/kn/v1/embeddings/config", json=bad, headers=AUTH)
        assert r.status_code == status and r.json()["error"]["code"] == code
    assert client.put("/kn/v1/embeddings/config", content=b"not json", headers=AUTH).status_code == 400
    assert client.get("/kn/v1/embeddings/config", headers=AUTH).json() == {
        "config": body
    }  # the last one stays


def test_cancel_resume_and_counts(client: TestClient, core: FakeCore) -> None:
    old_model_ingested()
    n = children()
    tokens = int(scalar("SELECT sum(c.tokens) FROM knowledge.chunks c WHERE c.parent_id IS NOT NULL"))
    embed.set_embedder(None)
    assert client.get("/kn/v1/embeddings/counts", headers=AUTH).json() == {
        "passages": n,
        "tokens": tokens + 40 * n,
    }
    client.put("/kn/v1/embeddings/config", json={"primary": gw(dim=64), "local": gw(dim=64)}, headers=AUTH)
    reembed.step(batch=1)

    r = client.post("/kn/v1/embeddings/cancel", headers=AUTH)
    assert r.status_code == 200 and r.json()["reembed"]["status"] == "idle"
    assert r.json()["reembed"]["done"] == 1 and r.json()["reembed"]["cancelled_at"]
    r = client.post("/kn/v1/embeddings/resume", headers=AUTH)
    assert (
        r.status_code == 200
        and r.json()["reembed"]["status"] == "running"
        and r.json()["reembed"]["done"] == 1
    )
    for path in ("/kn/v1/embeddings/cancel", "/kn/v1/embeddings/resume"):
        assert client.post(path).status_code == 401


def test_the_search_route_takes_local_only_and_always_answers_with_a_note(client: TestClient) -> None:
    add_text_source(WS, "Pump manual", DOCS["Pump manual"], {"nb": "full"})
    drain()
    body = {"workspace_id": WS, "query": "impeller blocked", "notebook_id": "nb"}
    r = client.post("/kn/v1/search", json=body, headers=AUTH)
    assert r.status_code == 200 and r.json()["note"] is None and r.json()["hits"]
    r = client.post("/kn/v1/search", json={**body, "local_only": True}, headers=AUTH)
    assert r.status_code == 200 and "note" in r.json() and r.json()["hits"]
    r = client.post("/kn/v1/search", json={**body, "local_only": "maybe"}, headers=AUTH)
    assert r.status_code == 422


def test_the_pushed_configuration_survives_a_restart_and_the_default_returns_when_it_is_gone() -> None:
    embed.set_embedder(None)
    cfg = embed.parse_config({"primary": gw(dim=128), "local": LOCAL_SPEC})
    embed.store_config(cfg)
    embed.forget_config()
    assert embed.stored_config() == cfg and embed.primary_key() == NEW
    reembed.reset_index()
    assert embed.stored_config() is None and embed.effective_config().primary.via == "fastembed"
