"""Tests for scripts/trk (stdlib unittest; also runs under pytest)."""

import contextlib
import importlib.machinery
import importlib.util
import io
import json
import unittest
from pathlib import Path
from unittest import mock

TRK_PATH = Path(__file__).resolve().parent.parent / "scripts" / "trk"
loader = importlib.machinery.SourceFileLoader("trk", str(TRK_PATH))
spec = importlib.util.spec_from_loader("trk", loader)
trk = importlib.util.module_from_spec(spec)
loader.exec_module(trk)

RAW = {
    "number": 113, "title": "Add tracker adapter", "state": "OPEN",
    "url": "https://github.com/o/r/issues/113",
    "assignees": [{"login": "me"}], "labels": [{"name": "bug"}],
    "updatedAt": "2026-12-01T00:00:00Z",
}


def call(*argv):
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = trk.main(list(argv))
    return code, json.loads(buf.getvalue())


class RefParsing(unittest.TestCase):
    def test_container(self):
        self.assertEqual(trk.parse_ref("github:o/r"), ("github", "o/r", None))

    def test_item(self):
        self.assertEqual(trk.parse_ref("github:o/r#12"), ("github", "o/r", 12))

    def test_issue_url(self):
        self.assertEqual(trk.parse_ref("https://github.com/o/r/issues/7"), ("github", "o/r", 7))

    def test_pr_url(self):
        self.assertEqual(trk.parse_ref("https://github.com/o/r/pull/8"), ("github", "o/r", 8))

    def test_bad(self):
        with self.assertRaises(trk.TrkError):
            trk.parse_ref("nonsense")


class Normalize(unittest.TestCase):
    def test_open(self):
        item = trk.GitHub.normalize(RAW, "o/r")
        self.assertEqual(item, {
            "tracker": "github", "ref": "github:o/r#113", "id": "113",
            "title": "Add tracker adapter", "state": "open",
            "url": "https://github.com/o/r/issues/113", "assignees": ["me"],
            "labels": ["bug"], "updated": "2026-12-01T00:00:00Z", "container": "github:o/r",
        })

    def test_merged_is_closed(self):
        self.assertEqual(trk.GitHub.normalize({**RAW, "state": "MERGED"}, "o/r")["state"], "closed")

    def test_list_uses_gh(self):
        with mock.patch.object(trk, "run", return_value=json.dumps([RAW])) as r:
            code, out = call("list", "github:o/r", "--mine", "--label", "bug", "--limit", "3")
        self.assertEqual(code, 0)
        self.assertEqual(out["items"][0]["id"], "113")
        cmd = r.call_args[0][0]
        self.assertEqual(cmd[:3], ["gh", "issue", "list"])
        self.assertIn("@me", cmd)

    def test_status_pr_fallback(self):
        def fake(cmd):
            if cmd[1] == "issue":
                raise trk.TrkError("not an issue")
            return json.dumps(RAW)
        with mock.patch.object(trk, "run", side_effect=fake):
            code, out = call("status", "github:o/r#113")
        self.assertEqual(out["item"]["type"], "pr")

    def test_link(self):
        with mock.patch.object(trk, "run", return_value=json.dumps(RAW)):
            code, out = call("link", "https://github.com/o/r/issues/113")
        self.assertEqual(out["item"]["markdown"], "[Add tracker adapter](https://github.com/o/r/issues/113)")
        self.assertTrue(out["item"]["noteLine"].startswith("Issue: ["))


class Stubs(unittest.TestCase):
    def test_stub_errors(self):
        for name in ("gitlab", "asana"):
            code, out = call("list", f"{name}:x/y")
            self.assertEqual(code, 1)
            self.assertEqual(out, {"success": False, "error": f"{name} adapter not implemented yet"})

    def test_unknown_tracker(self):
        code, out = call("status", "jira:x#1")
        self.assertEqual(code, 1)
        self.assertFalse(out["success"])


class DryRun(unittest.TestCase):
    def test_capture(self):
        with mock.patch.object(trk, "run") as r:
            code, out = call("capture", "github:o/r", "--title", "T", "--body", "B", "--label", "a", "--label", "b", "--dry-run")
        r.assert_not_called()
        self.assertEqual(out["command"], ["gh", "issue", "create", "-R", "o/r", "--title", "T",
                                          "--body", "B", "--label", "a", "--label", "b"])
        self.assertTrue(out["dryRun"])

    def test_complete(self):
        with mock.patch.object(trk, "run") as r:
            code, out = call("complete", "github:o/r#5", "--comment", "done", "--reason", "not_planned", "--dry-run")
        r.assert_not_called()
        self.assertEqual(out["command"], ["gh", "issue", "close", "5", "-R", "o/r",
                                          "--reason", "not planned", "--comment", "done"])


if __name__ == "__main__":
    unittest.main()
