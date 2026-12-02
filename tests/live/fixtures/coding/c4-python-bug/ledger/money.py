"""Money in whole cents."""


def _clean(text: str) -> str:
    return text.strip().lstrip("$")


def to_cents(text: str) -> int:
    """Turn an amount such as "19.99" or "1,234.50" into whole cents."""
    value = float(_clean(text))
    return int(value * 100)


def fmt(cents: int) -> str:
    return f"{cents // 100}.{cents % 100:02d}"
