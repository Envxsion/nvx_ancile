"""
Embeddings through Core's gateway (ingest/embed.py): the pushed configuration and its validation,
model keys and index names, the GatewayEmbedder against a fake Core (batching, privacy answers,
errors, dimensions), and which embedder is chosen when. No network and no database: Core is an
httpx.MockTransport, and what would be stored is recorded.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from typing import Any

import httpx
import pytest

from ancile_knowledge import core_client
from ancile_knowledge.core_client import CoreSyncClient, KeptLocal
from ancile_knowledge.db import MAX_VECTOR_DIM, hnsw_index_sql, index_name_for, vec_cast
from ancile_knowledge.errors import AncileError
from ancile_knowledge.ingest import embed
from ancile_knowledge.ingest.embed import (
    EmbedContext,
    EmbedderSpec,
    GatewayEmbedder,
    HashEmbedder,
    KnowledgeEmbedConfig,
    spec_key,
)

BGE_M3: dict[str, Any] = {
    "model_id": "ollama/bge-m3:latest",
    "via": "gateway",
    "provider_model": "bge-m3:latest",
    "display_name": "BGE M3",
    "dim": 1024,
    "local": True,
    "multilingual": True,
    "max_tokens": 8192,
}
CLOUD: dict[str, Any] = {
    "model_id": "openai/text-embedding-3-small",
    "via": "gateway",
    "provider_model": "text-embedding-3-small",
    "display_name": "OpenAI small",
    "dim": 1536,
    "local": False,
    "multilingual": True,
    "max_tokens": None,
}
BGE_SMALL: dict[str, Any] = {
    "model_id": "local/bge-small-en-v1.5",
    "via": "fastembed",
    "provider_model": "BAAI/bge-small-en-v1.5",
    "display_name": "BGE small",
    "dim": None,
    "local": True,
    "multilingual": False,
    "max_tokens": None,
}


def spec(**changes: Any) -> EmbedderSpec:
    return EmbedderSpec.model_validate({**BGE_M3, **changes})


class FakeCore:
    """Core's embeddings endpoint: HashEmbedder vectors, the privacy rule, and a record of every call."""

    def __init__(self, dim: int = 1024) -> None:
        self.dim = dim
        self.calls: list[dict[str, Any]] = []
        self.refuse: Callable[[dict[str, Any]], httpx.Response | None] = lambda body: None

    def handler(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append({**body, "timeout": request.extensions["timeout"]["read"]})
        refusal = self.refuse(body)
        if refusal is not None:
            return refusal
        vecs = HashEmbedder(self.dim).embed(body["input"])
        return httpx.Response(200, json={"data": [{"index": i, "embedding": v} for i, v in enumerate(vecs)]})

    def client(self) -> CoreSyncClient:
        return CoreSyncClient(
            "http://core.test/internal/v1",
            "tok",
            transport=httpx.MockTransport(self.handler),
            sleep=lambda s: None,
        )


@pytest.fixture
def stored(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[tuple[str, int]]]:
    """No database: what would be recorded in embed_models is collected, and nothing is stored yet."""
    remembered: list[tuple[str, int]] = []
    monkeypatch.setattr(embed, "remember_model", lambda spec, key, dim: remembered.append((key, dim)))
    monkeypatch.setattr(embed, "stored_dim", lambda key: None)
    monkeypatch.setattr(embed, "_load_config", lambda: None)
    embed.reset_for_tests()
    yield remembered
    embed.reset_for_tests()


# --- keys and index names -------------------------------------------------------------------------


def test_fastembed_keys_are_what_they_always_were_and_gateway_keys_are_safe() -> None:
    assert spec_key(EmbedderSpec.model_validate(BGE_SMALL)) == "local/BAAI/bge-small-en-v1.5"
    assert spec_key(spec()) == "gw/ollama/bge-m3-latest"  # ":" is "-"
    assert spec_key(spec(model_id="my host/some model:7b")) == "gw/my-host/some-model-7b"
    for model_id in ("ollama/bge-m3:latest", "x y:z/ä€", "a" * 200):
        key = spec_key(spec(model_id=model_id))
        assert re.fullmatch(r"[A-Za-z0-9._/-]{1,120}", key), key


def test_a_very_long_model_id_keeps_a_stable_unique_key() -> None:
    a, b = spec(model_id="p/" + "m" * 150 + "-one"), spec(model_id="p/" + "m" * 150 + "-two")
    assert len(spec_key(a)) <= 120 and spec_key(a) == spec_key(a) and spec_key(a) != spec_key(b)


def test_existing_index_names_are_unchanged_and_long_or_gateway_keys_get_a_hash() -> None:
    # Names that exist in databases today.
    assert index_name_for("local/BAAI/bge-small-en-v1.5") == "chunk_emb_hnsw_local_baai_bge_small_en_v1_5"
    assert index_name_for("test/hash-256") == "chunk_emb_hnsw_test_hash_256"
    # A gateway key is new, and a slug cut at 40 characters could collide: both carry a hash of the key.
    gw = index_name_for("gw/ollama/bge-m3")
    assert re.fullmatch(r"chunk_emb_hnsw_gw_ollama_bge_m3_[0-9a-f]{8}", gw)
    a = index_name_for("local/sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2")
    b = index_name_for("local/sentence-transformers/paraphrase-multilingual-mpnet-base-v2")
    assert a != b and len(a) <= 63 and len(b) <= 63
    assert index_name_for("gw/ollama/bge-m3") == gw  # stable
    assert index_name_for("gw/ollama/bge-m4") != gw
    assert len(index_name_for("gw/" + "x" * 117)) <= 63


def test_vec_cast_switches_to_halfvec_above_2000_and_refuses_above_4000() -> None:
    assert vec_cast(384) == "vector(384)" and vec_cast(MAX_VECTOR_DIM) == "vector(2000)"
    assert vec_cast(2001) == "halfvec(2001)" and vec_cast(4000) == "halfvec(4000)"
    with pytest.raises(AncileError) as info:
        vec_cast(4001)
    err = info.value
    assert err.code == "embed.dimension_unsupported" and err.status == 422 and err.error_class == "permanent"
    assert err.title == "That model's vectors are too large to index"
    assert err.hint == "Choose a model with 4,000 dimensions or fewer."
    with pytest.raises(ValueError):
        vec_cast(0)


def test_the_index_uses_the_same_cast_as_the_queries() -> None:
    small = hnsw_index_sql("gw/ollama/bge-m3", 1024)
    assert (
        "(embedding::vector(1024)) vector_cosine_ops" in small
        and "WHERE model_key = 'gw/ollama/bge-m3'" in small
    )
    big = hnsw_index_sql("gw/ollama/big", 3072)
    assert "(embedding::halfvec(3072)) halfvec_cosine_ops" in big
    assert index_name_for("gw/ollama/big") in big
    with pytest.raises(AncileError):
        hnsw_index_sql("gw/ollama/huge", 5000)
    with pytest.raises(ValueError):
        hnsw_index_sql("gw/bad'key", 8)


# --- the configuration Core pushes ---------------------------------------------------------------------


def test_a_whole_configuration_is_accepted_and_the_defaults_fill_what_zod_defaults() -> None:
    cfg = embed.parse_config({"primary": CLOUD, "local": BGE_SMALL})
    assert cfg.primary.model_id == "openai/text-embedding-3-small" and cfg.local.via == "fastembed"
    assert cfg.primary.max_tokens is None
    without = {k: v for k, v in BGE_SMALL.items() if k != "max_tokens"}
    assert embed.parse_config({"primary": CLOUD, "local": without}).local.max_tokens is None
    assert embed.parse_config({"primary": BGE_M3, "local": BGE_M3}).model_dump()["primary"]["dim"] == 1024


@pytest.mark.parametrize(
    ("data", "field"),
    [
        ({"primary": CLOUD}, "local"),
        ({"primary": CLOUD, "local": BGE_SMALL, "extra": 1}, "extra"),
        ({"primary": {**CLOUD, "via": "http"}, "local": BGE_SMALL}, "primary.via"),
        ({"primary": {**CLOUD, "dim": 0}, "local": BGE_SMALL}, "primary.dim"),
        ({"primary": {**CLOUD, "dim": 12.5}, "local": BGE_SMALL}, "primary.dim"),
        ({"primary": {**CLOUD, "dim": True}, "local": BGE_SMALL}, "primary.dim"),
        ({"primary": {k: v for k, v in CLOUD.items() if k != "dim"}, "local": BGE_SMALL}, "primary.dim"),
        ({"primary": {**CLOUD, "local": "yes"}, "local": BGE_SMALL}, "primary.local"),
        ({"primary": {**CLOUD, "model_id": ""}, "local": BGE_SMALL}, "primary.model_id"),
        ({"primary": {**CLOUD, "max_tokens": -4}, "local": BGE_SMALL}, "primary.max_tokens"),
        ({"primary": CLOUD, "local": {**BGE_SMALL, "provider_model": "../../etc"}}, "local"),
        ({"primary": CLOUD, "local": {**BGE_SMALL, "local": False}}, "local"),
        ({"primary": CLOUD, "local": CLOUD}, "local"),  # the local model must run on this computer
        (["primary"], "body"),
        (None, "body"),
    ],
)
def test_an_invalid_configuration_is_a_400_that_names_the_field(data: object, field: str) -> None:
    with pytest.raises(AncileError) as info:
        embed.parse_config(data)
    err = info.value
    assert err.status == 400 and err.code == "request.invalid" and err.error_class == "permanent"
    assert field in err.hint and err.context["errors"]


def test_vectors_too_large_to_index_are_refused_when_the_model_is_chosen() -> None:
    with pytest.raises(AncileError) as info:
        embed.parse_config({"primary": {**BGE_M3, "dim": 4096}, "local": BGE_SMALL})
    assert info.value.code == "embed.dimension_unsupported" and info.value.status == 422
    assert embed.parse_config({"primary": {**BGE_M3, "dim": 4000}, "local": BGE_SMALL})


def test_the_default_is_the_environments_fastembed_model_for_both(stored: list[tuple[str, int]]) -> None:
    cfg = embed.effective_config()
    assert cfg.primary == cfg.local and cfg.primary.via == "fastembed" and cfg.primary.local
    assert embed.primary_key() == embed.local_key() == "local/BAAI/bge-small-en-v1.5"
    assert not embed.split_mode()


def test_a_pushed_configuration_is_what_the_service_acts_on(
    stored: list[tuple[str, int]], monkeypatch: pytest.MonkeyPatch
) -> None:
    cfg = KnowledgeEmbedConfig.model_validate({"primary": CLOUD, "local": BGE_SMALL})
    monkeypatch.setattr(embed, "_load_config", lambda: cfg)
    embed.forget_config()
    assert embed.stored_config() == cfg and embed.effective_config() == cfg
    assert embed.primary_key() == "gw/openai/text-embedding-3-small"
    assert embed.local_key() == "local/BAAI/bge-small-en-v1.5"
    assert embed.split_mode()
    assert embed.configured_name() == "OpenAI small"


# --- the GatewayEmbedder -----------------------------------------------------------------------------


def test_texts_go_to_core_in_batches_of_256_with_the_privacy_context(stored: list[tuple[str, int]]) -> None:
    core = FakeCore(dim=8)
    g = GatewayEmbedder(spec(dim=8), client=core.client())
    texts = [f"passage {i}" for i in range(600)]
    ctx = EmbedContext(source_id="src_9", notebook_ids=("nb_b", "nb_a", "nb_b"), priority="background")
    out = g.embed(texts, ctx)
    assert len(out) == 600 and out[5] == HashEmbedder(8).embed(["passage 5"])[0]
    assert [len(c["input"]) for c in core.calls] == [256, 256, 88]
    assert all(c["model"] == "ollama/bge-m3:latest" for c in core.calls)
    assert core.calls[0]["metadata"] == {
        "purpose": "knowledge",
        "notebook_ids": "nb_a,nb_b",
        "input_type": "document",
        "priority": "background",
        "source_id": "src_9",
    }


def test_a_call_with_no_context_says_so_with_empty_notebook_ids(stored: list[tuple[str, int]]) -> None:
    core = FakeCore(dim=8)
    GatewayEmbedder(spec(dim=8), client=core.client()).embed(["x"])
    assert core.calls[0]["metadata"] == {
        "purpose": "knowledge",
        "notebook_ids": "",
        "input_type": "document",
        "priority": "foreground",
    }


def test_nothing_is_sent_for_no_texts(stored: list[tuple[str, int]]) -> None:
    core = FakeCore(dim=8)
    assert GatewayEmbedder(spec(dim=8), client=core.client()).embed([]) == []
    assert core.calls == []


def test_a_query_is_one_text_of_type_query_in_eight_seconds_with_one_try(
    stored: list[tuple[str, int]],
) -> None:
    core = FakeCore(dim=8)
    g = GatewayEmbedder(spec(dim=8), client=core.client())
    vec = embed.embed_query(g, "how do I prime it", EmbedContext(notebook_ids=("nb_1",)))
    assert vec == HashEmbedder(8).embed(["how do I prime it"])[0]
    call = core.calls[0]
    assert call["input"] == ["how do I prime it"] and call["timeout"] == 8.0
    assert call["metadata"]["input_type"] == "query" and call["metadata"]["notebook_ids"] == "nb_1"

    core.refuse = lambda body: httpx.Response(503, json={"error": {"code": "embed.unavailable"}})
    core.calls.clear()
    with pytest.raises(AncileError) as info:
        embed.embed_query(g, "q")
    assert info.value.code == "embed.unavailable" and len(core.calls) == 1


def test_core_refusing_a_private_source_is_kept_local_and_nothing_is_retried(
    stored: list[tuple[str, int]],
) -> None:
    core = FakeCore(dim=8)

    def privacy(body: dict[str, Any]) -> httpx.Response | None:
        ids = [n for n in body["metadata"]["notebook_ids"].split(",") if n]
        if not ids or "private" in ids:
            err = {"message": "stays here", "type": "forbidden", "code": "embed.kept_local"}
            return httpx.Response(403, json={"error": err})
        return None

    core.refuse = privacy
    g = GatewayEmbedder(spec(dim=8, local=False), client=core.client())
    with pytest.raises(KeptLocal):
        g.embed(["secret"], EmbedContext(source_id="s", notebook_ids=("work", "private")))
    with pytest.raises(KeptLocal):
        g.embed(["nobody links me"], EmbedContext(source_id="s2"))  # no notebook: refused too
    assert len(core.calls) == 2
    assert len(g.embed(["fine"], EmbedContext(source_id="s3", notebook_ids=("work",)))) == 1


def test_a_model_that_is_not_pulled_says_so_by_its_display_name(stored: list[tuple[str, int]]) -> None:
    core = FakeCore(dim=8)
    core.refuse = lambda body: httpx.Response(404, json={"error": {"code": "embed.model_missing"}})
    g = GatewayEmbedder(spec(dim=8), client=core.client())
    with pytest.raises(AncileError) as info:
        g.embed(["x"])
    assert (
        info.value.code == "embed.model_missing" and info.value.title == "BGE M3 is not available in Ollama"
    )


def test_a_server_fault_is_retried_and_then_embed_unavailable(stored: list[tuple[str, int]]) -> None:
    core = FakeCore(dim=8)
    core.refuse = lambda body: httpx.Response(502, json={"error": {"code": "gateway.error"}})
    g = GatewayEmbedder(spec(dim=8), client=core.client())
    with pytest.raises(AncileError) as info:
        g.embed(["x"])
    assert info.value.code == "embed.unavailable" and info.value.retryable
    assert len(core.calls) == core_client.SYNC_POLICY.max_attempts


def test_a_known_dimension_is_checked_and_an_unknown_one_is_learnt_and_recorded(
    stored: list[tuple[str, int]],
) -> None:
    core = FakeCore(dim=8)
    wrong = GatewayEmbedder(spec(dim=16), client=core.client())
    with pytest.raises(AncileError) as info:
        wrong.embed(["x"])
    assert info.value.code == "embed.dimension_mismatch" and info.value.error_class == "permanent"

    unknown = GatewayEmbedder(spec(dim=None), client=core.client())
    assert len(unknown.embed(["x", "y"])[0]) == 8
    assert unknown.dim == 8 and stored == [("gw/ollama/bge-m3-latest", 8)]
    unknown.embed(["z"])
    assert len(core.calls) == 3  # learning the size cost no extra call


def test_the_dimension_is_probed_once_when_asked_and_never_at_construction(
    stored: list[tuple[str, int]],
) -> None:
    core = FakeCore(dim=8)
    g = GatewayEmbedder(spec(dim=None), client=core.client())
    assert core.calls == []
    assert g.dim == 8 and g.dim == 8
    assert len(core.calls) == 1 and core.calls[0]["input"] == ["dimension probe"]
    assert stored == [("gw/ollama/bge-m3-latest", 8)]


def test_a_model_whose_size_cannot_be_probed_without_a_notebook_says_so(
    stored: list[tuple[str, int]],
) -> None:
    core = FakeCore(dim=8)
    err = {"code": "embed.kept_local", "message": "no notebook"}
    core.refuse = lambda body: httpx.Response(403, json={"error": err})
    g = GatewayEmbedder(spec(dim=None, local=False), client=core.client())
    with pytest.raises(AncileError) as info:
        _ = g.dim
    assert info.value.code == "embed.dimension_unknown"


def test_a_stored_dimension_is_used_before_probing(
    stored: list[tuple[str, int]], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(embed, "stored_dim", lambda key: 1024)
    core = FakeCore(dim=8)
    assert GatewayEmbedder(spec(dim=None), client=core.client()).dim == 1024
    assert core.calls == []


def test_vectors_too_large_to_index_are_an_error_not_a_bad_index(stored: list[tuple[str, int]]) -> None:
    core = FakeCore(dim=4100)
    g = GatewayEmbedder(spec(dim=None), client=core.client())
    with pytest.raises(AncileError) as info:
        g.embed(["x"])
    assert info.value.code == "embed.dimension_unsupported"
    assert stored == []


def test_texts_longer_than_the_models_window_are_cut_so_the_model_is_not_asked_to_truncate(
    stored: list[tuple[str, int]],
) -> None:
    core = FakeCore(dim=8)
    g = GatewayEmbedder(spec(dim=8, max_tokens=10), client=core.client())
    g.embed(["a" * 100, "short"])
    assert core.calls[0]["input"] == ["a" * 30, "short"]


def test_the_gateway_embedder_has_the_attributes_the_rest_of_the_service_reads(
    stored: list[tuple[str, int]],
) -> None:
    g = GatewayEmbedder(spec(), client=FakeCore().client())
    assert g.model_key == "gw/ollama/bge-m3-latest" and g.local is True and g.display_name == "BGE M3"
    assert GatewayEmbedder(spec(**CLOUD), client=FakeCore().client()).local is False


# --- which embedder is used ------------------------------------------------------------------------


def test_documents_get_a_context_only_from_embedders_that_take_one() -> None:
    h = HashEmbedder(8)
    assert embed.embed_documents(h, ["a", "b"], EmbedContext(source_id="s")) == h.embed(["a", "b"])
    assert embed.embed_query(h, "a", EmbedContext()) == h.embed(["a"])[0]

    class Plain:
        model_key, dim = "plain", 3

        def embed(self, texts: list[str]) -> list[list[float]]:
            return [[1.0, 0.0, 0.0] for _ in texts]

    assert embed.embed_documents(Plain(), ["a"], EmbedContext()) == [[1.0, 0.0, 0.0]]
    assert embed.is_local(Plain()) is True  # a bare fake is taken to be local


def test_tests_can_set_both_embedders_and_split_mode_follows_the_primary(
    stored: list[tuple[str, int]],
) -> None:
    cloud = GatewayEmbedder(spec(**CLOUD), client=FakeCore().client())
    local = HashEmbedder(32)
    embed.set_embedder(cloud)
    assert embed.split_mode() and embed.get_embedder() is cloud and embed.primary_key() == cloud.model_key
    with pytest.raises(AncileError):  # a cloud embedder is not a local companion
        embed.get_local_embedder()
    assert embed.try_get_local_embedder() is None
    embed.set_local_embedder(local)
    assert embed.get_local_embedder() is local and embed.local_key() == "test/hash-32"
    embed.set_embedder(local)
    embed.set_local_embedder(None)
    assert not embed.split_mode() and embed.get_local_embedder() is local


def test_a_factory_builds_embedders_from_specs_and_falls_through_when_it_has_none(
    stored: list[tuple[str, int]],
) -> None:
    fake = HashEmbedder(24)
    seen: list[str] = []

    def factory(s: EmbedderSpec) -> Any:
        seen.append(s.model_id)
        return fake if s.model_id == "ollama/bge-m3:latest" else None

    embed.set_gateway_factory(factory)
    assert embed.build_embedder(spec()) is fake
    assert embed.build_embedder(spec()) is fake and seen == ["ollama/bge-m3:latest"]  # built once
    other = embed.build_embedder(spec(model_id="ollama/other"))
    assert isinstance(other, GatewayEmbedder) and other.model_key == "gw/ollama/other"


def test_an_embedder_for_a_stored_key_is_found_or_rebuilt(
    stored: list[tuple[str, int]], monkeypatch: pytest.MonkeyPatch
) -> None:
    embed.set_embedder(HashEmbedder(64))
    assert embed.embedder_for_key("test/hash-64") is embed.get_embedder()  # the configured one
    older = embed.embedder_for_key("test/hash-256")
    assert isinstance(older, HashEmbedder) and older.dim == 256
    assert embed.embedder_for_key("test/hash-oops") is None
    assert embed.embedder_for_key("gw/ollama/unknown") is None  # nothing records how to build it

    row = {
        "model_key": "gw/ollama/bge-m3-latest",
        "model_id": "ollama/bge-m3:latest",
        "via": "gateway",
        "provider_model": "bge-m3:latest",
        "display_name": "BGE M3",
        "dim": 1024,
        "local": True,
        "multilingual": True,
    }
    monkeypatch.setattr(embed, "model_row", lambda key: row if key == row["model_key"] else None)
    rebuilt = embed.embedder_for_key("gw/ollama/bge-m3-latest")
    assert isinstance(rebuilt, GatewayEmbedder) and rebuilt.model_key == "gw/ollama/bge-m3-latest"
    assert rebuilt.local and rebuilt.spec.dim == 1024
    assert embed.embedder_for_key("gw/ollama/bge-m3-latest") is rebuilt  # cached


def test_whether_a_stored_key_is_local_is_known_from_its_prefix_or_the_models_table(
    stored: list[tuple[str, int]], monkeypatch: pytest.MonkeyPatch
) -> None:
    assert embed.is_local_key("local/anything") and embed.is_local_key("test/hash-8")
    rows = {"gw/a": {"local": True}, "gw/b": {"local": False}}
    monkeypatch.setattr(embed, "model_row", lambda key: rows.get(key))
    assert embed.is_local_key("gw/a") and not embed.is_local_key("gw/b") and not embed.is_local_key("gw/c")


def test_the_names_shown_for_stored_keys(
    stored: list[tuple[str, int]], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(embed, "model_row", lambda key: None)
    assert embed.key_name("local/BAAI/bge-small-en-v1.5") == ("BAAI/bge-small-en-v1.5", False)
    assert embed.key_name("local/BAAI/bge-m3") == ("BAAI/bge-m3", True)
    monkeypatch.setattr(
        embed,
        "model_row",
        lambda key: {
            "via": "gateway",
            "display_name": "BGE M3",
            "model_id": "ollama/bge-m3",
            "multilingual": True,
        },
    )
    assert embed.key_name("gw/ollama/bge-m3") == ("BGE M3", True)
