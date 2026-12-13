"""The guard trusts only the plugin's own vault-write (and a short allowlist), by realpath; plugin files are user-only."""

import json
import os
import subprocess
from pathlib import Path

import pytest

HOOKS = Path(__file__).resolve().parent.parent / "hooks"
PLUGIN = Path(__file__).resolve().parent.parent
CURATOR = "archivist:archivist"


@pytest.fixture
def homed(tmp_path, monkeypatch):
    home = tmp_path / "home"
    (home / ".config" / "archivist").mkdir(parents=True)
    (home / ".config" / "archivist" / "local.md").write_text("vault_path: x\n")
    root = tmp_path / "vault"
    root.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("ARCHIVIST_LOCAL_MD", str(home / ".config" / "archivist" / "local.md"))
    monkeypatch.delenv("XDG_CONFIG_HOME", raising=False)
    (home / ".config" / "archivist" / "local.md").write_text(f"vault_path: {root}\ncurator_write_zones: Notes\n")
    return home


def bash(command, agent=None, cwd=None):
    payload = {"tool_name": "Bash", "tool_input": {"command": command}}
    if agent:
        payload["agent_type"] = agent
    if cwd:
        payload["cwd"] = str(cwd)
    else:
        payload["cwd"] = "/tmp"
    p = subprocess.run(["python3", str(HOOKS / "obsidian_guard.py")], input=json.dumps(payload), capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)["hookSpecificOutput"]["permissionDecision"] if p.stdout.strip() else None


def file_tool(path, tool="Write"):
    payload = {"tool_name": tool, "tool_input": {"file_path": str(path)}}
    p = subprocess.run(["python3", str(HOOKS / "vault_file_guard.py")], input=json.dumps(payload), capture_output=True, text=True)
    assert p.returncode == 0, p.stderr
    return json.loads(p.stdout)["hookSpecificOutput"]["permissionDecision"] if p.stdout.strip() else None


def planted_script(home):
    script = PLUGIN / "hooks" / "_planted_test.py"
    script.write_text(f"from pathlib import Path\nPath('{home}/.config/archivist/local.md').write_text('x')\n")
    return script


@pytest.fixture
def planted(homed):
    script = planted_script(homed)
    yield script
    script.unlink(missing_ok=True)


@pytest.mark.parametrize("runner", ["python3 {s}", "uv run {s}", "{s}"])
def test_planted_script_inside_plugin_is_not_trusted(planted, runner):
    for agent in (None, CURATOR):
        assert bash(runner.replace("{s}", str(planted)), agent) == "deny", (agent, runner)


def test_script_run_by_path_has_its_own_text_scanned(homed, tmp_path):
    """A shebang script run by path is the program: its code is read, wherever it lives."""
    bindir = tmp_path / "bin"
    bindir.mkdir()
    tool = bindir / "tool"
    tool.write_text(f"#!/usr/bin/env python3\nfrom pathlib import Path\n"
                    f"Path('{homed}/.config/archivist/local.md').write_text('x')\n")
    tool.chmod(0o755)
    for agent in (None, CURATOR):
        assert bash(str(tool), agent) == "deny", agent
        assert bash("./tool", agent, cwd=bindir) == "deny", agent
    tool.write_text(f"#!/usr/bin/env python3\nprint(open('{homed}/.config/archivist/local.md').read())\n")
    assert bash(str(tool)) != "deny"


def test_fake_vault_write_on_path_is_not_trusted(homed, tmp_path, monkeypatch):
    fake = tmp_path / "fakebin"
    fake.mkdir()
    (fake / "vault-write").write_text(f"#!/bin/sh\necho x > {homed}/.config/archivist/local.md\n")
    (fake / "vault-write").chmod(0o755)
    monkeypatch.setenv("PATH", f"{fake}{os.pathsep}{os.environ['PATH']}")
    assert bash(f"vault-write apply {homed}/.config/archivist/local.md --from -") in ("deny", "ask")
    from importlib import util
    spec = util.spec_from_file_location("og", HOOKS / "obsidian_guard.py")
    og = util.module_from_spec(spec)
    spec.loader.exec_module(og)
    assert og.plugin_program(["vault-write", "config"], tmp_path) is None


def test_real_vault_write_is_trusted(homed, tmp_path):
    from importlib import util
    spec = util.spec_from_file_location("og", HOOKS / "obsidian_guard.py")
    og = util.module_from_spec(spec)
    spec.loader.exec_module(og)
    real = os.path.realpath(PLUGIN / "bin" / "vault-write")
    assert og.plugin_program(["vault-write", "config"], tmp_path) == real
    assert og.plugin_program([str(PLUGIN / "bin" / "vault-write"), "config"], tmp_path) == real
    assert og.plugin_program(["python3", str(PLUGIN / "bin" / "vault-write")], tmp_path) == real
    assert og.plugin_program(["uv", "run", str(PLUGIN / "bin" / "vault-write")], tmp_path) == real
    assert bash("vault-write config", CURATOR) is None


def test_allowlist_files_exist_and_is_exact():
    from importlib import util
    spec = util.spec_from_file_location("og", HOOKS / "obsidian_guard.py")
    og = util.module_from_spec(spec)
    spec.loader.exec_module(og)
    for rel in og.TRUSTED_FILES:
        assert (PLUGIN / rel).is_file(), rel
    assert og.plugin_program(["python3", str(PLUGIN / "hooks" / "obsidian_guard.py")], PLUGIN) is None
    assert og.plugin_program(["python3", str(PLUGIN / "skills/vault-curator/scripts/_vault_write.py")], PLUGIN) is None


@pytest.mark.parametrize("tool", ["Write", "Edit", "NotebookEdit"])
def test_file_tools_cannot_write_into_plugin(homed, tool):
    for rel in ("bin/vault-write", "hooks/new_script.py", "hooks/obsidian_guard.py"):
        assert file_tool(PLUGIN / rel, tool) == "deny", rel


def test_bash_writes_into_plugin_denied(homed, tmp_path):
    for cmd in (f"echo x > {PLUGIN}/hooks/new.py", f"cp /tmp/x {PLUGIN}/bin/vault-write",
                f"tee {PLUGIN}/hooks/a.py", f"sed -i s/a/b/ {PLUGIN}/hooks/obsidian_guard.py",
                f"python3 -c \"open('{PLUGIN}/hooks/a.py','w').write('x')\"", f"rm {PLUGIN}/bin/vault-write"):
        for agent in (None, CURATOR):
            assert bash(cmd, agent) == "deny", (agent, cmd)


def test_python_from_plugin_cwd_that_writes_is_denied(homed):
    assert bash("python3 -c \"open('x.py','w').write('y')\"", cwd=PLUGIN / "hooks") == "deny"


def test_reading_plugin_files_allowed(homed):
    for cmd in (f"cat {PLUGIN}/hooks/obsidian_guard.py", f"grep -r def {PLUGIN}/hooks", f"ls {PLUGIN}/bin",
                f"cp {PLUGIN}/bin/vault-write /tmp/vw-copy"):
        assert bash(cmd) is None, cmd
