"""
IB1b on Knowledge's side (IB1 section 11): the outbox is written with the change or not at all, a
progress report reaches the outbox instead of NOTIFY, a burst is one row, a message is applied once,
a poison message is parked and the stream moves on, and Knowledge restarting mid-delivery replays
from its cursor. Needs the test Postgres (the kdb fixture skips without it).
"""

from __future__ import annotations

import json
import time
from typing import Any

import httpx
import psycopg
import pytest
from sqlalchemy import text

from ancile_knowledge import bus
from ancile_knowledge.errors import AncileError
from ancile_knowledge.ingest import embed, pipeline, reembed
from ancile_knowledge.settings import get_settings
from tests.conftest import add_text_source, drain

REAL_CLIENT = httpx.Client
SPEC: dict[str, Any] = {
    "model_id": "local/bge-small-en-v1.5",
    "via": "fastembed",
    "provider_model": "BAAI/bge-small-en-v1.5",
    "display_name": "BGE small",
    "dim": 384,
    "local": True,
    "multilingual": False,
    "max_tokens": None,
}
CONFIG = {"primary": SPEC, "local": SPEC}


def rows(
    sessions: Any, sql: str = "SELECT * FROM knowledge.bus_outbox ORDER BY txid, seq"
) -> list[dict[str, Any]]:
    with sessions().begin() as db:
        return [dict(r) for r in db.execute(text(sql)).mappings().all()]


def progress(source_id: str, done: int = 1, **more: object) -> dict[str, object]:
    return {
        "type": "source.progress",
        "source_id": source_id,
        "status": "embedding",
        "stage": "embedding",
        "message": "Embedding",
        "done": done,
        "total": 100,
        **more,
    }


def message(n: int, topic: str = "embed.config.changed", payload: Any = None) -> dict[str, Any]:
    return {
        "id": bus.new_id(),
        "topic": topic,
        "v": 1,
        "key": "embed.config",
        "scope": {},
        "privacy": "standard",
        "principal": "service:core",
        "trust": "own",
        "trace_id": None,
        "cause": None,
        "correlation": None,
        "at": "2026-11-07T00:00:00.000Z",
        "payload": CONFIG if payload is None else payload,
    }


class TestWritingAtomically:
    def test_a_change_and_its_message_commit_together_or_not_at_all(self, kdb: Any) -> None:
        with pytest.raises(RuntimeError), kdb().begin() as db:
            db.execute(text("INSERT INTO knowledge.bus_counters (name, n) VALUES ('probe', 1)"))
            bus.enqueue(db, progress("src_a"))
            raise RuntimeError("the change failed after the message was written")
        assert rows(kdb) == []
        assert rows(kdb, "SELECT * FROM knowledge.bus_counters WHERE name = 'probe'") == []

        with kdb().begin() as db:
            db.execute(text("INSERT INTO knowledge.bus_counters (name, n) VALUES ('probe', 1)"))
            assert bus.enqueue(db, progress("src_a")) == "queued"
        assert len(rows(kdb)) == 1
        assert len(rows(kdb, "SELECT * FROM knowledge.bus_counters WHERE name = 'probe'")) == 1

    def test_the_doorbell_rings_at_commit_and_carries_nothing(self, kdb: Any) -> None:
        url = get_settings().database_url.replace("postgresql+psycopg://", "postgresql://")
        with psycopg.connect(url, autocommit=True) as listener:
            listener.execute(f'LISTEN "{bus.DOORBELL}"')
            with kdb().begin() as db:
                bus.enqueue(db, progress("src_a"))
                # Not yet: a NOTIFY waits for its transaction.
                assert list(listener.notifies(timeout=0.2)) == []
            rung = list(listener.notifies(timeout=2, stop_after=1))
            assert [n.payload for n in rung] == [""]
            with pytest.raises(RuntimeError), kdb().begin() as db:
                bus.enqueue(db, progress("src_a", 2))
                raise RuntimeError("rolled back")
            assert list(listener.notifies(timeout=0.3)) == []

    def test_nothing_goes_out_on_the_old_channel_any_more(self, kdb: Any) -> None:
        url = get_settings().database_url.replace("postgresql+psycopg://", "postgresql://")
        with psycopg.connect(url, autocommit=True) as listener:
            listener.execute('LISTEN "ancile_events"')
            with kdb().begin() as db:
                pipeline.publish(db, progress("src_a"))
            assert list(listener.notifies(timeout=0.4)) == []

    def test_an_undeclared_topic_and_an_oversized_message_are_bugs_that_say_so(self, kdb: Any) -> None:
        with pytest.raises(AncileError) as undeclared, kdb().begin() as db:
            bus.enqueue(db, {"type": "made.up"})
        assert undeclared.value.code == "bus.topic_undeclared"
        with pytest.raises(AncileError) as big, kdb().begin() as db:
            bus.enqueue(db, progress("src_a", note="x" * 20_000))
        assert big.value.code == "bus.too_large"
        assert rows(kdb) == []

    def test_a_long_message_is_cut_short_not_refused(self, kdb: Any) -> None:
        with kdb().begin() as db:
            bus.enqueue(db, progress("src_a", message="m" * 9_000))
        (row,) = rows(kdb)
        assert len(row["payload"]["message"]) == 500


