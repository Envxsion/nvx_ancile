"""Command line: python -m ledger.cli data/sample.csv"""

import sys

from .report import build_report


def main(argv: list[str]) -> int:
    for who, total in build_report(argv[1]).items():
        print(f"{who}: {total}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
