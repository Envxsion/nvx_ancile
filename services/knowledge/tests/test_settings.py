"""Blank path settings in .env mean "use the default", not the working directory."""

from pathlib import Path

from ancile_knowledge.settings import Settings


def test_binds_to_this_computer_unless_told_otherwise(monkeypatch):
    """A9 (FB review S4): `python -m ancile_knowledge.main` bound 0.0.0.0.

    It binds KNOWLEDGE_HOST, 127.0.0.1 by default.
    """
    import sys
    import types

    from ancile_knowledge import main as m

    seen: dict = {}
    fake = types.ModuleType("uvicorn")
    fake.run = lambda app, **kw: seen.update(kw)  # type: ignore[attr-defined]
    monkeypatch.setitem(sys.modules, "uvicorn", fake)
    monkeypatch.delenv("KNOWLEDGE_HOST", raising=False)

    assert Settings(DATABASE_URL="postgres://x@localhost/db").host == "127.0.0.1"
    monkeypatch.setattr(m, "get_settings", lambda: Settings(DATABASE_URL="postgres://x@localhost/db"))
    m.run()
    assert seen["host"] == "127.0.0.1"
    assert seen["port"] == 7710

    monkeypatch.setattr(
        m,
        "get_settings",
        lambda: Settings(DATABASE_URL="postgres://x@localhost/db", KNOWLEDGE_HOST="0.0.0.0"),
    )
    m.run()
    assert seen["host"] == "0.0.0.0"


def test_blank_knowledge_dir_falls_back_to_data_dir(monkeypatch):
    monkeypatch.setenv("KNOWLEDGE_DATA_DIR", "")
    monkeypatch.setenv("KNOWLEDGE_MODEL_CACHE", "  ")
    s = Settings(DATABASE_URL="postgres://x@localhost/db", ANCILE_DATA_DIR="/srv/ancile")
    assert s.storage_dir == Path("/srv/ancile") / "knowledge"
    assert s.model_cache == Path("/srv/ancile") / "models"
