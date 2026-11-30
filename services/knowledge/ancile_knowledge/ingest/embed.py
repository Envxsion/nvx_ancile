"""
------------------------------------------------------------------
 Title    |  Embeddings
 Ref      |  spec SR4 (D1, D3, D4) · alembic 0008
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  One interface, several embedders:
          |    LocalEmbedder   fastembed on CPU (default; zero keys)
          |    GatewayEmbedder any model Core can reach (Ollama, a
          |                    provider, a node), through Core's
          |                    internal /openai/embeddings
          |    HashEmbedder    deterministic, offline; tests and evals
          |  Chunks are stored per model_key, so changing the embedder
          |  re-embeds in the background while search keeps using the
          |  old index until the new one is complete.
 How      |  Core owns the choice and pushes it whole:
          |    PUT /kn/v1/embeddings/config  {primary, local}
          |  (KnowledgeEmbedConfig), stored in embed_index.config and
          |  cached like the automations. primary is what ordinary
          |  notebooks use; local is the companion for sources that
          |  stay on this computer (the same as primary when that is
          |  local). Before Core pushes anything both are fastembed
          |  KNOWLEDGE_EMBED_MODEL, as before this existed.
          |  get_embedder() builds the primary once per process
          |  (ingestion may download weights, KNOWLEDGE_MODEL_DOWNLOAD;
          |  search passes download=False and never fetches anything at
          |  query time). When nothing can be loaded it raises
          |  embed.unavailable, and callers fall back to text search.
          |  embedder_for_key() rebuilds the embedder behind a stored
          |  model_key: local/<fastembed name>, gw/<model id> (from
          |  embed_models), or test/hash-N, so search can keep
          |  embedding queries with the old model while
          |  ingest/reembed.py fills the new one.
          |  A GatewayEmbedder takes an EmbedContext per call (source,
          |  notebook ids, priority) that becomes Core's call metadata;
          |  Core enforces privacy from it and answers KeptLocal.
 Note     |  Model keys are database values: local/<fastembed name> as
          |  always, gw/<model id> with every character outside
          |  [A-Za-z0-9._/-] (":" and spaces) as "-". The dimension of
          |  a gateway model is the spec's, else stored, else learnt
          |  from the first vectors; nothing is probed at start-up.
------------------------------------------------------------------
"""

from __future__ import annotations

import hashlib
import itertools
import json
import math
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Annotated, Any, Literal, Protocol

from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StrictBool,
    ValidationError,
    model_validator,
)
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..automations import _whole_number
from ..core_client import (
    EMBED_TIMEOUT_S,
    QUERY_TIMEOUT_S,
    CoreSyncClient,
    KeptLocal,
    sync_client,
    unavailable,
)
from ..db import sessions, vec_cast
from ..errors import AncileError
from ..obs import get_logger
from ..sources import language

log = get_logger("embed")

S = "knowledge"
MAX_INPUTS = 256  # texts per call to Core
CONFIG_TTL_S = 30.0
DIM_PROBE_TEXT = "dimension probe"

__all__ = [
    "EmbedContext",
    "Embedder",
    "EmbedderSpec",
    "GatewayEmbedder",
    "HashEmbedder",
    "KeptLocal",
    "KnowledgeEmbedConfig",
    "LocalEmbedder",
    "embed_documents",
    "embed_query",
    "unavailable",
]


class Embedder(Protocol):
    @property
    def model_key(self) -> str: ...

    @property
    def dim(self) -> int: ...

    def embed(self, texts: list[str]) -> list[list[float]]: ...


# ---- what Core's call needs to know ------------------------------------------------------


@dataclass(frozen=True)
class EmbedContext:
    """
    Whose text this is, for Core's per-call privacy check and its usage ledger. notebook_ids is
    every notebook the source is linked to (a search: the notebook searched, else those of the
    sources searched, else empty); Core refuses a model that leaves this computer when any of
    them is kept local or when the list is empty.
    """

    source_id: str | None = None
    notebook_ids: tuple[str, ...] = ()
    priority: Literal["background", "foreground"] = "foreground"

    def metadata(self, input_type: Literal["document", "query"]) -> dict[str, str]:
        meta = {
            "purpose": "knowledge",
            "notebook_ids": ",".join(sorted(set(self.notebook_ids))),
            "input_type": input_type,
            "priority": self.priority,
        }
        if self.source_id:
            meta["source_id"] = self.source_id
        return meta


