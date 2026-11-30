"""
------------------------------------------------------------------
 Title    |  The bus: Knowledge's outbox, inbox and subscription
 Ref      |  IB1 section 6.2 (IB1b) · packages/contracts/src/bus-outbox.ts
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Knowledge tells Core things, and hears from Core, without
          |  losing one when either restarts. Core is the only broker:
          |  it reads this outbox (read only) and fans out; Knowledge
          |  reads Core's messages from an internal stream and never
          |  touches Core's schema.
 How      |  enqueue(db, event) writes a row to knowledge.bus_outbox in
          |  the caller's transaction (the same one as the change it
          |  describes) and rings a doorbell, a NOTIFY with no payload,
          |  which is delivered when that transaction commits. A topic
          |  that keeps only the latest per key (source.progress) has
          |  one row per key, so a burst is one row. Over the cap the
          |  change still commits; the message is dropped and counted.
          |    Hearing: a thread holds an SSE stream to Core from its
          |  saved cursor. consume() applies each message once (an
          |  inbox row, unique on consumer and id, in the same
          |  transaction as the effect), tries three times with
          |  backoff, then parks it for Health and moves on.
 Note     |  The topic table is bus_topics.json; a Core test holds it to
          |  the registry in packages/contracts. Ids are ULIDs, as the
          |  Cockpit reads them. Nothing here polls: the stream sleeps
          |  until Core has something (its heartbeat is a comment every
          |  60 s), and a lost connection is retried with backoff.
          |  TODO(phase-5): IB1b moves the other cross-service facts
          |  (see the list in docs/events.md).
------------------------------------------------------------------
"""

from __future__ import annotations

import json
import secrets
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

import httpx
from sqlalchemy import CursorResult, text
from sqlalchemy.orm import Session

from .db import sessions
from .errors import AncileError
from .obs import get_logger, outbound_headers
from .resilience import RetryPolicy, backoff_ms
from .settings import get_settings

log = get_logger("bus")

S = "knowledge"
DOORBELL = "ancile_bus_knowledge"
CAP = 50_000  # contracts OUTBOX_CAP
MAX_ATTEMPTS = 3  # contracts OUTBOX_MAX_ATTEMPTS
BUS_MAX_BYTES = 8 * 1024
BACKOFF_S = (0.25, 1.0)
INBOX_DAYS = 7
MAX_NOTEBOOKS = 100  # a source in more notebooks than this is treated as private by Core
RECONNECT = RetryPolicy(base_ms=500, factor=2.0, cap_ms=30_000, max_attempts=1_000_000)

_CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

TOPICS: dict[str, Any] = json.loads((Path(__file__).with_name("bus_topics.json")).read_text("utf-8"))
PUBLISHES: dict[str, dict[str, Any]] = TOPICS["publishes"]


def new_id() -> str:
    """A ULID: 48 bits of time, 80 of chance, in Crockford base32 (what the windows validate)."""
    ms = int(time.time() * 1000)
    n = (ms << 80) | secrets.randbits(80)
    return "".join(_CROCKFORD[(n >> (5 * i)) & 31] for i in range(25, -1, -1))


# ---- writing ---------------------------------------------------------------------------------


