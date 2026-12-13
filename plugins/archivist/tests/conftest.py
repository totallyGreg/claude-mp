"""Keep every test's ledger writes (vault-write, the guard hook) out of the real
${XDG_STATE_HOME:-~/.local/state}/archivist/ledger.jsonl."""
import os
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