def takes_context(embedder: object) -> bool:
    return bool(getattr(embedder, "takes_context", False))


def is_local(embedder: object) -> bool:
    """Whether this embedder runs on this computer. fastembed and the test embedders do; a bare fake does."""
    return bool(getattr(embedder, "local", True))


def display_name(embedder: object) -> str:
    return str(
        getattr(embedder, "display_name", None) or getattr(embedder, "model_key", "the embedding model")
    )


def embed_documents(
    embedder: Embedder, texts: list[str], ctx: EmbedContext | None = None
) -> list[list[float]]:
    """Embed passages. Only an embedder that takes a context (the gateway's) gets one."""
    if takes_context(embedder):
        fn: Any = embedder.embed
        out: list[list[float]] = fn(texts, ctx=ctx)
        return out
    return embedder.embed(texts)


def embed_query(embedder: Embedder, text: str, ctx: EmbedContext | None = None) -> list[float]:
    fn = getattr(embedder, "embed_query", None)
    if fn is None:
        return embed_documents(embedder, [text], ctx)[0]
    out: list[float] = fn(text, ctx=ctx) if takes_context(embedder) else fn(text)
    return out


# ---- the configuration Core pushes -------------------------------------------------------

_MODEL_NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]*$")
_Whole = Annotated[int, Field(ge=1), BeforeValidator(_whole_number)]


class _Strict(BaseModel):
    # model_id is the contract's own name; it is not a pydantic "model_" field.
    model_config = ConfigDict(extra="forbid", frozen=True, protected_namespaces=())


class EmbedderSpec(_Strict):
    """How to build one embedder (packages/contracts/src/knowledge.ts EmbedderSpec)."""

    model_id: str = Field(min_length=1, max_length=200)
    via: Literal["fastembed", "gateway"]
    provider_model: str = Field(min_length=1, max_length=200)
    display_name: str = Field(max_length=200)
    dim: _Whole | None
    local: StrictBool
    multilingual: StrictBool
    max_tokens: _Whole | None = None

    @model_validator(mode="after")
    def _fastembed_name(self) -> EmbedderSpec:
        if self.via == "fastembed" and not (
            _MODEL_NAME.match(self.provider_model) and len(self.provider_model) <= 110
        ):
            raise ValueError("provider_model: a fastembed model name has letters, digits and . _ / - only")
        if self.via == "fastembed" and not self.local:
            raise ValueError("local: fastembed runs on this computer")
        return self

    @property
    def name(self) -> str:
        return self.display_name or self.model_id


class KnowledgeEmbedConfig(_Strict):
    """What Core pushes: the model ordinary notebooks use, and the one for sources kept on this computer."""

    primary: EmbedderSpec
    local: EmbedderSpec

    @model_validator(mode="after")
    def _local_is_local(self) -> KnowledgeEmbedConfig:
        if not self.local.local:
            raise ValueError("local: the local model must run on this computer")
        return self


def spec_key(spec: EmbedderSpec) -> str:
    """The model_key vectors of this model are stored under (a database value, never a file name)."""
    if spec.via == "fastembed":
        return f"local/{spec.provider_model}"
    key = "gw/" + re.sub(r"[^A-Za-z0-9._/-]+", "-", spec.model_id)
    if len(key) > 120:
        key = key[:111] + "-" + hashlib.sha1(spec.model_id.encode(), usedforsecurity=False).hexdigest()[:8]
    return key


def default_spec() -> EmbedderSpec:
    """fastembed KNOWLEDGE_EMBED_MODEL: what runs until Core pushes a configuration."""
    from ..settings import get_settings

    name = get_settings().embed_model
    return EmbedderSpec(
        model_id=f"local/{name.rsplit('/', 1)[-1]}",
        via="fastembed",
        provider_model=name,
        display_name=name.rsplit("/", 1)[-1],
        dim=None,
        local=True,
        multilingual=language.is_multilingual(name),
        max_tokens=None,
    )


def default_config() -> KnowledgeEmbedConfig:
    spec = default_spec()
    return KnowledgeEmbedConfig(primary=spec, local=spec)


def invalid_config(errors: list[dict[str, Any]]) -> AncileError:
    fields = ", ".join(dict.fromkeys(".".join(str(p) for p in e["loc"][1:]) or "body" for e in errors))
    return AncileError(
        "request.invalid",
        "The embedding settings were not in the expected shape",
        f"Send primary and local, each with every field. Check these fields: {fields}.",
        status=400,
        error_class="permanent",
        context={"errors": errors},
    )