class _Soft:
    """A count of the outbox that is looked at again once a second: the cap does not need to be exact."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.checked = float("-inf")
        self.rows = 0
        self.warned = False


_soft = _Soft()


def reset_for_tests() -> None:
    with _soft.lock:
        _soft.checked = float("-inf")
        _soft.rows = 0
        _soft.warned = False


def _full(db: Session) -> bool:
    now = time.monotonic()
    with _soft.lock:
        if now - _soft.checked >= 1.0:
            _soft.checked = now
            _soft.rows = int(db.execute(text(f"SELECT count(*) FROM {S}.bus_outbox")).scalar() or 0)
            if _soft.rows < CAP:
                _soft.warned = False
        return _soft.rows >= CAP


def _fit(topic: str, payload: dict[str, Any]) -> dict[str, Any]:
    """The payload within 8 KB: a long message is cut short (it is a label), anything else is a bug."""
    raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    if len(raw.encode()) <= BUS_MAX_BYTES - 512:
        return payload
    cut = {**payload, "message": str(payload.get("message", ""))[:500]}
    if len(json.dumps(cut, separators=(",", ":"), ensure_ascii=False).encode()) <= BUS_MAX_BYTES - 512:
        return cut
    raise AncileError(
        "bus.too_large",
        f"A {topic} message was too large to send",
        "Send ids, numbers and short labels, and let the reader ask for the content. The limit is 8 KB.",
        status=500,
        error_class="bug",
        context={"topic": topic},
    )


def _key(spec: dict[str, Any], payload: dict[str, Any]) -> str | None:
    k = spec["key"]
    if "const" in k:
        return str(k["const"])
    value = payload.get(k["field"])
    return None if value is None else str(value)


def enqueue(db: Session, event: dict[str, object]) -> str:
    """
    Add a message to the outbox in the caller's transaction. `event` is the flat shape the pipeline
    already uses: {"type": topic, ...fields}. Returns "queued", or "dropped" when the outbox is full.
    """
    topic = str(event.get("type", ""))
    spec = PUBLISHES.get(topic)
    if spec is None:
        raise AncileError(
            "bus.topic_undeclared",
            f"There is no bus topic called {topic}",
            "Declare the topic in packages/contracts/src/bus.ts and in ancile_knowledge/bus_topics.json.",
            status=400,
            error_class="bug",
            context={"topic": topic},
        )
    payload = _fit(topic, {k: v for k, v in event.items() if k != "type"})
    key = _key(spec, payload)
    collapsing = spec["merge"] == "latest" and key is not None
    if not collapsing and _full(db):
        db.execute(
            text(
                f"INSERT INTO {S}.bus_counters (name, n) VALUES ('dropped', 1) "
                f"ON CONFLICT (name) DO UPDATE SET n = {S}.bus_counters.n + 1"
            )
        )
        if not _soft.warned:
            _soft.warned = True
            log.error("the message bus is full; new messages are being dropped", topic=topic, cap=CAP)
        return "dropped"
    # A source can be in several notebooks, and Core works out privacy from all of them (one private
    # notebook makes the message private). More than MAX_NOTEBOOKS and Core is told it was cut short.
    scope_sql = (
        "'{}'::jsonb"
        if spec.get("scope") != "source"
        else (
            f"COALESCE((SELECT CASE WHEN count(*) > {MAX_NOTEBOOKS} "
            f"THEN jsonb_build_object('notebooks_truncated', true) "
            f"ELSE jsonb_build_object('notebooks', COALESCE(jsonb_agg(notebook_id ORDER BY notebook_id), "
            f"'[]'::jsonb)) END FROM {S}.notebook_sources WHERE source_id = :sid), '{{}}'::jsonb)"
        )
    )
    db.execute(
        text(
            f"INSERT INTO {S}.bus_outbox (id, topic, v, key, collapsing, scope, principal, trust, payload) "
            f"VALUES (:id, :topic, :v, :key, :collapsing, {scope_sql}, 'service:knowledge', 'own', "
            f"CAST(:payload AS jsonb)) "
            f"ON CONFLICT (topic, key) WHERE collapsing DO UPDATE SET "
            f"seq = nextval('{S}.bus_outbox_seq'), txid = (pg_current_xact_id()::text::bigint), "
            f"id = EXCLUDED.id, v = EXCLUDED.v, scope = EXCLUDED.scope, payload = EXCLUDED.payload, "
            f"at = now()"
        ),
        {
            "id": new_id(),
            "topic": topic,
            "v": spec["v"],
            "key": key,
            "collapsing": collapsing,
            "payload": json.dumps(payload, separators=(",", ":"), ensure_ascii=False),
            **({"sid": str(payload.get("source_id"))} if spec.get("scope") == "source" else {}),
        },
    )
    # Delivered when this transaction commits; carries nothing.
    db.execute(text("SELECT pg_notify(:c, '')"), {"c": DOORBELL})
    with _soft.lock:
        _soft.rows += 1
    return "queued"


def prune(db: Session) -> int:
    """
    Remove outbox rows older than their topic's retention (Core has long since read them; if it has
    not, the tables are the history), and old inbox and settled parked rows. Returns outbox rows removed.
    """
    removed = 0
    for topic, spec in PUBLISHES.items():
        gone = db.execute(
            text(f"DELETE FROM {S}.bus_outbox WHERE topic = :t AND at < now() - make_interval(days => :d)"),
            {"t": topic, "d": int(spec["retention_days"])},
        )
        removed += gone.rowcount if isinstance(gone, CursorResult) else 0
    db.execute(
        text(f"DELETE FROM {S}.bus_inbox WHERE applied_at < now() - make_interval(days => :d)"),
        {"d": INBOX_DAYS},
    )
    db.execute(
        text(f"DELETE FROM {S}.bus_parked WHERE state <> 'parked' AND parked_at < now() - interval '30 days'")
    )
    return removed


# ---- hearing: apply once, park the poison ----------------------------------------------------

Effect = Callable[[Session, dict[str, Any]], "Callable[[], None] | None"]


def apply_once(
    consumer: str, message: dict[str, Any], effect: Effect
) -> tuple[bool, Callable[[], None] | None]:
    """
    Run `effect` once for this consumer and message id: the inbox row and the effect commit together,
    so a replay finds the row and does nothing, and a failed effect leaves no row. The effect may return
    a function to run after the commit (work that must not be in the transaction).
    """
    with sessions().begin() as db:
        marked = db.execute(
            text(f"INSERT INTO {S}.bus_inbox (consumer, message_id) VALUES (:c, :m) ON CONFLICT DO NOTHING"),
            {"c": consumer, "m": message["id"]},
        )
        if not (marked.rowcount if isinstance(marked, CursorResult) else 0):
            return False, None
        after = effect(db, message)
    return True, after


def _why(exc: BaseException) -> str:
    if isinstance(exc, AncileError):
        return f"{exc.code}: {exc.title}"[:300]
    return (str(exc) or type(exc).__name__)[:300]


def consume(
    consumer: str,
    message: dict[str, Any],
    effect: Effect,
    *,
    sleep: Callable[[float], None] = time.sleep,
    delays: tuple[float, ...] = BACKOFF_S,
) -> str:
    """
    Apply a message for a durable consumer: once, with three tries and backoff, parked after that.
    Returns "applied", "duplicate" or "parked". It does not raise for a failing message.
    """
    last: BaseException | None = None
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            applied, after = apply_once(consumer, message, effect)
        except Exception as exc:
            last = exc
            if attempt < MAX_ATTEMPTS:
                sleep(delays[min(attempt - 1, len(delays) - 1)] if delays else 0)
            continue
        if after is not None:
            try:
                after()
            except Exception as exc:  # the effect is committed; this is the follow-up work
                log.warning("work after a message was applied failed", consumer=consumer, err=_why(exc))
        return "applied" if applied else "duplicate"
    assert last is not None
    park(consumer, message, _why(last), MAX_ATTEMPTS)
    log.warning(
        "a message could not be applied and was set aside",
        consumer=consumer,
        topic=message.get("topic"),
        message_id=message.get("id"),
        attempts=MAX_ATTEMPTS,
    )
    return "parked"


def park(consumer: str, message: dict[str, Any], error: str, attempts: int) -> None:
    with sessions().begin() as db:
        db.execute(
            text(
                f"INSERT INTO {S}.bus_parked (consumer, message_id, topic, error, attempts, message) "
                f"VALUES (:c, :m, :t, :e, :a, CAST(:msg AS jsonb)) "
                f"ON CONFLICT (consumer, message_id) DO UPDATE SET error = EXCLUDED.error, "
                f"attempts = EXCLUDED.attempts, state = 'parked', parked_at = now()"
            ),
            {
                "c": consumer,
                "m": str(message["id"]),
                "t": str(message.get("topic", "")),
                "e": error[:400],
                "a": attempts,
                "msg": json.dumps(message, ensure_ascii=False),
            },
        )


# ---- the subscription ------------------------------------------------------------------------

HANDLERS: dict[str, tuple[str, Effect]] = {}


def handle(topic: str, consumer: str) -> Callable[[Effect], Effect]:
    """Register a function as the durable consumer called `consumer` of `topic`."""

    def register(fn: Effect) -> Effect:
        HANDLERS[topic] = (consumer, fn)
        return fn

    return register


def load_cursor(name: str = "core") -> str:
    with sessions().begin() as db:
        got = db.execute(text(f"SELECT cursor FROM {S}.bus_cursor WHERE name = :n"), {"n": name}).scalar()
    return str(got) if got else ""


def save_cursor(cursor: str, name: str = "core") -> None:
    with sessions().begin() as db:
        db.execute(
            text(
                f"INSERT INTO {S}.bus_cursor (name, cursor) VALUES (:n, :c) "
                f"ON CONFLICT (name) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = now()"
            ),
            {"n": name, "c": cursor},
        )


def deliver(message: dict[str, Any], cursor: str, *, sleep: Callable[[float], None] = time.sleep) -> str:
    """One message from Core's stream: hand it to its consumer, then remember where we are."""
    registered = HANDLERS.get(str(message.get("topic")))
    outcome = "ignored"
    if registered is not None:
        consumer, effect = registered
        outcome = consume(consumer, message, effect, sleep=sleep)
    save_cursor(cursor)
    return outcome


