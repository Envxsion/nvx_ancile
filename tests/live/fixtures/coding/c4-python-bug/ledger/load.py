"""Read a ledger file."""

from pathlib import Path

from .rows import Row, parse_row


def _parse_all(lines: list[str]) -> list[Row]:
    return [parse_row(line) for line in lines if line.strip() and not line.startswith("#")]


def load_file(path: str) -> list[Row]:
    return _parse_all(Path(path).read_text(encoding="utf-8").splitlines())
