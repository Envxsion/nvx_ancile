"""
------------------------------------------------------------------
 Title    |  /kn/v1: the internal API Core calls
 Ref      |  DESIGN.md §4.2
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Sources, search, evidence, duplicates. Internal network
          |  only, and every call must carry the service token
          |  (Authorization: Bearer $ANCILE_SERVICE_TOKEN).
 How      |  Sources, notebook links, duplicates and maintenance live
          |  in sources/routes.py, the automations' switches and
          |  options (/maintenance/automations) in automations.py; all
          |  are mounted here, so the token check covers them. Search
          |  is here, and /embeddings: the model search reads and a
          |  background re-embed's progress; PUT/GET /embeddings/config
          |  take the whole KnowledgeEmbedConfig from Core (the model
          |  for ordinary notebooks and the local one for private ones)
          |  and start a re-embed at once; /embeddings/cancel and
          |  /embeddings/resume stop and carry on with it;
          |  /embeddings/counts say what a switch would embed;
          |  /embeddings/local and /embeddings/prepare check for and
          |  fetch a fastembed model (Core's one-click download).
 Note     |  TODO(phase-5): /tags/recompute answers 501 in the standard
          |  error shape until then. Transformations (W3) are in
          |  transformations.py and mounted here.
------------------------------------------------------------------
"""

from __future__ import annotations

import asyncio
import hmac
import json
from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field

from . import jobs
from .attachments import router as attachments_router
from .automations import router as automations_router
from .bus_routes import router as bus_router
from .errors import AncileError
from .ingest import embed, reembed
from .ingest.ocr import router as ocr_router
from .search import evidence as evidence_service
from .search import service as search_service
from .settings import get_settings
from .sources.integrity import router as integrity_router
from .sources.merge import router as merge_router
from .sources.routes import router as sources_router
from .sources.tidy import router as tidy_router
from .sources.versions import router as versions_router
from .transformations import router as transformations_router
from .websearch import router as websearch_router


def require_service_token(authorization: Annotated[str | None, Header()] = None) -> None:
    expected = get_settings().service_token
    if not expected:
        raise AncileError(
            "auth.service_token_unset",
            "The knowledge service has no service token configured",
            "Set ANCILE_SERVICE_TOKEN in .env for both Core and Knowledge.",
            status=503,
        )
    presented = (authorization or "").removeprefix("Bearer ").strip()
    if not hmac.compare_digest(presented.encode(), expected.encode()):
        raise AncileError(
            "auth.service_token_invalid",
            "The request did not carry a valid service token",
            "Only Core may call /kn/v1. Check ANCILE_SERVICE_TOKEN matches on both services.",
            status=401,
            error_class="permanent",
        )


router = APIRouter(prefix="/kn/v1", dependencies=[Depends(require_service_token)])


def _todo(phase: int, what: str) -> AncileError:
    return AncileError(
        "knowledge.not_implemented",
        f"{what} is not available yet",
        f"Planned for phase {phase} (ROADMAP.md).",
        status=501,
        error_class="permanent",
    )


class SearchRequest(BaseModel):
    workspace_id: str = Field(min_length=1, max_length=200)
    query: str = Field(min_length=1, max_length=4000)
    notebook_id: str | None = None
    source_ids: list[str] | None = Field(default=None, max_length=200)
    k: int = Field(default=12, ge=1, le=100)
    mode: Literal["hybrid", "vector", "text"] = "hybrid"
    rerank: bool = True
    # Core sets it from the reader's scope (a private notebook, a thread that keeps its data on this
    # computer): the query is embedded here and only vectors made here are read.
    local_only: bool = False


class EvidenceRequest(BaseModel):
    workspace_id: str = Field(min_length=1, max_length=200)
    claims: list[Annotated[str, Field(min_length=1, max_length=4000)]] = Field(min_length=1, max_length=50)
    notebook_id: str | None = None
    k_per_claim: int = Field(default=4, ge=1, le=20)


router.include_router(sources_router)
router.include_router(versions_router)
router.include_router(integrity_router)
router.include_router(merge_router)
router.include_router(tidy_router)
router.include_router(automations_router)
router.include_router(ocr_router)
router.include_router(attachments_router)
router.include_router(bus_router)
router.include_router(transformations_router)  # W3: POST /transformations/run, GET /sources/{id}/insights
router.include_router(websearch_router)  # WB3: POST /websearch, the free DDGS web search


@router.post("/search")
def search(body: SearchRequest) -> dict[str, Any]:
    if not body.query.strip():
        raise AncileError(
            "request.invalid",
            "The search query is empty",
            "Type something to search for.",
            status=422,
            error_class="permanent",
        )
    return search_service.search(
        search_service.Query(
            workspace_id=body.workspace_id,
            query=body.query.strip(),
            notebook_id=body.notebook_id,
            source_ids=body.source_ids,
            k=body.k,
            mode=body.mode,
            rerank=body.rerank,
            local_only=body.local_only,
        )
    )


