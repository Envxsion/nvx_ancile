"""
Editing a pasted-text source (S5): a new version through the existing versioning, no-ops, empty and wrong-kind
refusals, an edit while the source is being read, and going back to an earlier text. Needs Postgres.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from ancile_knowledge.main import create_app
from ancile_knowledge.settings import get_settings
from tests.conftest import AUTH
from tests.test_routes_sources import wait_for

KN = "/kn/v1"
T1 = "# Note\n\nThe harbour opens at six and closes at nine."
T2 = "# Note\n\nThe harbour opens at seven and closes at ten."


@pytest.fixture
def client(kdb, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(get_settings(), "worker_enabled", True)
    with TestClient(create_app()) as c:
        yield c


def add_text(client: TestClient, body: str) -> dict[str, Any]:
    r = client.post(
        f"{KN}/sources",
        json={"kind": "text", "text": body, "workspace_id": "ws", "title": "Hours"},
        headers=AUTH,
    )
    assert r.status_code == 201, r.text
    return wait_for(client, r.json()["id"])


def edit(client: TestClient, sid: str, body: str) -> Any:
    return client.post(f"{KN}/sources/{sid}/edit", json={"text": body, "workspace_id": "ws"}, headers=AUTH)


def test_edit_makes_a_new_version_and_old_text_stays_readable(client: TestClient) -> None:
    sid = add_text(client, T1)["id"]
    out = edit(client, sid, T2)
    assert out.status_code == 200 and out.json()["unchanged"] is False
    done = wait_for(client, sid)
    assert done["version"] == 2 and done["pending_version"] is None
    versions = client.get(f"{KN}/sources/{sid}/versions", headers=AUTH).json()["items"]
    assert [v["version"] for v in versions] == [2, 1]
    assert versions[0]["origin"] == "edit" and versions[1]["origin"] == "paste"
    assert "seven" in client.get(f"{KN}/sources/{sid}/content", headers=AUTH).json()["markdown"]
    old = client.get(f"{KN}/sources/{sid}/content?version=1", headers=AUTH).json()
    assert "six" in old["markdown"]


def test_same_text_is_no_change_and_empty_or_wrong_kind_is_refused(client: TestClient) -> None:
    sid = add_text(client, T1)["id"]
    same = edit(client, sid, T1).json()
    assert same["unchanged"] is True and "version 1" in same["message"]
    assert edit(client, sid, "   \n").status_code == 422
    url = client.post(
        f"{KN}/sources",
        json={"kind": "url", "url": "https://example.com/x", "workspace_id": "ws"},
        headers=AUTH,
    ).json()["id"]
    assert edit(client, url, T2).status_code == 409


def test_edit_while_reading_is_safe_and_use_version_goes_back(client: TestClient) -> None:
    sid = add_text(client, T1)["id"]
    edit(client, sid, T2)
    # Straight after the queue the source is still being read, or already done: a second edit is accepted
    # once ready and refused while busy, and never corrupts the first.
    second = edit(client, sid, T1 + "\n\nMore.")
    assert second.status_code in (200, 409)
    wait_for(client, sid)
    current = client.get(f"{KN}/sources/{sid}", headers=AUTH).json()["version"]
    back = client.post(f"{KN}/sources/{sid}/versions/1/use?workspace_id=ws", headers=AUTH)
    assert back.status_code == 200, back.text
    done = wait_for(client, sid)
    assert done["version"] == current + 1
    assert "six" in client.get(f"{KN}/sources/{sid}/content", headers=AUTH).json()["markdown"]
    top = client.get(f"{KN}/sources/{sid}/versions", headers=AUTH).json()["items"][0]
    assert top["origin"] == "restore" and top["restored_from"] == 1
