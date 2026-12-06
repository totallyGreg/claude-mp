"""Parsing of money strings such as "$1,234.50"."""


def parse_amount(text: str) -> float:
    """Return the value of a money string: "$12.50", "12.50", "1,234.56", "-4"."""
    cleaned = text.strip().replace("$", "").replace(",", "")
    if not cleaned:
        raise ValueError(f"empty amount: {text!r}")
    return float(cleaned)