def parse_config(data: object) -> KnowledgeEmbedConfig:
    """A whole KnowledgeEmbedConfig, exactly as the contract has it, or a 400 request.invalid."""
    try:
        cfg = KnowledgeEmbedConfig.model_validate(data)
    except ValidationError as exc:
        errors = [{"loc": ["body", *e["loc"]], "msg": e["msg"]} for e in exc.errors()]
        raise invalid_config(errors) from None
    for spec in (cfg.primary, cfg.local):
        if spec.dim is not None:
            vec_cast(spec.dim)  # embed.dimension_unsupported above 4,000
    return cfg


_lock = threading.RLock()
_config_cache: tuple[float, KnowledgeEmbedConfig | None] | None = None
_config_generation = 0  # bumped by store and forget, so a reload that raced one is not cached


def _load_config() -> KnowledgeEmbedConfig | None:
    with sessions().begin() as db:
        raw = db.execute(text(f"SELECT config FROM {S}.embed_index WHERE id = 1")).scalar()
    if not isinstance(raw, dict):
        return None
    try:
        return KnowledgeEmbedConfig.model_validate(raw)
    except ValidationError:
        log.warning("stored embedding settings invalid; using the default")
        return None


def stored_config() -> KnowledgeEmbedConfig | None:
    """The configuration Core last pushed, or None before it pushed one. Cached for a few seconds."""
    global _config_cache
    now = time.monotonic()
    with _lock:
        if _config_cache is not None and now - _config_cache[0] < CONFIG_TTL_S:
            return _config_cache[1]
        previous = _config_cache
        generation = _config_generation
    try:
        value = _load_config()
        stamp = now
    except Exception as exc:
        # No database (a unit test, a restart race): keep the last one, and look again in a few seconds.
        log.debug("embedding settings not read; keeping the last ones", error=type(exc).__name__)
        value = previous[1] if previous is not None else None
        stamp = now - CONFIG_TTL_S + 5
    with _lock:
        if generation == _config_generation:
            _config_cache = (stamp, value)
        elif _config_cache is not None:
            return _config_cache[1]
    return value


def effective_config() -> KnowledgeEmbedConfig:
    """What the service acts on now: Core's, else the first-run default."""
    return stored_config() or default_config()


def store_config_row(db: Session, new: KnowledgeEmbedConfig) -> KnowledgeEmbedConfig | None:
    """Write the configuration in the caller's transaction. Returns the one it replaced, if any."""
    db.execute(text(f"INSERT INTO {S}.embed_index (id) VALUES (1) ON CONFLICT (id) DO NOTHING"))
    raw = db.execute(text(f"SELECT config FROM {S}.embed_index WHERE id = 1 FOR UPDATE")).scalar()
    old: KnowledgeEmbedConfig | None = None
    if isinstance(raw, dict):
        try:
            old = KnowledgeEmbedConfig.model_validate(raw)
        except ValidationError:
            old = None
    db.execute(
        text(f"UPDATE {S}.embed_index SET config = CAST(:c AS jsonb), updated_at = now() WHERE id = 1"),
        {"c": json.dumps(new.model_dump())},
    )
    return old


def store_config(new: KnowledgeEmbedConfig) -> tuple[KnowledgeEmbedConfig | None, KnowledgeEmbedConfig]:
    """Persist the whole configuration and make it current. Returns (the one it replaced, the new one)."""
    with sessions().begin() as db:
        old = store_config_row(db, new)
    use_config(new)
    return old, new


def use_config(new: KnowledgeEmbedConfig) -> None:
    """Make a stored configuration the current one in this process (after its transaction committed)."""
    global _config_cache, _config_generation
    with _lock:
        _config_generation += 1
        _config_cache = (time.monotonic(), new)
        _local_keys.clear()
        # A gateway embedder holds its spec; rebuild those that changed. fastembed models are expensive
        # to load and stay.
        for key in [
            k
            for k, e in _by_key.items()
            if isinstance(e, GatewayEmbedder) and e.spec not in (new.primary, new.local)
        ]:
            del _by_key[key]
    log.info(
        "embedding settings stored",
        primary=spec_key(new.primary),
        local=spec_key(new.local),
        primary_local=new.primary.local,
    )


