"""Earlier versions: the purge plan, where an original lives, and passage ids (SR2). No database."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from ancile_knowledge.sources import repo, versions
from ancile_knowledge.sources.versions import PurgeBody, VersionInfo, plan_purge, version_of_chunk_id

T0 = datetime(2026, 1, 1, tzinfo=UTC)


def v(source: str, n: int, size: int, day: int, **kw: bool) -> VersionInfo:
    return VersionInfo(source, n, T0 + timedelta(days=day), size, **kw)


def keys(vs: list[VersionInfo]) -> list[tuple[str, int]]:
    return [x.key for x in vs]


FLEET = [
    v("a", 1, 100, 1),
    v("a", 2, 100, 3),
    v("a", 3, 100, 5, current=True),
    v("b", 1, 50, 2),
    v("b", 2, 50, 4),
    v("b", 3, 50, 6, pending=True),
    v("b", 4, 50, 0, current=True),
    v("c", 1, 10, 0, purged=True),
    v("c", 2, 10, 7, current=True),
]


def test_oldest_first_until_within_the_budget() -> None:
    plan = plan_purge(FLEET, keep_last=None, max_bytes=120, protect=set())
    # earlier = a1 100, a2 100, b1 50, b2 50 = 300. Oldest: a1 (day 1), b1 (day 2) -> 150, a2 (day 3) -> 50.
    assert keys(plan.remove) == [("a", 1), ("b", 1), ("a", 2)]
    assert plan.earlier_before == 300 and plan.earlier_after == 50
    assert plan.over_budget == 0


def test_never_touches_current_pending_or_purged() -> None:
    plan = plan_purge(FLEET, keep_last=None, max_bytes=0, protect=set())
    assert set(keys(plan.remove)) == {("a", 1), ("a", 2), ("b", 1), ("b", 2)}


def test_budget_already_met_is_a_no_op() -> None:
    plan = plan_purge(FLEET, keep_last=None, max_bytes=300, protect=set())
    assert plan.remove == [] and plan.earlier_after == 300 and plan.over_budget == 0


def test_protected_versions_are_spared_and_counted_over_budget() -> None:
    plan = plan_purge(FLEET, keep_last=None, max_bytes=0, protect={("a", 1), ("b", 2)})
    assert keys(plan.remove) == [("b", 1), ("a", 2)]
    assert keys(plan.held_by_protect) == [("a", 1), ("b", 2)]
    assert plan.earlier_after == 150 and plan.over_budget == 150


def test_keep_last_floor_per_source_and_alone_removes_every_candidate() -> None:
    plan = plan_purge(FLEET, keep_last=1, max_bytes=None, protect=set())
    # Each source keeps its newest earlier version (a2, b2); the rest go.
    assert keys(plan.remove) == [("a", 1), ("b", 1)]
    assert keys(plan.held_by_keep_last) == [("a", 2), ("b", 2)]
    assert plan.held_by_protect == []


def test_keep_last_zero_keeps_nothing_back() -> None:
    plan = plan_purge(FLEET, keep_last=0, max_bytes=None, protect=set())
    assert len(plan.remove) == 4


def test_keep_last_wins_over_protect_in_the_counts() -> None:
    plan = plan_purge(FLEET, keep_last=1, max_bytes=None, protect={("a", 2), ("a", 1)})
    assert keys(plan.held_by_keep_last) == [("a", 2), ("b", 2)]
    assert keys(plan.held_by_protect) == [("a", 1)]
    assert keys(plan.remove) == [("b", 1)]


def test_keep_last_and_budget_together() -> None:
    plan = plan_purge(FLEET, keep_last=1, max_bytes=250, protect=set())
    assert keys(plan.remove) == [("a", 1)]
    assert plan.earlier_after == 200


def test_ties_break_by_source_then_version() -> None:
    same_day = [v("b", 1, 5, 1), v("a", 2, 5, 1), v("a", 1, 5, 1), v("a", 9, 5, 9, current=True)]
    assert keys(plan_purge(same_day, keep_last=0, max_bytes=None, protect=set()).remove) == [
        ("a", 1),
        ("a", 2),
        ("b", 1),
    ]


def test_purge_body_needs_protect_and_a_rule() -> None:
    with pytest.raises(ValueError):
        PurgeBody.model_validate({"max_bytes": 1})
    with pytest.raises(ValueError):
        PurgeBody.model_validate({"protect": []})
    ok = PurgeBody.model_validate({"max_bytes": 1, "protect": []})
    assert ok.dry_run is False


def test_version_of_chunk_id() -> None:
    assert version_of_chunk_id("src_abc:3:17") == 3
    assert version_of_chunk_id("src_abc:12:0") == 12
    assert version_of_chunk_id("insight_1") is None
    assert version_of_chunk_id("") is None


def test_original_path_flat_file_is_version_one_then_version_dirs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(repo, "source_dir", lambda sid: tmp_path / sid)
    root = repo.original_dir("s1")
    root.mkdir(parents=True)
    (root / "report.pdf").write_bytes(b"one")
    assert repo.original_path("s1", 1) == root / "report.pdf"
    assert repo.original_path("s1", 2) == root / "report.pdf"  # no version directories at all yet
    repo.version_dir("s1", 2).mkdir()
    (repo.version_dir("s1", 2) / "report.docx").write_bytes(b"two")
    assert repo.original_path("s1", 1) == root / "report.pdf"
    assert repo.original_path("s1", 2) == repo.version_dir("s1", 2) / "report.docx"
    assert repo.original_path("s1", 3) is None
    (root / "report.pdf").unlink()
    assert repo.original_path("s1", 1) is None


def test_original_path_missing_source(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(repo, "source_dir", lambda sid: tmp_path / sid)
    assert repo.original_path("nope", 1) is None


def test_remove_files_unlinks_text_and_original(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(repo, "source_dir", lambda sid: tmp_path / sid)
    sd = tmp_path / "s1"
    (sd / "original").mkdir(parents=True)
    (sd / "original" / "a.pdf").write_bytes(b"x")
    (sd / "v1.md").write_text("t")
    repo.version_dir("s1", 2).mkdir()
    (repo.version_dir("s1", 2) / "b.pdf").write_bytes(b"y")
    (sd / "v2.md").write_text("t2")
    versions._remove_files("s1", 1)
    assert not (sd / "v1.md").exists() and not (sd / "original" / "a.pdf").exists()
    assert (sd / "v2.md").exists() and (repo.version_dir("s1", 2) / "b.pdf").exists()
    versions._remove_files("s1", 2)
    assert not repo.version_dir("s1", 2).exists() and not (sd / "v2.md").exists()
    versions._remove_files("s1", 5)  # nothing there: no error
