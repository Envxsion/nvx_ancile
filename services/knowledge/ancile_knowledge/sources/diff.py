"""
------------------------------------------------------------------
 Title    |  Compare two versions of a source's text
 Ref      |  ROADMAP.md SR2 · packages/contracts/src/knowledge.ts (SourceDiff)
 ID       |  knowledge
------------------------------------------------------------------
 Purpose  |  Show what changed between two versions: which paragraphs
          |  stayed, were added, removed or edited, and inside an edited
          |  paragraph which words. Also counts the words added and
          |  removed, which the Versions list shows next to each version.
 How      |  Text is split into paragraphs on blank lines, the way the
          |  Cockpit's viewer splits it. Paragraphs are aligned by hash
          |  (difflib on lists of small integers), then each changed pair
          |  is compared word by word. Runs of unchanged paragraphs fold
          |  into one `same` hunk. Spans are offsets into each version's
          |  markdown, converted to UTF-16 units like every other offset.
 Note     |  Pure functions, no database. Limits keep a very long text
          |  from holding a worker: past MAX_WORDS_TOTAL or
          |  MAX_PAIR_WORDS a changed paragraph is reported whole, past
          |  MAX_BLOCKS paragraphs or TIME_BUDGET_S seconds only the
          |  counts are given (mode 'none'), and at most MAX_HUNKS
          |  hunks are returned (truncated). The caller caches by
          |  version, since a stored version never changes.
------------------------------------------------------------------
"""

from __future__ import annotations

import re
import time
from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher
from typing import Any

from ..offsets import U16Map

MAX_WORDS_TOTAL = 400_000
MAX_PAIR_WORDS = 20_000
MAX_BLOCKS = 50_000
MAX_HUNKS = 400
TIME_BUDGET_S = 3.0

_BLOCK_SPLIT = re.compile(r"\n\s*\n")
_TOKEN = re.compile(r"\S+\s*")


@dataclass(frozen=True)
class Block:
    start: int
    end: int
    text: str


def split_blocks(md: str) -> list[Block]:
    """Paragraphs of `md` with their code point spans; leading and trailing white space is not part of one."""
    out: list[Block] = []
    last = 0
    for m in [*_BLOCK_SPLIT.finditer(md), None]:
        end = m.start() if m else len(md)
        raw = md[last:end]
        stripped = raw.strip()
        if stripped:
            start = last + (len(raw) - len(raw.lstrip()))
            out.append(Block(start, start + len(stripped), stripped))
        if m:
            last = m.end()
    return out


def count_words(s: str) -> int:
    return len(s.split())


def _tokens(s: str) -> list[str]:
    """Each word with the white space that follows it, so a space is never a token of its own."""
    return _TOKEN.findall(s)


def word_ops(a: str, b: str) -> tuple[list[dict[str, str]], int, int]:
    """Runs of eq/ins/del that turn `a` into `b`, and the words removed and added."""
    ta, tb = _tokens(a), _tokens(b)
    ka, kb = [t.strip() for t in ta], [t.strip() for t in tb]
    ops: list[dict[str, str]] = []
    removed = added = 0

    def push(op: str, text: str) -> None:
        if ops and ops[-1]["op"] == op:
            ops[-1]["text"] += text
        else:
            ops.append({"op": op, "text": text})

    for tag, i1, i2, j1, j2 in SequenceMatcher(None, ka, kb, autojunk=False).get_opcodes():
        if tag == "equal":
            push("eq", "".join(tb[j1:j2]))
            continue
        if i2 > i1:
            push("del", "".join(ta[i1:i2]))
            removed += i2 - i1
        if j2 > j1:
            push("ins", "".join(tb[j1:j2]))
            added += j2 - j1
    return ops, removed, added


def _counts_only(ba: list[Block], bb: list[Block], reason: str) -> dict[str, Any]:
    """What a comparison still tells when the texts are too long to line up: paragraph and word counts."""
    ca, cb = Counter(b.text for b in ba), Counter(b.text for b in bb)
    only_a = ca - cb
    only_b = cb - ca
    same = sum((ca & cb).values())
    removed_words = sum(count_words(t) * n for t, n in only_a.items())
    added_words = sum(count_words(t) * n for t, n in only_b.items())
    differ = sum(only_a.values()) + sum(only_b.values())
    return {
        "mode": "none",
        "truncated": False,
        "stats": {
            "from_words": sum(count_words(b.text) for b in ba),
            "to_words": sum(count_words(b.text) for b in bb),
            "added_words": added_words,
            "removed_words": removed_words,
            "changed_blocks": max(sum(only_a.values()), sum(only_b.values())),
            "unchanged_blocks": same,
        },
        "note": f"Too long to compare word by word. {differ} paragraphs differ." if reason else None,
        "hunks": [],
    }


