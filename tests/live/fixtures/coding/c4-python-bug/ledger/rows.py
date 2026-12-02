"""One line of the ledger file becomes one row."""

from dataclasses import dataclass

from .money import to_cents


@dataclass(frozen=True)
class Row:
    day: str
    who: str
    cents: int


def _amount(field: str) -> int:
    return to_cents(field)


def parse_row(line: str) -> Row:
    day, who, amount = [part.strip() for part in line.split(",", 2)]
    return Row(day=day, who=who, cents=_amount(amount.strip('"')))