def forget_config() -> None:
    """Drop the copy in memory; the next stored_config() reads the database (tests, a restart)."""
    global _config_cache, _config_generation
    with _lock:
        _config_cache = None
        _config_generation += 1


# ---- the models themselves ---------------------------------------------------------------


def fastembed_available() -> bool:
    try:
        import fastembed  # noqa: F401
    except ImportError:
        return False
    return True


class LocalEmbedder:
    """fastembed (ONNX, CPU). Model weights cache in KNOWLEDGE_MODEL_CACHE."""

    local = True

    def __init__(self, model_name: str, cache_dir: str, *, local_only: bool = False) -> None:
        from fastembed import TextEmbedding

        self.model_key = f"local/{model_name}"
        self.display_name = model_name.rsplit("/", 1)[-1]
        self._model = TextEmbedding(model_name=model_name, cache_dir=cache_dir, local_files_only=local_only)
        self.dim = len(next(iter(self._model.embed(["dimension probe"]))))

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [v.tolist() for v in self._model.embed(texts)]

    def embed_query(self, text: str) -> list[float]:
        # bge models want the query instruction; fastembed applies it here.
        vector: list[float] = next(iter(self._model.query_embed(text))).tolist()
        return vector


class HashEmbedder:
    """
    Feature hashing of word unigrams and bigrams into a unit vector. No model,
    no network, fully deterministic: lexical overlap becomes cosine similarity.
    For tests and offline evaluation only, never a production default.
    """

    local = True
    takes_context = False

    def __init__(self, dim: int = 256) -> None:
        self.dim = dim
        self.model_key = f"test/hash-{dim}"
        self.display_name = f"hash-{dim}"

    def _vec(self, text: str) -> list[float]:
        words = re.findall(r"\w+", text.lower())
        v = [0.0] * self.dim
        for feat in [*words, *(f"{a} {b}" for a, b in itertools.pairwise(words))]:
            h = int.from_bytes(hashlib.blake2b(feat.encode(), digest_size=8).digest(), "big")
            v[h % self.dim] += 1.0 if (h >> 63) & 1 else -1.0
        norm = math.sqrt(sum(x * x for x in v)) or 1.0
        return [x / norm for x in v]

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._vec(t) for t in texts]


class GatewayEmbedder:
    """A model reached through Core: it applies the prefixes, checks privacy per call, keeps the ledger."""

    takes_context = True

    def __init__(self, spec: EmbedderSpec, *, client: CoreSyncClient | None = None) -> None:
        self.spec = spec
        self.model_key = spec_key(spec)
        self.local = spec.local
        self.display_name = spec.name
        self._client = client
        self._dim = spec.dim
        self._dim_lock = threading.Lock()

    @property
    def client(self) -> CoreSyncClient:
        return self._client or sync_client()

    @property
    def dim(self) -> int:
        """The spec's, else the stored one, else probed once with a one-text call. Never at start-up."""
        if self._dim is None:
            with self._dim_lock:
                if self._dim is None:
                    self._dim = stored_dim(self.model_key) or self._probe()
        return self._dim

    def _probe(self) -> int:
        try:
            vectors = self.client.embed(
                self.spec.model_id,
                [DIM_PROBE_TEXT],
                EmbedContext().metadata("document"),
                label=self.display_name,
            )
        except KeptLocal as exc:
            raise AncileError(
                "embed.dimension_unknown",
                f"The vector size of {self.display_name} is not known yet",
                "It is learnt from the first passages it embeds. Retry once a source has been added.",
                status=409,
                error_class="permanent",
            ) from exc
        self._learn(len(vectors[0]))
        return len(vectors[0])

    def _fit(self, texts: list[str]) -> list[str]:
        """Core asks the model not to truncate: keep each text inside its window"""
        limit = self.spec.max_tokens
        if not limit:
            return texts
        chars = limit * 3
        return [t if len(t) <= chars else t[:chars] for t in texts]

    def _learn(self, dim: int) -> None:
        if self._dim is not None and self._dim != dim:
            raise AncileError(
                "embed.dimension_mismatch",
                f"{self.display_name} returned vectors of {dim} dimensions, not {self._dim}",
                "Choose the model again in Settings, so its size is read afresh.",
                status=502,
                error_class="permanent",
            )
        vec_cast(dim)  # embed.dimension_unsupported above 4,000
        self._dim = dim
        remember_model(self.spec, self.model_key, dim)  # once per process and size

    def _check(self, vectors: list[list[float]]) -> None:
        sizes = {len(v) for v in vectors}
        if len(sizes) != 1 or 0 in sizes:
            raise AncileError(
                "embed.bad_response",
                f"{self.display_name} returned vectors of different sizes",
                "Retry. If it keeps happening, check Settings → Health → Logs for this trace id.",
                status=502,
                error_class="permanent",
            )
        self._learn(sizes.pop())

    def embed(self, texts: list[str], ctx: EmbedContext | None = None) -> list[list[float]]:
        metadata = (ctx or EmbedContext()).metadata("document")
        out: list[list[float]] = []
        for i in range(0, len(texts), MAX_INPUTS):
            batch = self._fit(texts[i : i + MAX_INPUTS])
            vectors = self.client.embed(
                self.spec.model_id, batch, metadata, timeout_s=EMBED_TIMEOUT_S, label=self.display_name
            )
            self._check(vectors)
            out.extend(vectors)
        return out

    def embed_query(self, text: str, ctx: EmbedContext | None = None) -> list[float]:
        """One query, 8 seconds, one try: a slow model must not hold a search; it answers by keywords."""
        vectors = self.client.embed(
            self.spec.model_id,
            self._fit([text]),
            (ctx or EmbedContext()).metadata("query"),
            timeout_s=QUERY_TIMEOUT_S,
            attempts=1,
            label=self.display_name,
        )
        self._check(vectors)
        return vectors[0]


