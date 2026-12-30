"""Tests for scripts/spawn-worker, with a stand-in rex (no real panes)."""

import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "spawn-worker"
sys.path.insert(0, str(SCRIPT.parent))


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
        brief = (d / "brief.md").read_text()
        self.assertTrue(brief.endswith("\n\nDo the thing.\n"))
        for path in ("report.txt", "inbox.md"):
            self.assertIn(str(d / path), brief)
        self.assertIn("spawn-worker signal blocked", brief)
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

    def test_brief_copy_names_the_real_folder_and_the_source_is_unchanged(self):
        text = "Report to {{AGENT_DIR}}/report.txt; reread {{AGENT_DIR}}/inbox.md.\n"
        self.brief.write_text(text)
        code, out = self.run_sw("spawn", "w1", "--cwd", str(self.cwd), "--brief", str(self.brief),
                                "--agents-dir", os.path.relpath(self.agents), "--dry-run")
        self.assertEqual(code, 0)
        d = os.path.abspath(os.path.relpath(self.agents) + "/w1")
        self.assertEqual(out["report"], d + "/report.txt")
        self.assertTrue(Path(d, "brief.md").read_text().endswith(
            "\n\nReport to %s/report.txt; reread %s/inbox.md.\n" % (d, d)))
        self.assertEqual(self.brief.read_text(), text)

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

    def trust(self, *folders):
        (self.root / ".claude.json").write_text(json.dumps(
            {"projects": {str(f): {"hasTrustDialogAccepted": True} for f in folders}}))

    def test_an_untrusted_folder_is_reported_and_trust_is_inherited(self):
        self.trust(self.root / "elsewhere")
        code, out = self.spawn("--dry-run")
        self.assertEqual((code, out["trusted"]), (0, False))
        self.assertIn(str(self.cwd), out["warning"])
        self.trust(self.root)
        self.assertTrue(self.spawn("--dry-run")[1]["trusted"], "from a parent folder")
        repo = self.root / "repo"
        for args in (["init", "-q", str(repo)],
                     ["-C", str(repo), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q",
                      "--allow-empty", "-m", "x"],
                     ["-C", str(repo), "worktree", "add", "-q", str(self.root / "tree")]):
            subprocess.run(["git", *args], check=True, capture_output=True,
                           env=dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull))
        self.trust(repo)
        self.cwd = self.root / "tree"
        out = self.spawn("--dry-run")[1]
        self.assertTrue(out["trusted"], "a worktree, from its main repository")
        self.assertNotIn("trust", out["warning"])

    def test_spawn_warns_until_a_watcher_runs(self):
        self.trust(self.root)
        out = self.spawn("--dry-run")[1]
        self.assertFalse(out["watching"])
        self.assertIn("agent-watch", out["warning"])
        self.assertIn(str(self.agents), out["monitor"])
        env = dict(self.env, REX_BLOCK="")
        cmd = out["monitor"].replace("--omnifocus", "--no-notify")
        p = subprocess.Popen(cmd, shell=True, env=env, stdout=subprocess.PIPE, text=True)
        try:
            assert p.stdout is not None
            p.stdout.readline()  # its first line: it is watching
            out = self.spawn("--dry-run")[1]
            self.assertTrue(out["watching"])
            self.assertNotIn("warning", out)
            second = subprocess.run(cmd, shell=True, env=env, capture_output=True, text=True, timeout=10)
            self.assertEqual((second.returncode, second.stdout), (1, ""))
        finally:
            p.terminate()
            p.communicate(timeout=10)
        self.assertFalse(self.spawn("--dry-run")[1]["watching"], "the lock ends with the watcher")

    def test_a_worker_signals_through_its_folder_and_close_marks_it(self):
        self.spawn()
        d = self.agents / "w1"
        self.assertIn("ATTACHE_AGENT_DIR=" + str(d), self.log.read_text())
        del self.env["REX_BLOCK"]
        self.env["ATTACHE_AGENT_DIR"] = str(d)
        code, out = self.run_sw("signal", "error", "gate red:\nlint")
        self.assertEqual((code, out["file"], out["rex"]), (0, True, False))
        line = json.loads((d / "signals.jsonl").read_text())
        self.assertEqual((line["kind"], line["detail"]), ("error", "gate red: lint"))
        del self.env["ATTACHE_AGENT_DIR"]
        self.assertEqual(self.run_sw("signal", "note", "x")[0], 1)
        self.run_sw("close", "w1", "--agents-dir", str(self.agents))
        self.assertTrue(json.loads((d / "meta.json").read_text())["closed"])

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


