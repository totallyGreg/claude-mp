"""Tests for scripts/spawn-worker, with a stand-in rex (no real panes)."""

import json
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "spawn-worker"


class SpawnWorkerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.agents = self.root / "agents"
        self.cwd = self.root / "repo with space"
        self.cwd.mkdir()
        self.brief = self.root / "brief.md"
        self.brief.write_text("Do the thing.\n")
        self.log = self.root / "rex.log"
        fake = self.root / "rex"
        fake.write_text(
            "#!/bin/sh\n"
            'echo "$@" >> "{log}"\n'
            'if [ "$1" = run ]; then echo \'{{"block_ids":["block:abc-123"]}}\'; fi\n'.format(log=self.log))
        fake.chmod(fake.stat().st_mode | stat.S_IEXEC)
        self.env = dict(os.environ, SPAWN_WORKER_REX=str(fake), REX_BLOCK="block:lead-1",
                        HOME=str(self.root))

    def tearDown(self):
        self.tmp.cleanup()

    def run_sw(self, *args):
        r = subprocess.run([str(SCRIPT), *args], capture_output=True, text=True, env=self.env)
        return r.returncode, json.loads(r.stdout)

    def spawn(self, *extra):
        return self.run_sw("spawn", "w1", "--cwd", str(self.cwd), "--brief", str(self.brief),
                           "--agents-dir", str(self.agents), *extra)

    def test_dry_run_prepares_folder_and_builds_split_command(self):
        d = self.agents / "w1"
        d.mkdir(parents=True)
        (d / "report.txt").write_text("status: done\n")
        code, out = self.spawn("--dry-run")
        self.assertEqual(code, 0)
        self.assertEqual((d / "brief.md").read_text(), "Do the thing.\n")
        self.assertTrue((d / "inbox.md").exists())
        self.assertFalse((d / "report.txt").exists(), "an old report would end the watch at once")
        argv = out["argv"]
        for flag in ["--split", "right", "--focus=false", "--label", "w1", "-b", "block:lead-1"]:
            self.assertIn(flag, argv)
        self.assertEqual(argv[-3:-1], ["zsh", "-lic"])
        self.assertIn("claude --model sonnet", argv[-1])
        self.assertRegex(argv[-1], r"--session-id [0-9a-f-]{36} ")
        self.assertIn("'%s'" % self.cwd, argv[-1], "a path with a space is quoted")
        self.assertIn(str(d / "report.txt"), out["watch"])
        self.assertFalse(self.log.exists(), "dry run calls no rex")

    def test_spawn_records_block_and_close_exits_it(self):
        code, out = self.spawn("--model", "opus")
        self.assertEqual((code, out["block"]), (0, "block:abc-123"))
        meta = json.loads((self.agents / "w1" / "meta.json").read_text())
        self.assertEqual(meta["model"], "opus")
        proj = self.root / ".claude" / "projects"
        code, out = self.run_sw("close", "w1", "--agents-dir", str(self.agents))
        self.assertEqual(code, 0)
        self.assertTrue(out["closed"])
        self.assertIsNone(out["session"], "no transcript under the fake HOME")
        lines = self.log.read_text().splitlines()
        self.assertIn("send -b block:abc-123 /exit", lines)
        self.assertIn("send-key -b block:abc-123 enter", lines)
        self.assertFalse(proj.exists())

    def test_missing_brief_and_unknown_worker_fail(self):
        code, out = self.run_sw("spawn", "w2", "--cwd", str(self.cwd), "--brief", "/nope",
                                "--agents-dir", str(self.agents))
        self.assertEqual(code, 1)
        self.assertIn("No such brief", out["error"])
        code, out = self.run_sw("close", "ghost", "--agents-dir", str(self.agents))
        self.assertEqual(code, 1)

    def test_no_rex_block_refuses_real_spawn(self):
        del self.env["REX_BLOCK"]
        code, out = self.spawn()
        self.assertEqual(code, 1)
        self.assertIn("REX_BLOCK", out["error"])


    def test_close_reads_its_own_transcript_when_two_share_a_worktree(self):
        self.spawn()
        self.run_sw("spawn", "w2", "--cwd", str(self.cwd), "--brief", str(self.brief),
                    "--agents-dir", str(self.agents))
        metas = {n: json.loads((self.agents / n / "meta.json").read_text()) for n in ("w1", "w2")}
        self.assertNotEqual(metas["w1"]["session"], metas["w2"]["session"])
        import re
        proj = self.root / ".claude" / "projects" / re.sub(r"[^A-Za-z0-9]", "-", str(self.cwd))
        proj.mkdir(parents=True)
        for n in ("w2", "w1"):  # w1 written last: the newest file
            (proj / (metas[n]["session"] + ".jsonl")).write_text("")
        code, out = self.run_sw("close", "w2", "--agents-dir", str(self.agents))
        self.assertEqual(code, 0)
        self.assertTrue(out["session"].endswith(metas["w2"]["session"] + ".jsonl"))


class SlugTest(unittest.TestCase):
    def test_slug_matches_claude_project_folders(self):
        import importlib.machinery, importlib.util
        loader = importlib.machinery.SourceFileLoader("spawn_worker", str(SCRIPT))
        spec = importlib.util.spec_from_loader("spawn_worker", loader)
        assert spec is not None
        sw = importlib.util.module_from_spec(spec)
        loader.exec_module(sw)
        self.assertEqual(sw.slug("/Users/totally/Documents/Projects/claude-mp-attache-13.12.0"),
                         "-Users-totally-Documents-Projects-claude-mp-attache-13-12-0")


if __name__ == "__main__":
    unittest.main()
