"""Summaries of "name,amount" CSV text."""
import csv
import io

from ledger import money


def total_by_name(csv_text: str) -> dict[str, float]:
    totals: dict[str, float] = {}
    for row in csv.DictReader(io.StringIO(csv_text)):
        totals[row["name"]] = round(totals.get(row["name"], 0.0) + money.parse_amount(row["amount"]), 2)
    return totals