def parse_sse(lines: Any) -> Any:
    """Yield (event, id, data) for each complete SSE block in an iterator of lines."""
    event: str = "message"
    ident: str | None = None
    data: list[str] = []
    for line in lines:
        if line == "":
            if data or ident is not None or event != "message":
                yield event, ident, "\n".join(data)
            event, ident, data = "message", None, []
        elif line.startswith(":"):
            continue
        elif line.startswith("event:"):
            event = line[6:].strip()
        elif line.startswith("id:"):
            ident = line[3:].strip()
        elif line.startswith("data:"):
            data.append(line[5:].lstrip())


class Consumer(threading.Thread):
    """Holds Core's stream open from the saved cursor and delivers what arrives."""

    def __init__(self, topics: list[str], *, sleep: Callable[[float], None] = time.sleep) -> None:
        super().__init__(name="bus-consumer", daemon=True)
        self.topics = topics
        self.stop_event = threading.Event()
        self.sleep = sleep
        self.connected = False
        self.last_prune = 0.0

    def stop(self) -> None:
        self.stop_event.set()

    def run(self) -> None:
        failures = 0
        while not self.stop_event.is_set():
            try:
                self.session()
                failures = 0
            except Exception as exc:
                failures += 1
                self.connected = False
                if failures == 1:
                    log.warning("the stream from Core ended; will reconnect", err=_why(exc))
            if self.stop_event.is_set():
                break
            self.stop_event.wait(backoff_ms(min(failures + 1, 8), RECONNECT) / 1000)

    def session(self) -> None:
        settings = get_settings()
        cursor = load_cursor()
        headers = {"authorization": f"Bearer {settings.service_token}", **outbound_headers()}
        params = {"consumer": "knowledge", "after": cursor, "topics": ",".join(self.topics)}
        timeout = httpx.Timeout(10.0, read=150.0)  # Core's heartbeat is every 60 s
        with (
            httpx.Client(timeout=timeout) as client,
            client.stream(
                "GET", f"{settings.core_internal_url.rstrip('/')}/bus/stream", params=params, headers=headers
            ) as res,
        ):
            if res.status_code != 200:
                raise RuntimeError(f"Core answered {res.status_code} to the bus stream")
            self.connected = True
            self.maybe_prune()
            for event, ident, data in parse_sse(res.iter_lines()):
                if self.stop_event.is_set():
                    return
                if event == "hello":
                    if json.loads(data).get("gap"):
                        log.warning("Core's outbox let go of messages this service had not seen")
                    continue
                if event == "message" and ident:
                    deliver(json.loads(data), ident, sleep=self.sleep)
                    self.maybe_prune()

    def maybe_prune(self) -> None:
        now = time.monotonic()
        if now - self.last_prune < 3600:
            return
        self.last_prune = now
        try:
            with sessions().begin() as db:
                prune(db)
        except Exception as exc:
            log.warning("could not tidy the outbox", err=_why(exc))


