"""The Sandbox Vault gets the same rules as the user's vault, with a working way to write; and nothing an agent
runs opens a note in front of the user."""

import json
import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
SBX = 'vault="Obsidian Sandbox"'
ARCHITECT = "archivist:archivist-architect"


@pytest.fixture
def vault(tmp_path, monkeypatch):
    root = tmp_path / "vault"
    root.mkdir()
    cfg = tmp_path / "local.md"
    cfg.write_text(f"vault_path: {root}\ncurator_write_zones: Notes\n")
    monkeypatch.setenv("ARCHIVIST_LOCAL_MD", str(cfg))
    return root


def decide(command, agent_type=None, subagent=True):
    payload = {"tool_name": "Bash", "tool_input": {"command": command}, "cwd": str(Path.home())}
    if agent_type:
        payload["agent_type"] = agent_type
        if subagent:
            payload["agent_id"] = "a1"
    p = subprocess.run(["python3", str(ROOT / "hooks" / "obsidian_guard.py")], input=json.dumps(payload),
                       capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)["hookSpecificOutput"]["permissionDecision"] if p.stdout.strip() else None


@pytest.mark.parametrize("agent", [None, "archivist:archivist", ARCHITECT, "general-purpose"])
@pytest.mark.parametrize("command,expected", [
    (f'obsidian {SBX} create path="Scripts/x.js" content="a"', None),
    (f'obsidian {SBX} append path="x.md" content="a"', None),
    (f'obsidian {SBX} property:set path="x.md" name=a value=b', None),
    (f'obsidian {SBX} append content="a"', "deny"),                       # no path= still hits the open note
    (f'obsidian append {SBX} path="x.md" content="a"', "deny"),           # vault= after the subcommand is ignored
    (f'obsidian {SBX} create path=".obsidian/app.json" content="a"', "deny"),
    (f'obsidian {SBX} create path="x.md" content="a" overwrite', "deny"),
    (f'obsidian {SBX} eval code=1', "deny"),
    ('obsidian vault=Other append path="x.md" content="a"', "deny"),
])
def test_cli_writes_in_the_sandbox(vault, sandbox, agent, command, expected):
    if "vault=Other" in command and agent is None:
        expected = "ask"  # a closed vault: opening it takes focus, and that is asked first
    assert decide(command, agent) == expected


@pytest.mark.parametrize("command", [
    "echo hi > '{s}/x.md'", "cp a.js '{s}/Scripts/x.js'", "sed -i '' s/a/b/ '{s}/x.md'", "cd '{s}' && touch x.md"])
def test_shell_writes_in_the_sandbox(vault, sandbox, command):
    command = command.format(s=sandbox)
    assert decide(command, ARCHITECT) == "deny"
    assert decide(command) == "ask"


SHOWING = [
    'obsidian vault=vault open path="Notes/x.md"', "obsidian vault=vault daily", "obsidian vault=vault tab:open",
    "obsidian vault=vault search:open query=a", 'obsidian vault=vault history:open path="Notes/x.md"',
    'obsidian vault=vault create path="Notes/x.md" content="a" open',
    'obsidian vault=vault append path="Notes/x.md" content="a" newtab',
    "obsidian vault=Other files",                                         # closed: Obsidian opens and focuses it
    'open "obsidian://open?vault=vault&file=x"', "open -a Obsidian",
    f'timeout 5 obsidian {SBX} open path="x.md"',
]


@pytest.mark.parametrize("command", SHOWING)
def test_showing_a_note_asks_the_user_and_is_denied_to_subagents(vault, sandbox, command):
    assert decide(command) == "ask"
    assert decide(command, ARCHITECT, subagent=False) == "ask"
    assert decide(command, ARCHITECT) == "deny"
    assert decide(command, "general-purpose") == "deny"


@pytest.mark.parametrize("command", [
    'obsidian vault=vault read path="Notes/x.md"', "obsidian vault=vault tasks daily", "obsidian vault=vault daily:read",
    'obsidian vault=vault append path="Notes/x.md" content="open the door"', "open report.html",
    "open ~/Projects/obsidian-notes/report.html"])
def test_quiet_commands_pass(vault, sandbox, command):
    assert decide(command, ARCHITECT if command.startswith("obsidian") else None) is None


def vw(*args, text=""):
    p = subprocess.run(["python3", str(ROOT / "bin" / "vault-write"), *args], input=text, capture_output=True, text=True)
    return p.returncode, json.loads(p.stdout)


def test_vault_write_sandbox(vault, sandbox):
    code, out = vw("apply", "Scripts/x.js", "--sandbox", "--role", "architect", "--from", "-", text="let a = 1;\n")
    assert code == 0 and out["created"] and (sandbox / "Scripts" / "x.js").read_text() == "let a = 1;\n"
    code, out = vw("apply", "Scripts/x.js", "--sandbox", "--from", "-", text="let a = 2;\n")
    assert code == 2 and "--base" in out["detail"]
    base = vw("stat", "Scripts/x.js", "--sandbox")[1]["hash"]
    code, out = vw("apply", "Scripts/x.js", "--sandbox", "--base", base, "--from", "-", text="let a = 2;\n")
    assert code == 0 and out["snapshot"]
    assert vw("apply", ".obsidian/app.json", "--sandbox", "--from", "-", text="{}")[0] == 2
    assert not list(vault.iterdir())
    assert vw("config", "--sandbox")[1]["vault_name"] == "Obsidian Sandbox"


def test_vault_write_sandbox_unknown_to_obsidian(vault):
    code, out = vw("config", "--sandbox")
    assert code == 2 and "Sandbox Vault" in out["detail"]


def test_sandbox_cli_write_is_logged_against_the_sandbox(vault, sandbox):
    decide(f'obsidian {SBX} append path="x.md" content="a"', ARCHITECT)
    ledger = Path(os.environ["XDG_STATE_HOME"]) / "archivist" / "ledger.jsonl"
    entry = json.loads(ledger.read_text().splitlines()[-1])
    assert "Obsidian Sandbox" in json.dumps(entry) and entry["path"] == "x.md"
