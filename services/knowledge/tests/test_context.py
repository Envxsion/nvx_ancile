"""
The chunk context job (ingest/context.py), without a database: the line it writes, the prompt it
renders, and what each answer from Core does to its state. Core is an httpx.MockTransport. The
tests that write to Postgres are in test_embeddings.py.
"""

from __future__ import annotations

import json
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import httpx
import pytest

from ancile_knowledge import automations, core_client
from ancile_knowledge.core_client import CoreSyncClient
from ancile_knowledge.ingest import context
from ancile_knowledge.ingest.context import MAX_BLURB, Batch, Passage
from ancile_knowledge.settings import get_settings

DOC = """# Pump manual

Intro text.

## Priming

How to prime.

### Valves

Open V2.

## Faults

Error E-17.
"""


# --- the line --------------------------------------------------------------------------------------


def test_the_line_is_the_title_line_then_what_the_model_said() -> None:
    blurb = context.compose_blurb(
        "Pump manual", ["Pump manual", "Faults"], "This explains error E-17 of the pump."
    )
    assert blurb == "Pump manual › Faults\nThis explains error E-17 of the pump."


def test_newlines_and_quotes_in_the_models_text_are_collapsed() -> None:
    blurb = context.compose_blurb("Doc", [], '  "First sentence.\n\nSecond   sentence."\n')
    assert blurb == "Doc\nFirst sentence. Second sentence."


def test_the_whole_line_is_at_most_400_characters_and_ends_at_a_word() -> None:
    model = "word " * 500
    blurb = context.compose_blurb("Annual report", ["Results", "Q3"], model)
    assert blurb is not None and len(blurb) <= MAX_BLURB
    first, second = blurb.split("\n")
    assert first == "Annual report › Results › Q3" and second.endswith("word…")
    # A long title cannot crowd the model's text out.
    long_title = "T" * 900
    blurb = context.compose_blurb(long_title, ["H" * 900], model)
    assert blurb is not None and len(blurb) <= MAX_BLURB
    line, extra = blurb.split("\n")
    assert len(line) <= context.MAX_TITLE_LINE and len(extra) > 100


def test_a_reply_with_nothing_in_it_gives_no_line_so_the_passage_is_skipped() -> None:
    assert context.compose_blurb("Doc", ["H"], "") is None
    assert context.compose_blurb("Doc", ["H"], "  \n\t ") is None
    assert context.compose_blurb("Doc", ["H"], '""') is None


def test_with_no_title_line_the_text_stands_alone() -> None:
    assert context.compose_blurb("", [], "A sentence.") == "A sentence."


# --- the prompt ------------------------------------------------------------------------------------


def test_the_outline_is_the_title_and_the_headings_indented_by_level() -> None:
    out = context.document_outline("Pump manual", DOC)
    assert out.splitlines() == [
        "Pump manual",
        "- Pump manual",
        "  - Priming",
        "    - Valves",
        "  - Faults",
    ]


def test_the_outline_is_capped_at_2000_characters_in_whole_lines() -> None:
    headings = "\n\n".join(f"## Heading number {i} with some words" for i in range(400))
    out = context.document_outline("Big", headings)
    assert len(out) <= context.OUTLINE_CHARS
    assert out.splitlines()[0] == "Big" and all(
        line.startswith(("Big", "  - Heading")) for line in out.splitlines()
    )
    assert out.splitlines()[-1].endswith("words")  # no line was cut in half
    assert context.document_outline("Only a title", "no headings here") == "Only a title"


def test_variables_are_filled_in_one_pass_so_a_document_cannot_rewrite_the_prompt() -> None:
    template = "<doc>{{document_outline}}</doc><p>{{ chunk }}</p>{{unknown}}"
    out = context.render(template, document_outline="outline with {{chunk}} inside", chunk="the passage")
    assert out == "<doc>outline with {{chunk}} inside</doc><p>the passage</p>{{unknown}}"