class TestWhatKnowledgeReports:
    def test_a_progress_report_is_an_outbox_row_with_its_notebooks_as_scope(self, kdb: Any) -> None:
        sid = add_text_source("ws", "T", "body text", {"nb_b": "full", "nb_a": "full"})
        with kdb().begin() as db:
            pipeline.publish(db, progress(sid))
        (row,) = rows(kdb)
        assert row["topic"] == "source.progress"
        assert row["key"] == sid and row["collapsing"] is True
        assert row["scope"] == {"notebooks": ["nb_a", "nb_b"]}
        assert row["principal"] == "service:knowledge"
        assert row["payload"]["source_id"] == sid and "type" not in row["payload"]
        assert len(row["id"]) == 26

    def test_a_source_in_too_many_notebooks_is_told_to_core_as_cut_short(
        self, kdb: Any, monkeypatch: Any
    ) -> None:
        sid = add_text_source("ws", "T", "body", {f"nb_{i:03d}": "full" for i in range(5)})
        monkeypatch.setattr(bus, "MAX_NOTEBOOKS", 3)
        with kdb().begin() as db:
            bus.enqueue(db, progress(sid))
        (row,) = rows(kdb)
        assert row["scope"] == {"notebooks_truncated": True}

    def test_every_report_the_pipeline_made_still_arrives(self, kdb: Any) -> None:
        """Nothing Knowledge reported before is lost: the ingest, step by step, ends on a ready report."""
        add_text_source("ws", "Title", "Some body text for the pipeline to chew on. " * 20, {"nb": "full"})
        drain()
        (last,) = [r for r in rows(kdb) if r["topic"] == "source.progress"]
        assert last["payload"]["status"] == "ready"
        # It is the latest per source that is kept: one row, the last word.
        assert last["scope"] == {"notebooks": ["nb"]}


class TestAStorm:
    def test_ten_thousand_reports_for_one_source_are_one_row_and_the_sender_never_waits(
        self, kdb: Any
    ) -> None:
        sid = add_text_source("ws", "T", "body", {"nb": "full"})
        started = time.perf_counter()
        slowest = 0.0
        for chunk in range(100):
            with kdb().begin() as db:
                for i in range(100):
                    t = time.perf_counter()
                    bus.enqueue(db, progress(sid, chunk * 100 + i))
                    slowest = max(slowest, time.perf_counter() - t)
        took = time.perf_counter() - started
        (row,) = rows(kdb)
        assert row["payload"]["done"] == 9_999
        ms, worst = took * 1000, slowest * 1000
        print(f"[storm] 10,000 collapsing enqueues: {ms:.0f} ms total, slowest {worst:.1f} ms, 1 row")
        assert slowest < 0.5

    def test_distinct_messages_all_stay_until_core_reads_them(self, kdb: Any) -> None:
        with kdb().begin() as db:
            for i in range(2_000):
                bus.enqueue(db, {"type": "embed.reindex.started", "target_model_key": f"m{i}", "total": i})
        assert len(rows(kdb)) == 2_000
        ordered = [r["payload"]["total"] for r in rows(kdb)]
        assert ordered == list(range(2_000))


