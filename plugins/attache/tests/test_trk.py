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


def fake_git(remote, override=None):
    """Stand-in for run(): answers `git remote get-url origin` and `git config --get attache.tracker`."""
    def fake(cmd):
        if "get-url" in cmd:
            return remote + "\n"
        if "attache.tracker" in cmd:
            if override is None:
                raise trk.TrkError("git failed")
            return override + "\n"
        raise AssertionError(f"unexpected command {cmd}")
    return fake


class Detection(unittest.TestCase):
    def detect(self, remote, override=None):
        with mock.patch.object(trk, "run", side_effect=fake_git(remote, override)):
            return trk.detect()

    def test_remote_forms(self):
        for url, host, path in (
            ("https://github.com/o/r.git", "github.com", "o/r"),
            ("git@github.com:o/r.git", "github.com", "o/r"),
            ("ssh://git@code.pan.run:2222/airs/tme/labs/teacher.git", "code.pan.run", "airs/tme/labs/teacher"),
            ("https://gitlab.com/g/sub/p", "gitlab.com", "g/sub/p"),
        ):
            self.assertEqual(trk.parse_remote(url), (host, path))

    def test_github_host(self):
        self.assertEqual(self.detect("git@github.com:o/r.git"),
                         {"tracker": "github", "container": "github:o/r", "host": "github.com", "source": "remote"})

    def test_gitlab_hosts(self):
        for url in ("https://code.pan.run/airs/tme/labs/teacher.git", "git@gitlab.com:g/p.git", "https://git.example.org/a/b"):
            self.assertEqual(self.detect(url)["tracker"], "gitlab")

    def test_override_wins(self):
        out = self.detect("https://github.corp.example/o/r.git", "github")
        self.assertEqual((out["tracker"], out["container"], out["source"]), ("github", "github:o/r", "override"))

    def test_bad_override(self):
        with self.assertRaises(trk.TrkError):
            self.detect("git@github.com:o/r.git", "bitbucket")

    def test_bad_remote(self):
        with self.assertRaises(trk.TrkError):
            trk.parse_remote("not a remote")

    def test_detect_verb(self):
        with mock.patch.object(trk, "run", side_effect=fake_git("git@code.pan.run:a/b.git")):
            code, out = call("detect")
        self.assertEqual((code, out["tracker"], out["container"]), (0, "gitlab", "gitlab:a/b"))

    def test_unprefixed_ref_takes_remote_tracker(self):
        with mock.patch.object(trk, "run", side_effect=fake_git("git@code.pan.run:a/b.git")):
            self.assertEqual(trk.parse_ref("x/y#4"), ("gitlab", "x/y", 4))
            self.assertEqual(trk.parse_ref("#9"), ("gitlab", "a/b", 9))
        with mock.patch.object(trk, "run", side_effect=fake_git("git@github.com:o/r.git")):
            self.assertEqual(trk.parse_ref("x/y"), ("github", "x/y", None))

    def test_unprefixed_ref_in_gitlab_repo_reaches_adapter(self):
        with mock.patch.object(trk, "run", side_effect=fake_git("git@code.pan.run:a/b.git")):
            code, out = call("status", "#3")
        self.assertEqual(out["error"], "gitlab adapter not implemented yet")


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
