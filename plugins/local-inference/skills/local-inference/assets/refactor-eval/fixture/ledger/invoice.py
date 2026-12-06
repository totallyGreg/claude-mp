"""Invoice totals."""
from ledger.money import parse_amount


def line_total(quantity: int, unit_price: str) -> float:
    return round(quantity * parse_amount(unit_price), 2)


def invoice_total(lines: list[tuple[int, str]]) -> float:
    return round(sum(line_total(q, p) for q, p in lines), 2)
