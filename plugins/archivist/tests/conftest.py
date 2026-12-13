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
