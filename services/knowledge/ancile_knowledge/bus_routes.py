"""
------------------------------------------------------------------
 Title    |  Routes: the bus in Health
 Ref      |  IB1 section 6.2 · bus.py
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  GET  /kn/v1/bus/status                    the outbox's numbers and what is parked
          |  POST /kn/v1/bus/parked/{id}/retry|dismiss  the person's answer, through Core
 Note     |  Core reads these for its Health entry; the service
          |  token already guards the router they join.
------------------------------------------------------------------
"""

from __future__ import annotations

import asyncio
from typing import Any

from fastapi import APIRouter

from . import bus

router = APIRouter()


@router.get("/bus/status")
async def bus_status() -> dict[str, Any]:
    return await asyncio.to_thread(bus.status)


@router.post("/bus/parked/{parked_id}/retry")
async def bus_retry(parked_id: int) -> dict[str, Any]:
    return await asyncio.to_thread(bus.settle_parked, parked_id, "retry")


@router.post("/bus/parked/{parked_id}/dismiss")
async def bus_dismiss(parked_id: int) -> dict[str, Any]:
    return await asyncio.to_thread(bus.settle_parked, parked_id, "dismiss")
