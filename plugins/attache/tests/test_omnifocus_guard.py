"""Tests for hooks/omnifocus_guard.py: inline OmniFocus automation and hard-to-undo ofo verbs."""

import importlib.util
import json
import subprocess
from pathlib import Path

import pytest

PLUGIN = Path(__file__).resolve().parent.parent
GUARD = PLUGIN / "hooks" / "omnifocus_guard.py"


spec = importlib.util.spec_from_file_location("guard", GUARD)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


@pytest.fixture(autouse=True)
def no_omnifocus(monkeypatch):
    """Tests never query the real OmniFocus: by default every lookup fails."""
    def fail(*_args):
        raise OSError("no OmniFocus in tests")
    monkeypatch.setattr(guard, "ofo_json", fail)


def decide(command, cwd=None):
    decision = guard.check(command, Path(cwd) if cwd else Path.cwd())
    return decision[0] if decision else None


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
    # inside shell keywords
    ("for i in a b; do ofo complete $i; done", "ask"),
    ("if true; then ofo drop abc; fi", "ask"),
    ("{ ofo delete abc; }", "ask"),
    ("! ofo drop abc", "ask"),
    ("ofo list inbox --json", None),
    ("ofo create --name 'Call Bob'", None),
    ("ofo update abc --flagged", None),
    ("ofo project update p1 --status active", None),
    ("ofo project update p1 --review-every 2 weeks", None),
    ("ls -la", None),
    # trackers: other people see these
    ("/plugin/scripts/trk capture github:a/b --title T --body B", "ask"),
    ("trk complete github:a/b#1", "ask"),
    ("trk set-dates gitlab:a/b#1 --due 2027-01-01", "ask"),
    ("python3 scripts/trk capture github:a/b --title T", "ask"),
    ('"$TRK" capture github:a/b --title T', "ask"),
    ('BODY="## Outcome\n\nIt works"\n/plugin/scripts/trk capture gitlab:a/b --title T --body "$BODY"', "ask"),
    ("BODY=$(cat <<'EOF'\nit can't wait\nEOF\n)\ntrk capture gitlab:a/b --title T --body \"$BODY\"", "ask"),
    ("trk capture a/b --title T --dry-run && trk capture a/b --title T", "ask"),
    ("trk capture github:a/b --title T --dry-run", None),
    ('trk capture gitlab:a/b \\\n  --title "T" \\\n  --body "## Outcome\n\nIt works" \\\n  --dry-run', None),
    ('trk capture gitlab:a/b \\\n  --title "T" \\\n  --body "## Outcome\n\nIt works"', "ask"),
    ("ofo \\\n  drop abc", "ask"),
    # $'…' with an escaped apostrophe
    ("trk capture gitlab:a/b --title T --body $'## Outcome\\n\\nA widget\\'s data (all of it); \"ok\"\\n' --dry-run", None),
    ("trk capture gitlab:a/b --title T --body $'A widget\\'s data'", "ask"),
    ("echo $'it\\'s'; ofo drop abc", "ask"),
    ("bash -c $'ofo drop abc'", "ask"),
    # a $ before a closing quote is not that form: nothing after it may be hidden
    ("grep 'x$' f; ofo drop abc; echo 'y'", "ask"),
    ("grep \"x$\" f; trk capture a:b --title T; echo '--dry-run'", "ask"),
    ("ofo search \"trk capture dry-run\"", None),
    ("trk capture --help", None),
    ("trk list github:a/b", None),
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


ROLES = {"agentTag": "Robot", "reviewTag": "Review", "waitingTag": "Waiting"}


def fake_omnifocus(monkeypatch, info, roles=ROLES):
    asked = []

    def answer(*args):
        asked.append(args)
        return {"info": info, "system-map": roles}[args[0]]
    monkeypatch.setattr(guard, "ofo_json", answer)
    return asked


def task(tags, *child_statuses):
    return {"task": {"tags": tags, "children": [{"taskStatus": s} for s in child_statuses]}}


@pytest.mark.parametrize("info,expected", [
    (task(["Robot"]), None),
    (task(["Robot", "Home"], "Completed", "Dropped"), None),
    (task(["Robot"], "Completed", "Available"), "ask"),
    (task(["Robot"], "Blocked"), "ask"),
    (task(["Robot", "Review"]), "ask"),
    (task(["Robot", "Waiting"]), "ask"),
    (task(["Review"]), "ask"),
    (task([]), "ask"),
    ({"project": {"tags": ["Robot"]}}, "ask"),
    ({"success": False, "error": "Task not found"}, "ask"),
])
def test_complete_by_task(monkeypatch, info, expected):
    fake_omnifocus(monkeypatch, info)
    assert decide("ofo complete abc123") == expected


@pytest.mark.parametrize("command,expected", [
    ("ofo complete omnifocus:///task/abc-1.4", None),
    ("ofo complete abc 2>&1 | jq .success", None),
    ("ofo complete abc 2>/dev/null", None),
    ("ofo complete $ID", "ask"),
    ("ofo complete `cat id`", "ask"),
    ("ofo complete", "ask"),
    ("ofo complete abc def", "ask"),
    ("ofo complete abc --force", "ask"),
    ("ofo complete omnifocus:///project/abc", "ask"),
    ("for i in a; do ofo complete $i; done", "ask"),
    ("ofo complete abc && ofo drop abc", "ask"),
    ("ofo complete abc && ofo complete abd", "ask"),
    ("bash -c 'ofo complete abc; ofo complete abd'", "ask"),
    ("bash -c 'ofo complete abc'", None),
    ("ofo drop abc", "ask"),
    ("ofo delete abc", "ask"),
    ("ofo complete abc; osascript -e 'tell application \"OmniFocus\" to quit'", "deny"),
])
def test_commands_on_an_agent_task(monkeypatch, command, expected):
    fake_omnifocus(monkeypatch, task(["Robot"]))
    assert decide(command) == expected


def test_missing_role_asks(monkeypatch):
    fake_omnifocus(monkeypatch, task(["Robot"]), roles={**ROLES, "reviewTag": None})
    assert decide("ofo complete abc") == "ask"


def test_link_is_looked_up_by_bare_id(monkeypatch):
    # `ofo info <task link>` reports a project's root as a task; the bare ID reports it as a project
    asked = fake_omnifocus(monkeypatch, task(["Robot"]))
    decide("ofo complete omnifocus:///task/abc")
    assert ("info", "abc") in asked


SYSTEM_PYTHON = Path("/usr/bin/python3")


@pytest.mark.skipif(not SYSTEM_PYTHON.exists(), reason="no system python3")
@pytest.mark.parametrize("command,expected", [
    ("ofo drop abc123", "ask"),
    ("osascript -e 'tell application \"OmniFocus\" to activate'", "deny"),
    ("ls", None),
])
def test_guard_decides_under_the_system_python(command, expected):
    """hooks.json runs bare `python3`: without a login shell that is Apple's 3.9, where a crash at
    import lets every command through unguarded."""
    payload = json.dumps({"tool_name": "Bash", "tool_input": {"command": command}, "cwd": str(PLUGIN)})
    r = subprocess.run([str(SYSTEM_PYTHON), str(GUARD)], input=payload, capture_output=True, text=True)
    assert r.returncode == 0, r.stderr
    decision = json.loads(r.stdout)["hookSpecificOutput"]["permissionDecision"] if r.stdout.strip() else None
    assert decision == expected
