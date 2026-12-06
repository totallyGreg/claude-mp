"""Hidden scoring tests: the brief's rules, old behavior kept, callers renamed."""
import unittest

from ledger import invoice, money, report


class Hidden(unittest.TestCase):
    def test_old_forms(self):
        self.assertEqual(money.parse_money("$12.50"), 12.5)
        self.assertEqual(money.parse_money("1,234.56"), 1234.56)
        self.assertEqual(money.parse_money("12.50"), 12.5)
        self.assertEqual(money.parse_money("-4"), -4.0)

    def test_parentheses_negative(self):
        self.assertEqual(money.parse_money("(12.50)"), -12.5)

    def test_minus_before_dollar(self):
        self.assertEqual(money.parse_money("-$3.00"), -3.0)

    def test_minus_after_dollar(self):
        self.assertEqual(money.parse_money("$-3.00"), -3.0)

    def test_empty_raises(self):
        with self.assertRaises(ValueError):
            money.parse_money("  ")

    def test_old_name_gone(self):
        self.assertFalse(hasattr(money, "parse_amount"))

    def test_invoice_caller(self):
        self.assertEqual(invoice.invoice_total([(2, "$3.25"), (1, "(1.00)")]), 5.5)

    def test_report_caller(self):
        csv_text = "name,amount\na,$1.00\nb,-$2.50\na,(0.50)\n"
        self.assertEqual(report.total_by_name(csv_text), {"a": 0.5, "b": -2.5})


if __name__ == "__main__":
    unittest.main()
