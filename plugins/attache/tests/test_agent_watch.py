"""Tests for scripts/agent-watch and scripts/agent_signals.py, with stand-ins for rex, gh and ofo."""

import base64
import contextlib
import importlib.machinery
import importlib.util
import io
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
import agent_signals  # noqa: E402

loader = importlib.machinery.SourceFileLoader("agent_watch", str(SCRIPTS / "agent-watch"))
spec = importlib.util.spec_from_loader("agent_watch", loader)
assert spec is not None
aw = importlib.util.module_from_spec(spec)
loader.exec_module(aw)

W1 = "block:w1"


def block_event(name, payload, block=W1):
    return json.dumps({"type": "session_event", "payload": {"session_id": "s", "event": {
        "type": "block_event", "payload": {"block_id": block, "creator_name": "com.superlogical.terminal",
                                           "name": name, "payload": payload}}}})


def status(state, at="2026-12-30T10:00:00-05:00", rid="", block=W1, **record):
    record.update(state=state, updated_at=at)
    return block_event("program_status_changed", {"id": rid, "record": record, "reason": "report"}, block)


class WatchCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.add("w1", W1)
        for name, value in (("GRACE", 0), ("TICK", 0)):
            p = mock.patch.object(aw, name, value)
            p.start()
            self.addCleanup(p.stop)

    def tearDown(self):
        self.tmp.cleanup()

    def add(self, name, block, **meta):
        (self.root / name).mkdir(exist_ok=True)
        (self.root / name / "meta.json").write_text(json.dumps(dict(meta, block=block)))

    def watch(self, **kw):
        return aw.Watch(str(self.root), notify_user=False, **kw)

    def run_watch(self, w, *lines):
        """The (name, kind, detail) of what the lines and one round of checks emit."""
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            for line in lines:
                w.on_event(line)
            w.flush()
            w.check_files()
            w.check_ci()
            w.save()
        return [(e["name"], e["kind"], e["detail"]) for e in map(json.loads, out.getvalue().splitlines())]


class RexTest(WatchCase):
    def test_a_permission_prompt_is_one_blocked_line(self):
        w = self.watch()
        ask = status("blocked", kind="permission", msg="approve Bash: make")
        self.assertEqual(self.run_watch(w, status("working"), ask),
                         [("w1", "blocked", "permission: approve Bash: make")])
        self.assertEqual(self.run_watch(w, ask), [], "the same prompt again says nothing")

    def test_a_prompt_answered_within_the_grace_time_is_silent(self):
        w = self.watch()
        self.assertEqual(self.run_watch(w, status("blocked", msg="x"), status("working")), [])
        gone = block_event("program_status_removed", {"ids": [""], "reason": "clear"})
        self.assertEqual(self.run_watch(w, status("blocked", msg="y"), gone), [])

    def test_the_same_prompt_in_a_later_turn_is_reported_again(self):
        w = self.watch()
        ask = status("blocked", msg="x")
        self.assertEqual(len(self.run_watch(w, ask)), 1)
        self.assertEqual(len(self.run_watch(w, status("working"), ask)), 1)

    def test_a_turn_that_ends_without_a_report_is_idle(self):
        w = self.watch()
        self.assertEqual(self.run_watch(w, status("working"), status("done"), status("idle")),
                         [("w1", "idle", "turn ended without a new report")])

    def test_a_turn_that_ends_with_a_report_gives_only_the_report(self):
        w = self.watch()
        self.run_watch(w, status("working"))
        (self.root / "w1" / "report.txt").write_text("status: done\nmore\n")
        self.assertEqual(self.run_watch(w, status("done")), [("w1", "report", "status: done")])
        later = "2099-01-01T00:00:00+00:00"
        self.assertEqual(self.run_watch(w, status("working", later), status("done", later)),
                         [("w1", "idle", "turn ended without a new report")], "an old report hides nothing")

    def test_other_panes_other_events_and_own_signals_are_ignored(self):
        w = self.watch()
        self.assertEqual(self.run_watch(
            w, status("blocked", block="block:lead", msg="x"), status("blocked", rid="signal", msg="x"),
            status("done", rid="bg-task"), block_event("title_changed", {"title": "t"}), "not json", "{}", "[]"), [])

    def test_exit_and_close_are_one_line(self):
        w = self.watch()
        closed = json.dumps({"payload": {"event": {"type": "block_closed", "payload": {"block_id": W1}}}})
        self.assertEqual(self.run_watch(w, status("blocked", msg="x"),
                                        block_event("child_exited", {"exit_code": 3}), closed),
                         [("w1", "exited", "code 3")])

    def test_a_closed_worker_is_silent(self):
        self.add("w1", W1, closed=True)
        self.assertEqual(self.run_watch(self.watch(), block_event("child_exited", {"exit_code": 0})), [])

    def test_a_restart_repeats_nothing_and_a_lost_source_is_said_once(self):
        ask = status("blocked", msg="x")
        self.assertEqual(len(self.run_watch(self.watch(), ask)), 1)
        w = self.watch()
        self.assertEqual(self.run_watch(w, ask), [])
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            for ok in (False,) * 5 + (True,) * 2:
                w.health("rex", ok, "gone")
        self.assertEqual([json.loads(l)["kind"] for l in out.getvalue().splitlines()],
                         ["source_lost", "watching"])


