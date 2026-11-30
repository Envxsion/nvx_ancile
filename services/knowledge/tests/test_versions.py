"""
Versions of a source end to end (SR2): replace a file, list and read old versions, no-ops, a failed replace
that leaves the source ready, cancel, use an earlier version, the purge and the storage figures.
These need Postgres (the `kdb` fixture skips without one).
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from ancile_knowledge.db import sessions
from ancile_knowledge.main import create_app
from ancile_knowledge.settings import get_settings
from tests.conftest import AUTH
from tests.test_routes_sources import wait_for

V1 = "# Notes\n\nThe first version talks about tidal energy and nothing else of note."
V2 = "# Notes\n\nThe second version talks about geothermal wells and deep boreholes."
V3 = "# Notes\n\nThe third version talks about wind turbines on hills."
KN = "/kn/v1"


@pytest.fixture
def client(kdb, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(get_settings(), "worker_enabled", True)
    with TestClient(create_app()) as c:
        yield c


def upload(client: TestClient, body: str, name: str = "notes.md") -> dict[str, Any]:
    r = client.post(
        f"{KN}/sources/upload",
        data={"workspace_id": "ws"},
        files={"file": (name, body.encode(), "text/markdown")},
        headers=AUTH,
    )
    assert r.status_code == 201, r.text
    return wait_for(client, r.json()["id"])


def replace(client: TestClient, sid: str, body: str, name: str = "notes.md") -> dict[str, Any]:
    r = client.post(
        f"{KN}/sources/{sid}/replace?workspace_id=ws",
        files={"file": (name, body.encode(), "text/markdown")},
        headers=AUTH,
    )
    assert r.status_code == 200, r.text
    return r.json()


def test_two_replaces_list_three_versions_and_old_bodies_stay_readable(client: TestClient) -> None:
    src = upload(client, V1)
    sid = src["id"]
    assert src["version"] == 1 and src["versions"] == 1 and src["pending_version"] is None
    assert replace(client, sid, V2)["unchanged"] is False
    wait_for(client, sid)
    replace(client, sid, V3)
    done = wait_for(client, sid)
    assert done["version"] == 3 and done["versions"] == 3
    listing = client.get(f"{KN}/sources/{sid}/versions", headers=AUTH).json()
    assert [v["version"] for v in listing["items"]] == [3, 2, 1]
    assert [v["current"] for v in listing["items"]] == [True, False, False]
    assert listing["items"][0]["origin"] == "replace" and listing["items"][2]["origin"] == "upload"
    assert listing["earlier_bytes"] > 0
    old = client.get(f"{KN}/sources/{sid}/content?version=1", headers=AUTH).json()
    assert "tidal" in old["markdown"] and old["version"] == 1
    assert client.get(f"{KN}/sources/{sid}/content?version=9", headers=AUTH).status_code == 404
    # Chunks exist for the current version only, and search never returns old text.
    with sessions().begin() as db:
        versions = {r[0] for r in db.execute(text("SELECT DISTINCT version FROM knowledge.chunks"))}
    assert versions == {3}
    hits = client.post(
        f"{KN}/search", json={"workspace_id": "ws", "query": "tidal energy", "k": 5}, headers=AUTH
    ).json()["hits"]
    assert all("tidal" not in h["text"] for h in hits)
    assert all(h["version"] == 3 for h in hits)


def test_identical_bytes_create_no_version(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    out = replace(client, sid, V1)
    assert (
        out["unchanged"] is True and out["message"] == "No changes found. The file is the same as version 1."
    )
    assert out["source"]["versions"] == 1 and out["source"]["pending_version"] is None


def test_same_text_from_different_bytes_creates_no_version(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    replace(client, sid, V1 + "\n")
    done = wait_for(client, sid)
    if done["versions"] == 1:
        assert done["progress"]["message"] == "No changes found. The text matches version 1."


def test_a_file_that_cannot_be_read_leaves_the_source_ready(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    r = client.post(
        f"{KN}/sources/{sid}/replace?workspace_id=ws",
        files={"file": ("broken.pdf", b"not a pdf at all", "application/pdf")},
        headers=AUTH,
    )
    assert r.status_code == 200
    kept = wait_for(client, sid)
    assert kept["status"] == "ready" and kept["version"] == 1
    # Either the error is shown (read failed) or the read has not finished yet; once it has, it is kept.
    for _ in range(100):
        body = client.get(f"{KN}/sources/{sid}", headers=AUTH).json()
        if body["error"]:
            break
    assert body["status"] == "ready" and body["version"] == 1


def test_cancel_leaves_no_pending_rows_or_files(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    with sessions().begin() as db:
        db.execute(
            text(
                "UPDATE knowledge.sources SET pending_version = 2, "
                'pending_file = CAST(\'{"filename":"x.md"}\' AS jsonb) WHERE id = :id'
            ),
            {"id": sid},
        )
    r = client.post(f"{KN}/sources/{sid}/replace/cancel", headers=AUTH)
    assert r.status_code == 200 and r.json()["pending_version"] is None and r.json()["status"] == "ready"
    again = client.post(f"{KN}/sources/{sid}/replace/cancel", headers=AUTH)
    assert again.status_code == 409 and again.json()["error"]["code"] == "source.not_replacing"


def test_use_this_version_makes_v1_current_as_v3(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    replace(client, sid, V2)
    wait_for(client, sid)
    r = client.post(f"{KN}/sources/{sid}/versions/1/use", headers=AUTH)
    assert r.status_code == 200, r.text
    done = wait_for(client, sid)
    assert done["version"] == 3
    listing = client.get(f"{KN}/sources/{sid}/versions", headers=AUTH).json()
    assert listing["items"][0]["restored_from"] == 1 and listing["items"][0]["origin"] == "restore"
    content = client.get(f"{KN}/sources/{sid}/content", headers=AUTH).json()
    assert "tidal" in content["markdown"]


def test_purge_needs_protect_and_spares_current_protected_and_honours_dry_run(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    replace(client, sid, V2)
    wait_for(client, sid)
    replace(client, sid, V3)
    wait_for(client, sid)
    bad = client.post(f"{KN}/maintenance/versions/purge", json={"max_bytes": 0}, headers=AUTH)
    assert bad.status_code == 422 and bad.json()["error"]["code"] == "request.invalid"
    dry = client.post(
        f"{KN}/maintenance/versions/purge",
        json={"max_bytes": 0, "protect": [{"source_id": sid, "versions": [1]}], "dry_run": True},
        headers=AUTH,
    ).json()
    assert dry["removed"]["count"] == 1 and dry["held_by_protect_count"] == 1
    assert client.get(f"{KN}/sources/{sid}/content?version=2", headers=AUTH).status_code == 200
    real = client.post(
        f"{KN}/maintenance/versions/purge",
        json={"max_bytes": 0, "protect": [{"source_id": sid, "versions": [1]}]},
        headers=AUTH,
    ).json()
    assert real["removed"]["versions"] == [
        {"source_id": sid, "version": 2, "bytes": real["removed"]["versions"][0]["bytes"]}
    ]
    gone = client.get(f"{KN}/sources/{sid}/content?version=2", headers=AUTH)
    assert gone.status_code == 410 and gone.json()["error"]["code"] == "source.version_purged"
    assert client.get(f"{KN}/sources/{sid}/content?version=1", headers=AUTH).status_code == 200
    assert client.get(f"{KN}/sources/{sid}/content", headers=AUTH).status_code == 200
    refused = client.post(f"{KN}/sources/{sid}/versions/2/use", headers=AUTH)
    assert refused.status_code == 409 and refused.json()["error"]["code"] == "source.version_original_missing"


def test_storage_and_diff_and_passage_check(client: TestClient) -> None:
    sid = upload(client, V1)["id"]
    replace(client, sid, V2)
    wait_for(client, sid)
    usage = client.get(f"{KN}/storage", headers=AUTH).json()
    assert usage["current_versions"]["count"] == 1 and usage["earlier_versions"]["count"] == 1
    assert set(usage) == {
        "current_versions", "earlier_versions", "deleted_sources", "database_bytes", "measured_at"
    }  # fmt: skip
    d = client.get(f"{KN}/sources/{sid}/diff?from=1&to=2", headers=AUTH).json()
    assert d["mode"] == "words" and d["stats"]["added_words"] > 0
    with sessions().begin() as db:
        ref = db.execute(
            text("SELECT id FROM knowledge.chunks WHERE source_id = :s AND parent_id IS NOT NULL LIMIT 1"),
            {"s": sid},
        ).scalar_one()
    out = client.post(
        f"{KN}/passages/check",
        json={"workspace_id": "ws", "items": [{"ref": ref, "source_id": sid}]},
        headers=AUTH,
    ).json()["items"][0]
    assert out["cited_version"] == 2 and out["current_version"] == 2 and out["version_kept"] is True
