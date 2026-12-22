"""Tests for scripts/transcript-errors (stdlib unittest; also runs under pytest)."""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
PATH = HERE.parent / "scripts" / "transcript-errors"
loader = importlib.machinery.SourceFileLoader("transcript_errors", str(PATH))
spec = importlib.util.spec_from_loader("transcript_errors", loader)
te = importlib.util.module_from_spec(spec)
loader.exec_module(te)

MIXED = str(HERE / "fixtures" / "transcript-errors-mixed.jsonl")
CLEAN = str(HERE / "fixtures" / "transcript-errors-clean.jsonl")


class ReportTests(unittest.TestCase):
    def setUp(self):
        self.rep = te.report(MIXED)
        self.by_kind = {k["kind"]: k for k in self.rep["kinds"]}

    def test_counts_every_kind(self):
        self.assertEqual(self.rep["total"], 6)
        self.assertEqual({k: v["count"] for k, v in self.by_kind.items()},
                         {"no_such_tool": 1, "hook_block": 1, "permission_denied": 1,
                          "nonzero_exit": 2, "tool_error": 1})

    def test_kinds_come_in_a_fixed_order(self):
        self.assertEqual([k["kind"] for k in self.rep["kinds"]], te.ORDER)

    def test_example_and_tool_name(self):
        nst = self.by_kind["no_such_tool"]
        self.assertIn("call Bash instead", nst["example"])
        self.assertEqual(nst["tool"], "bash")
        self.assertEqual(self.by_kind["nonzero_exit"]["tool"], "Bash")

    def test_list_content_blocks_are_read(self):
        self.assertEqual(self.by_kind["nonzero_exit"]["count"], 2)

    def test_denial_kind_marks_permission_denied(self):
        self.assertIn("rejected", self.by_kind["permission_denied"]["example"])

    def test_successful_results_and_junk_lines_are_ignored(self):
        self.assertEqual(te.report(CLEAN)["total"], 0)

    def test_example_is_cut(self):
        long = json.dumps({"message": {"content": [
            {"type": "tool_result", "is_error": True, "content": "x" * 900}]}})
        self.assertEqual(len(te.scan([long])["tool_error"]["example"]), te.EXAMPLE_CHARS)


class CliTests(unittest.TestCase):
    def run_main(self, *argv):
        buf = io.StringIO()
        with contextlib.redirect_stdout(buf):
            code = te.main(list(argv))
        return code, buf.getvalue()

    def test_json_output(self):
        code, out = self.run_main(MIXED)
        self.assertEqual(code, 0)
        data = json.loads(out)
        self.assertTrue(data["success"])
        self.assertEqual(data["total"], 6)

    def test_text_output(self):
        code, out = self.run_main(MIXED, "--format", "text")
        self.assertEqual(code, 0)
        self.assertIn("6 tool errors", out)
        self.assertIn("no_such_tool x1 [bash]", out)

    def test_clean_text(self):
        self.assertEqual(self.run_main(CLEAN, "--format", "text")[1].strip(), "no tool errors")

    def test_missing_transcript_fails(self):
        code, out = self.run_main("does-not-exist-session")
        self.assertEqual(code, 1)
        self.assertFalse(json.loads(out)["success"])


if __name__ == "__main__":
    unittest.main()
