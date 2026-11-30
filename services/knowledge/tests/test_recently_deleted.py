"""
Recently deleted (NB2): a deleted source remembers its notebooks and why it went; it can be listed,
restored (linked to the notebooks that still exist) or purged for good (row, chunks, embeddings and
the folder on disk); a merge is not a deletion; a folder a lock held is removed on a later pass.
"""

from __future__ import annotations

import os
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from ancile_knowledge.main import create_app
from ancile_knowledge.settings import get_settings
from ancile_knowledge.sources import routes as source_routes
from tests.conftest import AUTH
from tests.test_routes_sources import ARTICLE, add_text, wait_for

KN = "/kn/v1"


@pytest.fixture
def client(kdb, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:  # type: ignore[no-untyped-def]
    monkeypatch.setattr(get_settings(), "worker_enabled", True)
    with TestClient(create_app()) as c:
        yield c


def ready_source(client: TestClient, notebooks: tuple[str, ...] = ("nb-a",), body: str = ARTICLE) -> str:
    created = add_text(client, body, notebook_id=notebooks[0])
    wait_for(client, created["id"])
    for nb in notebooks[1:]:
        r = client.put(f"{KN}/notebooks/{nb}/sources/{created['id']}", json={}, headers=AUTH)
        assert r.status_code == 200, r.text
    return created["id"]


def deleted(client: TestClient) -> list[dict[str, Any]]:
    r = client.get(f"{KN}/sources/deleted?workspace_id=ws", headers=AUTH)
    assert r.status_code == 200, r.text
    return r.json()


def test_a_deleted_source_remembers_its_notebooks_and_why(client: TestClient) -> None:
    sid = ready_source(client, ("nb-a", "nb-b"))
    r = client.put(f"{KN}/notebooks/nb-b/sources/{sid}", json={"context_level": "insights"}, headers=AUTH)
    assert r.status_code == 200, r.text
    assert client.delete(f"{KN}/sources/{sid}", headers=AUTH).status_code == 204

    (row,) = deleted(client)
    assert row["id"] == sid and row["deleted_reason"] == "deleted"
    assert {(link["notebook_id"], link["context_level"]) for link in row["links"]} == {
        ("nb-a", "full"),
        ("nb-b", "insights"),
    }
    assert row["bytes"] > 0
    # Gone from every notebook and from lists while it waits.
    assert client.get(f"{KN}/notebooks/nb-a/sources", headers=AUTH).json() == []
    assert client.get(f"{KN}/sources/{sid}", headers=AUTH).status_code == 404


def test_restore_links_only_the_notebooks_that_still_exist(client: TestClient) -> None:
    sid = ready_source(client, ("nb-a", "nb-b"))
    client.delete(f"{KN}/sources/{sid}", headers=AUTH)

    r = client.post(
        f"{KN}/sources/{sid}/restore", json={"workspace_id": "ws", "notebook_ids": ["nb-b"]}, headers=AUTH
    )
    assert r.status_code == 200 and r.json() == {"id": sid, "linked": ["nb-b"]}
    assert client.get(f"{KN}/sources/{sid}", headers=AUTH).json()["status"] == "ready"
    assert [s["id"] for s in client.get(f"{KN}/notebooks/nb-b/sources", headers=AUTH).json()] == [sid]
    assert client.get(f"{KN}/notebooks/nb-a/sources", headers=AUTH).json() == []
    assert deleted(client) == []


def test_restore_with_no_notebook_left_returns_it_unlinked(client: TestClient) -> None:
    sid = ready_source(client)
    client.delete(f"{KN}/sources/{sid}", headers=AUTH)
    r = client.post(
        f"{KN}/sources/{sid}/restore", json={"workspace_id": "ws", "notebook_ids": []}, headers=AUTH
    )
    assert r.json() == {"id": sid, "linked": []}
    assert client.get(f"{KN}/sources/{sid}", headers=AUTH).status_code == 200


def test_restore_refuses_a_source_that_is_not_deleted_or_not_in_the_workspace(client: TestClient) -> None:
    sid = ready_source(client)
    live = client.post(
        f"{KN}/sources/{sid}/restore", json={"workspace_id": "ws", "notebook_ids": []}, headers=AUTH
    )
    assert live.status_code == 404
    client.delete(f"{KN}/sources/{sid}", headers=AUTH)
    other = client.post(
        f"{KN}/sources/{sid}/restore", json={"workspace_id": "elsewhere", "notebook_ids": []}, headers=AUTH
    )
    assert other.status_code == 404
    assert len(deleted(client)) == 1


def test_a_merge_is_not_a_deletion(client: TestClient) -> None:
    keep = ready_source(client, body=ARTICLE)
    drop = ready_source(client, body=ARTICLE + "\n\nA second copy with a few extra words.")
    r = client.post(f"{KN}/sources/merge", json={"keep_id": keep, "drop_id": drop}, headers=AUTH)
    assert r.status_code == 200, r.text
    (row,) = deleted(client)
    assert row["id"] == drop and row["deleted_reason"] == "merged"
    # A merged-away source cannot be mistaken for a deleted one: Core lists only reason 'deleted'.


def test_purge_removes_the_row_the_chunks_the_embeddings_and_the_folder(client: TestClient, kdb) -> None:  # type: ignore[no-untyped-def]
    sid = ready_source(client)
    folder = get_settings().storage_dir / "sources" / sid
    assert folder.is_dir()
    client.delete(f"{KN}/sources/{sid}", headers=AUTH)

    r = client.post(f"{KN}/sources/purge", json={"workspace_id": "ws", "ids": [sid]}, headers=AUTH)
    assert r.status_code == 200 and r.json() == {"purged": [sid], "folders_left": 0}
    assert not folder.exists()
    with kdb().begin() as db:
        for table, col in (("sources", "id"), ("chunks", "source_id"), ("source_versions", "source_id")):
            n = db.execute(text(f"SELECT count(*) FROM knowledge.{table} WHERE {col} = :id"), {"id": sid})
            assert n.scalar_one() == 0, table
        orphans = db.execute(
            text(
                "SELECT count(*) FROM knowledge.chunk_embeddings e WHERE NOT EXISTS "
                "(SELECT 1 FROM knowledge.chunks c WHERE c.id = e.chunk_id)"
            )
        )
        assert orphans.scalar_one() == 0
    assert deleted(client) == []


def test_purge_never_touches_a_live_source_or_another_workspace(client: TestClient) -> None:
    live = ready_source(client)
    r = client.post(f"{KN}/sources/purge", json={"workspace_id": "ws", "ids": [live]}, headers=AUTH)
    assert r.json()["purged"] == []
    assert client.get(f"{KN}/sources/{live}", headers=AUTH).status_code == 200
    client.delete(f"{KN}/sources/{live}", headers=AUTH)
    r = client.post(f"{KN}/sources/purge", json={"workspace_id": "elsewhere", "ids": [live]}, headers=AUTH)
    assert r.json()["purged"] == []
    assert len(deleted(client)) == 1


def test_a_folder_a_lock_held_is_removed_on_a_later_pass(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    sid = ready_source(client)
    folder = get_settings().storage_dir / "sources" / sid
    client.delete(f"{KN}/sources/{sid}", headers=AUTH)

    real = source_routes._remove_source_folder
    monkeypatch.setattr(source_routes, "_remove_source_folder", lambda _i: False)
    r = client.post(f"{KN}/sources/purge", json={"workspace_id": "ws", "ids": [sid]}, headers=AUTH)
    assert r.json() == {"purged": [sid], "folders_left": 1}
    assert folder.is_dir()  # the row is gone, the folder is not

    # Next pass: no row names it any more, and it is older than the grace period.
    old = time.time() - 2 * source_routes.ORPHAN_FOLDER_MIN_AGE_S
    os.utime(folder, (old, old))
    monkeypatch.setattr(source_routes, "_remove_source_folder", real)
    other = ready_source(client, body="Another source, so the pass has something to do.")
    client.delete(f"{KN}/sources/{other}", headers=AUTH)
    r = client.post(f"{KN}/sources/purge", json={"workspace_id": "ws", "ids": [other]}, headers=AUTH)
    assert r.json()["folders_left"] == 0
    assert not folder.exists()


def test_a_fresh_folder_without_a_row_is_left_alone(client: TestClient) -> None:
    """A source being written has a folder before its row exists: the sweep must not take it."""
    fresh = Path(get_settings().storage_dir) / "sources" / "src_written_right_now"
    fresh.mkdir(parents=True, exist_ok=True)
    (fresh / "input.md").write_text("still being written", encoding="utf-8")
    sid = ready_source(client)
    client.delete(f"{KN}/sources/{sid}", headers=AUTH)
    client.post(f"{KN}/sources/purge", json={"workspace_id": "ws", "ids": [sid]}, headers=AUTH)
    assert fresh.is_dir()


def test_passage_versions_names_the_version_of_each_cited_chunk(client: TestClient, kdb) -> None:  # type: ignore[no-untyped-def]
    sid = ready_source(client)
    with kdb().begin() as db:
        chunk = db.execute(
            text("SELECT id, version FROM knowledge.chunks WHERE source_id = :id ORDER BY ordinal LIMIT 1"),
            {"id": sid},
        ).one()
    r = client.post(
        f"{KN}/passages/versions",
        json={"workspace_id": "ws", "refs": [chunk[0], "no-such-chunk"]},
        headers=AUTH,
    )
    assert r.json() == {"items": [{"ref": chunk[0], "source_id": sid, "version": chunk[1]}]}
    empty = client.post(f"{KN}/passages/versions", json={"workspace_id": "ws", "refs": []}, headers=AUTH)
    assert empty.json() == {"items": []}