# ---- the models Knowledge knows about (embed_models) ------------------------------------

_remembered: set[tuple[str, int]] = set()


def remember_model(spec: EmbedderSpec, model_key: str, dim: int) -> None:
    """Record how to rebuild this model and its size. Best effort: the database may be down."""
    mark = (model_key, dim)
    if mark in _remembered:
        return
    try:
        with sessions().begin() as db:
            db.execute(
                text(
                    f"INSERT INTO {S}.embed_models "
                    f"(model_key, model_id, via, provider_model, display_name, dim, local, multilingual) "
                    f"VALUES (:k, :id, :via, :pm, :dn, :dim, :local, :ml) "
                    f"ON CONFLICT (model_key) DO UPDATE SET model_id = EXCLUDED.model_id, "
                    f"via = EXCLUDED.via, "
                    f"provider_model = EXCLUDED.provider_model, display_name = EXCLUDED.display_name, "
                    f"dim = EXCLUDED.dim, local = EXCLUDED.local, multilingual = EXCLUDED.multilingual, "
                    f"probed_at = now()"
                ),
                {
                    "k": model_key,
                    "id": spec.model_id,
                    "via": spec.via,
                    "pm": spec.provider_model,
                    "dn": spec.display_name or None,
                    "dim": dim,
                    "local": spec.local,
                    "ml": spec.multilingual,
                },
            )
        _remembered.add(mark)
        with _lock:
            _local_keys.pop(model_key, None)
    except Exception as exc:
        log.warning("embedding model not recorded", model=model_key, error=type(exc).__name__)


def model_row(model_key: str) -> dict[str, Any] | None:
    try:
        with sessions().begin() as db:
            row = (
                db.execute(text(f"SELECT * FROM {S}.embed_models WHERE model_key = :k"), {"k": model_key})
                .mappings()
                .first()
            )
    except Exception as exc:
        log.debug("embedding model row not read", model=model_key, error=type(exc).__name__)
        return None
    return dict(row) if row else None


def stored_dim(model_key: str) -> int | None:
    row = model_row(model_key)
    return int(row["dim"]) if row else None


def spec_from_row(row: dict[str, Any]) -> EmbedderSpec:
    return EmbedderSpec(
        model_id=row["model_id"],
        via=row["via"],
        provider_model=row["provider_model"],
        display_name=row["display_name"] or row["model_id"],
        dim=int(row["dim"]),
        local=bool(row["local"]),
        multilingual=bool(row["multilingual"]),
        max_tokens=None,
    )


_local_keys: dict[str, tuple[float, bool]] = {}
LOCAL_KEY_TTL_S = 30.0


def is_local_key(model_key: str) -> bool:
    """Whether vectors under this key were made on this computer (a key Knowledge has never seen: no)."""
    if model_key.startswith(("local/", "test/")) or model_key == local_key():
        return True
    if model_key == primary_key():
        return not split_mode()  # the configuration already says; embed_models may not have the row yet
    now = time.monotonic()
    with _lock:
        held = _local_keys.get(model_key)
        if held is not None and now - held[0] < LOCAL_KEY_TTL_S:
            return held[1]
    row = model_row(model_key)
    local = bool(row["local"]) if row else False
    with _lock:
        _local_keys[model_key] = (now, local)
    return local


