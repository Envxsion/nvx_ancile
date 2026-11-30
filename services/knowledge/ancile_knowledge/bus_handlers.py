"""
------------------------------------------------------------------
 Title    |  What Knowledge does with the messages it hears
 Ref      |  IB1 section 6.2 · bus.py
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  One durable consumer per topic Knowledge subscribes to.
 How      |  embed.config.changed: Core chose a meaning-search model.
          |  The configuration is stored in the transaction that
          |  records the message id (so it is applied once), and
          |  after the commit the same follow-up as Core's HTTP push
          |  runs: use it in this process, look at the re-embed, wake
          |  the worker. If the process dies between the two, the
          |  worker's own minute check (reembed.check) notices the
          |  difference and carries on.
 Note     |  The topic list must match bus_topics.json "consumes".
------------------------------------------------------------------
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from sqlalchemy.orm import Session

from . import bus, jobs
from .ingest import embed, reembed


@bus.handle("embed.config.changed", "knowledge:embed-config")
def embed_config_changed(db: Session, message: dict[str, Any]) -> Callable[[], None]:
    cfg = embed.parse_config(message["payload"])
    old = embed.store_config_row(db, cfg)

    def after() -> None:
        embed.use_config(cfg)
        reembed.config_pushed(old, cfg)
        jobs.wake_worker()

    return after