class FilesTest(WatchCase):
    def test_signals_are_read_once_and_whole_lines_only(self):
        w, path = self.watch(), self.root / "w1" / "signals.jsonl"
        path.write_text('{"kind": "error", "detail": "gate red: lint"}\n{"kind": "no')
        self.assertEqual(self.run_watch(w), [("w1", "error", "gate red: lint")])
        with path.open("a") as f:
            f.write('te", "detail": "half"}\nplain text\n')
        self.assertEqual(self.run_watch(self.watch()), [("w1", "note", "half"), ("w1", "note", "plain text")])

    def test_log_keeps_every_event(self):
        (self.root / "w1" / "report.txt").write_text("status: done\n")
        self.run_watch(self.watch())
        line = json.loads((self.root / "events.jsonl").read_text())
        self.assertEqual((line["name"], line["kind"]), ("w1", "report"))


class CiTest(WatchCase):
    URL = "https://github.com/o/r/pull/7"

    def poll(self, w, **pr):
        w.ci_due = {}
        with mock.patch.object(aw, "run_json", return_value=dict({"number": 7, "state": "OPEN"}, **pr)):
            return self.run_watch(w)

    def test_only_changes_are_reported_and_a_merged_pr_leaves_the_list(self):
        listed = self.root / "ci.txt"
        listed.write_text(self.URL + "\nhttps://github.com/o/r/pull/8\n")
        listed.write_text(self.URL + "\n")
        w = self.watch()
        run = {"name": "lint", "status": "IN_PROGRESS", "conclusion": ""}
        bad = {"name": "lint", "status": "COMPLETED", "conclusion": "FAILURE"}
        good = {"name": "lint", "status": "COMPLETED", "conclusion": "SUCCESS"}
        self.assertEqual(self.poll(w, statusCheckRollup=[run]), [])
        self.assertEqual(self.poll(w, statusCheckRollup=[bad]), [("PR #7", "checks_failed", "lint " + self.URL)])
        self.assertEqual(self.poll(w, statusCheckRollup=[bad]), [])
        self.assertEqual(self.poll(w, statusCheckRollup=[good], reviewDecision="APPROVED"),
                         [("PR #7", "checks_passed", self.URL), ("PR #7", "review", "approved " + self.URL)])
        self.assertEqual(self.poll(w, state="MERGED", reviewDecision="APPROVED", statusCheckRollup=[good]),
                         [("PR #7", "merged", self.URL + "; no open task links it")])
        self.assertEqual(listed.read_text(), "")

    def test_a_merge_names_the_open_tasks_that_link_the_pr(self):
        def merged(tasks):
            (self.root / "ci.txt").write_text(self.URL + "\n")
            answers = {"gh": {"number": 7, "state": "MERGED"}, "ofo": tasks}
            with mock.patch.dict(aw.os.environ, {"ATTACHE_OFO": "ofo"}), \
                    mock.patch.object(aw, "run_json", side_effect=lambda cmd: answers[cmd[0]]):
                return self.run_watch(self.watch())
        task = lambda i, note: {"id": i, "name": "T " + i, "note": note}
        self.assertEqual(
            merged({"tasks": [task("a", "Now: [PR 7](" + self.URL + ")"), task("b", self.URL + "2"), task("c", None)]}),
            [("PR #7", "merged", self.URL + "; check and close: [T a](omnifocus:///task/a)")])
        self.assertEqual(merged({"tasks": []}), [("PR #7", "merged", self.URL + "; no open task links it")])
        self.assertEqual(merged(None),
                         [("PR #7", "merged", self.URL + " (could not ask OmniFocus which tasks link it)")])


class OmniFocusTest(WatchCase):
    def test_only_new_reviews_and_feedback_after_a_change(self):
        db = self.root / "db"
        db.mkdir()
        w = self.watch(omnifocus=True)
        done, tagged, roles = [], [], {"reviewTag": "My Approval ✅"}
        task = lambda i, *tags: {"id": i, "name": "T " + i, "tags": list(tags)}

        def ofo(argv, timeout=60):
            if argv[1] == "system-map":
                return roles
            if argv[1] == "completed":
                return {"tasks": done}
            self.assertIn("@feedback", argv)
            return {"groups": [{"tasks": tagged}]}

        def check(mtime):
            os.utime(db, (mtime, mtime))
            out = io.StringIO()
            with contextlib.redirect_stdout(out), mock.patch.dict(os.environ, AGENT_WATCH_OF_DB=str(db)), \
                    mock.patch.object(aw, "run_json", side_effect=ofo) as run:
                w.check_omnifocus()
            return [(json.loads(l)["kind"], json.loads(l)["detail"]) for l in out.getvalue().splitlines()], run.call_count

        done.append(task("old", "My Approval ✅"))
        self.assertEqual(check(1), ([], 3), "the first look is the baseline")
        self.assertEqual(check(1), ([], 0), "no change, no ofo call")
        done += [task("a", "My Approval ✅"), task("b", "AI Agent 🤖")]
        tagged.append(task("f", "Feedback🔊"))
        self.assertEqual(check(2)[0], [("review_done", "[T a](omnifocus:///task/a)"),
                                       ("feedback", "[T f](omnifocus:///task/f)")])
        self.assertEqual(check(3)[0], [])

        roles["reviewTag"] = "For me"  # renamed: every task now carries the new name
        done[:] = [dict(t, tags=["For me"]) for t in done if t["id"] != "b"] + [task("c", "For me")]
        self.assertEqual(check(4)[0], [("review_done", "[T c](omnifocus:///task/c)")])
        roles.clear()
        done.append(task("d", "For me"))
        self.assertEqual(check(5)[0], [], "no role: nothing is guessed")
        self.assertEqual(w.fails["omnifocus"], 1, "and it counts as a failure, reported after three")