class TestTheCap:
    def test_over_the_cap_the_change_commits_the_message_is_dropped_and_counted(
        self, kdb: Any, monkeypatch: Any
    ) -> None:
        monkeypatch.setattr(bus, "CAP", 3)
        bus.reset_for_tests()
        results = []
        for i in range(5):
            with kdb().begin() as db:
                db.execute(
                    text("INSERT INTO knowledge.bus_counters (name, n) VALUES (:n, 1)"), {"n": f"c{i}"}
                )
                results.append(
                    bus.enqueue(
                        db, {"type": "embed.reindex.started", "target_model_key": f"m{i}", "total": 1}
                    )
                )
        assert results == ["queued", "queued", "queued", "dropped", "dropped"]
        assert len(rows(kdb)) == 3
        assert len(rows(kdb, "SELECT * FROM knowledge.bus_counters WHERE name LIKE 'c%'")) == 5
        status = bus.status()
        assert status["outboxes"][0]["dropped"] == 2 and status["outboxes"][0]["full"] is True

    def test_a_latest_per_key_report_is_still_taken_when_full(self, kdb: Any, monkeypatch: Any) -> None:
        sid = add_text_source("ws", "T", "body", {"nb": "full"})
        monkeypatch.setattr(bus, "CAP", 1)
        bus.reset_for_tests()
        with kdb().begin() as db:
            assert bus.enqueue(db, progress(sid, 1)) == "queued"
            assert bus.enqueue(db, progress(sid, 2)) == "queued"
        assert len(rows(kdb)) == 1


class TestAppliedOnce:
    def effect_counter(self, kdb: Any) -> Any:
        def effect(db: Any, m: dict[str, Any]) -> None:
            db.execute(
                text(
                    "INSERT INTO knowledge.bus_counters (name, n) VALUES ('applied', 1) "
                    "ON CONFLICT (name) DO UPDATE SET n = knowledge.bus_counters.n + 1"
                )
            )

        return effect

    def total(self, kdb: Any) -> int:
        got = rows(kdb, "SELECT n FROM knowledge.bus_counters WHERE name = 'applied'")
        return int(got[0]["n"]) if got else 0

    def test_replaying_the_whole_stream_twice_leaves_identical_state(self, kdb: Any) -> None:
        effect = self.effect_counter(kdb)
        stream = [message(i) for i in range(5)]
        first = [bus.consume("test", m, effect, sleep=lambda _s: None) for m in stream]
        second = [bus.consume("test", m, effect, sleep=lambda _s: None) for m in stream]
        assert first == ["applied"] * 5 and second == ["duplicate"] * 5
        assert self.total(kdb) == 5

    def test_the_inbox_row_and_the_effect_are_one_transaction(self, kdb: Any) -> None:
        m = message(1)

        def failing(db: Any, _m: dict[str, Any]) -> None:
            db.execute(text("INSERT INTO knowledge.bus_counters (name, n) VALUES ('half', 1)"))
            raise RuntimeError("boom")

        with pytest.raises(RuntimeError):
            bus.apply_once("test", m, failing)
        assert rows(kdb, "SELECT * FROM knowledge.bus_inbox") == []
        assert rows(kdb, "SELECT * FROM knowledge.bus_counters WHERE name = 'half'") == []
        applied, _ = bus.apply_once("test", m, self.effect_counter(kdb))
        assert applied is True
        again, _ = bus.apply_once("test", m, self.effect_counter(kdb))
        assert again is False

    def test_one_consumer_does_not_hide_a_message_from_another(self, kdb: Any) -> None:
        m = message(1)
        effect = self.effect_counter(kdb)
        assert bus.consume("a", m, effect, sleep=lambda _s: None) == "applied"
        assert bus.consume("b", m, effect, sleep=lambda _s: None) == "applied"
        assert self.total(kdb) == 2