_consumer: Consumer | None = None


def start_consumer() -> Consumer:
    global _consumer
    from . import bus_handlers  # noqa: F401  (registers the consumers)

    if _consumer is None:
        _consumer = Consumer(sorted(HANDLERS))
        _consumer.start()
    return _consumer


def stop_consumer() -> None:
    global _consumer
    if _consumer is not None:
        _consumer.stop()
        _consumer = None


# ---- Health ----------------------------------------------------------------------------------


def status() -> dict[str, Any]:
    """The numbers Core's Health shows: the outbox, what was dropped, and what is parked."""
    with sessions().begin() as db:
        rows = int(db.execute(text(f"SELECT count(*) FROM {S}.bus_outbox")).scalar() or 0)
        dropped = int(
            db.execute(text(f"SELECT n FROM {S}.bus_counters WHERE name = 'dropped'")).scalar() or 0
        )
        parked = (
            db.execute(
                text(
                    f"SELECT id, consumer, message_id, topic, error, attempts, parked_at FROM {S}.bus_parked "
                    f"WHERE state = 'parked' ORDER BY parked_at DESC LIMIT 50"
                )
            )
            .mappings()
            .all()
        )
    return {
        "outboxes": [
            {
                "service": "knowledge",
                "rows": rows,
                "waiting": 0,
                "cap": CAP,
                "dropped": dropped,
                "full": rows >= CAP,
            }
        ],
        "parked": [
            {
                "service": "knowledge",
                "id": int(p["id"]),
                "consumer": p["consumer"],
                "message_id": p["message_id"],
                "topic": p["topic"],
                "error": p["error"],
                "attempts": int(p["attempts"]),
                "parked_at": p["parked_at"].isoformat(),
            }
            for p in parked
        ],
    }