class SendTest(unittest.TestCase):
    """spawn-worker send: the stand-in rex shows what was typed, unless DEAF makes it show nothing."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.log = self.root / "rex.log"
        self.screen = self.root / "screen"
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        for name, body in {
            "rex": 'echo "$@" >> "{log}"\n'
                   'case "$1" in\n'
                   '  block) for last; do :; done; test "$last" != ghost ;;\n'
                   '  send) for last; do :; done; echo "$last" >> "{screen}" ;;\n'
                   '  capture) test -n "$DEAF" || fold -w 7 "{screen}" ;;\n'
                   'esac\n',
            "pbcopy": 'cat > "{clip}"\n',
        }.items():
            f = bin_dir / name
            f.write_text("#!/bin/sh\n" + body.format(
                log=self.log, screen=self.screen, clip=self.root / "clip"))
            f.chmod(0o755)
        self.env = dict(os.environ, SPAWN_WORKER_REX=str(bin_dir / "rex"), SPAWN_WORKER_WAIT="0",
                        XDG_CACHE_HOME=str(self.root / "cache"), PATH="%s:/usr/bin:/bin" % bin_dir,
                        ATTACHE_AGENTS_DIR=str(self.root / "agents"))
        self.env.pop("DEAF", None)

    def tearDown(self):
        self.tmp.cleanup()

    def send(self, *args, payload="# Goal\nsecret payload\n"):
        r = subprocess.run([sys.executable, str(SCRIPT), "send", *args], input=payload,
                           capture_output=True, text=True, env=self.env)
        return r.returncode, json.loads(r.stdout)

    def calls(self, verb):
        if not self.log.exists():
            return []
        return [l for l in self.log.read_text().splitlines() if l.split()[0] == verb]

    def mode(self, path):
        return stat.S_IMODE(os.stat(path).st_mode)

    def test_block_gets_a_private_file_and_one_pointer_then_enter(self):
        code, out = self.send("builder:x", "--from", "attache")
        self.assertEqual((code, out["attempts"]), (0, 1))
        self.assertEqual(Path(out["file"]).read_text(), "# Goal\nsecret payload\n")
        self.assertEqual(self.mode(out["file"]), 0o600)
        self.assertEqual(Path(out["file"]).parent, self.root / "cache" / "attache" / "handoffs")
        self.assertEqual(len(self.calls("send")), 1)
        self.assertIn(out["file"], self.calls("send")[0])
        self.assertEqual(self.calls("send-key"), ["send-key -b builder:x enter"])
        self.assertNotIn("secret payload", self.log.read_text())

    def test_full_block_id_reaches_another_session(self):
        block = "block:01a2aa4e-f48f-7ed4-8e88-e480204bb5e1"
        code, _ = self.send(block)
        self.assertEqual(code, 0)
        self.assertEqual(self.calls("send-key"), ["send-key -s %s -b %s enter" % (block, block)])
        self.assertIn("block inspect -s %s %s" % (block, block), self.calls("block"))

    def test_worker_name_appends_to_its_inbox(self):
        d = self.root / "agents" / "w1"
        d.mkdir(parents=True)
        (d / "meta.json").write_text('{"block": "block:abc-123"}')
        (d / "inbox.md").write_text("earlier\n")
        code, out = self.send("w1")
        self.assertEqual((code, out["block"]), (0, "block:abc-123"))
        inbox = (d / "inbox.md").read_text()
        self.assertTrue(inbox.startswith("earlier\n"))
        self.assertIn("secret payload", inbox)
        self.assertIn(str(d / "inbox.md"), self.calls("send")[0])

    def test_pointer_is_a_plain_instruction_that_asks_no_reply(self):
        d = self.root / "agents" / "w1"
        d.mkdir(parents=True)
        (d / "meta.json").write_text('{"block": "block:abc-123"}')
        for target in ("w1", "builder:x"):
            self.assertEqual(self.send(target)[0], 0)
        lines = self.calls("send")
        self.assertEqual(len(lines), 2)
        for line in lines:
            self.assertNotIn("acknowledge", line.lower())
            self.assertIn("now and carry it out", line)
            self.assertIn("handoff-", line)

    def test_unseen_pointer_is_resent_once_then_reported(self):
        self.env["DEAF"] = "1"
        code, out = self.send("builder:x")
        self.assertEqual(code, 1)
        self.assertEqual(len(self.calls("send")), 2)
        self.assertIn("payload is in", out["error"])

    def test_unknown_block_sends_nothing(self):
        code, _ = self.send("ghost")
        self.assertEqual(code, 1)
        self.assertEqual(self.calls("send"), [])

    def test_clipboard_and_file(self):
        code, out = self.send("--clipboard")
        self.assertEqual((code, out["clipboard"]), (0, "pbcopy"))
        self.assertEqual((self.root / "clip").read_text(), "# Goal\nsecret payload\n")
        target = self.root / "a handoff.md"
        target.write_text("old and much longer content than the new payload\n" * 3)
        target.chmod(0o644)
        code, _ = self.send("--file", str(target))
        self.assertEqual(code, 0)
        self.assertEqual(target.read_text(), "# Goal\nsecret payload\n")
        self.assertEqual(self.mode(target), 0o600)

    def test_needs_one_destination_and_a_payload(self):
        self.assertEqual(self.send()[0], 1)
        self.assertEqual(self.send("x", "--clipboard")[0], 1)
        self.assertEqual(self.send("--clipboard", payload=" \n")[0], 1)


class DefaultFolderTest(unittest.TestCase):
    """Without --agents-dir: a folder under HOME, named for the repo, found again by send and close."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name).resolve()
        self.repo = self.root / "myrepo"
        self.tree = self.root / "myrepo-feature"
        git = ["git", "-c", "user.name=t", "-c", "user.email=t@t", "-C"]
        self.repo.mkdir()
        for args in (["init", "-q"], ["commit", "-q", "--allow-empty", "-m", "x"],
                     ["worktree", "add", "-q", str(self.tree)]):
            # no user config: signing or global hooks would fail the throwaway commit
            subprocess.run(git + [str(self.repo), *args], check=True, capture_output=True,
                           env=dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull))
        self.brief = self.root / "brief.md"
        self.brief.write_text("Do the thing.\n")
        fake = self.root / "rex"
        fake.write_text(
            "#!/bin/sh\n"
            'if [ "$1" = run ]; then echo \'{"block_ids":["block:abc-123"]}\'; fi\n'
            'if [ "$1" = send ]; then for last; do :; done; echo "$last" > "%s"; fi\n'
            'if [ "$1" = capture ]; then cat "%s"; fi\n' % ((self.root / "screen",) * 2))
        fake.chmod(0o755)
        self.env = dict(os.environ, SPAWN_WORKER_REX=str(fake), SPAWN_WORKER_WAIT="0",
                        REX_BLOCK="block:lead-1", HOME=str(self.root / "home"),
                        TMPDIR=str(self.root / "tmpdir"))
        self.env.pop("ATTACHE_AGENTS_DIR", None)
        (self.root / "tmpdir").mkdir()
        self.default = self.root / "home" / ".claude" / "scratch" / "myrepo" / "agents"

    def tearDown(self):
        self.tmp.cleanup()

    def run_sw(self, lead, *args):
        r = subprocess.run([sys.executable, str(SCRIPT), *args], input="more work\n", cwd=lead,
                           capture_output=True, text=True, env=self.env)
        return r.returncode, json.loads(r.stdout)

    def spawn(self, lead, *extra):
        code, out = self.run_sw(lead, "spawn", "w1", "--cwd", str(lead), "--brief", str(self.brief),
                                *extra)
        self.assertEqual(code, 0, out)
        return Path(out["dir"])

    def test_default_is_under_home_and_the_same_from_every_worktree(self):
        sub = self.tree / "sub"
        sub.mkdir()
        for lead in (self.repo, self.tree, sub):
            self.assertEqual(self.spawn(lead, "--dry-run"), self.default / "w1")
        self.assertFalse((self.root / "tmpdir" / "attache-agents").exists())

    def test_outside_git_the_directory_names_the_project(self):
        plain = self.root / "plain"
        plain.mkdir()
        self.assertEqual(self.spawn(plain, "--dry-run"),
                         self.root / "home" / ".claude" / "scratch" / "plain" / "agents" / "w1")

    def test_flag_beats_environment_beats_default(self):
        self.env["ATTACHE_AGENTS_DIR"] = str(self.root / "from-env")
        self.assertEqual(self.spawn(self.repo, "--dry-run"), self.root / "from-env" / "w1")
        self.assertEqual(self.spawn(self.repo, "--dry-run", "--agents-dir", str(self.root / "flag")),
                         self.root / "flag" / "w1")

    def test_send_and_close_find_a_worker_spawned_with_defaults(self):
        self.spawn(self.repo)
        code, out = self.run_sw(self.tree, "send", "w1")
        self.assertEqual((code, out["file"]), (0, str(self.default / "w1" / "inbox.md")))
        code, out = self.run_sw(self.tree, "close", "w1")
        self.assertEqual((code, out["closed"]), (0, True))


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