def key_name(model_key: str) -> tuple[str, bool]:
    """(a name to show, whether it reads many languages) for a stored model key."""
    row = model_row(model_key)
    if row is not None:
        name = (
            row["provider_model"] if row["via"] == "fastembed" else (row["display_name"] or row["model_id"])
        )
        return str(name), bool(row["multilingual"])
    name = model_key.removeprefix("local/")
    return name, language.is_multilingual(name)


# ---- choosing the embedders --------------------------------------------------------------

_override: Embedder | None = None
_local_override: Embedder | None = None
_factory: Callable[[EmbedderSpec], Embedder | None] | None = None
_by_key: dict[str, Embedder] = {}


def set_embedder(embedder: Embedder | None) -> None:
    """Use this embedder for the process (tests, evals). None restores the default."""
    global _override
    with _lock:
        _override = embedder
        _by_key.clear()


def set_local_embedder(embedder: Embedder | None) -> None:
    """Use this embedder as the local companion (tests). None goes back to the configured one."""
    global _local_override
    with _lock:
        _local_override = embedder


def set_gateway_factory(factory: Callable[[EmbedderSpec], Embedder | None] | None) -> None:
    """Build embedders from specs with this function first (tests); None falls through to the real ones."""
    global _factory
    with _lock:
        _factory = factory
        _by_key.clear()


def reset_for_tests() -> None:
    """Forget every override, the pushed configuration and everything built from it."""
    global _override, _local_override, _factory
    with _lock:
        _override = _local_override = None
        _factory = None
        _by_key.clear()
        _remembered.clear()
        _local_keys.clear()
    forget_config()
    from .. import core_client

    core_client.set_sync_client(None)


def _fastembed(spec: EmbedderSpec, *, download: bool) -> Embedder:
    from ..settings import get_settings

    settings = get_settings()
    if not fastembed_available():
        raise unavailable("fastembed is not installed (uv sync --extra embed)")
    cache = settings.model_cache
    cache.mkdir(parents=True, exist_ok=True)
    allow = download and settings.model_download
    try:
        loaded = LocalEmbedder(spec.provider_model, str(cache), local_only=not allow)
    except Exception as exc:
        detail = f"{spec.provider_model}: {type(exc).__name__}"
        log.warning("embedder unavailable", model=spec.provider_model, error=type(exc).__name__)
        raise unavailable(detail) from exc
    log.info("embedder loaded", model=loaded.model_key, dim=loaded.dim)
    return loaded


def build_embedder(spec: EmbedderSpec, *, download: bool = False) -> Embedder:
    """The embedder for a spec, built once per process. Raises embed.unavailable when it cannot load."""
    key = spec_key(spec)
    with _lock:
        cached = _by_key.get(key)
        if cached is not None:
            return cached
        built = _factory(spec) if _factory is not None else None
        if built is None:
            built = GatewayEmbedder(spec) if spec.via == "gateway" else _fastembed(spec, download=download)
        _by_key[key] = built
    # Sizes known now are recorded now; a gateway model's unknown size is recorded when it is learnt.
    dim = spec.dim if spec.dim is not None else (None if isinstance(built, GatewayEmbedder) else built.dim)
    if dim is not None:
        remember_model(spec, key, dim)
    return built


def get_embedder(*, download: bool = False) -> Embedder:
    """The embedder ordinary notebooks use now. Raises embed.unavailable when it cannot load."""
    if _override is not None:
        return _override
    return build_embedder(effective_config().primary, download=download)


def try_get_embedder(*, download: bool = False) -> Embedder | None:
    try:
        return get_embedder(download=download)
    except AncileError:
        return None


def get_local_embedder(*, download: bool = False) -> Embedder:
    """The companion for sources that stay on this computer. Raises embed.unavailable when it cannot load."""
    if _local_override is not None:
        return _local_override
    if _override is not None:
        if is_local(_override):
            return _override
        raise unavailable("no local embedding model is set")
    return build_embedder(effective_config().local, download=download)


def try_get_local_embedder(*, download: bool = False) -> Embedder | None:
    try:
        return get_local_embedder(download=download)
    except AncileError:
        return None


