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


# --- full_access_vaults: other vaults the user lists -----------------------------------------------

@pytest.fixture
def testing_vault(vault, sandbox, tmp_path):
    """A vault the user listed, another they didn't (Other), and the configured one, all open in Obsidian."""
    root = tmp_path / "notes-test"
    root.mkdir()
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    obs = Path(os.environ["ARCHIVIST_OBSIDIAN_JSON"])
    vaults = json.loads(obs.read_text())["vaults"]
    vaults["b"]["open"] = True
    vaults |= {"c": {"path": str(root), "open": True}, "d": {"path": str(vault), "open": True}}
    obs.write_text(json.dumps({"vaults": vaults}))
    with open(os.environ["ARCHIVIST_LOCAL_MD"], "a") as f:
        f.write("full_access_vaults: notes-test, vault\n")
    return root.resolve()


def test_vault_write_to_a_listed_vault(vault, testing_vault):
    code, out = vw("apply", "Any Folder/x.md", "--vault", "Notes-Test", "--from", "-", text="# X\n")
    assert code == 0 and (testing_vault / "Any Folder/x.md").read_text() == "# X\n" and not list(vault.iterdir())
    assert vw("apply", ".obsidian/app.json", "--vault", "notes-test", "--from", "-", text="{}")[0] == 2
    assert vw("config")[1]["full_access_vaults"] == ["notes-test", "vault"]


def test_vault_write_refuses_an_unlisted_vault(testing_vault, other_vault):
    code, out = vw("apply", "x.md", "--vault", "Other", "--from", "-", text="x\n")
    assert code == 2 and "full_access_vaults: notes-test, vault, Other" in out["detail"] and not list(other_vault.iterdir())


@pytest.mark.parametrize("name", ["vault", "VAULT"])
def test_the_configured_vault_keeps_its_zones(vault, testing_vault, name):
    """Even when it is listed: naming it is not a way around its zones."""
    assert vw("apply", "Elsewhere/x.md", "--vault", name, "--from", "-", text="x\n")[0] == 2
    assert vw("config", "--vault", name)[1]["curator_write_zones"] == ["Notes"]
    assert decide(f'obsidian vault="{name}" append path="Elsewhere/x.md" content="a"', ARCHITECT) == "deny"


def test_two_vaults_with_one_name_are_refused(testing_vault, tmp_path):
    twin = tmp_path / "copy" / "notes-test"
    twin.mkdir(parents=True)
    obs = Path(os.environ["ARCHIVIST_OBSIDIAN_JSON"])
    known = json.loads(obs.read_text())
    known["vaults"]["e"] = {"path": str(twin), "open": False}
    obs.write_text(json.dumps(known))
    code, out = vw("apply", "x.md", "--vault", "notes-test", "--from", "-", text="x\n")
    assert code == 2 and "2 vaults" in out["detail"]


@pytest.mark.parametrize("command,expected", [
    ('obsidian vault="notes-test" create path="Any/x.md" content="a"', None),
    ('obsidian vault="notes-test" create path=".obsidian/x.json" content="a"', "deny"),
    ('obsidian vault="Other" create path="Any/x.md" content="a"', "deny"),
])
def test_cli_writes_follow_the_list(testing_vault, command, expected):
    assert decide(command, ARCHITECT) == decide(command) == expected


def test_the_file_guard_names_the_right_flag(testing_vault):
    payload = {"tool_name": "Write", "tool_input": {"file_path": str(testing_vault / "x.md")}, "agent_type": ARCHITECT}
    p = subprocess.run(["python3", str(ROOT / "hooks" / "vault_file_guard.py")], input=json.dumps(payload), capture_output=True, text=True)
    assert '--vault \\"notes-test\\"' in p.stdout and '"deny"' in p.stdout
