"""Tests for hooks/omnifocus_guard.py: inline OmniFocus automation and hard-to-undo ofo verbs."""

import json
import subprocess
from pathlib import Path

import pytest

PLUGIN = Path(__file__).resolve().parent.parent
GUARD = PLUGIN / "hooks" / "omnifocus_guard.py"


def decide(command, cwd=None):
    payload = {"tool_name": "Bash", "tool_input": {"command": command}}
    if cwd:
        payload["cwd"] = str(cwd)
    p = subprocess.run(["python3", str(GUARD)], input=json.dumps(payload), capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)["hookSpecificOutput"]["permissionDecision"] if p.stdout.strip() else None


@pytest.mark.parametrize("command,expected", [
    # inline automation
    ("osascript -e 'tell application \"OmniFocus\" to activate'", "deny"),
    ("osascript -l JavaScript -e \"Application('OmniFocus').defaultDocument.flattenedProjects()\"", "deny"),
    ("osascript -e 'tell application \"System Events\" to keystroke \"a\"'", "deny"),
    ("osascript -l JavaScript <<'EOF'\nconst of = Application('OmniFocus');\nEOF", "deny"),
    ("bash -c \"osascript -e 'tell app \\\"OmniFocus\\\" to quit'\"", "deny"),
    ("timeout 10 osascript -e 'tell application \"OmniFocus\" to archive'", "deny"),
    ("python3 -c \"import subprocess; subprocess.run(['osascript','-e','tell app \\\"OmniFocus\\\"'])\"", "deny"),
    ("open 'omnifocus://localhost/omnijs-run?script=document.archive()'", "deny"),
    # not OmniFocus: left alone
    ("osascript -e 'display notification \"done\"'", None),
    # documented escape hatches inside the plugin
    (f"osascript -l JavaScript {PLUGIN}/skills/omnifocus-core/scripts/gtd-queries.js --action inbox", None),
    ("osascript -l JavaScript \"${CLAUDE_PLUGIN_ROOT}/skills/omnifocus-core/scripts/manage_omnifocus.js\" bulk-create", None),
    # ofo
    ("ofo complete abc123", "ask"),
    # ofo through a shell variable: the guard can't see the value, so the verb decides
    ('OFO=/x/skills/omnifocus-core/scripts/ofo; "$OFO" complete abc123', "ask"),
    ('"${OFO}" drop abc123', "ask"),
    ('"$X" complete abc123', "ask"),
    ('"$OFO" project update p1 --status done', "ask"),
    ('"$OFO" search inbox', None),
    ("/plugin/bin/ofo complete abc123", "ask"),
    ("ofo drop abc123 --all", "ask"),
    ("ofo delete abc123", "ask"),
    ('"$OFO" delete abc123 --force', "ask"),
    ("/Users/x/.claude/plugins/cache/totally-tools/attache/13.12.0/bin/ofo delete abc", "ask"),
    ("ofo project update p1 --status dropped", "ask"),
    ("ofo project update p1 --status=done", "ask"),
    ("ofo folder rename f1 --name New", "ask"),
    ("echo x && ofo drop abc", "ask"),
    ("ofo list inbox --json", None),
    ("ofo create --name 'Call Bob'", None),
    ("ofo update abc --flagged", None),
    ("ofo project update p1 --status active", None),
    ("ofo project update p1 --review-every 2 weeks", None),
    ("ls -la", None),
])
def test_decisions(command, expected):
    assert decide(command) == expected


def test_script_file_outside_plugin(tmp_path):
    (tmp_path / "of.js").write_text("Application('OmniFocus').defaultDocument")
    (tmp_path / "notify.applescript").write_text('display notification "hi"')
    assert decide("osascript -l JavaScript of.js", cwd=tmp_path) == "deny"
    assert decide("osascript notify.applescript", cwd=tmp_path) is None


@pytest.mark.parametrize("command", [
    "ofo complete abc; osascript -e 'tell application \"OmniFocus\" to quit'",
    "ofo drop abc && osascript -e 'tell application \"System Events\" to keystroke \"a\"'",
])
def test_most_restrictive_segment_wins(command):
    # an ask in an early segment must not hide a deny in a later one
    assert decide(command) == "deny"


def test_gap_message_points_at_current_agent_section():
    p = subprocess.run(["python3", str(GUARD)], capture_output=True, text=True,
                       input=json.dumps({"tool_name": "Bash", "tool_input": {"command": "osascript -e 'tell app \"OmniFocus\" to quit'"}}))
    reason = json.loads(p.stdout)["hookSpecificOutput"]["permissionDecisionReason"]
    assert "When ofo can't do it" in reason and "Gap-Detection" not in reason


def test_heredoc_denied_even_from_plugin_dir():
    # `<<` must not be read as a script filename that resolves inside the plugin
    cmd = "osascript -l JavaScript <<'EOF'\nconst of = Application('OmniFocus');\nEOF"
    assert decide(cmd, cwd=PLUGIN) == "deny"


def test_stdin_redirect_file_is_checked(tmp_path):
    js = tmp_path / "x.js"
    js.write_text("Application('OmniFocus').quit()")
    assert decide(f"osascript -l JavaScript < {js}") == "deny"


def test_crash_on_target_command_fails_closed(monkeypatch):
    import importlib.util, io, sys as _sys
    spec = importlib.util.spec_from_file_location("guard", GUARD)
    g = importlib.util.module_from_spec(spec); spec.loader.exec_module(g)
    monkeypatch.setattr(g, "check", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    out = io.StringIO()
    monkeypatch.setattr(_sys, "stdin", io.StringIO(json.dumps({"tool_input": {"command": "ofo complete abc"}})))
    monkeypatch.setattr(_sys, "stdout", out)
    assert g.main() == 0
    assert json.loads(out.getvalue())["hookSpecificOutput"]["permissionDecision"] == "deny"
    out2 = io.StringIO()
    monkeypatch.setattr(_sys, "stdin", io.StringIO(json.dumps({"tool_input": {"command": "ls -la"}})))
    monkeypatch.setattr(_sys, "stdout", out2)
    assert g.main() == 0 and out2.getvalue() == ""  # unrelated commands never reach check()
