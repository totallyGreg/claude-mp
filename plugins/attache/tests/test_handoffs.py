"""Tests for scripts/handoffs against a captured perspective fixture (no live ofo)."""

import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCRIPT = ROOT / "scripts" / "handoffs"
FIXTURE = ROOT / "tests" / "fixtures" / "handoffs" / "perspective.json"


def run(*args, ofo_body=None, path=None):
    """Run the helper with HANDOFFS_OFO pointing at a stub that prints the fixture."""
    with tempfile.TemporaryDirectory() as d:
        stub = Path(d, "ofo")
        stub.write_text(ofo_body or f"#!/bin/sh\ncat '{FIXTURE}'\n")
        stub.chmod(stub.stat().st_mode | stat.S_IEXEC)
        env = {**os.environ, "HANDOFFS_OFO": str(stub)}
        if path is not None:
            env["PATH"] = path
        return subprocess.run(["/bin/bash", str(SCRIPT), *args], capture_output=True, text=True, env=env)


class HandoffsTests(unittest.TestCase):
    def test_lists_handoffs_in_order_with_count(self):
        r = run()
        self.assertEqual(r.returncode, 0, r.stderr)
        out = json.loads(r.stdout)
        self.assertEqual(out["n"], 2)
        self.assertFalse(out["truncated"])
        self.assertEqual([h["id"] for h in out["handoffs"]], ["h1", "h2"])
        self.assertEqual([h["flagged"] for h in out["handoffs"]], [True, False])
        self.assertEqual(out["handoffs"][0]["project"], "Attache: Handoffs")

    def test_one_line_names_cut_to_60(self):
        r = run()
        self.assertEqual(len(r.stdout.strip().splitlines()), 1)
        self.assertLessEqual(len(json.loads(r.stdout)["handoffs"][0]["name"]), 60)
        self.assertLess(len(r.stdout), 600)

    def test_prefix_only_at_start(self):
        ids = [h["id"] for h in json.loads(run().stdout)["handoffs"]]
        self.assertNotIn("t4", ids)

    def test_truncated_is_passed_through(self):
        body = "#!/bin/sh\necho '{\"truncated\": true, \"items\": []}'\n"
        out = json.loads(run(ofo_body=body).stdout)
        self.assertTrue(out["truncated"])
        self.assertEqual(out["n"], 0)

    def test_next_returns_first_item_of_the_project(self):
        out = json.loads(run("next", "Repaint the porch").stdout)
        self.assertEqual(out["next"]["id"], "h2")
        out = json.loads(run("next", "Plan the spring garden").stdout)
        self.assertEqual(out["next"]["id"], "t1")

    def test_next_with_no_item_is_null(self):
        self.assertIsNone(json.loads(run("next", "No such project").stdout)["next"])

    def test_next_needs_a_project(self):
        self.assertEqual(run("next").returncode, 2)

    def test_missing_jq_stops_without_fallback(self):
        r = run(path="/nonexistent")
        self.assertEqual(r.returncode, 3)
        self.assertIn("jq", r.stderr)
        self.assertEqual(r.stdout, "")

    def test_ofo_failure_is_reported(self):
        r = run(ofo_body="#!/bin/sh\nexit 7\n")
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("ofo perspective show failed", r.stderr)

    def test_bad_json_is_reported(self):
        r = run(ofo_body="#!/bin/sh\necho oops\n")
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(r.stdout, "")


if __name__ == "__main__":
    unittest.main()