def configured_name() -> str:
    """The primary model's name, without loading it (for "meaning search resumes when ... answers")."""
    if _override is not None:
        return display_name(_override)
    return effective_config().primary.name


def primary_key() -> str:
    """The model_key of the primary embedder, without loading it."""
    if _override is not None:
        return _override.model_key
    return spec_key(effective_config().primary)


def local_key() -> str:
    """The model_key of the local companion, without loading it."""
    if _local_override is not None:
        return _local_override.model_key
    if _override is not None and is_local(_override):
        return _override.model_key
    return spec_key(effective_config().local)


def split_mode() -> bool:
    """
    True when the primary model leaves this computer: sources kept local then live under the local
    companion's key, and everything else under the primary's. When the primary is local there is
    one index and every source uses it.
    """
    if _override is not None:
        return not is_local(_override)
    return not effective_config().primary.local


def embedder_for_key(model_key: str) -> Embedder | None:
    """
    The embedder behind a stored model_key: the primary or the local companion when it matches,
    else the same kind loaded from the local cache (never downloaded) or rebuilt from
    embed_models. None when it cannot be loaded here, and callers fall back to text search.
    """
    if model_key == primary_key():
        current = try_get_embedder(download=False)
        if current is not None:
            return current
    if model_key == local_key():
        companion = try_get_local_embedder(download=False)
        if companion is not None:
            return companion
    cached = _by_key.get(model_key)
    if cached is not None:
        return cached
    loaded: Embedder | None = None
    if model_key.startswith("test/hash-") and model_key[len("test/hash-") :].isdigit():
        loaded = HashEmbedder(int(model_key[len("test/hash-") :]))
    elif model_key.startswith("local/") and fastembed_available():
        from ..settings import get_settings

        try:
            loaded = LocalEmbedder(
                model_key[len("local/") :], str(get_settings().model_cache), local_only=True
            )
        except Exception as exc:
            log.warning("embedder for stored vectors unavailable", model=model_key, error=type(exc).__name__)
    elif model_key.startswith("gw/"):
        row = model_row(model_key)
        if row is not None:
            try:
                loaded = build_embedder(spec_from_row(row), download=False)
            except (AncileError, ValidationError):
                log.warning("embedder for stored vectors unavailable", model=model_key)
    if loaded is not None:
        with _lock:
            _by_key[model_key] = loaded
    return loaded


# ---- one-click download (Admin → Models → Download a local model) ----------------

_installed: set[str] = set()


def local_embedder_status(model_name: str) -> dict[str, object]:
    """Whether a fastembed model is already in the cache. Never downloads."""
    from ..settings import get_settings

    settings = get_settings()
    downloadable = fastembed_available() and settings.model_download
    if model_name in _installed:
        return {"model": model_name, "installed": True, "downloadable": downloadable}
    installed = False
    if fastembed_available():
        try:
            loaded = LocalEmbedder(model_name, str(settings.model_cache), local_only=True)
            with _lock:
                _by_key.setdefault(loaded.model_key, loaded)
            _installed.add(model_name)
            installed = True
        except Exception:
            installed = False
    return {"model": model_name, "installed": installed, "downloadable": downloadable}


def prepare_local_embedder(model_name: str) -> dict[str, object]:
    """Fetch a fastembed model into the cache (fastembed's own download) and load it once."""
    from ..settings import get_settings

    settings = get_settings()
    if not fastembed_available():
        raise unavailable("fastembed is not installed (uv sync --extra embed)")
    if not settings.model_download:
        raise AncileError(
            "embed.download_off",
            "Downloading models is switched off for the knowledge service",
            "Set KNOWLEDGE_MODEL_DOWNLOAD=true, or put the model in KNOWLEDGE_MODEL_CACHE yourself.",
            status=409,
            error_class="permanent",
        )
    cache = settings.model_cache
    cache.mkdir(parents=True, exist_ok=True)
    try:
        loaded = LocalEmbedder(model_name, str(cache), local_only=False)
    except Exception as exc:
        log.warning("embedder download failed", model=model_name, error=type(exc).__name__)
        raise unavailable(f"{model_name}: {type(exc).__name__}") from exc
    with _lock:
        _by_key[loaded.model_key] = loaded
    _installed.add(model_name)
    log.info("embedder downloaded", model=loaded.model_key, dim=loaded.dim)
    return {"model_key": loaded.model_key, "dim": loaded.dim}