def compare(
    a_md: str,
    b_md: str,
    *,
    max_blocks: int = MAX_BLOCKS,
    max_words_total: int = MAX_WORDS_TOTAL,
    max_pair_words: int = MAX_PAIR_WORDS,
    max_hunks: int = MAX_HUNKS,
    time_budget_s: float = TIME_BUDGET_S,
    clock: Any = time.monotonic,
) -> dict[str, Any]:
    """
    Compare the text of version `a` with version `b`. Returns mode, truncated, stats, note and hunks
    (the SourceDiff fields except the ids); spans are in UTF-16 units of each side's own markdown.
    """
    t0 = clock()
    ba, bb = split_blocks(a_md), split_blocks(b_md)
    if len(ba) > max_blocks or len(bb) > max_blocks:
        return _counts_only(ba, bb, "blocks")

    ids: dict[str, int] = {}
    ia = [ids.setdefault(b.text, len(ids)) for b in ba]
    ib = [ids.setdefault(b.text, len(ids)) for b in bb]
    opcodes = SequenceMatcher(None, ia, ib, autojunk=False).get_opcodes()
    if clock() - t0 > time_budget_s:
        return _counts_only(ba, bb, "time")

    ua, ub = U16Map(a_md), U16Map(b_md)

    def span_a(i: int, j: int) -> dict[str, int]:
        return {"start": ua(ba[i].start), "end": ua(ba[j - 1].end)}

    def span_b(i: int, j: int) -> dict[str, int]:
        return {"start": ub(bb[i].start), "end": ub(bb[j - 1].end)}

    words_a = sum(count_words(b.text) for b in ba)
    words_b = sum(count_words(b.text) for b in bb)
    word_level = words_a + words_b <= max_words_total

    hunks: list[dict[str, Any]] = []
    truncated = False
    added = removed = changed = unchanged = 0
    word_diffed = fell_back = 0

    def add(hunk: dict[str, Any]) -> None:
        nonlocal truncated
        if len(hunks) >= max_hunks:
            truncated = True
        else:
            hunks.append(hunk)

    def whole(kind: str, i: int | None, j: int | None) -> None:
        """One paragraph only on one side: added or removed."""
        nonlocal added, removed
        if kind == "removed" and i is not None:
            removed += count_words(ba[i].text)
            add(
                {
                    "kind": "removed",
                    "blocks": 1,
                    "from": span_a(i, i + 1),
                    "to": None,
                    "ops": [{"op": "del", "text": ba[i].text}],
                }
            )
        elif j is not None:
            added += count_words(bb[j].text)
            add(
                {
                    "kind": "added",
                    "blocks": 1,
                    "from": None,
                    "to": span_b(j, j + 1),
                    "ops": [{"op": "ins", "text": bb[j].text}],
                }
            )

    for tag, i1, i2, j1, j2 in opcodes:
        if clock() - t0 > time_budget_s:
            return _counts_only(ba, bb, "time")
        if tag == "equal":
            unchanged += i2 - i1
            add({"kind": "same", "blocks": i2 - i1, "from": span_a(i1, i2), "to": span_b(j1, j2), "ops": []})
            continue
        changed += max(i2 - i1, j2 - j1)
        paired = min(i2 - i1, j2 - j1)
        for k in range(paired):
            i, j = i1 + k, j1 + k
            wa, wb = count_words(ba[i].text), count_words(bb[j].text)
            if word_level and wa <= max_pair_words and wb <= max_pair_words:
                ops, r, a = word_ops(ba[i].text, bb[j].text)
                word_diffed += 1
            else:
                ops = [{"op": "del", "text": ba[i].text}, {"op": "ins", "text": bb[j].text}]
                r, a = wa, wb
                fell_back += 1
            removed += r
            added += a
            add(
                {
                    "kind": "changed",
                    "blocks": 1,
                    "from": span_a(i, i + 1),
                    "to": span_b(j, j + 1),
                    "ops": ops,
                }
            )
        for i in range(i1 + paired, i2):
            whole("removed", i, None)
        for j in range(j1 + paired, j2):
            whole("added", None, j)

    mode = "blocks" if fell_back and not word_diffed else "words"
    return {
        "mode": mode,
        "truncated": truncated,
        "stats": {
            "from_words": words_a,
            "to_words": words_b,
            "added_words": added,
            "removed_words": removed,
            "changed_blocks": changed,
            "unchanged_blocks": unchanged,
        },
        "note": None,
        "hunks": hunks,
    }


def word_change(a_md: str, b_md: str, *, time_budget_s: float = TIME_BUDGET_S) -> tuple[int, int] | None:
    """(added, removed) words going from `a_md` to `b_md`, or None when it was too long to count in time."""
    d = compare(a_md, b_md, max_hunks=0, time_budget_s=time_budget_s)
    if d["mode"] == "none":
        return None
    s = d["stats"]
    return int(s["added_words"]), int(s["removed_words"])
