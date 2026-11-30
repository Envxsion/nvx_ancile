"""The version comparison: paragraphs, words, the limits, and UTF-16 spans (SR2)."""

from __future__ import annotations

import random
import time
from typing import Any

from ancile_knowledge.sources import diff


def _kinds(d: dict[str, Any]) -> list[str]:
    return [h["kind"] for h in d["hunks"]]


def test_identical_texts_fold_into_one_same_hunk() -> None:
    md = "# Title\n\nOne.\n\nTwo.\n\nThree."
    d = diff.compare(md, md)
    assert d["mode"] == "words"
    assert _kinds(d) == ["same"]
    assert d["hunks"][0]["blocks"] == 4
    assert d["stats"]["unchanged_blocks"] == 4 and d["stats"]["changed_blocks"] == 0
    assert d["stats"]["added_words"] == 0 and d["stats"]["removed_words"] == 0


def test_an_edited_paragraph_is_compared_word_by_word() -> None:
    a = "Intro.\n\nThe quick brown fox jumps over\n\nEnd."
    b = "Intro.\n\nThe quick red fox jumps over high\n\nEnd."
    d = diff.compare(a, b)
    assert _kinds(d) == ["same", "changed", "same"]
    ops = d["hunks"][1]["ops"]
    assert [o["op"] for o in ops] == ["eq", "del", "ins", "eq", "ins"]
    assert "".join(o["text"] for o in ops if o["op"] != "del") == "The quick red fox jumps over high"
    assert "".join(o["text"] for o in ops if o["op"] != "ins").rstrip() == "The quick brown fox jumps over"
    assert d["stats"]["added_words"] == 2 and d["stats"]["removed_words"] == 1
    assert d["stats"]["changed_blocks"] == 1


def test_added_and_removed_paragraphs() -> None:
    a = "Keep one.\n\nGone entirely.\n\nKeep two."
    b = "Keep one.\n\nKeep two.\n\nBrand new paragraph here."
    d = diff.compare(a, b)
    assert _kinds(d) == ["same", "removed", "same", "added"]
    assert d["hunks"][1]["to"] is None and d["hunks"][3]["from"] is None
    assert d["stats"]["removed_words"] == 2 and d["stats"]["added_words"] == 4


def test_spans_are_utf16_per_side() -> None:
    a = "😀 first.\n\nsame"
    b = "first.\n\nsame"
    d = diff.compare(a, b)
    same = d["hunks"][-1]
    # "😀 first." is 8 code points but 9 UTF-16 units; "same" starts after the blank line.
    assert same["from"]["start"] == len("😀 first.") + 2 + 1
    assert same["to"]["start"] == len("first.") + 2
    assert d["hunks"][0]["from"] == {"start": 0, "end": len("😀 first.") + 1}


def test_words_beyond_the_pair_cap_are_reported_whole() -> None:
    a = "alpha beta gamma\n\n" + " ".join(f"w{i}" for i in range(30))
    b = "alpha beta gamma\n\n" + " ".join(f"x{i}" for i in range(30))
    d = diff.compare(a, b, max_pair_words=10)
    assert d["mode"] == "blocks"
    changed = d["hunks"][1]
    assert [o["op"] for o in changed["ops"]] == ["del", "ins"]
    assert d["stats"]["removed_words"] == 30 and d["stats"]["added_words"] == 30


def test_small_pairs_still_word_diff_when_a_big_one_falls_back() -> None:
    big_a = " ".join(f"w{i}" for i in range(30))
    big_b = " ".join(f"x{i}" for i in range(30))
    a = f"one two three\n\n{big_a}"
    b = f"one two four\n\n{big_b}"
    d = diff.compare(a, b, max_pair_words=10)
    assert d["mode"] == "words"


def test_total_word_cap_reports_pairs_whole() -> None:
    d = diff.compare("a b c\n\nd e f", "a b c\n\nd e g", max_words_total=5)
    assert d["mode"] == "blocks"


def test_block_cap_gives_counts_only() -> None:
    a = "\n\n".join(f"para {i}" for i in range(20))
    b = "\n\n".join(f"para {i}" for i in range(5, 25))
    d = diff.compare(a, b, max_blocks=10)
    assert d["mode"] == "none" and d["hunks"] == []
    assert d["note"] == "Too long to compare word by word. 10 paragraphs differ."
    assert d["stats"]["changed_blocks"] == 5 and d["stats"]["unchanged_blocks"] == 15


def test_time_budget_gives_counts_only() -> None:
    ticks = iter([0.0, 10.0, 20.0, 30.0, 40.0, 50.0])
    d = diff.compare("a\n\nb", "a\n\nc", time_budget_s=1.0, clock=lambda: next(ticks))
    assert d["mode"] == "none"
    assert d["note"] and d["note"].startswith("Too long to compare word by word.")


def test_hunk_cap_truncates_but_still_counts() -> None:
    a = "\n\n".join(f"old {i}" for i in range(10))
    b = "\n\n".join(f"new {i}" for i in range(10))
    d = diff.compare(a, b, max_hunks=3)
    assert d["truncated"] is True and len(d["hunks"]) == 3
    assert d["stats"]["changed_blocks"] == 10


def test_a_large_pair_finishes_inside_the_budget_or_falls_back() -> None:
    rng = random.Random(7)
    vocab = [f"word{i}" for i in range(3000)]

    def para(n: int) -> str:
        return " ".join(rng.choice(vocab) for _ in range(n))

    a = "\n\n".join(para(200) for _ in range(400))
    b = a.replace("word1 ", "changed ", 50)
    t = time.monotonic()
    d = diff.compare(a, b)
    assert time.monotonic() - t < diff.TIME_BUDGET_S + 2
    assert d["mode"] in ("words", "none")


def test_word_change_counts_or_none() -> None:
    assert diff.word_change("a b c", "a b d e") == (2, 1)
    assert diff.word_change("a\n\nb", "a\n\nc", time_budget_s=-1.0) is None


def test_constants_match_the_brief() -> None:
    assert (diff.MAX_WORDS_TOTAL, diff.MAX_PAIR_WORDS, diff.MAX_BLOCKS, diff.MAX_HUNKS) == (
        400_000,
        20_000,
        50_000,
        400,
    )
    assert diff.TIME_BUDGET_S == 3.0