def test_the_real_prompt_loads_without_its_front_matter_and_has_every_variable() -> None:
    context.reset()
    template = context.load_template()
    assert not template.startswith("---") and "task_class" not in template
    for name in ("document_title", "document_outline", "chunk"):
        assert "{{" + name + "}}" in template
    assert context.prompts_dir().joinpath("knowledge", "contextual-blurb.md").is_file()
    text = context.prompts_dir().joinpath("knowledge", "contextual-blurb.md").read_text(encoding="utf-8")
    assert "task_class: knowledge.context" in text.split("---")[1]


def test_the_prompts_folder_can_be_set_by_the_environment(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    folder = tmp_path / "prompts" / "knowledge"
    folder.mkdir(parents=True)
    (folder / "contextual-blurb.md").write_text("---\nid: x\n---\nHello {{chunk}}\n", encoding="utf-8")
    monkeypatch.setattr(get_settings(), "prompts_dir", tmp_path / "prompts")
    context.reset()
    assert context.prompts_dir() == tmp_path / "prompts"
    assert context.load_template() == "Hello {{chunk}}"
    context.reset()


# --- what Core's answers do ---------------------------------------------------------------------------


class Recorder:
    """The store, the batch and Core, replaced; and what the job did with them."""

    def __init__(self) -> None:
        self.stored: list[tuple[str, str | None, str]] = []
        self.requests: list[dict[str, Any]] = []
        self.answer: Any = None
        self.batches = 1
        self.remaining = 1000

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(json.loads(request.content))
        out = self.answer(len(self.requests)) if callable(self.answer) else self.answer
        if out is not None:
            return out  # type: ignore[no-any-return]
        reply = {"model": "ollama/qwen3:0.6b", "choices": [{"message": {"content": "A sentence about it."}}]}
        return httpx.Response(200, json=reply)


@pytest.fixture
def job(monkeypatch: pytest.MonkeyPatch) -> Iterator[Recorder]:
    rec = Recorder()
    passages = [Passage(f"c{i}", f"text {i}", ["Doc", f"Part {i}"]) for i in range(3)]

    def next_batch(limit: int) -> Batch | None:
        if rec.batches <= 0:
            return None
        return Batch("src_1", "Doc", 1, ("nb_1", "nb_2"), passages[:limit])

    monkeypatch.setattr(context, "next_batch", next_batch)
    monkeypatch.setattr(context, "remaining_today", lambda per_day: rec.remaining)
    monkeypatch.setattr(context, "_outline_for", lambda batch: "Doc\n- Part 0")
    monkeypatch.setattr(context, "_store", lambda pid, blurb, model: rec.stored.append((pid, blurb, model)))
    on = automations.DEFAULTS
    monkeypatch.setattr(automations, "current", lambda: on)
    context.reset()
    client = CoreSyncClient(
        "http://core.test/internal/v1",
        "tok",
        transport=httpx.MockTransport(rec.handler),
        sleep=lambda s: None,
    )
    core_client.set_sync_client(client)
    yield rec
    core_client.set_sync_client(None)
    context.reset()


def error(status: int, code: str, kind: str = "error", **headers: str) -> httpx.Response:
    return httpx.Response(
        status, json={"error": {"message": code, "type": kind, "code": code}}, headers=headers
    )


def test_a_batch_writes_each_line_with_the_model_core_used(job: Recorder) -> None:
    assert context.step() is True
    assert job.stored == [
        ("c0", "Doc › Part 0\nA sentence about it.", "ollama/qwen3:0.6b"),
        ("c1", "Doc › Part 1\nA sentence about it.", "ollama/qwen3:0.6b"),
        ("c2", "Doc › Part 2\nA sentence about it.", "ollama/qwen3:0.6b"),
    ]


def test_every_call_is_background_work_on_the_context_task_class_with_the_notebooks_it_belongs_to(
    job: Recorder,
) -> None:
    context.step()
    body = job.requests[0]
    assert body["model"] == "task:knowledge.context" and body["max_tokens"] == 200
    assert body["metadata"] == {
        "purpose": "knowledge",
        "priority": "background",
        "source_id": "src_1",
        "notebook_ids": "nb_1,nb_2",
    }
    prompt = body["messages"][0]["content"]
    assert 'document title="Doc"' in prompt and "- Part 0" in prompt and "text 0" in prompt
    assert "{{" not in prompt


def test_a_batch_is_never_more_than_eight_or_what_the_limit_allows(
    job: Recorder, monkeypatch: pytest.MonkeyPatch
) -> None:
    seen: list[int] = []
    monkeypatch.setattr(context, "next_batch", lambda limit: seen.append(limit))
    job.remaining = 1000
    context.step()
    job.remaining = 3
    context._set("waiting")
    context.step()
    assert seen == [8, 3]


def test_a_busy_computer_leaves_the_passages_alone_and_the_job_waits_as_long_as_core_said(
    job: Recorder,
) -> None:
    job.answer = error(429, "gateway.busy", **{"retry-after": "45"})
    before = time.monotonic()
    assert context.step() is False
    assert job.stored == [] and len(job.requests) == 1
    assert context._not_before >= before + 44
    # Waiting costs nothing: no second call until then.
    assert context.step() is False and len(job.requests) == 1
    state = context._state
    assert state == "waiting"


def test_no_model_is_quiet_and_the_job_looks_again_in_ten_minutes(job: Recorder) -> None:
    job.answer = error(503, "gateway.unavailable", "model_not_configured")
    before = time.monotonic()
    assert context.step() is False
    assert context._state == "no_model" and job.stored == []
    assert before + 590 <= context._not_before <= time.monotonic() + 601
    assert context.step() is False and len(job.requests) == 1


def test_a_refusal_from_core_is_treated_as_no_model_too(job: Recorder) -> None:
    job.answer = error(401, "auth.invalid")
    assert context.step() is False and context._state == "no_model" and job.stored == []


def test_a_core_that_cannot_be_reached_is_waiting_not_missing(job: Recorder) -> None:
    job.answer = error(502, "gateway.error")
    assert context.step() is False and context._state == "waiting" and job.stored == []
    assert 50 <= context._not_before - time.monotonic() <= 61


def test_a_reply_with_nothing_usable_skips_that_passage_only(job: Recorder) -> None:
    def answer(n: int) -> httpx.Response | None:
        if n == 2:
            return httpx.Response(200, json={"model": "m", "choices": [{"message": {"content": "  \n "}}]})
        return None

    job.answer = answer
    assert context.step() is True
    assert [(pid, blurb is None, model) for pid, blurb, model in job.stored] == [
        ("c0", False, "ollama/qwen3:0.6b"),
        ("c1", True, "skipped"),
        ("c2", False, "ollama/qwen3:0.6b"),
    ]


def test_a_model_that_names_no_model_is_recorded_under_the_task_class(job: Recorder) -> None:
    job.answer = httpx.Response(200, json={"choices": [{"message": {"content": "Something."}}]})
    context.step()
    assert {model for _, _, model in job.stored} == {"knowledge.context"}


def test_the_automation_off_stops_it(job: Recorder, monkeypatch: pytest.MonkeyPatch) -> None:
    off = automations.KnowledgeAutomations.model_validate(
        {**automations.DEFAULTS.model_dump(), "chunk_context": {"enabled": False, "per_day": 3000}}
    )
    monkeypatch.setattr(automations, "current", lambda: off)
    assert context.step() is False and context._state == "off"
    assert job.requests == [] and job.stored == []


def test_the_daily_limit_stops_it_until_tomorrow(job: Recorder) -> None:
    job.remaining = 0
    assert context.step() is False and context._state == "limit"
    assert job.requests == []


def test_nothing_left_is_done_and_it_looks_again_in_a_while(job: Recorder) -> None:
    job.batches = 0
    assert context.step() is False and context._state == "done"
    assert job.requests == []
    context.nudge()  # a new source finished: look now
    assert context._not_before == 0.0


def test_a_missing_prompt_is_no_model_not_a_crash(job: Recorder, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(
        context, "prompts_dir", lambda: (_ for _ in ()).throw(context.AncileError("x", "t", "h"))
    )
    assert context.step() is False and context._state == "no_model"