class EndToEndTest(WatchCase):
    def run_script(self, env):
        r = subprocess.run([sys.executable, str(SCRIPTS / "agent-watch"), "--agents-dir", str(self.root),
                            "--no-notify", "--for", "1.5"], capture_output=True, text=True, timeout=30,
                           env=dict(os.environ, AGENT_WATCH_GRACE="0", AGENT_WATCH_TICK="0.1", **env))
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(r.stderr, "")
        return [json.loads(l) for l in r.stdout.splitlines()]

    def test_stream_through_a_stand_in_rex(self):
        rex = self.root / "rex"
        rex.write_text("#!/bin/sh\ncase \"$1\" in\n"
                       "events) echo '{}'; exec sleep 20 ;;\n"
                       "block) echo '{{\"records\": [], \"blocks\": []}}' ;;\nesac\n".format(
                           status("blocked", kind="question", msg="answer: tea?")))
        rex.chmod(0o755)
        got = self.run_script({"REX_BLOCK": "block:lead", "SPAWN_WORKER_REX": str(rex)})
        self.assertEqual([(e["name"], e["kind"]) for e in got], [("agent-watch", "watching"), ("w1", "blocked")])

    def test_without_rex_it_says_what_it_cannot_hear(self):
        (self.root / "w1" / "report.txt").write_text("status: partial\n")
        os.utime(self.root / "w1" / "report.txt", (time.time() - 5,) * 2)
        got = self.run_script({"REX_BLOCK": ""})
        self.assertIn("NOT heard", got[0]["detail"])
        self.assertEqual((got[1]["kind"], got[1]["detail"]), ("report", "status: partial"))


class SignalsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.tty = self.root / "tty"
        self.tty.touch()

    def test_status_is_a_valid_osc_7501_report(self):
        with mock.patch.dict(os.environ, ATTACHE_TTY=str(self.tty), REX_BLOCK="block:x", TMUX=""):
            self.assertTrue(agent_signals.status("blocked", "gate red:\n lint; tests", "question"))
        text = self.tty.read_text()
        self.assertTrue(text.startswith("\033]7501;") and text.endswith("\033\\"))
        pairs = dict(p.split("=", 1) for p in text[7:-2].split(":"))
        self.assertEqual((pairs["state"], pairs["id"], pairs["kind"]), ("blocked", "signal", "question"))
        self.assertEqual(base64.b64decode(pairs["msg"]).decode(), "gate red: lint; tests")

    def test_tmux_inside_rex_is_not_rex(self):
        with mock.patch.dict(os.environ, ATTACHE_TTY=str(self.tty), REX_BLOCK="block:x", TMUX="/tmp/s,1,0",
                             PATH="/nonexistent"):
            self.assertFalse(agent_signals.status("done", "x"))
            self.assertIsNone(agent_signals.notify("t", "b"), "goes on to the next tool")
        self.assertEqual(self.tty.read_text(), "")

    def test_notify_uses_rex_then_the_tools_that_exist(self):
        with mock.patch.dict(os.environ, ATTACHE_TTY=str(self.tty), REX_BLOCK="block:x", TMUX=""):
            self.assertEqual(agent_signals.notify("a;b", "c\a"), "rex")
        self.assertEqual(self.tty.read_text(), "\033]777;notify;a,b;c\a")
        for tool in ("osascript", "terminal-notifier"):  # added one at a time: the better one wins
            f = self.root / tool
            f.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "{}/args"\n'.format(self.root))
            f.chmod(0o755)
            with mock.patch.dict(os.environ, PATH=str(self.root), REX_BLOCK=""):
                self.assertEqual(agent_signals.notify("t", 'quote " here'), tool)
            self.assertIn('quote " here', (self.root / "args").read_text().splitlines())
        (self.root / "terminal-notifier").write_text("#!/bin/sh\nexit 3\n")
        with mock.patch.dict(os.environ, PATH=str(self.root), REX_BLOCK=""):
            self.assertEqual(agent_signals.notify("t", "b"), "osascript", "installed but not allowed")
        with mock.patch.dict(os.environ, PATH="/nonexistent", REX_BLOCK=""):
            self.assertIsNone(agent_signals.notify("t", "b"))


if __name__ == "__main__":
    unittest.main()