@router.post("/evidence")
def evidence(body: EvidenceRequest) -> dict[str, Any]:
    claims = [c.strip() for c in body.claims]
    if not all(claims):
        raise AncileError(
            "request.invalid",
            "A claim to find evidence for is empty",
            "Send each claim as non-empty text.",
            status=422,
            error_class="permanent",
        )
    return evidence_service.evidence(
        evidence_service.EvidenceQuery(
            workspace_id=body.workspace_id,
            claims=claims,
            notebook_id=body.notebook_id,
            k_per_claim=body.k_per_claim,
        )
    )


@router.get("/embeddings")
def embeddings() -> dict[str, Any]:
    """The model search reads, the configured one, and a background re-embed's progress."""
    return reembed.status()


@router.post("/embeddings/check")
async def embeddings_check() -> dict[str, Any]:
    """Look for a changed embedding model now, instead of within the minute; the worker does the rest."""
    out = await asyncio.to_thread(reembed.check)
    jobs.wake_worker()
    return out


class TextEmbedRequest(BaseModel):
    texts: list[Annotated[str, Field(min_length=1, max_length=2000)]] = Field(min_length=1, max_length=64)


@router.post("/embeddings/text")
def embeddings_text(body: TextEmbedRequest) -> dict[str, Any]:
    """
    Vectors for short texts (Core's memory neighbours), always from a model on this computer: memory
    is the person's own words and never leaves it. 503 with `vectors: null` when no local model is ready.
    """
    emb = reembed.search_embedder(True)
    if emb is None:
        raise AncileError(
            "embeddings.unavailable",
            "No local embedding model is ready",
            "Memory matching uses word overlap until one is installed (Settings, Sources).",
            status=503,
            error_class="transient",
        )
    vectors = embed.embed_documents(emb, list(body.texts))
    return {"model": reembed.active_model_key() or "local", "vectors": vectors}


@router.get("/embeddings/config")
def embeddings_config() -> dict[str, Any]:
    """The configuration Core last pushed, or null before it has (then KNOWLEDGE_EMBED_MODEL rules)."""
    cfg = embed.stored_config()
    return {"config": cfg.model_dump() if cfg else None}


@router.put("/embeddings/config")
async def put_embeddings_config(request: Request) -> dict[str, Any]:
    """
    Replace the whole embedding configuration (Core, at start and after every change). A different
    model starts a re-embed now; the same one again changes nothing except to retry a failed job.
    """
    raw = await request.body()
    try:
        data: object = json.loads(raw)
    except ValueError:  # not JSON, or not UTF-8
        raise embed.invalid_config([{"loc": ["body"], "msg": "The body is not valid JSON"}]) from None
    cfg = embed.parse_config(data)

    def apply() -> embed.KnowledgeEmbedConfig:
        old, new = embed.store_config(cfg)
        reembed.config_pushed(old, new)
        return new

    stored = await asyncio.to_thread(apply)
    jobs.wake_worker()
    return {"config": stored.model_dump()}


@router.post("/embeddings/cancel")
async def embeddings_cancel() -> dict[str, Any]:
    """Stop the re-embed. Search keeps the active model; what was made so far is kept for 14 days."""
    return await asyncio.to_thread(reembed.cancel)


@router.post("/embeddings/resume")
async def embeddings_resume() -> dict[str, Any]:
    """Carry on towards the configured model after a cancel, or a failure that has been put right."""
    out = await asyncio.to_thread(reembed.resume)
    jobs.wake_worker()
    return out


@router.get("/embeddings/counts")
def embeddings_counts() -> dict[str, int]:
    """What switching models would embed (Core's estimate): current passages, and their tokens."""
    return reembed.passage_counts()


LocalModelName = Annotated[str, Field(min_length=1, max_length=120, pattern=r"^[A-Za-z0-9][A-Za-z0-9._/-]*$")]


class PrepareEmbedderRequest(BaseModel):
    model: LocalModelName


@router.get("/embeddings/local")
def embeddings_local(model: LocalModelName) -> dict[str, Any]:
    """Whether a fastembed model is on this computer already (Core's local models list). Never downloads."""
    return embed.local_embedder_status(model)


@router.post("/embeddings/prepare")
async def embeddings_prepare(body: PrepareEmbedderRequest) -> dict[str, Any]:
    """Download a fastembed model with fastembed's own downloader, and load it (Core's one-click download)."""
    return await asyncio.to_thread(embed.prepare_local_embedder, body.model)


@router.post("/tags/recompute")
async def recompute_tags() -> None:
    # TODO(phase-5): recompute tags for a workspace (tags are set at ingestion today).
    raise _todo(5, "Recomputing tags")
