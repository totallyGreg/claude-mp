import unittest

from ledger.money import parse_amount


class ParseAmountTest(unittest.TestCase):
    def test_dollars(self):
        self.assertEqual(parse_amount("$12.50"), 12.5)

    def test_plain_and_commas(self):
        self.assertEqual(parse_amount("1,234.56"), 1234.56)

    def test_empty_raises(self):
        with self.assertRaises(ValueError):
            parse_amount("  ")


if __name__ == "__main__":
    unittest.main()
