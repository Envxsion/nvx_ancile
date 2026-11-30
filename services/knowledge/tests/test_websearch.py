"""
Free web search (DDGS): results read, a skipped backend named with its reason, a robot check
never worked round, the route behind the service token. ddgs is replaced by a fake: no network.
"""

from __future__ import annotations

import logging
from typing import Any, ClassVar

import pytest
from ddgs.exceptions import DDGSException, RatelimitException, TimeoutException
from fastapi.testclient import TestClient

from ancile_knowledge import websearch
from ancile_knowledge.main import create_app
from tests.conftest import AUTH


class FakeDDGS:
    """Stands in for ddgs.DDGS. `plan` is what the next call does."""

    plan: ClassVar[Any] = []
    calls: ClassVar[list[tuple[str, str, dict[str, Any]]]] = []

    def __init__(self, proxy: str | None = None, timeout: int | None = 5, **_: Any) -> None:
        self.proxy = proxy
        FakeDDGS.proxies.append(proxy)

    proxies: ClassVar[list[str | None]] = []

    def _go(self, kind: str, query: str, **kw: Any) -> list[dict[str, Any]]:
        FakeDDGS.calls.append((kind, query, kw))
        step = FakeDDGS.plan.pop(0) if isinstance(FakeDDGS.plan, list) else FakeDDGS.plan
        if callable(step):
            return step()
        if isinstance(step, BaseException):
            raise step
        return step

    def text(self, query: str, **kw: Any) -> list[dict[str, Any]]:
        return self._go("text", query, **kw)

    def news(self, query: str, **kw: Any) -> list[dict[str, Any]]:
        return self._go("news", query, **kw)


@pytest.fixture(autouse=True)
def fake(monkeypatch: pytest.MonkeyPatch) -> type[FakeDDGS]:
    FakeDDGS.plan, FakeDDGS.calls, FakeDDGS.proxies = [], [], []
    monkeypatch.setattr(websearch, "DDGS", FakeDDGS)
    monkeypatch.setattr(websearch, "_SLEEP", lambda _s: None)
    return FakeDDGS


def body(**kw: Any) -> websearch.WebSearchRequest:
    return websearch.WebSearchRequest(query=kw.pop("query", "owl diet"), **kw)


def test_reads_results_and_asks_every_backend_in_turn(fake: type[FakeDDGS]) -> None:
    fake.plan = [
        [
            {"title": "Owls", "href": "https://example.org/owls", "body": "Owls eat mice."},
            {"title": "No link", "href": "ftp://nope", "body": "dropped"},
            {"title": "Diet", "href": "https://example.net/diet", "body": "Small mammals."},
        ]
    ]
    out = websearch.web_search(body())
    assert out["state"] == "ok" and out["skipped"] == []
    assert [r["url"] for r in out["results"]] == ["https://example.org/owls", "https://example.net/diet"]
    kind, query, kw = fake.calls[0]
    assert (kind, query, kw["backend"]) == ("text", "owl diet", "auto")
    assert kw["safesearch"] == "moderate" and kw["max_results"] == 10


def test_news_uses_the_news_search_and_keeps_the_date(fake: type[FakeDDGS]) -> None:
    fake.plan = [
        [
            {
                "title": "Storm",
                "url": "https://news.example/storm",
                "body": "Rain.",
                "date": "2026-11-25",
                "source": "Daily",
            }
        ]
    ]
    out = websearch.web_search(body(kind="news"))
    assert fake.calls[0][0] == "news"
    assert out["results"][0]["published"] == "2026-11-25" and out["results"][0]["source"] == "Daily"


def test_a_throttled_backend_is_named_but_the_others_still_answer(fake: type[FakeDDGS]) -> None:
    def partly() -> list[dict[str, Any]]:
        lg = logging.getLogger("ddgs.ddgs")
        lg.info("Error in engine %s: %r", "bing", RatelimitException("429 Too Many Requests"))
        lg.info("Error in engine %s: %r", "google", DDGSException("CAPTCHA page, are you human?"))
        return [{"title": "A", "href": "https://example.org/a", "body": "x"}]

    fake.plan = [partly]
    out = websearch.web_search(body())
    assert out["state"] == "ok" and len(out["results"]) == 1
    by = {s["backend"]: s for s in out["skipped"]}
    assert by["bing"]["reason"] == "rate_limit" and "slow down" in by["bing"]["note"]
    assert by["google"]["reason"] == "bot_check" and "never solved" in by["google"]["note"]


def test_every_backend_throttled_says_throttled(fake: type[FakeDDGS]) -> None:
    fake.plan = [RatelimitException("202 Ratelimit")]
    out = websearch.web_search(body())
    assert out["state"] == "throttled" and out["results"] == []
    assert len(fake.calls) == 1  # a rate limit is never retried


def test_a_robot_check_everywhere_says_blocked_and_is_not_retried(fake: type[FakeDDGS]) -> None:
    def blocked() -> list[dict[str, Any]]:
        logging.getLogger("ddgs.ddgs").info(
            "Error in engine %s: %r", "duckduckgo", DDGSException("anomaly captcha")
        )
        raise DDGSException("anomaly captcha")

    fake.plan = [blocked]
    out = websearch.web_search(body())
    assert out["state"] == "blocked"
    assert out["skipped"][0] == {
        "backend": "duckduckgo",
        "reason": "bot_check",
        "note": "It showed a robot check, which is never solved, so it was skipped.",
    }
    assert len(fake.calls) == 1


def test_a_plain_timeout_is_retried_once(fake: type[FakeDDGS]) -> None:
    fake.plan = [
        TimeoutException("timed out"),
        [{"title": "A", "href": "https://example.org/a", "body": "x"}],
    ]
    out = websearch.web_search(body())
    assert out["state"] == "ok" and len(fake.calls) == 2


def test_two_timeouts_say_unavailable(fake: type[FakeDDGS]) -> None:
    fake.plan = [TimeoutException("timed out"), TimeoutException("timed out")]
    out = websearch.web_search(body())
    assert out["state"] == "unavailable" and out["results"] == []


def test_no_results_is_empty_not_an_error(fake: type[FakeDDGS]) -> None:
    fake.plan = [DDGSException("No results found.")]
    assert websearch.web_search(body())["state"] == "empty"
    fake.plan = [[]]
    assert websearch.web_search(body())["state"] == "empty"


def test_the_proxy_reaches_the_library_and_the_log_is_put_back(fake: type[FakeDDGS]) -> None:
    before = (logging.getLogger("ddgs").level, logging.getLogger("ddgs").propagate)
    fake.plan = [[{"title": "A", "href": "https://example.org/a", "body": "x"}]]
    websearch.web_search(body(proxy="http://127.0.0.1:3128"))
    assert fake.proxies == ["http://127.0.0.1:3128"]
    assert (logging.getLogger("ddgs").level, logging.getLogger("ddgs").propagate) == before
    assert not logging.getLogger("ddgs.ddgs").handlers


def test_the_route_needs_the_service_token(fake: type[FakeDDGS]) -> None:
    fake.plan = [[{"title": "A", "href": "https://example.org/a", "body": "x"}]]
    client = TestClient(create_app())
    assert client.post("/kn/v1/websearch", json={"query": "owls"}).status_code == 401
    ok = client.post("/kn/v1/websearch", json={"query": "owls", "max_results": 3}, headers=AUTH)
    assert ok.status_code == 200 and ok.json()["results"][0]["url"] == "https://example.org/a"
    assert client.post("/kn/v1/websearch", json={"query": ""}, headers=AUTH).status_code == 422
