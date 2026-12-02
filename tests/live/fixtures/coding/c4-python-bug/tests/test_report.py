from pathlib import Path

from ledger.money import fmt, to_cents
from ledger.report import build_report

DATA = Path(__file__).resolve().parent.parent / "data" / "sample.csv"


def test_plain_amounts_are_exact():
    assert to_cents("19.99") == 1999
    assert to_cents("0.10") == 10


def test_a_dollar_sign_is_ignored():
    assert to_cents("$7.05") == 705


def test_thousands_separators_are_read():
    assert to_cents("1,234.50") == 123450


def test_fmt_pads_the_cents():
    assert fmt(705) == "7.05"


def test_the_report_totals_each_person():
    assert build_report(str(DATA)) == {"acct-a": "20.09", "acct-b": "1241.55"}
