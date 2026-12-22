"""Tests for omnifocus-core/scripts/export_installed_reference.py (stdlib unittest; also runs under pytest)."""

import importlib.util
import unittest
from pathlib import Path
from unittest import mock

PATH = Path(__file__).resolve().parent.parent / "skills/omnifocus-core/scripts/export_installed_reference.py"
spec = importlib.util.spec_from_file_location("export_installed_reference", PATH)
exp = importlib.util.module_from_spec(spec)
spec.loader.exec_module(exp)


def fake_run(stdout, code=0):
    return mock.Mock(returncode=code, stdout=stdout, stderr="")


class DeclarationsTest(unittest.TestCase):
    def dts(self, out):
        with mock.patch.object(exp.subprocess, "run", return_value=fake_run(out)):
            return exp.declarations_dts("// H")

    def test_generated_on_timestamp_does_not_change_output(self):
        a = self.dts("// TypeScript definitions\n// Generated on 2026-12-21 22:18:15 +0000\n\ndeclare class X {}\n")
        b = self.dts("// TypeScript definitions\n// Generated on 2026-12-22 08:00:00 +0000\n\ndeclare class X {}\n")
        self.assertEqual(a, b)
        self.assertNotIn("Generated on", a)
        self.assertIn("declare class X {}", a)

    def test_failure_raises_with_reason(self):
        with mock.patch.object(exp.subprocess, "run", return_value=fake_run('{"success":false}', 1)):
            with self.assertRaises(RuntimeError):
                exp.declarations_dts("// H")


if __name__ == "__main__":
    unittest.main()