class TestPoisonMessages:
    def test_three_failures_park_the_message_and_the_stream_moves_on(self, kdb: Any) -> None:
        tries: dict[str, int] = {}
        done: list[str] = []
        waits: list[float] = []

        def effect(db: Any, m: dict[str, Any]) -> None:
            tries[m["id"]] = tries.get(m["id"], 0) + 1
            if m["payload"] == "poison":
                raise ValueError("cannot apply this one")
            done.append(m["id"])

        good1, bad, good2 = message(1), message(2, payload="poison"), message(3)
        out = [bus.consume("test", m, effect, sleep=waits.append) for m in (good1, bad, good2)]
        assert out == ["applied", "parked", "applied"]
        assert tries[bad["id"]] == 3
        assert waits == [0.25, 1.0]  # backoff between the tries
        assert done == [good1["id"], good2["id"]]
        (parked,) = rows(kdb, "SELECT * FROM knowledge.bus_parked")
        assert parked["state"] == "parked" and parked["attempts"] == 3
        assert parked["error"] == "cannot apply this one"
        assert "poison" not in parked["error"]
        status = bus.status()
        assert len(status["parked"]) == 1 and status["parked"][0]["service"] == "knowledge"

    def test_retry_runs_it_again_and_dismiss_lets_it_go(self, kdb: Any) -> None:
        state = {"fail": True}

        def effect(db: Any, m: dict[str, Any]) -> None:
            if state["fail"]:
                raise ValueError("not yet")

        bus.HANDLERS["test.retry"] = ("test:retry", effect)
        try:
            m = {**message(1), "topic": "test.retry"}
            assert bus.consume("test:retry", m, effect, sleep=lambda _s: None) == "parked"
            pid = bus.status()["parked"][0]["id"]
            with pytest.raises(AncileError) as still:
                bus.settle_parked(pid, "retry", sleep=lambda _s: None)
            assert still.value.code == "bus.parked" and still.value.status == 409
            assert len(bus.status()["parked"]) == 1
            state["fail"] = False
            assert bus.settle_parked(pid, "retry", sleep=lambda _s: None) == {"ok": True}
            assert bus.status()["parked"] == []
            with pytest.raises(AncileError) as gone:
                bus.settle_parked(pid, "dismiss")
            assert gone.value.code == "bus.parked_not_found"
        finally:
            bus.HANDLERS.pop("test.retry", None)

    def test_dismissing_clears_it_from_health(self, kdb: Any) -> None:
        def effect(db: Any, m: dict[str, Any]) -> None:
            raise ValueError("no")

        m = message(1)
        assert bus.consume("test", m, effect, sleep=lambda _s: None) == "parked"
        bus.settle_parked(bus.status()["parked"][0]["id"], "dismiss")
        assert bus.status()["parked"] == []


class TestTheEmbeddingConfigArrivesByTheBus:
    @pytest.fixture
    def followed(self, monkeypatch: Any) -> list[Any]:
        calls: list[Any] = []
        monkeypatch.setattr(reembed, "config_pushed", lambda old, new: calls.append((old, new)) or {})
        return calls

    def test_it_is_stored_once_and_the_reembed_follows(self, kdb: Any, followed: list[Any]) -> None:
        from ancile_knowledge import bus_handlers  # noqa: F401

        embed.forget_config()
        m = message(1)
        assert bus.deliver(m, "10.1", sleep=lambda _s: None) == "applied"
        assert embed.stored_config() is not None
        assert embed.stored_config().primary.model_id == SPEC["model_id"]  # type: ignore[union-attr]
        assert len(followed) == 1
        # The same message again (a replay after a restart) changes nothing and follows nothing.
        assert bus.deliver(m, "10.1", sleep=lambda _s: None) == "duplicate"
        assert len(followed) == 1
        assert bus.load_cursor() == "10.1"

    def test_a_config_that_is_not_valid_is_parked_and_the_next_one_still_lands(
        self, kdb: Any, followed: list[Any]
    ) -> None:
        from ancile_knowledge import bus_handlers  # noqa: F401

        embed.forget_config()
        bad = message(1, payload={"primary": 1})
        good = message(2)
        assert (
            bus.consume(
                "knowledge:embed-config", bad, bus.HANDLERS["embed.config.changed"][1], sleep=lambda _s: None
            )
            == "parked"
        )
        assert bus.deliver(good, "10.2", sleep=lambda _s: None) == "applied"
        assert embed.stored_config() is not None

    def test_a_topic_nobody_here_reads_only_moves_the_cursor(self, kdb: Any) -> None:
        other = message(1, topic="notification", payload={"id": "x"})
        assert bus.deliver(other, "11.1") == "ignored"
        assert bus.load_cursor() == "11.1"


