"""The totals report."""

from collections import defaultdict

from .load import load_file
from .money import fmt


def _collect(path: str) -> dict[str, int]:
    totals: dict[str, int] = defaultdict(int)
    for row in load_file(path):
        totals[row.who] += row.cents
    return dict(totals)


def build_report(path: str) -> dict[str, str]:
    return {who: fmt(cents) for who, cents in sorted(_collect(path).items())}