def settle_parked(
    parked_id: int, verb: str, *, sleep: Callable[[float], None] = time.sleep
) -> dict[str, Any]:
    """The person's answer to a parked message: run it again, or let it go."""
    state = "retried" if verb == "retry" else "dismissed"
    with sessions().begin() as db:
        row = (
            db.execute(
                text(
                    f"UPDATE {S}.bus_parked SET state = :s WHERE id = :i AND state = 'parked' "
                    f"RETURNING consumer, message_id, topic, message"
                ),
                {"s": state, "i": parked_id},
            )
            .mappings()
            .first()
        )
    if row is None:
        raise AncileError(
            "bus.parked_not_found",
            "That set-aside message is gone",
            "It may have been retried or dismissed already. Reload the Health page.",
            status=404,
            error_class="permanent",
        )
    if verb == "retry":
        registered = HANDLERS.get(str(row["topic"]))
        outcome = "parked"
        if registered is not None:
            message = row["message"] if isinstance(row["message"], dict) else json.loads(row["message"])
            # The earlier tries left no inbox row, so it can be applied now.
            outcome = consume(registered[0], message, registered[1], sleep=sleep, delays=())
        if outcome == "parked":
            raise AncileError(
                "bus.parked",
                "That message still could not be applied",
                "It stays set aside. Dismiss it, or update NVX Ancile and try again.",
                status=409,
                error_class="permanent",
            )
    return {"ok": True}