class FakeCore:
    """Core's stream, as Knowledge sees it: the frames after the cursor it asks from."""

    def __init__(self, messages: list[tuple[str, dict[str, Any]]]) -> None:
        self.messages = messages
        self.asked: list[dict[str, str]] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        params = dict(request.url.params)
        self.asked.append(params)
        assert request.headers["authorization"].startswith("Bearer ")
        assert request.url.path.endswith("/bus/stream")
        after = params.get("after", "")
        body = 'event: hello\ndata: {"gap":false,"floor":"0.0"}\n\n'
        started = after == ""
        for cursor, m in self.messages:
            if started:
                body += f"id: {cursor}\nevent: message\ndata: {json.dumps(m)}\n\n"
            elif cursor == after:
                started = True
        body += ": keep-alive\n\n"
        return httpx.Response(200, content=body.encode(), headers={"content-type": "text/event-stream"})


class TestKnowledgeRestartingMidDelivery:
    def run_session(self, monkeypatch: Any, core: FakeCore) -> None:
        monkeypatch.setattr(
            bus.httpx, "Client", lambda **kw: REAL_CLIENT(transport=httpx.MockTransport(core.handler), **kw)
        )
        consumer = bus.Consumer(["embed.config.changed"], sleep=lambda _s: None)
        consumer.session()

    def test_the_outbox_replays_from_the_cursor_and_the_inbox_makes_it_harmless(
        self, kdb: Any, monkeypatch: Any
    ) -> None:
        from ancile_knowledge import bus_handlers  # noqa: F401

        applied: list[str] = []
        real_config_pushed = reembed.config_pushed
        monkeypatch.setattr(
            reembed, "config_pushed", lambda old, new: applied.append(new.primary.model_id) or {}
        )
        embed.forget_config()

        def cfg(model: str) -> dict[str, Any]:
            spec = {**SPEC, "model_id": model}
            return {"primary": spec, "local": spec}

        stream = [(f"5.{i}", message(i, payload=cfg(f"local/m{i}"))) for i in range(1, 4)]
        core = FakeCore(stream)
        self.run_session(monkeypatch, core)
        assert applied == ["local/m1", "local/m2", "local/m3"]
        assert bus.load_cursor() == "5.3"
        assert core.asked[0]["after"] == "" and core.asked[0]["topics"] == "embed.config.changed"

        # Knowledge dies after applying message 2 but before it saved the cursor: put the cursor back.
        bus.save_cursor("5.1")
        applied.clear()
        self.run_session(monkeypatch, core)
        assert core.asked[1]["after"] == "5.1"
        assert applied == []  # 2 and 3 arrived again, and both were already applied
        assert bus.load_cursor() == "5.3"
        assert embed.stored_config().primary.model_id == "local/m3"  # type: ignore[union-attr]
        monkeypatch.setattr(reembed, "config_pushed", real_config_pushed)

    def test_the_stream_parser_reads_blocks_and_ignores_comments(self) -> None:
        lines = ["event: hello", 'data: {"gap":true}', "", ": keep-alive", "", "id: 1.2", "data: {}", ""]
        assert list(bus.parse_sse(iter(lines))) == [("hello", None, '{"gap":true}'), ("message", "1.2", "{}")]


class TestKeepingTidy:
    def test_prune_removes_rows_past_their_retention_and_keeps_the_rest(self, kdb: Any) -> None:
        with kdb().begin() as db:
            for i in range(3):
                bus.enqueue(db, {"type": "embed.reindex.started", "target_model_key": f"m{i}", "total": i})
            db.execute(
                text(
                    "UPDATE knowledge.bus_outbox SET at = now() - interval '9 days' "
                    "WHERE (payload->>'total')::int < 2"
                )
            )
            db.execute(
                text(
                    "INSERT INTO knowledge.bus_inbox (consumer, message_id, applied_at) "
                    "VALUES ('a', 'old', now() - interval '9 days'), ('a', 'new', now())"
                )
            )
        with kdb().begin() as db:
            assert bus.prune(db) == 2
        assert len(rows(kdb)) == 1
        assert [r["message_id"] for r in rows(kdb, "SELECT * FROM knowledge.bus_inbox")] == ["new"]

    def test_the_topic_table_names_every_topic_the_pipeline_publishes(self) -> None:
        assert set(bus.PUBLISHES) == {
            "source.progress",
            "source.version.replaced",
            "embed.progress",
            "embed.reindex.started",
        }
        assert bus.TOPICS["consumes"] == ["embed.config.changed"]
        ulid = bus.new_id()
        assert len(ulid) == 26 and ulid[0] in "01234567"
