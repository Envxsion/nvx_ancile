"""
A worker with nothing to do writes nothing (EF1 "Reads and writes": no writes at rest).

The claim used to be an UPDATE that found no row, run every two seconds: to the database that is a write
statement all the same. It now looks first, with a read, and only updates when there is a source to take.
How long the worker sleeps when idle is worked out from what it is waiting for, not a fixed two seconds.
"""

from __future__ import annotations

import time
from collections.abc import Iterator

import pytest
from sqlalchemy import event, text

from ancile_knowledge import jobs
from ancile_knowledge.db import sessions
from ancile_knowledge.sources import repo

pytestmark = pytest.mark.usefixtures("kdb")

WRITE = ("insert", "update", "delete", "merge", "copy")


@pytest.fixture
def statements() -> Iterator[list[str]]:
    seen: list[str] = []

    def record(conn, cursor, statement, parameters, context, executemany):  # type: ignore[no-untyped-def]
        seen.append(" ".join(statement.split()))

    engine = sessions().kw["bind"]
    event.listen(engine, "before_cursor_execute", record)
    yield seen
    event.remove(engine, "before_cursor_execute", record)


def writes(seen: list[str]) -> list[str]:
    return [s for s in seen if s.lower().startswith(WRITE)]


def add_source(status: str = "queued", lease_in_s: float | None = None) -> str:
    sid = repo.new_id()
    with sessions().begin() as db:
        db.execute(
            text(
                "INSERT INTO knowledge.sources "
                "(id, workspace_id, kind, title, status, progress, tags, topics, lease_until) "
                "VALUES (:id, 'ws', 'text', 'T', :st, '{}', '{}', '{}', "
                "CASE WHEN CAST(:lease AS float) IS NULL THEN NULL "
                "ELSE now() + make_interval(secs => CAST(:lease AS float)) END)"
            ),
            {"id": sid, "st": status, "lease": lease_in_s},
        )
    return sid


def test_claiming_with_nothing_queued_asks_and_writes_nothing(statements: list[str]) -> None:
    for _ in range(5):
        assert jobs.claim("worker-1") is None
    assert statements, "it must have asked the database"
    assert writes(statements) == [], writes(statements)


def test_claiming_a_waiting_source_still_takes_it(statements: list[str]) -> None:
    sid = add_source()
    statements.clear()
    claimed = jobs.claim("worker-1")
    assert claimed is not None and claimed["id"] == sid and claimed["attempts"] == 1
    assert len(writes(statements)) == 1
    # Taken: a second worker finds nothing, and again writes nothing.
    statements.clear()
    assert jobs.claim("worker-2") is None
    assert writes(statements) == []


def test_the_minute_check_for_a_changed_embedding_model_locks_and_writes_nothing_when_all_is_as_it_was(
    statements: list[str],
) -> None:
    from ancile_knowledge.ingest import reembed

    reembed.check(download=False)  # the first look adopts the model in use: that one is a real change
    statements.clear()
    for _ in range(3):
        reembed.check(download=False)
    assert statements, "it must have asked the database"
    assert writes(statements) == [], writes(statements)
    # A row lock is a write too (it marks the row and goes to the log), so it must not lock to look.
    assert [s for s in statements if "FOR UPDATE" in s.upper()] == []


def test_a_source_in_its_retry_wait_is_not_claimed_until_the_wait_is_over() -> None:
    add_source(lease_in_s=60)
    assert jobs.claim("worker-1") is None


def quiet_worker() -> jobs.Worker:
    """A worker whose own checks (a changed embedding model, maintenance) are not due for an hour."""
    worker = jobs.Worker()
    worker._next_reembed_check = time.monotonic() + 3600
    worker._next_maintenance = time.monotonic() + 3600
    return worker


def test_the_idle_worker_sleeps_until_something_is_due_not_a_fixed_two_seconds() -> None:
    worker = quiet_worker()
    # Nothing waits: the longest it will sleep (a wake() ends it at once when a source arrives).
    assert worker.idle_wait_s() == jobs.IDLE_MAX_S
    assert jobs.IDLE_MAX_S >= 30
    # A source backing off for a few seconds wakes it just after that.
    add_source(lease_in_s=4)
    wait = worker.idle_wait_s()
    assert 3.0 <= wait <= 6.0, wait


def test_the_sleep_never_runs_past_the_next_check_it_owes() -> None:
    worker = quiet_worker()
    worker._next_reembed_check = time.monotonic() + 7
    wait = worker.idle_wait_s()
    assert 5.0 <= wait <= 8.0, wait
