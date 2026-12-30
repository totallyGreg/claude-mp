"""Keep every test's ledger writes (vault-write, the guard hook) out of the real
${XDG_STATE_HOME:-~/.local/state}/archivist/ledger.jsonl."""
import json
import os
import subprocess
from pathlib import Path

import pytest

PLUGIN_BIN = Path(__file__).resolve().parent.parent / "bin"


@pytest.fixture(autouse=True)
def _isolated_ledger(tmp_path_factory, monkeypatch):
    monkeypatch.setenv("XDG_STATE_HOME", str(tmp_path_factory.mktemp("state")))


@pytest.fixture(autouse=True)
def _plugin_bin_on_path(monkeypatch):
    """Claude Code puts a plugin's bin/ on PATH; the guard trusts a bare `vault-write` only when it resolves there."""
    monkeypatch.setenv("PATH", f"{PLUGIN_BIN}{os.pathsep}{os.environ['PATH']}")


@pytest.fixture(autouse=True)
def _fake_obsidian_trusted(tmp_path_factory, monkeypatch):
    """Tests never run obsidian: a stub on PATH stands in for the real binary, trusted via ARCHIVIST_OBSIDIAN_BINS."""
    d = tmp_path_factory.mktemp("obsbin")
    for name in ("obsidian", "obsidian-cli"):
        (d / name).write_text("#!/bin/sh\nexit 0\n")
        (d / name).chmod(0o755)
    monkeypatch.setenv("PATH", f"{d}{os.pathsep}{os.environ['PATH']}")
    monkeypatch.setenv("ARCHIVIST_OBSIDIAN_BINS", os.pathsep.join(
        [str(d / "obsidian"), str(d / "obsidian-cli"), "/opt/homebrew/bin/obsidian-cli"]))


@pytest.fixture(autouse=True)
def _no_real_vaults(tmp_path_factory, monkeypatch):
    """The user's own vault list (obsidian.json) never decides a test."""
    monkeypatch.setenv("ARCHIVIST_OBSIDIAN_JSON", str(tmp_path_factory.mktemp("obs") / "obsidian.json"))


@pytest.fixture
def other_vault(tmp_path):
    root = tmp_path / "Other"
    root.mkdir()
    return root.resolve()


@pytest.fixture
def sandbox(tmp_path, other_vault):
    """Obsidian knows its Sandbox Vault (a git repo, open) and another vault that is closed."""
    root = tmp_path / "Obsidian Sandbox"
    (root / "Scripts").mkdir(parents=True)
    git = ["git", "-C", str(root), "-c", "user.name=t", "-c", "user.email=t@example.com"]
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    subprocess.run([*git, "config", "commit.gpgsign", "false"], check=True)  # this throwaway repo only
    subprocess.run([*git, "commit", "-q", "--allow-empty", "-m", "start"], check=True)
    Path(os.environ["ARCHIVIST_OBSIDIAN_JSON"]).write_text(json.dumps({"vaults": {
        "a": {"path": str(root), "open": True}, "b": {"path": str(other_vault)}}}))
    return root.resolve()
