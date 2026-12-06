import unittest

from ledger.invoice import invoice_total


class InvoiceTest(unittest.TestCase):
    def test_total(self):
        self.assertEqual(invoice_total([(2, "$3.25"), (1, "10")]), 16.5)


if __name__ == "__main__":
    unittest.main()
